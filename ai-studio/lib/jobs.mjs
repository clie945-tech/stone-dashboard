import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { taskBySlug, cleanPayload, buildPrompt, buildFollowUp, parseDeliverables, mergeAssets, checkClaims, followUpCost, titleOf } from '../public/js/catalog.js';
import { aiReady, writeText, drawImage, explain } from './ai.mjs';

const MAX_RUNNING = Number(process.env.MAX_CONCURRENT_JOBS) || 4;
const taipeiDay = (t = Date.now()) => new Date(t + 8 * 3600_000).toISOString().slice(0, 10);
const startOfDay = () => Date.parse(`${taipeiDay()}T00:00:00+08:00`);
const err = (status, code, message, extra) => Object.assign(new Error(message), { status, code, extra });

export function jobEngine(db, dir) {
  const live = new Map(), queue = []; let running = 0;

  const refund = (job, reason) => { if (job.charged) { db.credit(job.user_id, 'refund', job.charged, { reason, job: job.id }); db.run('UPDATE jobs SET charged = 0 WHERE id = ?', job.id); } };
  // 伺服器重開時，把中斷的任務標為失敗並退回點數。
  for (const j of db.all("SELECT * FROM jobs WHERE status IN ('pending','processing')")) db.tx(() => {
    if (j.raw) db.run("UPDATE jobs SET status = 'partially_failed', finished_at = ? WHERE id = ?", Date.now(), j.id);
    else { db.run("UPDATE jobs SET status = 'failed', error = '伺服器重新啟動，任務中斷，點數已退回。', finished_at = ? WHERE id = ?", Date.now(), j.id); refund(j, '任務中斷退點'); }
  });

  const filePath = (id) => join(dir, 'files', id);
  const loadFile = (userId, id) => { const f = db.get('SELECT * FROM files WHERE id = ? AND user_id = ?', id, userId); return f && { ...f, data: readFileSync(filePath(id)) }; };
  function saveFile(userId, mime, name, data) {
    const id = randomUUID(); writeFileSync(filePath(id), data);
    db.run('INSERT INTO files VALUES (?,?,?,?,?,?)', id, userId, mime, name, data.length, Date.now()); return id;
  }
  const uploadIds = (task, payload) => task.fields.filter((x) => x.type === 'upload').flatMap((x) => payload[x.id] || []);
  const own = (user, id) => { const j = db.get('SELECT * FROM jobs WHERE id = ? AND user_id = ?', id, user.id); if (!j) throw err(404, 'NOT_FOUND', '找不到這個作品。'); return j; };

  function limits(user) {
    const plan = db.get('SELECT * FROM plans WHERE id = ?', user.plan_id);
    return { plan: plan?.name ?? '未指定', daily: plan?.daily_jobs ?? null, usedToday: db.get("SELECT count(*) n FROM jobs WHERE user_id = ? AND created_at >= ? AND status <> 'failed'", user.id, startOfDay()).n, followups: plan?.followups ?? null };
  }

  function create(user, { slug, payload: raw, parent, instruction, contextJob }) {
    if (!aiReady()) throw err(503, 'AI_NOT_READY', '平台還沒有設定 AI 金鑰，請通知管理員。');
    let task, payload, root, cost;
    const id = randomUUID(), l = limits(user);
    if (parent) {
      const p = own(user, parent); task = taskBySlug(p.slug); payload = JSON.parse(p.payload); root = p.root_id; contextJob = p.context_job;
      if (!['succeeded', 'partially_failed'].includes(p.status)) throw err(409, 'NOT_DONE', '這一版還沒完成，請稍後再提出修改。');
      instruction = String(instruction || '').trim();
      if (!instruction) throw err(422, 'INVALID', '請寫下想怎麼修改。');
      if (instruction.length > 2000) throw err(422, 'INVALID', '修改意見最多 2,000 字。');
      const n = db.get("SELECT count(*) n FROM jobs WHERE root_id = ? AND parent_id IS NOT NULL AND status <> 'failed'", root).n;
      if (l.followups !== null && n >= l.followups) throw err(429, 'FOLLOWUP_LIMIT', `每個作品最多修改 ${l.followups} 次，已經用完了。`);
      cost = followUpCost(task);
    } else {
      task = taskBySlug(slug); if (!task) throw err(404, 'NO_TASK', '沒有這個任務。');
      const c = cleanPayload(task, raw); payload = c.payload; root = id; cost = task.cost;
      if (Object.keys(c.errors).length) throw err(422, 'INVALID', Object.values(c.errors)[0], c.errors);
      for (const fid of uploadIds(task, payload)) if (!db.get('SELECT 1 FROM files WHERE id = ? AND user_id = ?', fid, user.id)) throw err(422, 'INVALID', '附件已失效，請重新上傳。');
      if (contextJob) own(user, contextJob);
    }
    if (user.credits_frozen) throw err(403, 'FROZEN', '你的點數目前被凍結，請聯絡管理員。');
    if (l.daily !== null && l.usedToday >= l.daily) throw err(429, 'DAILY_LIMIT', `今天的 ${l.daily} 次額度已用完，明天會重新計算。`);
    if (db.get("SELECT count(*) n FROM jobs WHERE user_id = ? AND status IN ('pending','processing')", user.id).n >= 2) throw err(429, 'BUSY', '你有兩個任務正在進行，完成後再開始新的。');
    db.tx(() => {
      db.run("INSERT INTO jobs (id,user_id,root_id,parent_id,slug,title,payload,instruction,context_job,status,cost,charged,created_at) VALUES (?,?,?,?,?,?,?,?,?,'pending',?,?,?)",
        id, user.id, root, parent || null, task.slug, titleOf(task, payload), JSON.stringify(payload), instruction || null, contextJob || null, cost, cost, Date.now());
      db.credit(user.id, 'use', -cost, { reason: `${task.title}${parent ? '（修改）' : ''}`, job: id });
    });
    queue.push(() => run(id)); pump();
    return { id, root };
  }

  function pump() { while (running < MAX_RUNNING && queue.length) { running++; queue.shift()().catch((e) => console.error('[job]', e)).finally(() => { running--; pump(); }); } }

  function contextText(userId, id) {
    const j = id && db.get('SELECT * FROM jobs WHERE id = ? AND user_id = ?', id, userId);
    if (!j?.assets) return '';
    const latest = db.get("SELECT assets, slug FROM jobs WHERE root_id = ? AND assets IS NOT NULL ORDER BY created_at DESC LIMIT 1", j.root_id);
    return `〈${taskBySlug(j.slug).title}：${j.title}〉\n` + JSON.parse(latest.assets).filter((a) => a.type !== 'image').map((a) => `## ${a.title}\n${a.body}`).join('\n\n');
  }

  async function run(id) {
    const job = db.get('SELECT * FROM jobs WHERE id = ?', id);
    if (!job) return;
    const task = taskBySlug(job.slug), payload = JSON.parse(job.payload), state = { text: '', phase: task.kind === 'research' && !job.parent_id ? '正在上網查資料' : '正在構思內容' };
    live.set(id, state); db.run("UPDATE jobs SET status = 'processing' WHERE id = ?", id);
    try {
      const files = uploadIds(task, payload).map((x) => loadFile(job.user_id, x)).filter(Boolean);
      const root = db.get('SELECT * FROM jobs WHERE id = ?', job.root_id);
      const prompt = buildPrompt(task, payload, { context: contextText(job.user_id, job.context_job), files: files.length, today: taipeiDay(root.created_at) });
      const turns = []; let parent = null;
      for (let j = job; j.parent_id; j = parent) { parent = db.get('SELECT * FROM jobs WHERE id = ?', j.parent_id); turns.unshift({ answer: parent.raw, ask: buildFollowUp(j.instruction) }); }
      const r = await writeText({ prompt, files, turns, search: task.kind === 'research', onText: (t) => { state.text = t; state.phase = '正在撰寫'; } });
      const prev = job.parent_id ? JSON.parse(db.get('SELECT assets FROM jobs WHERE id = ?', job.parent_id).assets) : [];
      const assets = mergeAssets(prev, parseDeliverables(r.text));
      db.run('UPDATE jobs SET raw = ?, assets = ?, sources = ?, tokens_in = ?, tokens_out = ? WHERE id = ?', r.text, JSON.stringify(assets.map((a) => (a.type === 'image' && a.changed ? { ...a, error: '尚未完成' } : a))), JSON.stringify(r.sources), r.tin, r.tout, id);
      await draw(job, assets, state, files, prev);
    } catch (e) {
      console.error(`[job ${id}]`, e.status || '', e.message);
      db.tx(() => { db.run("UPDATE jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?", explain(e), Date.now(), id); refund(db.get('SELECT * FROM jobs WHERE id = ?', id), '任務失敗退點'); });
    } finally { live.delete(id); }
  }

  /** 逐張畫概念圖。畫失敗不影響文字成果，使用者可以免費重畫。 */
  async function draw(job, assets, state, files, prev = []) {
    const todo = assets.filter((a) => a.type === 'image' && a.changed && !a.file); let done = 0;
    if (todo.length) { state.text = ''; state.ready = assets; state.phase = `正在畫概念圖 0／${todo.length}`; }
    await Promise.all(todo.slice(0, 3).map(async (a) => {
      try {
        const before = prev.find((p) => p.title === a.title && p.file), old = before && loadFile(job.user_id, before.file);
        const img = await drawImage({ title: a.title, desc: a.body, refs: old && old.mime !== 'image/svg+xml' ? [old] : files });
        a.file = saveFile(job.user_id, img.mime, a.title, img.data); a.mime = img.mime; delete a.error;
        db.run('UPDATE jobs SET tokens_in = tokens_in + ?, tokens_out = tokens_out + ? WHERE id = ?', img.tin, img.tout, job.id);
      } catch (e) { console.error(`[image ${job.id}]`, e.message); a.error = '這張圖沒有畫成功，可以免費重畫。'; }
      state.phase = `正在畫概念圖 ${++done}／${todo.length}`;
    }));
    for (const a of todo.slice(3)) a.error = '一次最多畫 3 張，請按「重畫」繼續。';
    db.run('UPDATE jobs SET assets = ?, status = ?, error = NULL, finished_at = ? WHERE id = ?', JSON.stringify(assets), assets.some((a) => a.error) ? 'partially_failed' : 'succeeded', Date.now(), job.id);
  }

  function retryImages(user, id) {
    const job = own(user, id);
    if (job.status !== 'partially_failed') throw err(409, 'NOTHING', '沒有需要重畫的圖。');
    if (!aiReady()) throw err(503, 'AI_NOT_READY', '平台還沒有設定 AI 金鑰，請通知管理員。');
    db.run("UPDATE jobs SET status = 'processing' WHERE id = ?", id);
    const assets = JSON.parse(job.assets).map((a) => (a.error ? { ...a, changed: true } : a)), state = { text: '', ready: assets, phase: '正在重畫' };
    live.set(id, state);
    queue.push(async () => {
      try { await draw(job, assets, state, uploadIds(taskBySlug(job.slug), JSON.parse(job.payload)).map((x) => loadFile(user.id, x)).filter(Boolean)); }
      catch (e) { console.error(`[image ${id}]`, e.message); db.run("UPDATE jobs SET status = 'partially_failed' WHERE id = ?", id); }
      finally { live.delete(id); }
    }); pump();
  }

  const view = (j) => {
    const s = live.get(j.id), task = taskBySlug(j.slug), assets = j.assets && j.status !== 'processing' ? JSON.parse(j.assets) : s?.ready || (s?.text ? parseDeliverables(s.text) : []);
    return { id: j.id, root: j.root_id, parent: j.parent_id, slug: j.slug, title: j.title, status: j.status, error: j.error, phase: s?.phase ?? (j.status === 'pending' ? '排隊中' : null), instruction: j.instruction, cost: j.cost, createdAt: j.created_at, assets, sources: j.sources ? JSON.parse(j.sources) : [], claims: s ? [] : checkClaims(task.industry, assets) };
  };
  function thread(user, id) {
    const j = own(user, id), root = db.get('SELECT * FROM jobs WHERE id = ?', j.root_id);
    return { root: { id: root.id, slug: root.slug, title: root.title, starred: !!root.starred, payload: JSON.parse(root.payload), contextJob: root.context_job }, versions: db.all('SELECT * FROM jobs WHERE root_id = ? ORDER BY created_at', j.root_id).map(view) };
  }
  function list(user, { q = '', slug = '', starred, page = 1, size = 20 }) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`, cond = "user_id = ? AND parent_id IS NULL AND (? = '' OR slug = ?) AND (? = 0 OR starred = 1) AND (? = '' OR title LIKE ? ESCAPE '\\' OR payload LIKE ? ESCAPE '\\')", args = [user.id, slug, slug, starred ? 1 : 0, q, like, like];
    return { total: db.get(`SELECT count(*) n FROM jobs WHERE ${cond}`, ...args).n, size, items: db.all(`SELECT id, slug, title, status, starred, created_at, (SELECT count(*) FROM jobs v WHERE v.root_id = jobs.id) versions FROM jobs WHERE ${cond} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...args, size, (page - 1) * size).map((x) => ({ ...x, starred: !!x.starred })) };
  }
  function edit(user, id, { starred, asset }) {
    const j = own(user, id);
    if (typeof starred === 'boolean') db.run('UPDATE jobs SET starred = ? WHERE id = ?', starred ? 1 : 0, j.root_id);
    if (asset) {
      if (live.has(id) || !j.assets) throw err(409, 'BUSY', '這一版還在產生中，完成後才能編輯。');
      const assets = JSON.parse(j.assets), a = assets.find((x) => x.title === asset.title && x.type !== 'image');
      if (!a || typeof asset.body !== 'string' || asset.body.length > 100_000) throw err(422, 'INVALID', '內容無法儲存。');
      a.body = asset.body; a.edited = true;
      // 同步改寫原始輸出，之後追問時 AI 會以編輯後的內容為準。
      const raw = assets.filter((x) => x.changed !== false || x.edited).map((x) => `=== ${x.title} | ${x.type} ===\n${x.body}`).join('\n\n');
      db.run('UPDATE jobs SET assets = ?, raw = ? WHERE id = ?', JSON.stringify(assets), raw, id);
    }
  }
  function remove(user, id) {
    const j = own(user, id), all = db.all('SELECT * FROM jobs WHERE root_id = ?', j.root_id);
    if (all.some((x) => ['pending', 'processing'].includes(x.status))) throw err(409, 'BUSY', '任務還在進行，完成後才能刪除。');
    const made = new Set(all.flatMap((x) => (x.assets ? JSON.parse(x.assets) : []).map((a) => a.file).filter(Boolean)));
    db.tx(() => { db.run('DELETE FROM jobs WHERE root_id = ?', j.root_id); for (const f of made) db.run('DELETE FROM files WHERE id = ?', f); });
    for (const f of made) rmSync(filePath(f), { force: true });
  }
  return { create, thread, list, edit, remove, retryImages, limits, saveFile, loadFile, idle: () => running === 0 && !queue.length };
}
