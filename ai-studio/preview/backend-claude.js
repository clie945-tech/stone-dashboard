// 線上試用版的後端介面：在 claude.ai 頁面裡直接請觀看者自己的 Claude 產生內容，作品存在觀看者的私人空間。
// 介面與 public/js/backend-http.js 相同，所以兩邊共用同一套畫面與任務目錄。
import { SYSTEM, buildFollowUp, buildPrompt, buildSvgPrompt, checkClaims, cleanPayload, extractSvg, mergeAssets, parseDeliverables, taskBySlug, titleOf } from './catalog.js';
import { toast } from './app.js';

const use = (name) => Promise.resolve(self.claude?.use(name)).then((x) => x ?? null, () => null);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LATE = Symbol(), within = (p, ms) => Promise.race([p, wait(ms).then(() => LATE)]);
const err = (message) => new Error(message);

/* ── 儲存：每件作品、每張圖、每個產品各一份文件 ── */
const mem = { jobs: new Map(), images: new Map(), products: new Map() };
let warned = false, noAi = false;
const warn = (why) => { if (!warned) { warned = true; toast(why, true); } };
const store = (async () => {
  const [db, user] = await Promise.all([use('db'), use('user')]), id = await user?.id?.();
  if (!db || !id) return null;
  const col = Object.fromEntries(Object.keys(mem).map((k) => [k, db.collection(`data/users/${id}/lists/${k}`)]));
  await Promise.all(['jobs', 'products'].map(async (k) => { for (const d of (await col[k].get()).docs) if (!mem[k].has(d.id)) mem[k].set(d.id, structuredClone(d.data())); }));
  return col;
})().catch((e) => { console.error('[store]', e.code, e.message); return LATE; });

/** 先放進畫面，再寫入私人空間；同一份文件的寫入會排隊。 */
const writing = new Map();
function save(kind, item) {
  mem[kind].set(item.id, item); const { live, ...data } = item, body = JSON.parse(JSON.stringify(data)), key = `${kind}/${item.id}`;
  const p = (writing.get(key) || Promise.resolve()).then(() => store).then((c) => { if (!c || c === LATE) throw err('no store'); return c[kind].doc(item.id).set(body); })
    .catch((e) => { console.error('[save]', e.code, e.message); warn(e.code === 'quota_exceeded' ? '儲存空間已滿，新的作品只會留在這個分頁，請先下載。' : '目前無法保存，作品只會留在這個分頁，請先下載需要的內容。'); });
  writing.set(key, p); return p;
}
async function drop(kind, id) { mem[kind].delete(id); const c = await store; if (c && c !== LATE) await c[kind].doc(id).delete(); }
async function loaded(ms = 10_000) { const c = await within(store, ms); if (c === LATE && !mem.jobs.size) throw err('作品還沒有載入完成，請檢查網路後重新整理。'); }
const svgOf = async (id) => { if (!mem.images.has(id)) { const c = await store, d = c && c !== LATE && (await c.images.doc(id).get()); if (d?.exists) mem.images.set(id, d.data()); } return mem.images.get(id)?.svg; };

/* ── 請 Claude 產生 ── */
const sampler = use('sample').then((s) => { noAi = !s; return s; });
const NO_AI = '這個畫面目前不能使用 Claude。請登入 claude.ai 後開啟，並允許這個頁面使用 Claude。';
const WHY = {
  not_granted: NO_AI, sampling_disabled: '你的帳號或組織沒有開放頁面使用 Claude。', not_declared: NO_AI, capability_disabled: NO_AI,
  rate_limited: 'Claude 目前使用量已滿，請過一段時間再試。', session_expired: '登入已過期，請重新登入 claude.ai。', refused: 'Claude 無法處理這個需求，請換個說法後再試。',
  image_rejected: '附上的圖片無法讀取，請換成 JPG 或 PNG。', images_unavailable: '這個畫面不能附圖片，請移除圖片後再試。', prompt_too_large: '內容太長，請縮短需求或補充資料。', empty_completion: 'Claude 沒有回傳內容，請再試一次。',
};
async function ask(input, opt) {
  const s = await sampler; if (!s) throw err(NO_AI);
  try { return await s(input, { cache: false, ...opt }); } catch (e) { console.error('[claude]', e.code, e.message); throw err(e.reason === 'usage_limit' ? '你的 Claude 用量已達上限，請等額度恢復後再試。' : WHY[e.code] || 'Claude 暫時沒有回應，請再試一次。'); }
}
const limits = async () => (await (await sampler)?.limits?.().catch(() => null)) || {};

