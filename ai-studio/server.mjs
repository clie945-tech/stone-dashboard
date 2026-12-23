import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID, randomBytes } from 'node:crypto';
import { openDb } from './lib/db.mjs';
import { jobEngine } from './lib/jobs.mjs';
import { aiInfo } from './lib/ai.mjs';
import { RANK, checkPassword, hashPassword, mailEnabled, rateLimiter, sendMail, sha, token } from './lib/auth.mjs';
import { PRODUCT_FIELDS, taskBySlug } from './public/js/catalog.js';

const HERE = dirname(fileURLToPath(import.meta.url)), PUBLIC = join(HERE, 'public'), DAY = 86_400_000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const SECURITY = {
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY',
};
const bad = (status, code, message, extra) => Object.assign(new Error(message), { status, code, extra });
const str = (v, label, max = 200) => { const s = typeof v === 'string' ? v.trim() : ''; if (!s) throw bad(422, 'INVALID', `請填寫${label}。`); if (s.length > max) throw bad(422, 'INVALID', `${label}太長了。`); return s; };
const email = (v) => { const s = str(v, '電子郵件').toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw bad(422, 'INVALID', '請輸入有效的電子郵件。'); return s; };
const password = (v) => { if (typeof v !== 'string' || v.length < 8) throw bad(422, 'INVALID', '密碼至少需要 8 個字元。'); if (v.length > 200) throw bad(422, 'INVALID', '密碼太長了。'); return v; };
const int = (v, label, min = 0, max = 1_000_000) => { if (!Number.isInteger(v) || v < min || v > max) throw bad(422, 'INVALID', `${label}必須是 ${min} 到 ${max.toLocaleString()} 的整數。`); return v; };

async function body(req, max) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw bad(413, 'TOO_LARGE', '檔案或內容太大了。'); chunks.push(c); }
  return Buffer.concat(chunks);
}
const sniff = (b) => b.length > 12 && (b.readUInt32BE(0) === 0x89504e47 ? 'image/png' : b.readUIntBE(0, 3) === 0xffd8ff ? 'image/jpeg' : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : b.toString('latin1', 0, 5) === '%PDF-' ? 'application/pdf' : null);

