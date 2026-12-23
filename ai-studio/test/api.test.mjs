import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMock } from './mock.mjs';

for (const k of ['RESEND_API_KEY', 'MAIL_FROM', 'IMAGE_API_KEY', 'CLAUDE_MODEL', 'ANTHROPIC_AUTH_TOKEN', 'TRUST_PROXY']) delete process.env[k];
Object.assign(process.env, { ANTHROPIC_API_KEY: 'test-key', ADMIN_EMAIL: 'boss@example.com', ADMIN_PASSWORD: 'boss-password' });
const dir = mkdtempSync(join(tmpdir(), 'studio-')); let app, base, mock;
before(async () => {
  mock = await startMock(); process.env.ANTHROPIC_BASE_URL = mock.url;
  app = await (await import('../server.mjs')).createApp({ dataDir: dir });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => { app.server.close(); app.server.closeAllConnections(); app.db.close(); mock.close(); rmSync(dir, { recursive: true }); });

const agent = () => { let cookie = ''; return async (method, path, data, headers = {}) => {
  const raw = data instanceof Uint8Array, r = await fetch(base + '/api' + path, { method, headers: { cookie, ...(data && !raw && { 'content-type': 'application/json' }), ...headers }, body: data && (raw ? data : JSON.stringify(data)) });
  const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, headers: r.headers, ...(typeof j === 'object' ? j : { text: j }) };
}; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const design = (extra = {}) => ({ slug: 'craft-2-product-design', payload: { product_name: '石材手機座', material_notes: '大理石', ...extra } });
async function done(a, id) { for (let i = 0; i < 200; i++) { const t = await a('GET', `/jobs/${id}`), v = t.versions.find((x) => x.id === id); if (!['pending', 'processing'].includes(v.status)) return { t, v }; await new Promise((r) => setTimeout(r, 25)); } throw new Error('任務沒有結束'); }
async function newMember(mail) {
  const boss = agent(), a = agent(); await boss('POST', '/auth/login', { email: 'boss@example.com', password: 'boss-password' });
  await a('POST', '/auth/register', { email: mail, name: '小石', company: '山海石藝', password: 'password1' });
  const id = (await boss('GET', `/admin/members?q=${mail}`)).items[0].id; await boss('PATCH', `/admin/members/${id}`, { status: 'active' });
  await a('POST', '/auth/login', { email: mail, password: 'password1' }); return { a, boss, id };
}

test('註冊後要審核才能登入，開通時發點數一次', async () => {
  const a = agent(), boss = agent();
  assert.equal((await a('POST', '/auth/register', { email: 'A@x.tw', name: '甲', company: '乙', password: 'password1' })).by, 'admin');
  assert.equal((await a('POST', '/auth/login', { email: 'a@x.tw', password: 'password1' })).error.code, 'PENDING');
  assert.equal((await a('POST', '/auth/login', { email: 'a@x.tw', password: 'wrong-password' })).status, 401);
  await boss('POST', '/auth/login', { email: 'boss@example.com', password: 'boss-password' });
  const id = (await boss('GET', '/admin/members?status=pending')).items[0].id;
  for (let i = 0; i < 2; i++) assert.equal((await boss('PATCH', `/admin/members/${id}`, { status: 'active' })).status, 200);
  await a('POST', '/auth/login', { email: 'a@x.tw', password: 'password1' });
  assert.equal((await a('GET', '/me')).user.credits, 100);
});
test('完整流程：產生、扣點、追問、編輯、刪除', async () => {
  const { a } = await newMember('flow@x.tw');
  const up = await a('POST', '/files', PNG, { 'x-file-name': encodeURIComponent('草圖.png') }); assert.equal(up.mime, 'image/png');
  const { id } = await a('POST', '/jobs', design({ sketch_upload: [up.id] })), { v } = await done(a, id);
  assert.equal(v.status, 'succeeded'); assert.deepEqual(v.assets.map((x) => x.type), ['doc', 'doc', 'csv', 'image']);
  assert.equal((await a('GET', '/me')).user.credits, 80);
  const req = mock.seen.find((s) => s.body.system && s.body.messages[0].content[0].type === 'image').body;
  assert.equal(req.model, 'claude-opus-5-6'); assert.equal(req.fallbacks, 'default'); assert.ok(req.messages[0].content[1].text.includes('石材手機座'));
  const svg = await fetch(`${base}/api/files/${v.assets[3].file}`); assert.equal(svg.status, 401, '圖片需要登入');
  const f = await a('GET', `/files/${v.assets[3].file}`); assert.match(f.headers.get('content-security-policy'), /sandbox/); assert.match(f.text, /^<svg/);

  await a('PATCH', `/jobs/${id}`, { asset: { title: '製作規格', body: '我改過的規格' }, starred: true });
  const fu = await a('POST', `/jobs/${id}/follow-ups`, { instruction: '更簡潔' }), two = await done(a, fu.id);
  assert.equal(two.t.versions.length, 2); assert.equal(two.t.root.starred, true);
  assert.deepEqual(two.v.assets.map((x) => x.changed), [true, false, false, false]); assert.equal(two.v.assets[1].body, '我改過的規格'); assert.equal(two.v.assets[3].file, v.assets[3].file);
  assert.ok(mock.seen.at(-1).body.messages[1].content.includes('我改過的規格'), '追問時 AI 看到的是編輯後的內容');
  assert.equal((await a('GET', '/me')).user.credits, 72);

  const next = await a('POST', '/jobs', { slug: 'craft-3-marketing-copy', payload: { product_name: '石材手機座', product_description: 'x', purpose: ['官網介紹'] }, contextJob: id }); await done(a, next.id);
  assert.ok(mock.seen.some((s) => JSON.stringify(s.body).includes('previous_work') && JSON.stringify(s.body).includes('改成更簡潔的版本')), '接續任務帶入最新版成果');
  assert.equal((await a('GET', '/jobs?q=手機座')).total, 2);
  assert.equal((await a('DELETE', `/jobs/${id}`)).status, 200); assert.equal((await a('GET', `/files/${v.assets[3].file}`)).status, 404);
});
test('AI 失敗會退回點數；圖片失敗可免費重畫', async () => {
  const { a } = await newMember('fail@x.tw');
  mock.ctl.failText = true; const x = await a('POST', '/jobs', design()), r = await done(a, x.id); mock.ctl.failText = false;
  assert.equal(r.v.status, 'failed'); assert.ok(!r.v.error.includes('mock')); assert.equal((await a('GET', '/me')).user.credits, 100);
  mock.ctl.failImage = true; const y = await a('POST', '/jobs', design()), p = await done(a, y.id); mock.ctl.failImage = false;
  assert.equal(p.v.status, 'partially_failed'); assert.ok(p.v.assets[3].error);
  await a('POST', `/jobs/${y.id}/images`); const z = await done(a, y.id); assert.equal(z.v.status, 'succeeded'); assert.ok(z.v.assets[3].file); assert.equal((await a('GET', '/me')).user.credits, 80);
});
test('拒答與截斷都視為失敗並退點', async () => {
  const { a } = await newMember('stop@x.tw');
  for (const s of ['refusal', 'max_tokens']) { mock.ctl.stop = s; const x = await a('POST', '/jobs', design()), r = await done(a, x.id); assert.equal(r.v.status, 'failed', s); }
  mock.ctl.stop = 'end_turn'; assert.equal((await a('GET', '/me')).user.credits, 100);
});
test('點數不足、凍結、每日上限都會擋', async () => {
  const { a, boss, id } = await newMember('limit@x.tw');
  await boss('POST', `/admin/members/${id}/credits`, { op: 'deduct', amount: 95, reason: '測試' });
  assert.equal((await a('POST', '/jobs', design())).error.code, 'NO_CREDITS'); assert.equal((await a('GET', '/jobs')).total, 0);
  assert.equal((await boss('POST', `/admin/members/${id}/credits`, { op: 'deduct', amount: 95, reason: '測試' })).status, 402);
  await boss('POST', `/admin/members/${id}/credits`, { op: 'grant', amount: 1000, reason: '測試' }); await boss('POST', `/admin/members/${id}/credits`, { op: 'freeze', reason: '測試' });
  assert.equal((await a('POST', '/jobs', design())).error.code, 'FROZEN'); await boss('POST', `/admin/members/${id}/credits`, { op: 'unfreeze', reason: '測試' });
  const p = await boss('POST', '/admin/plans', { name: '一次', start_credits: 0, daily_jobs: 1, followups: 0 }); await boss('PATCH', `/admin/members/${id}`, { plan_id: p.id });
  const j = await a('POST', '/jobs', design()); await done(a, j.id);
  assert.equal((await a('POST', '/jobs', design())).error.code, 'DAILY_LIMIT'); assert.equal((await a('POST', `/jobs/${j.id}/follow-ups`, { instruction: 'x' })).error.code, 'FOLLOWUP_LIMIT');
});
test('會員之間看不到彼此的作品與檔案，會員進不了後台', async () => {
  const { a } = await newMember('one@x.tw'), { a: b } = await newMember('two@x.tw');
  const f = await a('POST', '/files', PNG), j = await a('POST', '/jobs', design()); await done(a, j.id); const pr = await a('POST', '/products', { name: '秘密' });
  for (const [m, p, d] of [['GET', `/jobs/${j.id}`], ['DELETE', `/jobs/${j.id}`], ['PATCH', `/jobs/${j.id}`, { starred: true }], ['POST', `/jobs/${j.id}/follow-ups`, { instruction: 'x' }], ['POST', `/jobs/${j.id}/images`], ['GET', `/files/${f.id}`], ['PUT', `/products/${pr.id}`, { name: 'x' }]]) assert.equal((await b(m, p, d)).status, 404, `${m} ${p}`);
  assert.equal((await b('POST', '/jobs', design({ sketch_upload: [f.id] }))).status, 422); assert.equal((await b('POST', '/jobs', { ...design(), contextJob: j.id })).status, 404);
  for (const p of ['overview', 'members', 'plans', 'credits', 'announcements']) assert.equal((await b('GET', `/admin/${p}`)).status, 403);
  assert.equal((await agent()('GET', '/admin/members')).status, 401);
});
test('後台分權：營運人員不能動方案與管理員，停用立刻登出', async () => {
  const { a: op, boss, id } = await newMember('op@x.tw'), { a, id: mid } = await newMember('m@x.tw');
  await boss('PATCH', `/admin/members/${id}`, { role: 'operator' });
  assert.equal((await op('GET', '/admin/members')).status, 200); assert.equal((await op('POST', '/admin/plans', { name: 'x', start_credits: 1 })).status, 403);
  assert.equal((await op('PATCH', `/admin/members/${mid}`, { role: 'owner' })).status, 403);
  const boss_id = (await boss('GET', '/me')).user.id; assert.equal((await op('POST', `/admin/members/${boss_id}/reset-link`)).status, 403); assert.equal((await op('PATCH', `/admin/members/${boss_id}`, { status: 'suspended' })).status, 403);
  await op('PATCH', `/admin/members/${mid}`, { status: 'suspended' }); assert.equal((await a('GET', '/me')).status, 401);
});
test('重設密碼連結只能用一次，並登出舊裝置', async () => {
  const { a, boss, id } = await newMember('pw@x.tw'), { hash } = await boss('POST', `/admin/members/${id}/reset-link`), token = hash.replace('reset-', '');
  assert.equal((await agent()('POST', '/auth/reset', { token, password: 'new-password' })).status, 200); assert.equal((await agent()('POST', '/auth/reset', { token, password: 'new-password' })).status, 400);
  assert.equal((await a('GET', '/me')).status, 401); assert.equal((await a('POST', '/auth/login', { email: 'pw@x.tw', password: 'new-password' })).status, 200);
});
test('擋掉跨站請求、假圖片、路徑穿越與密碼猜測', async () => {
  const { a } = await newMember('sec@x.tw');
  assert.equal((await a('POST', '/products', { name: 'x' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await a('POST', '/files', Buffer.from('<svg onload=alert(1)>aaaaaaa'))).status, 415);
  for (const p of ['/../server.mjs', '/%2e%2e/server.mjs', '/..%2fpackage.json', '/js/../../lib/db.mjs']) assert.equal((await fetch(base + p)).status, 404, p);
  const g = agent(); let last; for (let i = 0; i < 11; i++) last = await g('POST', '/auth/login', { email: 'sec@x.tw', password: 'nope-nope' }); assert.equal(last.status, 429);
});
