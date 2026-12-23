import { INDUSTRIES, PRODUCT_FIELDS, QUICK_FOLLOWUPS, TASKS, applyProduct, cleanPayload, followUpCost, productFromPayload, taskBySlug } from './catalog.js';
import { csvTable, esc, fileName, markdown, safeCsv, zip } from './text.js';
import { craftArt, foodArt, icon, landscape } from './art.js';
import { adminPage } from './admin.js';

let api, me = null, ctx = {}, seq = 0;
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* 私密瀏覽時不保存 */ } } };
export const date = (t, time = true) => new Date(t).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', ...(time && { hour: '2-digit', minute: '2-digit', hour12: false }), ...(new Date(t).getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
const STATUS = { pending: '排隊中', processing: '進行中', succeeded: '完成', partially_failed: '部分完成', failed: '失敗' };

export function toast(msg, bad) { const t = $('#toast'); t.textContent = msg; t.className = `on${bad ? ' bad' : ''}`; clearTimeout(toast.t); toast.t = setTimeout(() => { t.className = ''; }, bad ? 6000 : 2600); }
/** 包住會失敗的操作：按鈕鎖住、錯誤顯示在畫面上。 */
export async function act(btn, fn) { if (btn?.disabled) return; if (btn) btn.disabled = true; try { return await fn(); } catch (e) { if (e.status === 401 && api.accounts && me) { me = null; go('login'); } toast(e.message, true); } finally { if (btn) btn.disabled = false; } }
export function dialog(html, onSubmit) {
  const d = document.createElement('dialog'); d.innerHTML = `<form method="dialog">${html}</form>`; document.body.append(d); d.showModal();
  d.addEventListener('close', () => d.remove()); d.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) d.close(); });
  $('form', d).addEventListener('submit', (e) => { e.preventDefault(); act($('[type=submit]', d), async () => { if (await onSubmit?.(new FormData(e.target), d) !== false) d.close(); }); });
  return d;
}
export const confirmBox = (title, text, yes, fn) => dialog(`<h2>${esc(title)}</h2><p>${esc(text)}</p><footer><button type="button" class="ghost" data-close>取消</button><button type="submit" class="danger">${esc(yes)}</button></footer>`, fn);
export const go = (h) => { if (location.hash === `#${h}`) route(); else location.hash = h; };

/* ── 外框 ── */
function shell(tab, html, cls = '') {
  const link = (id, label) => `<a href="#${id}"${tab === id ? ' aria-current="page"' : ''}>${label}</a>`;
  $('#app').innerHTML = `<header class="top"><a class="brand" href="#home"><svg viewBox="0 0 64 64" aria-hidden="true"><path d="M4 50 22 18l12 18 8-11 18 25z" fill="#dcebe3"/><path d="M22 18l12 18-7 14H18z" fill="#a9cdbd"/><circle cx="48" cy="14" r="7" fill="#ff5c80"/></svg>東部 AI 共創平台</a>
    <nav aria-label="主選單">${link('home', '開始')}${link('history', '我的作品')}${link('products', '產品檔案')}${me?.user?.role && me.user.role !== 'member' ? link('admin', '管理後台') : ''}</nav>
    ${api.accounts ? `<a class="me" href="#account"${tab === 'account' ? ' aria-current="page"' : ''}><b>${me.user.credits.toLocaleString()}</b> 點<span>${esc(me.user.name)}</span></a>` : api.header || ''}</header><main class="${cls}">${html}</main>`;
}
async function refreshMe() { me = await api.me(); const b = $('.me b'); if (b && me.user) b.textContent = me.user.credits.toLocaleString(); }

/* ── 首頁 ── */
async function home() {
  const mine = seq, panel = (k, art) => `<section class="panel ${k}"><div class="art">${art}<h2>${INDUSTRIES[k].name}</h2><p>${INDUSTRIES[k].blurb}</p></div><ul>${TASKS.filter((t) => t.industry === k).map((t) => `<li><a href="#task-${t.slug}">${icon[t.icon]}<span><b>${t.title}</b>${t.blurb}</span>${api.accounts ? `<em>${t.cost} 點</em>` : ''}</a></li>`).join('')}</ul></section>`;
  shell('home', `<div class="hero">${landscape}<div class="wrap"><h1>今天想完成哪一件事？</h1><p>選一個任務，填幾個欄位，就能拿到可以直接使用的報告、設計和文案。</p></div></div>
    <div class="wrap panels">${panel('craft', craftArt)}${panel('agrifood', foodArt)}</div>
    ${me.ai && !me.ai.ready ? `<div class="wrap"><p class="note warn">${me.ai.message || '平台還沒有設定 AI 金鑰，目前無法產生內容。請管理員在伺服器設定 ANTHROPIC_API_KEY。'}</p></div>` : ''}
    ${me.announcements?.length ? `<div class="wrap news"><h2>公告</h2>${me.announcements.map((a) => `<details><summary>${esc(a.title)}<time>${date(a.created_at, false)}</time></summary><div class="md">${markdown(a.body)}</div></details>`).join('')}</div>` : ''}
    <div class="wrap" id="recent"></div>`);
  const r = await api.jobs({ page: 1 }).catch(() => null);
  if (mine === seq && r?.items.length) $('#recent').innerHTML = `<h2>最近的作品</h2>${jobRows(r.items.slice(0, 5))}<p><a href="#history">查看全部 ${r.total} 件</a></p>`;
}
const jobRows = (items) => `<ul class="rows">${items.map((j) => { const t = taskBySlug(j.slug); return `<li><a href="#job-${j.id}"><i class="tag ${t.industry}">${INDUSTRIES[t.industry].short}</i><b>${esc(j.title)}</b><span>${t.title}${j.versions > 1 ? `，共 ${j.versions} 版` : ''}</span><time>${date(j.created_at)}</time>${j.status === 'succeeded' ? '' : `<em class="st ${j.status}">${STATUS[j.status]}</em>`}</a><button class="icon${j.starred ? ' on' : ''}" data-star="${j.id}" aria-pressed="${!!j.starred}" aria-label="加上星號">${icon.star}</button></li>`; }).join('')}</ul>`;