const files = new Map(); // 上傳的圖片只留在這個分頁
const pictures = async (task, payload) => { const n = (await limits()).images?.maxCount ?? 0; return task.fields.filter((x) => x.type === 'upload').flatMap((x) => payload[x.id] || []).map((id) => files.get(id)?.blob).filter(Boolean).slice(0, n); };
const today = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
const versions = (root) => [...mem.jobs.values()].filter((j) => j.root === root).sort((a, b) => a.createdAt - b.createdAt);
const get = (id) => { const j = mem.jobs.get(id); if (!j) throw err('找不到這個作品。如果產生途中關閉或重新整理了頁面，請回到表單重新產生，填過的內容還在。'); return j; };
const rawOf = (j) => j.assets.filter((x) => x.changed !== false || x.edited).map((x) => `=== ${x.title} | ${x.type} ===\n${x.body}`).join('\n\n');
function contextText(id) {
  const j = id && mem.jobs.get(id), last = j && versions(j.root).findLast((x) => x.assets.length);
  return last ? `〈${taskBySlug(j.slug).title}：${j.title}〉\n${last.assets.filter((a) => a.type !== 'image').map((a) => `## ${a.title}\n${a.body}`).join('\n\n')}` : '';
}
const OFFLINE = '這次無法上網查詢。請用你已知的資訊撰寫，在報告開頭說明「本報告未上網查證」，數字標示為推估，來源網址一律留空，不要編造連結。';

