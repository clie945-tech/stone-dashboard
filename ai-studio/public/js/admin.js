// 管理後台
import { INDUSTRIES, taskBySlug } from './catalog.js';
import { esc } from './text.js';
import { OPS, act, confirmBox, date, dialog, go, pager, toast } from './app.js';

const TABS = { overview: '總覽', members: '會員', credits: '點數紀錄', plans: '方案', news: '公告', staff: '後台人員' };
const ROLE = { member: '一般會員', viewer: '檢視人員', operator: '營運人員', owner: '系統管理者' }, ST = { pending: '待審核', active: '使用中', suspended: '已停用' };
const num = (n) => Number(n).toLocaleString();

export async function adminPage({ api, me, tab, shell, alive }) {
  const rank = { viewer: 1, operator: 2, owner: 3 }[me.user.role], can = (n) => rank >= n, get = (p) => api.admin('GET', p), f = { q: '', status: '', page: 1 };
  const $ = (s) => document.querySelector(s), frame = (html) => shell('admin', `<div class="wrap"><div class="head"><h1>管理後台</h1></div><nav class="subnav" aria-label="後台選單">${Object.entries(TABS).map(([k, v]) => `<a href="#admin-${k}"${k === tab ? ' aria-current="page"' : ''}>${v}</a>`).join('')}</nav><div id="adm">${html}</div></div>`);
  const reload = () => go(`admin-${tab}`), opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`;
  const foot = (yes) => `<footer><button type="button" class="ghost" data-close>取消</button><button type="submit" class="primary">${yes}</button></footer>`;

  if (tab === 'overview') {
    const o = await get('overview'); if (!alive()) return; const top = Math.max(1, ...o.byTask.map((x) => x.n)), days = [...Array(30)].map((_, i) => new Date(Date.now() + 8 * 36e5 - (29 - i) * 864e5).toISOString().slice(0, 10)), by = Object.fromEntries(o.byDay.map((x) => [x.day, x.n])), hi = Math.max(1, ...o.byDay.map((x) => x.n));
    frame(`${o.pending ? `<p class="note">有 ${o.pending} 位新會員等待審核。<a href="#admin-members">前往審核</a></p>` : ''}
      <div class="stats"><div><b>${num(o.members)}</b>會員總數</div><div><b>${num(o.active30)}</b>近 30 天使用人數</div><div><b>${num(o.jobs30)}</b>近 30 天任務數</div><div><b>${num(o.credits30)}</b>近 30 天使用點數</div></div>
      <div class="duo"><section><h2>近 30 天每日任務數</h2><div class="bars" role="img" aria-label="近 30 天每日任務數，最高一天 ${hi} 件">${days.map((d) => `<span data-tip="${+d.slice(5, 7)}/${+d.slice(8)}：${by[d] || 0} 件"><i style="height:${((by[d] || 0) / hi) * 100}%"></i></span>`).join('')}</div><div class="axis"><span>${days[0].slice(5).replace('-', '/')}</span><span>最高一天 ${hi} 件</span><span>今天</span></div></section>
      <section><h2>最常用的任務</h2>${o.byTask.length ? `<ul class="hbars">${o.byTask.map((x) => { const t = taskBySlug(x.slug); return `<li><span>${INDUSTRIES[t.industry].short} ${t.title}</span><i><b style="width:${(x.n / top) * 100}%"></b></i><em>${x.n}</em></li>`; }).join('')}</ul>` : '<p>還沒有任務紀錄。</p>'}</section></div>
      <h2>系統狀態</h2><dl class="sys"><dt>AI 服務</dt><dd>${o.ai.ready ? `已設定，模型 ${esc(o.ai.model)}` : '<em class="st failed">尚未設定 ANTHROPIC_API_KEY</em>'}</dd><dt>概念圖</dt><dd>${esc(o.ai.images)}</dd><dt>寄信</dt><dd>${o.mail ? '已啟用，新會員用信箱驗證' : '未啟用，新會員由管理員審核'}</dd><dt>近 30 天用量</dt><dd>輸入 ${num(o.tokensIn)}、輸出 ${num(o.tokensOut)} tokens</dd><dt>近 30 天失敗</dt><dd>${num(o.failed30)} 件（已自動退點）</dd></dl>`);
    return;
  }
  if (tab === 'members' || tab === 'staff') {
    const plans = (await get('plans')).items; let list = []; const staff = tab === 'staff';
    const draw = async () => {
      const r = await get(`members?${api.qs({ ...f, staff })}`); if (!alive()) return; list = r.items;
      $('#rows').innerHTML = r.items.length ? `<div class="scroll"><table><thead><tr><th>會員</th><th>${staff ? '角色' : '狀態'}</th><th>方案</th><th class="n">點數</th><th class="n">作品</th><th>最近登入</th><th></th></tr></thead><tbody>${r.items.map((u) => `<tr><td><b>${esc(u.name)}</b><small>${esc(u.company)}<br>${esc(u.email)}</small></td><td>${staff ? ROLE[u.role] : `<em class="st ${u.status}">${ST[u.status]}</em>`}</td><td>${esc(plans.find((p) => p.id === u.plan_id)?.name || '')}</td><td class="n">${num(u.credits)}${u.frozen ? '<small>凍結中</small>' : ''}</td><td class="n">${u.jobs}</td><td>${u.last_login ? date(u.last_login) : '從未'}</td><td class="n">${can(2) && (!staff || can(3)) ? `${u.status === 'pending' ? `<button class="primary" data-ok="${u.id}">開通</button> ` : ''}<button data-m="${u.id}">管理</button>` : ''}</td></tr>`).join('')}</tbody></table></div>${pager(f.page, Math.ceil(r.total / r.size))}` : '<div class="empty"><p>沒有符合條件的會員。</p></div>';
    };
    frame(`${staff ? '<p>檢視人員只能看；營運人員可以管理會員、點數和公告；系統管理者另外能管理方案和後台人員。要新增後台人員，請先到「會員」找到對方，再調整角色。</p>' : ''}<div class="filters"><label class="sr" for="q">搜尋</label><input id="q" type="search" placeholder="搜尋姓名、公司或信箱">${staff ? '' : `<label class="sr" for="st">狀態</label><select id="st">${opt('', '所有狀態')}${Object.entries(ST).map(([k, v]) => opt(k, v)).join('')}</select>`}</div><div id="rows"></div>`); await draw();
    const manage = (u) => { const self = u.id === me.user.id, d = dialog(`<h2>${esc(u.name)}</h2><p>${esc(u.company)}，${esc(u.email)}</p>
      <label for="plan">方案</label><select id="plan" name="plan_id">${plans.map((p) => opt(p.id, p.name, u.plan_id)).join('')}</select>
      ${can(3) && !self ? `<label for="role">角色</label><select id="role" name="role">${Object.entries(ROLE).map(([k, v]) => opt(k, v, u.role)).join('')}</select>` : ''}
      ${self ? '' : `<label for="status">狀態</label><select id="status" name="status">${u.status === 'pending' ? opt('', '待審核', '') : ''}${opt('active', '使用中', u.status)}${opt('suspended', '停用', u.status)}</select>`}
      <div class="two"><button type="button" data-cr>調整點數</button><button type="button" data-rs>產生重設密碼連結</button></div><p id="rl"></p>${foot('儲存')}`,
      async (x) => { const v = Object.fromEntries([...x].filter(([k, y]) => y && y !== (k === 'plan_id' ? u.plan_id : u[k]))); if (Object.keys(v).length) await api.admin('PATCH', `members/${u.id}`, v); toast('已更新'); draw(); });
      d.querySelector('[data-rs]').onclick = (e) => act(e.target, async () => { const r = await api.admin('POST', `members/${u.id}/reset-link`), url = `${location.origin}${location.pathname}#${r.hash}`; d.querySelector('#rl').innerHTML = `<small>把這個連結交給會員，24 小時內有效，只能用一次：</small><input readonly aria-label="重設密碼連結" value="${esc(url)}">`; d.querySelector('#rl input').select(); });
      d.querySelector('[data-cr]').onclick = () => { d.close(); dialog(`<h2>調整 ${esc(u.name)} 的點數</h2><p>目前 ${num(u.credits)} 點${u.frozen ? '，凍結中' : ''}</p><label for="op">操作</label><select id="op" name="op">${opt('grant', '增加')}${opt('deduct', '扣除')}${u.frozen ? opt('unfreeze', '解凍') : opt('freeze', '凍結（暫停使用）')}</select><label for="amount">點數</label><input id="amount" name="amount" type="number" min="1" value="100"><label for="reason">原因</label><input id="reason" name="reason" required placeholder="會顯示在會員的點數紀錄">${foot('確認')}`, async (x) => { await api.admin('POST', `members/${u.id}/credits`, { op: x.get('op'), amount: Number(x.get('amount')), reason: x.get('reason') }); toast('點數已更新'); draw(); }); };
    };
    let w; return {
      input: (e) => { if (e.target.id === 'q') { clearTimeout(w); w = setTimeout(() => { f.q = e.target.value.trim(); f.page = 1; act(null, draw); }, 250); } }, change: (e) => { if (e.target.id === 'st') { f.status = e.target.value; f.page = 1; act(null, draw); } },
      click: (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.ok) act(b, async () => { await api.admin('PATCH', `members/${b.dataset.ok}`, { status: 'active' }); toast('已開通並發放點數'); await draw(); }); else if (b.dataset.m) manage(list.find((u) => u.id === b.dataset.m)); else if (b.dataset.page) { f.page = +b.dataset.page; act(b, draw); } },
    };
  }
  if (tab === 'credits') {
    const draw = async () => { const r = await get(`credits?page=${f.page}`); if (!alive()) return; $('#rows').innerHTML = `<div class="scroll"><table><thead><tr><th>時間</th><th>會員</th><th>項目</th><th>說明</th><th>操作人</th><th class="n">點數</th><th class="n">餘額</th></tr></thead><tbody>${r.items.map((x) => `<tr><td>${date(x.created_at)}</td><td><b>${esc(x.name)}</b><small>${esc(x.company)}</small></td><td>${OPS[x.op]}</td><td>${esc(x.reason)}</td><td>${esc(x.actor)}</td><td class="n">${x.amount > 0 ? '+' : ''}${x.amount}</td><td class="n">${num(x.balance)}</td></tr>`).join('')}</tbody></table></div>${pager(f.page, Math.ceil(r.total / r.size))}`; };
    frame('<div id="rows"></div>'); await draw(); return { click: (e) => { const b = e.target.closest('[data-page]'); if (b) { f.page = +b.dataset.page; act(b, draw); } } };
  }
  if (tab === 'plans') {
    const { items } = await get('plans'); if (!alive()) return; const lim = (v) => (v === null ? '不限' : num(v));
    frame(`${can(3) ? '<div class="tools"><button class="primary" data-new>新增方案</button></div>' : ''}<div class="scroll"><table><thead><tr><th>方案</th><th class="n">開通點數</th><th class="n">每日次數</th><th class="n">每件可修改</th><th class="n">會員數</th><th></th></tr></thead><tbody>${items.map((p) => `<tr><td><b>${esc(p.name)}</b>${p.is_default ? '<small>新會員預設</small>' : ''}</td><td class="n">${num(p.start_credits)}</td><td class="n">${lim(p.daily_jobs)}</td><td class="n">${lim(p.followups)}</td><td class="n">${p.members}</td><td class="n">${can(3) ? `<button data-e="${p.id}">編輯</button> <button data-d="${p.id}">刪除</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`);
    const edit = (p = {}) => dialog(`<h2>${p.id ? '編輯方案' : '新增方案'}</h2><label for="n">名稱</label><input id="n" name="name" required value="${esc(p.name || '')}"><label for="s">開通點數</label><input id="s" name="start_credits" type="number" min="0" required value="${p.start_credits ?? 100}"><label for="dj">每日次數（留空＝不限）</label><input id="dj" name="daily_jobs" type="number" min="1" value="${p.daily_jobs ?? ''}"><label for="fu">每件作品可修改次數（留空＝不限）</label><input id="fu" name="followups" type="number" min="0" value="${p.followups ?? ''}"><label class="check"><input type="checkbox" name="is_default"${p.is_default ? ' checked disabled' : ''}>設為新會員預設方案</label>${foot('儲存')}`, async (x) => { const n = (k) => (x.get(k) === '' ? null : Number(x.get(k))); await api.admin(p.id ? 'PUT' : 'POST', `plans${p.id ? `/${p.id}` : ''}`, { name: x.get('name'), start_credits: n('start_credits'), daily_jobs: n('daily_jobs'), followups: n('followups'), is_default: x.has('is_default') }); reload(); });
    return { click: (e) => { const b = e.target.closest('button'); if (!b) return; const p = items.find((x) => x.id === (b.dataset.e || b.dataset.d)); if ('new' in b.dataset) edit(); else if (b.dataset.e) edit(p); else if (b.dataset.d) confirmBox(`刪除「${p.name}」？`, '沒有會員使用的方案才能刪除。', '刪除', async () => { await api.admin('DELETE', `plans/${p.id}`); reload(); }); } };
  }
  if (tab === 'news') {
    const { items } = await get('announcements'); if (!alive()) return;
    frame(`${can(2) ? '<div class="tools"><button class="primary" data-new>新增公告</button></div>' : ''}${items.length ? `<div class="scroll"><table><thead><tr><th>標題</th><th>狀態</th><th>建立時間</th><th></th></tr></thead><tbody>${items.map((a) => `<tr><td><b>${esc(a.title)}</b><small>${esc(a.body.slice(0, 80))}</small></td><td>${a.active ? '顯示中' : '已隱藏'}</td><td>${date(a.created_at)}</td><td class="n">${can(2) ? `<button data-e="${a.id}">編輯</button> <button data-d="${a.id}">刪除</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><p>還沒有公告。新增後會顯示在會員首頁。</p></div>'}`);
    const edit = (a = { active: 1 }) => dialog(`<h2>${a.id ? '編輯公告' : '新增公告'}</h2><label for="t">標題</label><input id="t" name="title" required maxlength="100" value="${esc(a.title || '')}"><label for="b">內容</label><textarea id="b" name="body" rows="6" required maxlength="2000">${esc(a.body || '')}</textarea><label class="check"><input type="checkbox" name="active"${a.active ? ' checked' : ''}>顯示在會員首頁</label>${foot('儲存')}`, async (x) => { await api.admin(a.id ? 'PUT' : 'POST', `announcements${a.id ? `/${a.id}` : ''}`, { title: x.get('title'), body: x.get('body'), active: x.has('active') }); reload(); });
    return { click: (e) => { const b = e.target.closest('button'); if (!b) return; const a = items.find((x) => x.id === (b.dataset.e || b.dataset.d)); if ('new' in b.dataset) edit(); else if (b.dataset.e) edit(a); else if (b.dataset.d) confirmBox(`刪除「${a.title}」？`, '刪除後無法復原。', '刪除', async () => { await api.admin('DELETE', `announcements/${a.id}`); reload(); }); } };
  }
  go('admin-overview');
}
