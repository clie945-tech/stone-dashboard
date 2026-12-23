import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const kdf = promisify(scrypt);

export const token = () => randomBytes(32).toString('base64url');
export const sha = (s) => createHash('sha256').update(s).digest('hex');
export async function hashPassword(pw) { const salt = randomBytes(16); return `${salt.toString('hex')}:${(await kdf(pw, salt, 64)).toString('hex')}`; }
const DUMMY = `${'00'.repeat(16)}:${'00'.repeat(64)}`;
/** 帳號不存在時也做一次運算，避免從回應時間猜出哪些信箱註冊過。 */
export async function checkPassword(pw, stored) {
  const [s, h] = (stored || DUMMY).split(':');
  return timingSafeEqual(await kdf(pw, Buffer.from(s, 'hex'), 64), Buffer.from(h, 'hex')) && !!stored;
}

/** 權限：數字越大越高。viewer 只能看，operator 可管理會員與公告，owner 另可管理方案與管理員。 */
export const RANK = { member: 0, viewer: 1, operator: 2, owner: 3 };

export function rateLimiter() {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.until < now) hits.delete(k); }, 60_000).unref();
  const check = (key, max, windowMs) => {
    const now = Date.now(); let h = hits.get(key);
    if (!h || h.until < now) hits.set(key, (h = { n: 0, until: now + windowMs }));
    if (++h.n > max) throw Object.assign(new Error('嘗試次數過多，請稍後再試。'), { status: 429, code: 'RATE_LIMITED' });
  };
  check.clear = (key) => hits.delete(key);
  return check;
}

/** 寄信：設定 RESEND_API_KEY、MAIL_FROM、PUBLIC_URL 才會啟用；沒設定時改由管理員審核開通。 */
export const mailEnabled = () => !!(process.env.RESEND_API_KEY && process.env.MAIL_FROM && process.env.PUBLIC_URL);
export async function sendMail(to, subject, lines, link) {
  const safe = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const r = await fetch(`${process.env.RESEND_BASE_URL || 'https://api.resend.com'}/emails`, {
    method: 'POST', headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ from: process.env.MAIL_FROM, to: [to], subject, text: [...lines, link].join('\n\n'), html: lines.map((l) => `<p>${safe(l)}</p>`).join('') + `<p><a href="${safe(link)}">${safe(link)}</a></p>` }),
  });
  if (!r.ok) throw new Error(`寄信服務回應 ${r.status}`);
}