/* ── 任務表單 ── */
const GETS = { 通路名稱: '每個勾選的通路各一份文案', '平台名稱 上架文案': '每個勾選的平台各一份上架文案', 情境圖: '情境圖（有勾選才畫）' };
const draftKey = (slug) => `studio.draft.${slug}`;
function field(x, v) {
  const id = `f-${x.id}`, req = x.required ? '<i>必填</i>' : '', hint = x.hint ? `<small>${esc(x.hint)}</small>` : '';
  if (x.type === 'text') return `<div class="field"><label for="${id}">${x.label}${req}</label><input id="${id}" name="${x.id}" value="${esc(v ?? '')}" maxlength="4000" autocomplete="off" placeholder="${esc(x.hint || '')}">${x.suggest ? `<div class="chips small">${x.suggest.map((s) => `<button type="button" data-add="${x.id}">${s}</button>`).join('')}</div>` : ''}</div>`;
  if (x.type === 'area') return `<div class="field wide"><label for="${id}">${x.label}${req}</label><textarea id="${id}" name="${x.id}" rows="3" maxlength="4000" placeholder="${esc(x.hint || '')}">${esc(v ?? '')}</textarea></div>`;
  if (x.type === 'upload') return `<div class="field wide"><span class="label">${x.label}</span><label class="drop" data-drop="${x.id}"><input type="file" id="${id}" data-file="${x.id}" accept="image/png,image/jpeg,image/webp${x.pdf ? ',application/pdf' : ''}" multiple>${icon.plus}<span>選擇檔案或拖曳到這裡<small>${esc(x.hint)}，最多 ${x.max} 個</small></span></label><div class="thumbs" data-thumbs="${x.id}"></div></div>`;
  const sel = [v ?? []].flat(), multi = x.type === 'multi', extra = sel.filter((s) => !x.options.includes(s));
  return `<fieldset class="field wide"><legend>${x.label}${req}${multi ? '<small>可複選</small>' : ''}</legend><div class="chips">${[...x.options, ...extra].map((o, i) => `<label><input type="${multi ? 'checkbox' : 'radio'}" id="${id}-${i}" name="${x.id}" value="${esc(o)}"${sel.includes(o) ? ' checked' : ''}><span>${esc(o)}</span></label>`).join('')}<input class="other" id="${id}-other" data-other="${x.id}" placeholder="其他，輸入後按 Enter" aria-label="${x.label}：其他" maxlength="80"></div>${hint}</fieldset>`;
}
async function taskPage(slug, from) {
  const task = taskBySlug(slug), mine = seq; if (!task) return go('home');
  const saved = store.get(draftKey(slug)) || {}, preset = Object.fromEntries(task.fields.filter((x) => x.preset).map((x) => [x.id, x.preset]));
  const d = (ctx.draft = { payload: { ...preset, ...saved.payload }, files: saved.files || {}, from: from || null, slug });
  for (const k of Object.keys(d.files)) d.files[k] = d.files[k].filter((f) => api.fileUrl(f.id));
  if (from) {
    const t = await api.thread(from).catch(() => null); if (mine !== seq) return;
    if (t) { const p = productFromPayload(taskBySlug(t.root.slug), t.root.payload); d.payload = { ...applyProduct(task, { ...p, name: p.name || t.root.title }), ...preset, ...applyProduct(task, p) }; d.fromTitle = `${taskBySlug(t.root.slug).title}：${t.root.title}`; } else d.from = null;
  }
  const products = await api.products().catch(() => ({ items: [] })); if (mine !== seq) return; ctx.products = products.items;
  const draw = () => {
    shell('home', `<div class="wrap task"><div class="head"><a class="back" href="#home">${INDUSTRIES[task.industry].name}</a><h1>${task.title}</h1><p>${task.blurb}</p></div>
    <form id="task" class="${task.industry}" novalidate><div class="fields">${task.fields.map((x) => field(x, d.payload[x.id])).join('')}</div>
    <aside><div class="side">
      ${d.from ? `<p class="note">會延續「${esc(d.fromTitle)}」的成果 <button type="button" class="link" data-nofrom>不要延續</button></p>` : ''}
      <label for="product">帶入產品檔案</label><select id="product"><option value="">${ctx.products.length ? '選擇產品' : '還沒有產品檔案'}</option>${ctx.products.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
      <div class="two"><button type="button" class="ghost" data-sample>帶入範例</button><button type="button" class="ghost" data-clear>清空重填</button></div>
      <h2>你會拿到</h2><ul class="gets">${[...task.brief.matchAll(/=== (.+?) \| (doc|csv|image) ===/g)].map((m) => `<li>${GETS[m[1]] || m[1]}${m[2] === 'csv' ? '（試算表）' : ''}</li>`).join('')}</ul>
      <button class="primary" type="submit">開始產生${api.accounts ? `<small>使用 ${task.cost} 點，剩餘 ${me.user.credits.toLocaleString()} 點</small>` : ''}</button>
      <p class="fine">${task.kind === 'research' ? '需要上網查資料，通常要幾分鐘。' : task.kind === 'visual' ? '文字會先出來，概念圖接著完成。' : '內容會邊寫邊顯示。'}${api.accounts ? '產生失敗會自動退點。' : ''}</p></div></aside></form></div>`);
    for (const x of task.fields) if (x.type === 'upload') thumbs(x.id);
  };
  const save = () => store.set(draftKey(slug), { payload: d.payload, files: d.files });
  const read = () => { const f = new FormData($('#task')); for (const x of task.fields) if (x.type !== 'upload') d.payload[x.id] = x.type === 'multi' ? f.getAll(x.id) : f.get(x.id) || ''; save(); };
  const thumbs = (id) => { $(`[data-thumbs="${id}"]`).innerHTML = (d.files[id] || []).map((f) => `<figure>${f.mime === 'application/pdf' ? '<span class="pdf">PDF</span>' : `<img src="${esc(api.fileUrl(f.id))}" alt="">`}<figcaption>${esc(f.name)}</figcaption><button type="button" data-rm="${f.id}" data-of="${id}" aria-label="移除 ${esc(f.name)}">移除</button></figure>`).join(''); };
  const addFiles = async (id, list) => {
    const x = task.fields.find((y) => y.id === id), now = (d.files[id] ||= []);
    for (const file of [...list].slice(0, x.max - now.length)) await act(null, async () => { toast(`正在上傳 ${file.name}`); const f = await api.upload(await shrink(file)); now.push({ id: f.id, name: file.name, mime: f.mime }); thumbs(id); save(); toast('已上傳'); });
    if (list.length > x.max) toast(`最多 ${x.max} 個檔案`, true);
  };
  const addOther = (el) => { const v = el.value.trim(), x = task.fields.find((y) => y.id === el.dataset.other); if (!v) return; read(); d.payload[x.id] = x.type === 'multi' ? [...new Set([...d.payload[x.id], v])] : v; draw(); save(); $(`#f-${x.id}-other`).focus({ preventScroll: true }); };
  draw();
  ctx.on = {
    input: (e) => { if (e.target.form?.id === 'task' && e.target.name) { read(); e.target.closest('.field')?.classList.remove('err'); } },
    keydown: (e) => { if (e.key === 'Enter' && !e.isComposing && e.target.dataset.other) { e.preventDefault(); addOther(e.target); } },
    change: (e) => {
      if (e.target.dataset.file) { addFiles(e.target.dataset.file, e.target.files); e.target.value = ''; }
      else if (e.target.dataset.other) addOther(e.target);
      else if (e.target.id === 'product' && e.target.value) { read(); Object.assign(d.payload, applyProduct(task, ctx.products.find((p) => p.id === e.target.value))); draw(); save(); toast('已帶入產品資料'); }
    },
    dragover: (e) => { if (e.target.closest('[data-drop]')) e.preventDefault(); },
    drop: (e) => { const z = e.target.closest('[data-drop]'); if (z) { e.preventDefault(); addFiles(z.dataset.drop, e.dataTransfer.files); } },
    click: (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if ('sample' in b.dataset) { d.payload = { ...preset, ...task.sample }; draw(); save(); toast('已帶入範例，可以直接修改'); }
      else if ('clear' in b.dataset) { const old = { payload: d.payload, files: d.files }; d.payload = { ...preset }; d.files = {}; draw(); save(); toast('已清空'); ctx.undo = old; const u = document.createElement('button'); u.type = 'button'; u.className = 'link'; u.textContent = '復原剛才的內容'; u.onclick = () => { Object.assign(d, ctx.undo); draw(); save(); }; $('.side .two').after(u); }
      else if ('nofrom' in b.dataset) { d.from = null; draw(); }
      else if (b.dataset.add) { const i = $(`#f-${b.dataset.add}`); i.value = i.value ? `${i.value}、${b.textContent}` : b.textContent; read(); }
      else if (b.dataset.rm) { d.files[b.dataset.of] = d.files[b.dataset.of].filter((f) => f.id !== b.dataset.rm); thumbs(b.dataset.of); save(); }
    },
    submit: (e) => {
      e.preventDefault(); const other = $$('.other').find((o) => o.value.trim()); if (other) addOther(other); read();
      const raw = { ...d.payload }; for (const [k, v] of Object.entries(d.files)) raw[k] = v.map((f) => f.id);
      const { errors } = cleanPayload(task, raw), keys = Object.keys(errors);
      for (const k of keys) $(`[name="${k}"]`)?.closest('.field').classList.add('err');
      if (keys.length) { const f = $('.err'); f.scrollIntoView({ block: 'center' }); f.querySelector('input,textarea').focus({ preventScroll: true }); return toast(errors[keys[0]], true); }
      act($('#task [type=submit]'), async () => { const j = await api.createJob(slug, raw, d.from); go(`job-${j.id}`); });
    },
  };
}
/** 大照片先縮到 2000px，手機上傳比較快，也不會超過大小限制。 */
async function shrink(file) {
  if (!file.type.startsWith('image/') || file.size < 1.5e6) return file;
  try { const b = await createImageBitmap(file), k = Math.min(1, 2000 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k; c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88)); return new File([out], file.name, { type: 'image/jpeg' }); } catch { return file; }
}

