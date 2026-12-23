// 測試用的假 AI 服務：依照 Messages API 的串流格式回應，讓測試走真正的 SDK 路徑。
import http from 'node:http';
export const TEXT = `=== 設計方向 | doc ===
以東部山海為靈感，兩個方向如下。

| 方向 | 特色 |
|---|---|
| A 山稜 | 斜切面，穩定 |
| B 海浪 | 弧面，較難加工 |

=== 製作規格 | doc ===
- 板厚 2 公分
- 〔待補：防滑墊廠商〕

=== 規格表 | csv ===
部位,尺寸
底座,"10 × 8 公分"

=== 概念圖 A | image ===
白色大理石手機座，斜切面。
`;
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect width="1024" height="1024" fill="#cfd8d3"/><path d="M250 760 L520 260 L790 760Z" fill="#f4f4f0"/></svg>';
export function startMock() {
  const seen = [], ctl = { failText: false, failImage: false, delay: 0, reply: null, chunk: 40, stop: 'end_turn' };
  const server = http.createServer(async (req, res) => {
    const b = []; for await (const c of req) b.push(c);
    const body = JSON.parse(Buffer.concat(b)); seen.push({ path: req.url, headers: req.headers, body });
    const last = body.messages.at(-1).content, ask = typeof last === 'string' ? last : last.at(-1).text, svg = ask.includes('輸出單一個 SVG');
    if (svg ? ctl.failImage : ctl.failText) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'mock failure' } })); }
    const text = svg ? (ctl.svg || SVG) : ctl.reply ? ctl.reply(ask, body) : ask.startsWith('請依照下面的意見修改') ? '=== 設計方向 | doc ===\n改成更簡潔的版本。\n' : TEXT;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
    send('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    for (let i = 0; i < text.length; i += ctl.chunk) { send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: text.slice(i, i + ctl.chunk) } }); if (ctl.delay) await new Promise((r) => setTimeout(r, ctl.delay)); }
    send('content_block_stop', { index: 0 }); send('message_delta', { delta: { stop_reason: ctl.stop, stop_sequence: null }, usage: { output_tokens: 50 } }); send('message_stop', {}); res.end();
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}`, seen, ctl, close: () => { server.close(); server.closeAllConnections(); } })));
}
