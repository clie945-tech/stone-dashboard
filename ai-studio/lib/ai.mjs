import Anthropic from '@anthropic-ai/sdk';
import { SYSTEM, buildSvgPrompt, extractSvg } from '../public/js/catalog.js';

const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-6';
const IMG_KEY = () => process.env.IMAGE_API_KEY;
const IMG_BASE = () => (process.env.IMAGE_API_BASE || 'https://api.openai.com/v1').replace(/\/$/, '');
const IMG_MODEL = () => process.env.IMAGE_MODEL || 'gpt-image-1';

export const aiReady = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
export const aiInfo = () => ({ ready: aiReady(), model: MODEL, images: IMG_KEY() ? `繪圖模型 ${IMG_MODEL()}` : 'Claude 向量插畫（未設定 IMAGE_API_KEY）' });

let client;
const claude = () => (client ??= new Anthropic());
const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };

/** 把 SDK 的錯誤轉成使用者看得懂的一句話；原始錯誤留在伺服器紀錄。 */
export function explain(e) {
  if (e.friendly) return e.message;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return 'AI 服務金鑰無效或沒有權限，請通知管理員。';
  if (e instanceof Anthropic.RateLimitError) return 'AI 服務目前很忙，請過幾分鐘再試。';
  if (e instanceof Anthropic.BadRequestError) return 'AI 服務不接受這次的內容，請調整需求或附件後再試。';
  if (e instanceof Anthropic.APIConnectionError) return '連不上 AI 服務，請稍後再試。';
  if (e instanceof Anthropic.APIError) return 'AI 服務暫時發生問題，請稍後再試。';
  return '產生過程發生錯誤，請再試一次。';
}
const fail = (m) => Object.assign(new Error(m), { friendly: true });

async function run({ system, messages, search, effort, onText }) {
  const tools = search ? [{ type: 'web_search_20260318', name: 'web_search', max_uses: 12, user_location: { type: 'approximate', country: 'TW', timezone: 'Asia/Taipei' } }] : undefined;
  const history = [...messages], sources = new Map(); let text = '', tin = 0, tout = 0, container;
  for (let round = 0; round < 6; round++) {
    const stream = claude().beta.messages.stream({
      model: MODEL, max_tokens: 64000, ...FALLBACK, thinking: { type: 'adaptive' }, output_config: { effort },
      ...(system && { system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] }), ...(tools && { tools }), ...(container && { container }), messages: history,
    });
    const before = text;
    stream.on('text', (d) => { text += d; onText?.(text); });
    const msg = await stream.finalMessage();
    text = before + msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    tin += (msg.usage.input_tokens || 0) + (msg.usage.cache_read_input_tokens || 0) + (msg.usage.cache_creation_input_tokens || 0); tout += msg.usage.output_tokens || 0;
    for (const b of msg.content) {
      if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content) if (/^https?:/.test(r.url)) sources.has(r.url) || sources.set(r.url, { title: r.title || r.url, url: r.url, cited: false });
      if (b.type === 'text') for (const c of b.citations || []) if (c.url && /^https?:/.test(c.url)) sources.set(c.url, { title: c.title || c.url, url: c.url, cited: true });
    }
    if (msg.stop_reason === 'pause_turn') { container = msg.container?.id ?? container; history.push({ role: 'assistant', content: msg.content }); continue; }
    if (msg.stop_reason === 'refusal') throw fail('AI 無法處理這個需求，請換個說法或移除敏感內容後再試。');
    if (msg.stop_reason === 'max_tokens') throw fail('這次要產出的內容太長，請減少勾選的項目後再試。');
    if (!text.trim()) throw fail('AI 沒有回傳內容，請再試一次。');
    const all = [...sources.values()], cited = all.filter((s) => s.cited || text.includes(s.url));
    return { text, sources: (cited.length ? cited : all).slice(0, 40).map(({ title, url }) => ({ title, url })), tin, tout };
  }
  throw fail('查找資料花費太多時間，請縮小調查範圍後再試。');
}

const attach = (x) => ({ type: x.mime === 'application/pdf' ? 'document' : 'image', source: { type: 'base64', media_type: x.mime, data: x.data.toString('base64') } });

export function writeText({ prompt, files = [], turns = [], search, onText }) {
  const messages = [{ role: 'user', content: [...files.map(attach), { type: 'text', text: prompt }] }];
  for (const t of turns) messages.push({ role: 'assistant', content: t.answer }, { role: 'user', content: t.ask });
  return run({ system: SYSTEM, messages, search, effort: search ? 'high' : 'medium', onText });
}

/** 有設定繪圖金鑰就用繪圖模型；沒有就請 Claude 畫成 SVG。回傳 {mime, data, tin, tout}。 */
export async function drawImage({ title, desc, refs = [] }) {
  const pics = refs.filter((r) => /^image\/(png|jpeg|webp)$/.test(r.mime)).slice(0, 4);
  if (!IMG_KEY()) {
    const r = await run({ messages: [{ role: 'user', content: [...pics.map(attach), { type: 'text', text: buildSvgPrompt(title, desc, pics.length > 0) }] }], effort: 'medium' });
    const svg = extractSvg(r.text);
    if (!svg) throw fail('概念圖沒有畫成功');
    return { mime: 'image/svg+xml', data: Buffer.from(svg), tin: r.tin, tout: r.tout };
  }
  const headers = { authorization: `Bearer ${IMG_KEY()}` }; let res;
  if (pics.length) {
    const form = new FormData();
    form.set('model', IMG_MODEL()); form.set('prompt', desc); form.set('size', '1024x1024');
    pics.forEach((p, i) => form.append('image[]', new Blob([p.data], { type: p.mime }), `ref${i}.${p.mime.split('/')[1]}`));
    res = await fetch(`${IMG_BASE()}/images/edits`, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(180_000) });
  } else res = await fetch(`${IMG_BASE()}/images/generations`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ model: IMG_MODEL(), prompt: desc, size: '1024x1024', n: 1 }), signal: AbortSignal.timeout(180_000) });
  const j = await res.json().catch(() => null), b64 = j?.data?.[0]?.b64_json;
  if (!res.ok || !b64) throw new Error(`繪圖服務回應 ${res.status}：${j?.error?.message || '沒有圖片資料'}`);
  return { mime: 'image/png', data: Buffer.from(b64, 'base64'), tin: 0, tout: 0 };
}
