// 安全的 Markdown 轉 HTML（先全部跳脫，再套格式）、CSV 解析、ZIP 打包。瀏覽器與伺服器測試共用。
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const inline = (s) => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
  .replace(/(^|[\s（(：:])(https?:\/\/[^\s<)）、，。]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
  .replace(/〔待補[：:]?([^〕]*)〕/g, '<mark>待補：$1</mark>')
  .replace(/&lt;br\s*\/?&gt;/g, '<br>');

const cells = (l) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

export function markdown(src) {
  const L = String(src).replace(/\r/g, '').split('\n'), out = [];
  let i = 0;
  while (i < L.length) {
    const l = L[i];
    if (!l.trim()) { i++; continue; }
    if (/^```/.test(l)) { const b = []; i++; while (i < L.length && !/^```/.test(L[i])) b.push(L[i++]); i++; out.push(`<pre>${esc(b.join('\n'))}</pre>`); continue; }
    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h) { const n = Math.min(h[1].length + 1, 5); out.push(`<h${n}>${inline(h[2].replace(/\s#+$/, ''))}</h${n}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (/\|/.test(l) && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(L[i + 1] || '')) {
      const head = cells(l), rows = []; i += 2;
      while (i < L.length && /\|/.test(L[i]) && L[i].trim()) rows.push(cells(L[i++]));
      out.push(table(head, rows)); continue;
    }
    if (/^\s*>/.test(l)) { const b = []; while (i < L.length && /^\s*>/.test(L[i])) b.push(L[i++].replace(/^\s*>\s?/, '')); out.push(`<blockquote>${markdown(b.join('\n'))}</blockquote>`); continue; }
    if (/^\s*([-*+•]|\d+[.)、])\s+/.test(l)) { const r = list(L, i); out.push(r.html); i = r.i; continue; }
    const p = [l]; i++;
    while (i < L.length && L[i].trim() && !/^(#{1,6}\s|```|\s*>|\s*([-*+•]|\d+[.)、])\s+)/.test(L[i]) && !(/\|/.test(L[i]) && /^\s*\|?\s*:?-{2,}/.test(L[i + 1] || ''))) p.push(L[i++]);
    out.push(`<p>${p.map(inline).join('<br>')}</p>`);
  }
  return out.join('\n');
}
function list(L, i) {
  const pat = /^(\s*)([-*+•]|\d+[.)、])\s+(.*)$/, base = L[i].match(pat)[1].length, ord = /\d/.test(L[i].match(pat)[2]), items = [];
  while (i < L.length) {
    const m = L[i].match(pat);
    if (m && m[1].length > base + 1) { const r = list(L, i); items[items.length - 1] += r.html; i = r.i; continue; }
    if (m && m[1].length >= base - 1 && /\d/.test(m[2]) === ord) { items.push(inline(m[3]).replace(/^\[( |x)\]\s*/i, (_, x) => (x === ' ' ? '☐ ' : '☑ '))); i++; continue; }
    if (!m && L[i].trim() && /^\s{2,}/.test(L[i])) { items[items.length - 1] += '<br>' + inline(L[i].trim()); i++; continue; }
    if (!L[i].trim() && pat.test(L[i + 1] || '') && /\d/.test(L[i + 1].match(pat)[2]) === ord) { i++; continue; }
    break;
  }
  const t = ord ? 'ol' : 'ul';
  return { html: `<${t}>${items.map((x) => `<li>${x}</li>`).join('')}</${t}>`, i };
}
const table = (head, rows) => `<div class="scroll"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, k) => `<td>${inline(r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

export function parseCsv(src) {
  const rows = [[]]; let c = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) { if (ch === '"') { if (src[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
    else if (ch === '"' && !c) q = true;
    else if (ch === ',') { rows.at(-1).push(c); c = ''; }
    else if (ch === '\n') { rows.at(-1).push(c); c = ''; rows.push([]); }
    else if (ch !== '\r') c += ch;
  }
  rows.at(-1).push(c);
  return rows.filter((r) => r.some((x) => x.trim()));
}
export const csvTable = (src) => { const [h = [], ...r] = parseCsv(src); return table(h, r); };
/** 試算表會把 = + - @ 開頭的儲存格當公式執行，匯出前先加上單引號。 */
export const safeCsv = (src) => '\ufeff' + parseCsv(src).map((r) => r.map((c) => { const v = /^[=+@\t]|^-(?![\d.])/.test(c) ? `'${c}` : c; return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }).join(',')).join('\r\n');

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b) => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
/** files: [{name, data: Uint8Array|string}]，不壓縮的標準 ZIP，檔名為 UTF-8。 */
export function zip(files) {
  const enc = new TextEncoder(), parts = [], dir = []; let off = 0;
  const rec = (sig, len, sets) => { const v = new DataView(new ArrayBuffer(len)); v.setUint32(0, sig, true); for (const [o, n, x] of sets) n === 2 ? v.setUint16(o, x, true) : v.setUint32(o, x, true); return new Uint8Array(v.buffer); };
  for (const { name, data } of files) {
    const n = enc.encode(name), d = typeof data === 'string' ? enc.encode(data) : data, c = crc(d);
    parts.push(rec(0x04034b50, 30, [[4, 2, 20], [6, 2, 0x800], [12, 2, 33], [14, 4, c], [18, 4, d.length], [22, 4, d.length], [26, 2, n.length]]), n, d);
    dir.push(rec(0x02014b50, 46, [[4, 2, 20], [6, 2, 20], [8, 2, 0x800], [14, 2, 33], [16, 4, c], [20, 4, d.length], [24, 4, d.length], [28, 2, n.length], [42, 4, off]]), n);
    off += 30 + n.length + d.length;
  }
  const size = dir.reduce((s, x) => s + x.length, 0);
  return new Blob([...parts, ...dir, rec(0x06054b50, 22, [[8, 2, files.length], [10, 2, files.length], [12, 4, size], [16, 4, off]])], { type: 'application/zip' });
}
export const fileName = (s) => String(s).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 80) || '未命名';