/* ── 成果頁 ── */
const busy = (v) => v.status === 'pending' || v.status === 'processing';
async function jobPage(id) {
  const mine = seq; let t = await api.thread(id); if (mine !== seq) return;
  const st = (ctx.job = { ver: id, tab: null, edit: null, note: store.get(`studio.note.${t.root.id}`) || '' }), task = taskBySlug(t.root.slug);
  const cur = () => t.versions.find((v) => v.id === st.ver) || t.versions.at(-1);
  const asset = (v) => v.assets.find((a) => a.title === st.tab) || (busy(v) ? v.assets.at(-1) : v.assets.find((a) => a.changed && v.parent) || v.assets[0]);
  const toolbar = (a) => `<div class="tools">${a.type === 'image' ? '' : `<button data-copy>${icon.copy}複製</button><button data-edit>${icon.edit}編輯</button>`}<button data-save>${icon.down}下載</button></div>`;
  function content(v, a) {
    if (!a) return v.status === 'failed' ? `<p class="note warn">${esc(v.error)}</p><p><a class="btn" href="#task-${t.root.slug}">回到表單再試一次</a></p>` : '<div class="wait"><span></span><span></span><span></span></div>';
    if (st.edit !== null && a.type !== 'image') return `<label class="sr" for="editor">編輯 ${esc(a.title)}</label><textarea id="editor" rows="18">${esc(st.edit)}</textarea><div class="tools"><button class="primary" data-ok>儲存</button><button data-cancel>取消</button></div>`;
    if (a.type === 'image') return `${busy(v) ? '' : a.error ? '' : toolbar(a)}<figure class="shot">${a.file || a.svg ? `<img src="${esc(api.imageUrl(a))}" alt="${esc(a.title)}">` : a.error ? `<div class="blank"><p>${esc(a.error)}</p>${busy(v) ? '' : '<button data-redraw>重畫</button>'}</div>` : '<div class="blank"><div class="wait"><span></span><span></span><span></span></div><p>正在畫圖</p></div>'}<figcaption><b>畫面說明</b>${esc(a.body)}</figcaption></figure>`;
    return `${busy(v) ? '' : toolbar(a)}<div class="md">${a.type === 'csv' ? csvTable(a.body) : markdown(a.body)}</div>`;
  }
  const body = () => {
    const v = cur(), a = asset(v), hits = v.claims.filter((c) => c.asset === a?.title);
    return `${busy(v) ? `<p class="prog" role="status"><span class="dot"></span>${esc(v.phase || '處理中')}<time id="tick">${tick(v)}</time></p>` : ''}
      ${v.assets.length ? `<div class="tabs" role="tablist">${v.assets.map((x) => `<button role="tab" aria-selected="${x === a}" data-tab="${esc(x.title)}">${esc(x.title)}${v.parent && x.changed && !busy(v) ? '<i>已更新</i>' : ''}${v.claims.some((c) => c.asset === x.title) ? '<i class="w">用語</i>' : ''}</button>`).join('')}</div>` : ''}
      <article class="paper">${hits.length ? `<div class="note warn"><b>這份文案有 ${hits.length} 個用語建議修改</b><ul>${hits.map((h) => `<li>「${esc(h.word)}」${esc(h.why)}<small>…${esc(h.near)}…</small></li>`).join('')}</ul><button data-fix>請 AI 換成合適的說法</button><small>自動初步檢查，不代表法律意見。</small></div>` : ''}${content(v, a)}</article>
      ${v.sources?.length ? `<details class="src"><summary>參考來源 ${v.sources.length} 筆</summary><ol>${v.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')}</ol></details>` : ''}`;
  };
  const tick = (v) => { const s = Math.max(0, Math.round((Date.now() - v.createdAt) / 1000)); return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`; };
  function draw() {
    const v = cur(), last = t.versions.findLast((x) => x.status !== 'failed') || v, idle = !t.versions.some(busy);
    shell('history', `<div class="wrap job"><div class="head"><a class="back" href="#history">我的作品</a><h1>${esc(t.root.title)}</h1><p><i class="tag ${task.industry}">${INDUSTRIES[task.industry].short}</i>${task.title}，${date(t.root.createdAt || t.versions[0].createdAt)}</p>
      <div class="tools"><button class="icon${t.root.starred ? ' on' : ''}" data-star="${t.root.id}" aria-pressed="${t.root.starred}" aria-label="加上星號">${icon.star}</button>${v.assets.length && !busy(v) ? `<button data-zip>${icon.down}全部下載</button>${api.canPrint ? `<button data-print>${icon.print}列印或存成 PDF</button>` : ''}` : ''}<button data-again>用同樣需求重做</button><button data-del>${icon.trash}刪除</button></div></div>
      <div class="cols"><section id="out">${body()}</section><aside><div class="side">
        ${t.versions.length > 1 ? `<h2>版本</h2><ol class="vers">${t.versions.map((x, i) => `<li><button data-ver="${x.id}" aria-current="${x === v}"><b>${i ? `修改 ${i}` : '初版'}</b>${esc(x.instruction || '第一次產生的內容')}${x.status === 'succeeded' ? '' : `<em class="st ${x.status}">${STATUS[x.status]}</em>`}</button></li>`).join('')}</ol>` : ''}
        ${idle && last.assets.length ? `<form id="fu"><h2>想怎麼調整？</h2><div class="chips small">${QUICK_FOLLOWUPS[task.kind].map((q) => `<button type="button" data-q>${q}</button>`).join('')}</div><label class="sr" for="note">修改意見</label><textarea id="note" rows="3" maxlength="2000" placeholder="例如：標題再口語一點，價格改成 580 元">${esc(st.note)}</textarea><button class="primary" type="submit">產生新版本${api.accounts ? `<small>使用 ${followUpCost(task)} 點</small>` : ''}</button></form>
        <h2>接著做</h2><ul class="next">${task.next.map((s) => { const n = taskBySlug(s); return `<li><a href="#task-${s}" data-from="${last.id}">${icon[n.icon]}<span><b>${n.title}</b>會帶入這次的成果</span>${icon.next}</a></li>`; }).join('')}</ul><button class="link" data-toproduct>把這個產品存進產品檔案</button>` : ''}
      </div></aside></div></div>`, 'printable');
  }
  const soft = () => { const o = $('#out'); if (o) { const s = $('.tabs')?.scrollLeft; o.innerHTML = body(); if (s) $('.tabs').scrollLeft = s; } };
  draw(); watch();
  async function watch() {
    if (!t.versions.some(busy)) return;
    let fails = 0;
    while (mine === seq && t.versions.some(busy)) {
      await new Promise((r) => setTimeout(r, api.poll || 1000)); if (mine !== seq) return;
      try { t = await api.thread(id); fails = 0; } catch (e) { if (++fails > 8) return toast(e.message, true); continue; }
      if (mine !== seq) return; soft();
    }
    if (mine !== seq) return; st.tab = null; draw(); refreshMe().catch(() => {});
    if (document.hidden) document.title = '完成了｜東部 AI 共創平台';
  }
  const ask = async (text) => { const r = await api.followUp((t.versions.findLast((x) => x.status !== 'failed')).id, text); store.set(`studio.note.${t.root.id}`, null); st.note = ''; st.ver = r.id; st.tab = null; t = await api.thread(id); draw(); scrollTo({ top: 0 }); watch(); };
  const download = async (v, list) => {
    const files = [];
    for (const a of list) { const n = fileName(a.title); if (a.type === 'image') { if (a.file || a.svg) { const b = await api.imageBlob(a), ext = b.type.includes('svg') ? 'svg' : 'png'; files.push({ name: `${n}.${ext}`, data: new Uint8Array(await b.arrayBuffer()), type: b.type }); } } else files.push(a.type === 'csv' ? { name: `${n}.csv`, data: safeCsv(a.body), type: 'text/csv' } : { name: `${n}.md`, data: `# ${a.title}\n\n${a.body}\n`, type: 'text/markdown' }); }
    if (list.length === 1 && files.length) return api.saveFile(files[0].name, new Blob([files[0].data], { type: files[0].type }));
    if (v.sources?.length) files.push({ name: '參考來源.md', data: v.sources.map((s) => `- [${s.title}](${s.url})`).join('\n') });
    await api.saveFile(`${fileName(`${task.title}_${t.root.title}`)}.zip`, zip(files));
  };
  ctx.on = {
    input: (e) => { if (e.target.id === 'note') { st.note = e.target.value; store.set(`studio.note.${t.root.id}`, st.note); } else if (e.target.id === 'editor') st.edit = e.target.value; },
    submit: (e) => { e.preventDefault(); if (e.target.id !== 'fu') return; if (!st.note.trim()) return toast('請寫下想怎麼修改', true); act($('#fu [type=submit]'), () => ask(st.note)); },
    click: (e) => {
      const link = e.target.closest('[data-from]'); if (link) { ctx.from = link.dataset.from; return; }
      const b = e.target.closest('button'); if (!b) return; const v = cur(), a = asset(v), k = b.dataset;
      if (k.tab !== undefined) { st.tab = k.tab; st.edit = null; soft(); }
      else if (k.ver) { st.ver = k.ver; st.tab = st.edit = null; draw(); }
      else if ('q' in k) { st.note = st.note ? `${st.note}；${b.textContent}` : b.textContent; $('#note').value = st.note; $('#note').focus(); }
      else if ('copy' in k) act(b, async () => { await navigator.clipboard.writeText(a.body); toast('已複製'); });
      else if ('edit' in k) { st.edit = a.body; soft(); $('#editor').focus(); }
      else if ('cancel' in k) { st.edit = null; soft(); }
      else if ('ok' in k) act(b, async () => { await api.editJob(v.id, { asset: { title: a.title, body: st.edit } }); st.tab = a.title; st.edit = null; t = await api.thread(id); soft(); toast('已儲存，之後的修改會以這份為準'); });
      else if ('save' in k) act(b, () => download(v, [a])); else if ('zip' in k) act(b, () => download(v, v.assets));
      else if ('print' in k) { document.body.classList.add('all'); const old = $('#out').innerHTML; $('#out').innerHTML = v.assets.map((x) => `<article class="paper"><h2>${esc(x.title)}</h2>${x.type === 'image' ? (x.file ? `<img src="${api.imageUrl(x)}" alt="">` : '') : `<div class="md">${x.type === 'csv' ? csvTable(x.body) : markdown(x.body)}</div>`}</article>`).join(''); Promise.all($$('#out img').map((i) => i.decode().catch(() => {}))).then(() => { print(); $('#out').innerHTML = old; document.body.classList.remove('all'); }); }
      else if ('fix' in k) act(b, () => ask(`「${a.title}」裡的這些用語可能違反廣告規範，請換成合適的說法，其他內容不變：${[...new Set(v.claims.filter((c) => c.asset === a.title).map((c) => c.word))].join('、')}`));
      else if ('redraw' in k) act(b, async () => { await api.retryImages(v.id); st.tab = a.title; t = await api.thread(id); draw(); watch(); });
      else if ('again' in k) { const p = { ...t.root.payload }, files = {}; for (const x of task.fields) if (x.type === 'upload') { files[x.id] = (p[x.id] || []).map((f) => ({ id: f, name: x.label, mime: 'image/*' })); delete p[x.id]; } store.set(draftKey(t.root.slug), { payload: p, files }); go(`task-${t.root.slug}`); }
      else if ('toproduct' in k) productDialog(productFromPayload(task, t.root.payload), () => toast('已存進產品檔案'));
      else if ('del' in k) confirmBox('刪除這個作品？', '所有版本和圖片都會刪除，無法復原。', '刪除', async () => { await api.deleteJob(t.root.id); go('history'); });
    },
  };
  ctx.timer = setInterval(() => { const v = cur(), el = $('#tick'); if (el && busy(v)) el.textContent = tick(v); }, 1000);
}

/* ── 我的作品 ── */
async function history() {
  const f = (ctx.filter = { q: '', slug: '', starred: false, page: 1 }), mine = seq;
  shell('history', `<div class="wrap"><div class="head"><h1>我的作品</h1></div><div class="filters"><label class="sr" for="q">搜尋</label><input id="q" type="search" placeholder="搜尋產品名稱或需求內容"><label class="sr" for="slug">任務</label><select id="slug"><option value="">所有任務</option>${Object.keys(INDUSTRIES).map((k) => `<optgroup label="${INDUSTRIES[k].short}">${TASKS.filter((t) => t.industry === k).map((t) => `<option value="${t.slug}">${t.title}</option>`).join('')}</optgroup>`).join('')}</select><label class="check"><input type="checkbox" id="starred">只看加星號</label></div><div id="list"><p class="boot">載入中…</p></div></div>`);
  let n = 0; const load = async () => { const k = ++n, r = await api.jobs(f); if (mine !== seq || k !== n) return; const pages = Math.ceil(r.total / r.size);
    $('#list').innerHTML = r.items.length ? jobRows(r.items) + pager(f.page, pages) : `<div class="empty"><p>${f.q || f.slug || f.starred ? '沒有符合條件的作品。' : '還沒有作品。完成第一個任務後，會保存在這裡。'}</p><a class="btn" href="#home">開始一個任務</a></div>`; };
  await load(); let w;
  ctx.on = {
    input: (e) => { if (e.target.id === 'q') { clearTimeout(w); w = setTimeout(() => { f.q = e.target.value.trim(); f.page = 1; act(null, load); }, 250); } },
    change: (e) => { if (e.target.id === 'slug') f.slug = e.target.value; else if (e.target.id === 'starred') f.starred = e.target.checked; else return; f.page = 1; act(null, load); },
    click: (e) => { const b = e.target.closest('[data-page]'); if (b) { f.page = +b.dataset.page; act(b, load); } },
  };
}
export const pager = (p, n) => (n > 1 ? `<div class="pager"><button data-page="${p - 1}"${p <= 1 ? ' disabled' : ''}>上一頁</button><span>${p}／${n}</span><button data-page="${p + 1}"${p >= n ? ' disabled' : ''}>下一頁</button></div>` : '');

/* ── 產品檔案 ── */
function productDialog(p, done) {
  dialog(`<h2>${p.id ? '編輯產品' : '新增產品'}</h2>${PRODUCT_FIELDS.map((x) => (x.type === 'area' ? `<label for="p-${x.id}">${x.label}</label><textarea id="p-${x.id}" name="${x.id}" rows="2">${esc(p[x.id] || '')}</textarea>` : x.options ? `<label for="p-${x.id}">${x.label}</label><select id="p-${x.id}" name="${x.id}">${x.options.map((o) => `<option${p[x.id] === o ? ' selected' : ''}>${o}</option>`).join('')}</select>` : `<label for="p-${x.id}">${x.label}</label><input id="p-${x.id}" name="${x.id}" value="${esc(p[x.id] || '')}"${x.required ? ' required' : ''}>`)).join('')}<footer><button type="button" class="ghost" data-close>取消</button><button type="submit" class="primary">儲存</button></footer>`,
    async (f) => { await api.saveProduct({ id: p.id, ...Object.fromEntries(f) }); done(); });
}
async function productsPage() {
  const mine = seq, r = await api.products(); if (mine !== seq) return; const reload = () => route();
  shell('products', `<div class="wrap"><div class="head"><h1>產品檔案</h1><p>把產品資料存一次，之後每個任務都能直接帶入。</p><div class="tools"><button class="primary" data-new>${icon.plus}新增產品</button></div></div>
    ${r.items.length ? `<ul class="cards">${r.items.map((p) => `<li><i class="tag ${p.industry === '農食' ? 'agrifood' : 'craft'}">${esc(p.industry || '工藝品')}</i><h2>${esc(p.name)}</h2><p>${esc(p.description || p.material || '還沒有描述')}</p><dl>${['material', 'specs', 'price'].filter((k) => p[k]).map((k) => `<dt>${PRODUCT_FIELDS.find((x) => x.id === k).label}</dt><dd>${esc(p[k])}</dd>`).join('')}</dl><div class="tools"><button data-ed="${p.id}">${icon.edit}編輯</button><button data-rmp="${p.id}">${icon.trash}刪除</button></div></li>`).join('')}</ul>` : '<div class="empty"><p>還沒有產品檔案。新增一筆，填表單時就不用重複輸入。</p></div>'}</div>`);
  ctx.on = { click: (e) => { const b = e.target.closest('button'); if (!b) return; const p = r.items.find((x) => x.id === (b.dataset.ed || b.dataset.rmp)); if ('new' in b.dataset) productDialog({}, reload); else if (b.dataset.ed) productDialog(p, reload); else if (b.dataset.rmp) confirmBox(`刪除「${p.name}」？`, '已經產生的作品不受影響。', '刪除', async () => { await api.deleteProduct(p.id); reload(); }); } };
}

/* ── 帳號 ── */
export const OPS = { grant: '增加', deduct: '扣除', use: '使用', refund: '退回', freeze: '凍結', unfreeze: '解凍' };
async function account() {
  const mine = seq, log = await api.creditLog(); if (mine !== seq) return; const u = me.user, l = me.limits;
  shell('account', `<div class="wrap"><div class="head"><h1>${esc(u.name)}</h1><p>${esc(u.company)}，${esc(u.email)}</p><div class="tools"><button data-pw>更改密碼</button><button data-out>登出</button></div></div>
    <div class="stats"><div><b>${u.credits.toLocaleString()}</b>剩餘點數${u.frozen ? '（凍結中）' : ''}</div><div><b>${l.usedToday}${l.daily === null ? '' : `／${l.daily}`}</b>今日使用次數</div><div><b>${l.followups ?? '不限'}</b>每件作品可修改次數</div><div><b>${esc(l.plan)}</b>目前方案</div></div>
    <h2>點數紀錄</h2><div class="scroll"><table><thead><tr><th>時間</th><th>項目</th><th>說明</th><th class="n">點數</th><th class="n">餘額</th></tr></thead><tbody>${log.items.map((x) => `<tr><td>${date(x.created_at)}</td><td>${OPS[x.op]}</td><td>${esc(x.reason)}</td><td class="n">${x.amount > 0 ? '+' : ''}${x.amount}</td><td class="n">${x.balance}</td></tr>`).join('')}</tbody></table></div></div>`);
  ctx.on = { click: (e) => { const b = e.target.closest('button'); if (!b) return; if ('out' in b.dataset) act(b, async () => { await api.auth('logout'); me = null; go('login'); }); if ('pw' in b.dataset) dialog('<h2>更改密碼</h2><label for="c">目前密碼</label><input id="c" name="current" type="password" autocomplete="current-password" required><label for="n">新密碼（至少 8 個字元）</label><input id="n" name="password" type="password" minlength="8" autocomplete="new-password" required><footer><button type="button" class="ghost" data-close>取消</button><button type="submit" class="primary">更改</button></footer>', async (f) => { await api.auth('password', Object.fromEntries(f)); toast('密碼已更改'); }); } };
}
async function authPage(kind, tok) {
  const inp = (n, l, t, ac, x = '') => `<label for="a-${n}">${l}</label><input id="a-${n}" name="${n}" type="${t}" autocomplete="${ac}" required ${x}>`;
  const F = {
    login: ['登入', '', inp('email', '電子郵件', 'email', 'username') + inp('password', '密碼', 'password', 'current-password'), '登入', '<a href="#register">註冊新帳號</a><a href="#forgot">忘記密碼</a>'],
    register: ['註冊廠商帳號', '', inp('name', '聯絡人姓名', 'text', 'name') + inp('company', '公司或廠商名稱', 'text', 'organization') + inp('email', '電子郵件', 'email', 'username') + inp('password', '密碼（至少 8 個字元）', 'password', 'new-password', 'minlength="8"') + inp('again', '再輸入一次密碼', 'password', 'new-password'), '註冊', '<a href="#login">已經有帳號，回到登入</a>'],
    forgot: ['忘記密碼', '輸入註冊時的信箱。', inp('email', '電子郵件', 'email', 'username'), '申請重設', '<a href="#login">回到登入</a>'],
    reset: ['設定新密碼', '', inp('password', '新密碼（至少 8 個字元）', 'password', 'new-password', 'minlength="8"') + inp('again', '再輸入一次', 'password', 'new-password'), '更新密碼', '<a href="#login">回到登入</a>'],
    verify: ['驗證信箱', '按下按鈕就完成註冊。', '', '完成驗證', ''],
  }[kind];
  const page = (inner) => { $('#app').innerHTML = `<main class="auth"><div class="pic">${landscape}<h1>東部 AI 共創平台</h1><p>給花蓮、台東、宜蘭工藝與農食業者的產品開發工具</p></div><div class="box">${inner}</div></main>`; };
  const done = (t, p, h = '') => page(`<h2>${t}</h2><p>${p}</p>${h}<p><a class="btn" href="#login">前往登入</a></p>`);
  page(`<form id="auth"><h2>${F[0]}</h2>${F[1] ? `<p>${F[1]}</p>` : ''}${F[2]}<p class="note warn" id="aerr" hidden></p><button class="primary" type="submit">${F[3]}</button><p class="alt">${F[4]}</p></form>`);
  ctx.on = {
    click: (e) => { const b = e.target.closest('[data-resend]'); if (b) act(b, async () => { await api.auth('resend', { email: b.dataset.resend }); toast('已重新寄出驗證信'); }); },
    submit: async (e) => {
      e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)), b = $('#auth [type=submit]'), er = $('#aerr'), say = (m) => { er.textContent = m; er.hidden = false; };
      if (!e.target.checkValidity()) return e.target.reportValidity(); if ('again' in d && d.again !== d.password) return say('兩次輸入的密碼不一致。');
      b.disabled = true;
      try {
        const r = await api.auth(kind, { ...d, token: tok });
        if (kind === 'login') { me = await api.me(); go(ctx.after && !/^(login|register|forgot|reset|verify)/.test(ctx.after) ? ctx.after : 'home'); }
        else if (kind === 'register') r.by === 'email' ? done('請到信箱完成驗證', `驗證信已寄到 ${esc(d.email)}，點擊信中的連結就能登入。沒看到的話，請檢查垃圾郵件匣。`, `<p><button data-resend="${esc(d.email)}">重寄驗證信</button></p>`) : done('註冊完成，等待審核', '管理員開通後就能登入。');
        else if (kind === 'forgot') r.by === 'email' ? done('請檢查信箱', '如果這個信箱已註冊，會收到重設連結，1 小時內有效。') : done('請聯絡管理員', '平台沒有開啟寄信功能，請管理員提供重設密碼連結給你。');
        else done(kind === 'reset' ? '密碼已更新' : '驗證完成', '現在可以登入了。');
      } catch (x) { say(x.message); b.disabled = false; }
    },
  };
}