async function run(job) {
  const task = taskBySlug(job.slug), root = mem.jobs.get(job.root), live = (job.live = { text: '', phase: '正在構思內容' });
  const say = (s) => { live.phase = `${s}，請保持這個分頁開啟`; };
  try {
    const caps = await limits(), search = task.kind === 'research' && !!caps.webSearch, images = await pictures(task, job.payload);
    say(search ? '正在上網查資料' : '正在構思內容');
    const chain = []; for (let j = job; j; j = j.parent && mem.jobs.get(j.parent)) chain.unshift(j);
    const first = `${SYSTEM}\n\n${buildPrompt(task, job.payload, { context: contextText(root.contextJob), files: images.length, today: today(root.createdAt) })}${task.kind === 'research' && !search ? `\n\n${OFFLINE}` : ''}`;
    const turns = [{ role: 'user', content: first }];
    chain.slice(1).forEach((j, i) => turns.push({ role: 'assistant', content: rawOf(chain[i]) }, { role: 'user', content: buildFollowUp(j.instruction) }));
    const r = await ask(turns, { ...(images.length && { images }), ...(search && { webSearch: true }), onText: ({ text }) => { live.text = text; say('正在撰寫'); } });
    const prev = job.parent ? mem.jobs.get(job.parent).assets : [];
    job.assets = mergeAssets(prev, parseDeliverables(r.text)).map((a) => ({ ...a, edited: false }));
    const tail = job.assets.findLast((a) => a.changed);
    if (r.truncated && tail.type === 'doc') tail.body += '\n\n〔待補：內容太長，寫到這裡中斷。可以在「想怎麼調整」請 AI 補完這一份〕'; else if (r.truncated) toast('內容太長，最後一份可能不完整。', true);
    job.sources = (r.sources || []).filter((s) => /^https?:\/\//.test(s.url)).slice(0, 40).map((s) => ({ title: String(s.title || s.url), url: s.url }));
    await draw(job, images);
  } catch (e) { job.status = 'failed'; job.error = e.message; delete job.live; if (!job.parent) save('jobs', job); }
}
async function draw(job, refs) {
  const todo = job.assets.filter((a) => a.type === 'image' && a.changed && !a.image); let done = 0;
  const count = () => { job.live.phase = `正在畫概念圖 ${done}／${todo.length}，請保持這個分頁開啟`; };
  if (todo.length) {
    job.live = { ready: true }; count(); for (const a of todo) a.error = '尚未完成，請按「重畫」。';
    save('jobs', { ...job, status: 'partially_failed' }); mem.jobs.set(job.id, job); for (const a of todo) delete a.error; // 先保存文字，畫圖途中關閉也不會遺失
  }
  await Promise.all(todo.slice(0, 3).map(async (a) => {
    try {
      const svg = extractSvg((await ask(buildSvgPrompt(a.title, a.body, refs.length > 0), refs.length ? { images: refs } : {})).text);
      if (!svg || new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('parsererror')) throw err('這張圖沒有畫成功，可以重畫。');
      const id = crypto.randomUUID(); save('images', { id, svg }); a.image = id;
    } catch (e) { a.error = e.message; }
    done++; count();
  }));
  for (const a of todo.slice(3)) a.error = '一次最多畫 3 張，請按「重畫」繼續。';
  job.status = job.assets.some((a) => a.error) ? 'partially_failed' : 'succeeded'; delete job.live; save('jobs', job);
}
const running = () => [...mem.jobs.values()].filter((j) => j.live).length;
function begin(job) {
  if (running() >= 2) throw err('有兩個任務正在進行，完成後再開始新的。');
  mem.jobs.set(job.id, job); job.live = { text: '', phase: '準備中' }; run(job); return { id: job.id };
}
const urls = new Map(), urlOf = (id) => { if (!urls.has(id)) urls.set(id, URL.createObjectURL(new Blob([mem.images.get(id).svg], { type: 'image/svg+xml' }))); return urls.get(id); };
const NEWS = [{ title: '線上試用版說明', created_at: Date.now(), body: '- 內容由你自己的 Claude 帳號產生，會使用你的 Claude 用量，第一次會詢問是否允許。\n- 產生過程請保持分頁開啟。關閉分頁會中斷任務，填過的表單會留著。\n- 作品和產品檔案存在你的私人空間，其他人看不到。上傳的圖片不會保存，重新整理後要再選一次。\n- 會員、點數和管理後台只有正式平台才有。' }];

addEventListener('beforeunload', (e) => { if (running()) e.preventDefault(); });

export const backend = {
  accounts: false, canPrint: false, poll: 400, header: '<span class="me">線上試用版</span>',
  me: async () => ({ ai: { ready: !noAi, message: NO_AI }, announcements: NEWS }),
  async upload(file) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw err('線上試用版只能附 JPG、PNG 或 WebP 圖片。');
    if (file.size > 15e6) throw err('圖片超過 15 MB，請縮小後再試。');
    const id = crypto.randomUUID(); files.set(id, { blob: file, url: URL.createObjectURL(file) }); return { id, name: file.name, mime: file.type };
  },
  fileUrl: (id) => files.get(id)?.url ?? null,
  imageUrl: (a) => a.svg, imageBlob: async (a) => new Blob([mem.images.get(a.image).svg], { type: 'image/svg+xml' }),
  async createJob(slug, raw, contextJob) {
    const task = taskBySlug(slug), { payload, errors } = cleanPayload(task, raw), id = crypto.randomUUID();
    if (Object.keys(errors).length) throw err(Object.values(errors)[0]);
    return begin({ id, root: id, parent: null, slug, title: titleOf(task, payload), payload, contextJob: contextJob || null, starred: false, status: 'processing', error: null, instruction: null, createdAt: Date.now(), assets: [], sources: [] });
  },
  async followUp(id, text) {
    const p = get(id), instruction = String(text).trim().slice(0, 2000); if (p.live) throw err('這一版還沒完成，請稍後再提出修改。');
    return begin({ id: crypto.randomUUID(), root: p.root, parent: id, slug: p.slug, title: p.title, payload: p.payload, contextJob: null, status: 'processing', error: null, instruction, createdAt: Date.now(), assets: [], sources: [] });
  },
  async retryImages(id) {
    const j = get(id); if (j.live) return; j.assets = j.assets.map((a) => (a.error ? { ...a, changed: true } : a)); j.status = 'processing'; j.live = { ready: true, phase: '正在重畫' };
    draw(j, await pictures(taskBySlug(j.slug), j.payload));
  },
  async thread(id) {
    if (!mem.jobs.has(id)) await loaded(); const root = get(get(id).root), task = taskBySlug(root.slug), list = versions(root.id);
    await Promise.all(list.flatMap((v) => v.assets).filter((a) => a.image && !mem.images.has(a.image)).map((a) => svgOf(a.image).catch(() => null)));
    const show = (a) => (a.type !== 'image' ? a : a.image && mem.images.has(a.image) ? { ...a, svg: urlOf(a.image) } : a.image ? { ...a, error: '圖片沒有載入，請重新整理。' } : a);
    return {
      root: { id: root.id, slug: root.slug, title: root.title, starred: !!root.starred, payload: root.payload, contextJob: root.contextJob, createdAt: root.createdAt },
      versions: list.map((v) => ({ ...v, live: undefined, phase: v.live?.phase, assets: v.live?.text ? parseDeliverables(v.live.text) : v.assets.map(show), claims: v.live ? [] : checkClaims(task.industry, v.assets) })),
    };
  },
  async jobs({ q = '', slug = '', starred, page = 1 }) {
    await loaded(); const k = q.toLowerCase(), size = 20;
    const all = [...mem.jobs.values()].filter((j) => j.id === j.root && (!slug || j.slug === slug) && (!starred || j.starred) && (!k || `${j.title} ${Object.values(j.payload).flat().join(' ')}`.toLowerCase().includes(k))).sort((a, b) => b.createdAt - a.createdAt);
    return { total: all.length, size, items: all.slice((page - 1) * size, page * size).map((j) => ({ id: j.id, slug: j.slug, title: j.title, status: j.status, starred: j.starred, created_at: j.createdAt, versions: versions(j.id).length })) };
  },
  async editJob(id, { starred, asset }) {
    const j = get(id);
    if (typeof starred === 'boolean') { const r = get(j.root); r.starred = starred; if (!r.live) await save('jobs', r); }
    if (asset) { const a = j.assets.find((x) => x.title === asset.title && x.type !== 'image'); if (!a || j.live) throw err('內容無法儲存。'); a.body = asset.body; a.edited = true; await save('jobs', j); }
  },
  async deleteJob(id) {
    const list = versions(get(id).root); if (list.some((v) => v.live)) throw err('任務還在進行，完成後才能刪除。');
    const pics = new Set(list.flatMap((v) => v.assets.map((a) => a.image)).filter(Boolean));
    await Promise.all([...list.map((v) => drop('jobs', v.id)), ...[...pics].map((p) => drop('images', p))]).catch(() => { throw err('沒有完全刪除，請再試一次。'); });
  },
  async products() { await within(store, 4000); return { items: [...mem.products.values()].sort((a, b) => b.updated - a.updated) }; },
  async saveProduct({ id, ...p }) { if (!p.name?.trim()) throw err('請填寫產品名稱。'); await save('products', { ...p, id: id || crypto.randomUUID(), updated: Date.now() }); },
  deleteProduct: (id) => drop('products', id),
  async saveFile(filename, data) {
    const d = await use('downloads'); if (!d) throw err('這個畫面不能下載，請改用「複製」。');
    try { await d.save({ filename, data }); } catch (e) { if (!/cancel|declin|denied/i.test(e.code || '')) throw err('下載沒有完成，請再試一次。'); }
  },
};