export async function createApp({ dataDir = process.env.DATA_DIR || join(HERE, 'data') } = {}) {
  const db = openDb(dataDir), jobs = jobEngine(db, dataDir), limit = rateLimiter();

  if (!db.get("SELECT 1 FROM users WHERE role = 'owner'")) {
    const mail = (process.env.ADMIN_EMAIL || 'admin@example.com').toLowerCase(), pw = process.env.ADMIN_PASSWORD || randomBytes(9).toString('base64url');
    const plan = db.get("SELECT id FROM plans WHERE name = '內部同仁'")?.id ?? db.get('SELECT id FROM plans').id;
    db.run("INSERT INTO users (id,email,name,company,pass,role,status,plan_id,created_at) VALUES (?,?,?,?,?,'owner','active',?,?)", randomUUID(), mail, '系統管理者', '平台管理', await hashPassword(pw), plan, Date.now());
    activate(db.get('SELECT * FROM users WHERE email = ?', mail), '系統');
    if (!process.env.ADMIN_PASSWORD) console.log(`\n第一次啟動，已建立管理者帳號\n  帳號：${mail}\n  密碼：${pw}\n請登入後立刻到「帳號」更改密碼。\n`);
  }

  function activate(u, actor) {
    db.tx(() => {
      db.run("UPDATE users SET status = 'active' WHERE id = ?", u.id);
      if (!u.granted) { db.run('UPDATE users SET granted = 1 WHERE id = ?', u.id); const p = db.get('SELECT * FROM plans WHERE id = ?', u.plan_id); if (p?.start_credits) db.credit(u.id, 'grant', p.start_credits, { reason: `${p.name}開通點數`, actor }); }
    });
  }
  function issue(userId, kind, ms) { const t = token(); db.run('DELETE FROM tokens WHERE user_id = ? AND kind = ?', userId, kind); db.run('INSERT INTO tokens VALUES (?,?,?,?)', sha(t), userId, kind, Date.now() + ms); return t; }
  function redeem(t, kind) { const r = db.get('SELECT * FROM tokens WHERE hash = ? AND kind = ? AND expires > ?', sha(String(t || '')), kind, Date.now()); if (!r) throw bad(400, 'BAD_TOKEN', '連結無效或已過期，請重新申請。'); db.run('DELETE FROM tokens WHERE hash = ?', r.hash); return db.get('SELECT * FROM users WHERE id = ?', r.user_id); }
  const link = (hash) => `${process.env.PUBLIC_URL?.replace(/\/$/, '')}/#${hash}`;
  const mailVerify = (u) => sendMail(u.email, '請驗證你的信箱', [`${u.name} 您好，`, '請點擊下方連結完成註冊，連結 24 小時內有效。'], link(`verify-${issue(u.id, 'verify', DAY)}`));
  const quietly = (p) => p.catch((e) => console.error('[mail]', e.message));
  const pub = (u) => ({ id: u.id, email: u.email, name: u.name, company: u.company, role: u.role, status: u.status, credits: u.credits, frozen: !!u.credits_frozen });
  const page = (url) => Math.max(1, Math.min(10_000, Number(url.searchParams.get('page')) || 1));

  const routes = [];
  /** level：null 不用登入；0 會員；1 以上為後台權限。 */
  const on = (method, path, level, fn) => routes.push({ method, level, fn, re: new RegExp(`^/api${path.replace(/:(\w+)/g, '(?<$1>[\\w-]+)')}$`) });

  // 帳號
  on('POST', '/auth/register', null, async ({ data, ip }) => {
    limit(`reg:${ip}`, 20, 3600_000);
    const mail = email(data.email), name = str(data.name, '聯絡人姓名', 60), company = str(data.company, '公司或廠商名稱', 100), pass = await hashPassword(password(data.password));
    const old = db.get('SELECT * FROM users WHERE email = ?', mail);
    if (!old) {
      const id = randomUUID();
      db.run('INSERT INTO users (id,email,name,company,pass,plan_id,created_at) VALUES (?,?,?,?,?,?,?)', id, mail, name, company, pass, db.get('SELECT id FROM plans ORDER BY is_default DESC').id, Date.now());
      if (mailEnabled()) quietly(mailVerify(db.get('SELECT * FROM users WHERE id = ?', id)));
    } else if (mailEnabled()) quietly(old.status === 'pending' ? mailVerify(old) : sendMail(mail, '你已經有帳號了', ['有人用這個信箱申請註冊，但你已經有帳號。忘記密碼的話，可以從登入頁重設。'], link('login')));
    return { by: mailEnabled() ? 'email' : 'admin' }; // 不透露信箱是否已註冊
  });
  on('POST', '/auth/login', null, async ({ data, ip, res, secure }) => {
    const mail = email(data.email); limit(`login:${ip}:${mail}`, 10, 900_000); limit(`login:${ip}`, 200, 900_000);
    const u = db.get('SELECT * FROM users WHERE email = ?', mail);
    if (!(await checkPassword(String(data.password || ''), u?.pass))) throw bad(401, 'BAD_LOGIN', '電子郵件或密碼不正確。');
    if (u.status === 'pending') throw bad(403, 'PENDING', mailEnabled() ? '信箱還沒驗證，請到信箱點擊驗證連結。' : '帳號正在等待管理員審核，開通後就能登入。');
    if (u.status !== 'active') throw bad(403, 'SUSPENDED', '這個帳號已停用，請聯絡管理員。');
    limit.clear(`login:${ip}:${mail}`);
    const t = token(); db.run('INSERT INTO sessions VALUES (?,?,?)', sha(t), u.id, Date.now() + 14 * DAY); db.run('DELETE FROM sessions WHERE expires < ?', Date.now()); db.run('UPDATE users SET last_login = ? WHERE id = ?', Date.now(), u.id);
    res.setHeader('set-cookie', `sid=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${14 * 86400}${secure ? '; Secure' : ''}`);
    return { user: pub(u) };
  });
  on('POST', '/auth/logout', null, ({ sid, res }) => { if (sid) db.run('DELETE FROM sessions WHERE hash = ?', sha(sid)); res.setHeader('set-cookie', 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'); return {}; });
  on('POST', '/auth/verify', null, ({ data }) => { activate(redeem(data.token, 'verify'), '信箱驗證'); return {}; });
  on('POST', '/auth/resend', null, ({ data, ip }) => { limit(`mail:${ip}`, 10, 3600_000); const u = db.get("SELECT * FROM users WHERE email = ? AND status = 'pending'", email(data.email)); if (u && mailEnabled()) quietly(mailVerify(u)); return {}; });
  on('POST', '/auth/forgot', null, ({ data, ip }) => {
    limit(`mail:${ip}`, 10, 3600_000); const u = db.get("SELECT * FROM users WHERE email = ? AND status = 'active'", email(data.email));
    if (u && mailEnabled()) quietly(sendMail(u.email, '重設密碼', [`${u.name} 您好，`, '請點擊下方連結重設密碼，連結 1 小時內有效。如果不是你申請的，可以忽略這封信。'], link(`reset-${issue(u.id, 'reset', 3600_000)}`)));
    return { by: mailEnabled() ? 'email' : 'admin' };
  });
  on('POST', '/auth/reset', null, async ({ data }) => { const pass = await hashPassword(password(data.password)), u = redeem(data.token, 'reset'); db.run('UPDATE users SET pass = ? WHERE id = ?', pass, u.id); db.run('DELETE FROM sessions WHERE user_id = ?', u.id); return {}; });
  on('POST', '/auth/password', 0, async ({ user, data, sid }) => {
    limit(`pw:${user.id}`, 10, 900_000);
    if (!(await checkPassword(String(data.current || ''), user.pass))) throw bad(422, 'INVALID', '目前的密碼不正確。');
    db.run('UPDATE users SET pass = ? WHERE id = ?', await hashPassword(password(data.password)), user.id); db.run('DELETE FROM sessions WHERE user_id = ? AND hash <> ?', user.id, sha(sid)); return {};
  });
  on('GET', '/me', 0, ({ user }) => ({ user: pub(user), limits: jobs.limits(user), ai: { ready: aiInfo().ready }, announcements: db.all('SELECT id, title, body, created_at FROM announcements WHERE active = 1 ORDER BY created_at DESC LIMIT 5') }));
  on('GET', '/credits', 0, ({ user }) => ({ items: db.all('SELECT id, op, amount, balance, reason, created_at FROM credit_ops WHERE user_id = ? ORDER BY id DESC LIMIT 100', user.id) }));

  // 檔案
  on('POST', '/files', 0, async ({ req, user }) => {
    const b = await body(req, 10 * 1024 * 1024), mime = sniff(b);
    if (!mime) throw bad(415, 'BAD_TYPE', '只接受 JPG、PNG、WebP 圖片或 PDF。');
    if (db.get('SELECT coalesce(sum(size),0) n FROM files WHERE user_id = ?', user.id).n + b.length > 500 * 1024 * 1024) throw bad(413, 'QUOTA', '檔案空間已滿，請先刪除舊作品。');
    let name = '附件'; try { name = decodeURIComponent(req.headers['x-file-name'] || name).slice(0, 120); } catch {}
    return { id: jobs.saveFile(user.id, mime, name, b), name, mime };
  });
  on('GET', '/files/:id', 0, ({ user, params, res }) => {
    const f = jobs.loadFile(user.id, params.id); if (!f) throw bad(404, 'NOT_FOUND', '找不到檔案。');
    res.writeHead(200, { ...SECURITY, 'content-type': f.mime, 'cache-control': 'private, max-age=86400', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" }); res.end(f.data);
  });

  // 作品
  on('GET', '/jobs', 0, ({ user, url }) => jobs.list(user, { q: (url.searchParams.get('q') || '').slice(0, 100), slug: url.searchParams.get('slug') || '', starred: url.searchParams.get('starred') === '1', page: page(url) }));
  on('POST', '/jobs', 0, ({ user, data }) => jobs.create(user, { slug: data.slug, payload: data.payload, contextJob: typeof data.contextJob === 'string' ? data.contextJob : null }));
  on('GET', '/jobs/:id', 0, ({ user, params }) => jobs.thread(user, params.id));
  on('PATCH', '/jobs/:id', 0, ({ user, params, data }) => { jobs.edit(user, params.id, data); return {}; });
  on('DELETE', '/jobs/:id', 0, ({ user, params }) => { jobs.remove(user, params.id); return {}; });
  on('POST', '/jobs/:id/follow-ups', 0, ({ user, params, data }) => jobs.create(user, { parent: params.id, instruction: data.instruction }));
  on('POST', '/jobs/:id/images', 0, ({ user, params }) => { limit(`img:${user.id}`, 20, 3600_000); jobs.retryImages(user, params.id); return {}; });

  // 產品檔案
  const product = (d) => { const o = {}; for (const x of PRODUCT_FIELDS) if (typeof d[x.id] === 'string' && d[x.id].trim()) o[x.id] = d[x.id].trim().slice(0, 4000); str(o.name, '產品名稱'); return JSON.stringify(o); };
  on('GET', '/products', 0, ({ user }) => ({ items: db.all('SELECT * FROM products WHERE user_id = ? ORDER BY updated_at DESC', user.id).map((p) => ({ id: p.id, ...JSON.parse(p.data) })) }));
  on('POST', '/products', 0, ({ user, data }) => { if (db.get('SELECT count(*) n FROM products WHERE user_id = ?', user.id).n >= 200) throw bad(422, 'FULL', '產品檔案最多 200 筆。'); const id = randomUUID(); db.run('INSERT INTO products VALUES (?,?,?,?)', id, user.id, product(data), Date.now()); return { id }; });
  on('PUT', '/products/:id', 0, ({ user, params, data }) => { if (!db.run('UPDATE products SET data = ?, updated_at = ? WHERE id = ? AND user_id = ?', product(data), Date.now(), params.id, user.id).changes) throw bad(404, 'NOT_FOUND', '找不到產品檔案。'); return {}; });
  on('DELETE', '/products/:id', 0, ({ user, params }) => { db.run('DELETE FROM products WHERE id = ? AND user_id = ?', params.id, user.id); return {}; });

  // 後台
  const member = (id) => db.get('SELECT * FROM users WHERE id = ?', id) || (() => { throw bad(404, 'NOT_FOUND', '找不到這位會員。'); })();
  const guard = (actor, target) => { if (RANK[target.role] >= RANK.viewer && actor.role !== 'owner') throw bad(403, 'FORBIDDEN', '只有系統管理者能調整後台人員。'); };
  on('GET', '/admin/overview', 1, () => {
    const since = Date.now() - 30 * DAY, one = (s, ...p) => db.get(s, ...p).n;
    return {
      members: one("SELECT count(*) n FROM users WHERE role = 'member'"), pending: one("SELECT count(*) n FROM users WHERE status = 'pending'"), active30: one('SELECT count(DISTINCT user_id) n FROM jobs WHERE created_at > ?', since),
      jobs30: one('SELECT count(*) n FROM jobs WHERE created_at > ?', since), failed30: one("SELECT count(*) n FROM jobs WHERE created_at > ? AND status = 'failed'", since), credits30: one('SELECT coalesce(sum(charged),0) n FROM jobs WHERE created_at > ?', since),
      tokensIn: one('SELECT coalesce(sum(tokens_in),0) n FROM jobs WHERE created_at > ?', since), tokensOut: one('SELECT coalesce(sum(tokens_out),0) n FROM jobs WHERE created_at > ?', since),
      byTask: db.all('SELECT slug, count(*) n FROM jobs WHERE created_at > ? GROUP BY slug ORDER BY n DESC', since).filter((x) => taskBySlug(x.slug)),
      byDay: db.all("SELECT strftime('%Y-%m-%d', created_at/1000 + 28800, 'unixepoch') day, count(*) n FROM jobs WHERE created_at > ? GROUP BY day ORDER BY day", since), ai: aiInfo(), mail: mailEnabled(),
    };
  });
  on('GET', '/admin/members', 1, ({ url }) => {
    const q = (url.searchParams.get('q') || '').slice(0, 100), like = `%${q.replace(/[\\%_]/g, '\\$&')}%`, st = url.searchParams.get('status') || '', staff = url.searchParams.get('staff') === '1';
    const cond = `role ${staff ? '<>' : '='} 'member' AND (? = '' OR status = ?) AND (email LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR company LIKE ? ESCAPE '\\')`, a = [st, st, like, like, like];
    return { total: db.get(`SELECT count(*) n FROM users WHERE ${cond}`, ...a).n, size: 20, items: db.all(`SELECT *, (SELECT count(*) FROM jobs WHERE user_id = users.id) jobs FROM users WHERE ${cond} ORDER BY status = 'pending' DESC, created_at DESC LIMIT 20 OFFSET ?`, ...a, (page(url) - 1) * 20).map((u) => ({ ...pub(u), plan_id: u.plan_id, jobs: u.jobs, created_at: u.created_at, last_login: u.last_login })) };
  });
  on('PATCH', '/admin/members/:id', 2, ({ user, params, data }) => {
    const m = member(params.id); guard(user, m);
    if (m.id === user.id && (data.role || data.status)) throw bad(422, 'SELF', '不能調整自己的權限或狀態。');
    if (data.plan_id) { if (!db.get('SELECT 1 FROM plans WHERE id = ?', data.plan_id)) throw bad(422, 'INVALID', '沒有這個方案。'); db.run('UPDATE users SET plan_id = ? WHERE id = ?', data.plan_id, m.id); }
    if (data.status === 'active') activate(member(m.id), user.name);
    else if (data.status === 'suspended') { db.run("UPDATE users SET status = 'suspended' WHERE id = ?", m.id); db.run('DELETE FROM sessions WHERE user_id = ?', m.id); }
    if (data.role) { if (user.role !== 'owner') throw bad(403, 'FORBIDDEN', '只有系統管理者能調整權限。'); if (!(data.role in RANK)) throw bad(422, 'INVALID', '沒有這個角色。'); db.run('UPDATE users SET role = ? WHERE id = ?', data.role, m.id); }
    return {};
  });
  on('POST', '/admin/members/:id/credits', 2, ({ user, params, data }) => {
    const m = member(params.id), reason = str(data.reason, '原因', 200); guard(user, m);
    if (data.op === 'freeze' || data.op === 'unfreeze') db.tx(() => { db.run('UPDATE users SET credits_frozen = ? WHERE id = ?', data.op === 'freeze' ? 1 : 0, m.id); db.credit(m.id, data.op, 0, { reason, actor: user.name }); });
    else if (data.op === 'grant' || data.op === 'deduct') { const n = int(data.amount, '點數', 1, 100_000); db.tx(() => db.credit(m.id, data.op, data.op === 'grant' ? n : -n, { reason, actor: user.name })); }
    else throw bad(422, 'INVALID', '沒有這個操作。');
    return { credits: member(m.id).credits };
  });
  on('POST', '/admin/members/:id/reset-link', 2, ({ user, params }) => { const m = member(params.id); guard(user, m); return { hash: `reset-${issue(m.id, 'reset', DAY)}` }; });
  on('GET', '/admin/credits', 1, ({ url }) => ({ total: db.get('SELECT count(*) n FROM credit_ops').n, size: 50, items: db.all('SELECT c.*, u.name, u.company FROM credit_ops c JOIN users u ON u.id = c.user_id ORDER BY c.id DESC LIMIT 50 OFFSET ?', (page(url) - 1) * 50) }));
  on('GET', '/admin/plans', 1, () => ({ items: db.all('SELECT *, (SELECT count(*) FROM users WHERE plan_id = plans.id) members FROM plans ORDER BY start_credits') }));
  const plan = (d) => [str(d.name, '方案名稱', 40), int(d.start_credits, '開通點數'), d.daily_jobs == null ? null : int(d.daily_jobs, '每日次數', 1), d.followups == null ? null : int(d.followups, '修改次數')];
  const setDefault = (id) => { db.run('UPDATE plans SET is_default = (id = ?)', id); };
  on('POST', '/admin/plans', 3, ({ data }) => { const id = randomUUID(); db.run('INSERT INTO plans (name,start_credits,daily_jobs,followups,id) VALUES (?,?,?,?,?)', ...plan(data), id); if (data.is_default) setDefault(id); return { id }; });
  on('PUT', '/admin/plans/:id', 3, ({ params, data }) => { if (!db.run('UPDATE plans SET name=?, start_credits=?, daily_jobs=?, followups=? WHERE id=?', ...plan(data), params.id).changes) throw bad(404, 'NOT_FOUND', '找不到方案。'); if (data.is_default) setDefault(params.id); return {}; });
  on('DELETE', '/admin/plans/:id', 3, ({ params }) => { const p = db.get('SELECT * FROM plans WHERE id = ?', params.id); if (p?.is_default) throw bad(409, 'IN_USE', '預設方案不能刪除，請先改設其他方案為預設。'); if (db.get('SELECT 1 FROM users WHERE plan_id = ?', params.id)) throw bad(409, 'IN_USE', '還有會員使用這個方案，請先移到其他方案。'); db.run('DELETE FROM plans WHERE id = ?', params.id); return {}; });
  on('GET', '/admin/announcements', 1, () => ({ items: db.all('SELECT * FROM announcements ORDER BY created_at DESC') }));
  const news = (d) => [str(d.title, '標題', 100), str(d.body, '內容', 2000), d.active === false ? 0 : 1];
  on('POST', '/admin/announcements', 2, ({ data }) => { const id = randomUUID(); db.run('INSERT INTO announcements (title,body,active,id,created_at) VALUES (?,?,?,?,?)', ...news(data), id, Date.now()); return { id }; });
  on('PUT', '/admin/announcements/:id', 2, ({ params, data }) => { db.run('UPDATE announcements SET title=?, body=?, active=? WHERE id=?', ...news(data), params.id); return {}; });
  on('DELETE', '/admin/announcements/:id', 2, ({ params }) => { db.run('DELETE FROM announcements WHERE id = ?', params.id); return {}; });

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x'), proxied = process.env.TRUST_PROXY === '1';
    const secure = proxied && req.headers['x-forwarded-proto'] === 'https', ip = (proxied && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
    if (url.pathname === '/healthz') return json(res, 200, { ok: true });
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url);
    const matches = routes.map((r) => ({ r, m: url.pathname.match(r.re) })).filter((x) => x.m), hit = matches.find((x) => x.r.method === req.method);
    if (!hit) throw bad(matches.length ? 405 : 404, 'NOT_FOUND', '沒有這個功能。');
    // 只接受同一網站送出的寫入請求
    if (req.method !== 'GET' && req.headers.origin && new URL(req.headers.origin).host !== (proxied && req.headers['x-forwarded-host'] || req.headers.host)) throw bad(403, 'BAD_ORIGIN', '來源不正確。');
    const sid = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '')?.[1]; let user = null;
    if (hit.r.level !== null) {
      user = sid && db.get("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires > ? AND u.status = 'active'", sha(sid), Date.now());
      if (!user) throw bad(401, 'LOGIN', '請先登入。');
      if (RANK[user.role] < hit.r.level) throw bad(403, 'FORBIDDEN', '你沒有權限使用這個功能。');
    }
    let data = {};
    if (req.method !== 'GET' && !url.pathname.endsWith('/files')) { const b = await body(req, 512 * 1024); if (b.length) { try { data = JSON.parse(b); } catch { throw bad(400, 'BAD_JSON', '資料格式不正確。'); } if (!data || typeof data !== 'object' || Array.isArray(data)) throw bad(400, 'BAD_JSON', '資料格式不正確。'); } }
    const out = await hit.r.fn({ req, res, url, user, data, sid, ip, secure, params: hit.m.groups || {} });
    if (!res.headersSent) json(res, 200, out);
  }
  const json = (res, status, data) => { res.writeHead(status, { ...SECURITY, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
  async function serveStatic(req, res, url) {
    if (!['GET', 'HEAD'].includes(req.method)) throw bad(405, 'METHOD', '不支援的操作。');
    let p; try { p = normalize(join(PUBLIC, decodeURIComponent(url.pathname))); } catch { throw bad(400, 'BAD_PATH', '網址不正確。'); }
    if (p !== PUBLIC && !p.startsWith(PUBLIC + sep)) throw bad(404, 'NOT_FOUND', '找不到頁面。');
    if (url.pathname.endsWith('/')) p = join(p, 'index.html');
    if (!TYPES[extname(p)] || !existsSync(p)) throw bad(404, 'NOT_FOUND', '找不到頁面。');
    const b = await readFile(p); res.writeHead(200, { ...SECURITY, 'content-type': TYPES[extname(p)], 'cache-control': 'no-cache' }); res.end(req.method === 'HEAD' ? undefined : b);
  }
  const server = http.createServer((req, res) => handle(req, res).catch((e) => {
    if (!e.status) console.error('[server]', e);
    if (res.headersSent) return res.destroy();
    json(res, e.status || 500, { error: { code: e.code || 'SERVER', message: e.status ? e.message : '伺服器發生錯誤，請稍後再試。', fields: e.extra } });
  }));
  return { server, db, jobs };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { server, db } = await createApp(), port = Number(process.env.PORT) || 8080, a = aiInfo();
  server.listen(port, () => console.log(`東部 AI 共創平台已啟動：http://localhost:${port}\nAI：${a.ready ? a.model : '尚未設定 ANTHROPIC_API_KEY'}；圖片：${a.images}；寄信：${mailEnabled() ? '已啟用' : '未啟用，新帳號由管理員審核'}`));
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { server.close(); server.closeAllConnections(); db.close(); process.exit(0); });
}