/* ── 路由 ── */
async function route() {
  const h = location.hash.slice(1) || 'home', from = ctx.from, mine = ++seq; clearInterval(ctx.timer); const after = ctx.after; ctx = { after };
  document.title = '東部 AI 共創平台'; $$('dialog').forEach((d) => d.close());
  const auth = api.accounts && h.match(/^(login|register|forgot|reset|verify)(?:-([\w-]+))?$/);
  try {
    if (auth) return await authPage(auth[1], auth[2]);
    if (!me) { try { me = await api.me(); } catch (e) { if (e.status !== 401) throw e; ctx.after = h; return go('login'); } } else if (h === 'home' || h === 'account') me = await api.me();
    if (mine !== seq) return; let m;
    if ((m = h.match(/^task-([\w-]+)$/))) await taskPage(m[1], from); else if ((m = h.match(/^job-([\w-]+)$/))) await jobPage(m[1]);
    else if (h === 'history') await history(); else if (h === 'products') await productsPage(); else if (h === 'account' && api.accounts) await account();
    else if (h.startsWith('admin') && api.admin && me.user.role !== 'member') { const on = await adminPage({ api, me, tab: h.split('-')[1] || 'overview', shell, alive: () => mine === seq }); if (mine === seq) ctx.on = on; }
    else await home();
    if (mine === seq) scrollTo(0, 0);
  } catch (e) {
    if (mine !== seq) return; if (e.status === 401 && api.accounts) { me = null; ctx.after = h; return go('login'); }
    const box = `<div class="wrap empty"><p>${esc(e.message)}</p><a class="btn" href="#home">回到首頁</a></div>`; me ? shell('', box) : ($('#app').innerHTML = `<main>${box}</main>`);
  }
}
export function start(backend) {
  api = backend; addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = '東部 AI 共創平台'; });
  for (const ev of ['click', 'input', 'change', 'submit', 'keydown', 'dragover', 'drop']) document.addEventListener(ev, (e) => {
    if (e.target.closest?.('dialog')) return;
    const s = ev === 'click' && e.target.closest('[data-star]');
    if (s) return act(s, async () => { const on = !s.classList.contains('on'); await api.editJob(s.dataset.star, { starred: on }); s.classList.toggle('on', on); s.setAttribute('aria-pressed', on); });
    ctx.on?.[ev]?.(e);
  });
  route();
}
