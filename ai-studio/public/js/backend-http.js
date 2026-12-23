// 正式平台的後端介面：所有資料都走伺服器 API。
async function call(method, path, data) {
  let r;
  try { r = await fetch(`/api${path}`, { method, headers: data ? { 'content-type': 'application/json' } : {}, body: data ? JSON.stringify(data) : undefined }); }
  catch { throw Object.assign(new Error('網路連線中斷，請檢查網路後再試。'), { code: 'OFFLINE' }); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error?.message || '伺服器沒有回應，請稍後再試。'), { status: r.status, code: j.error?.code, fields: j.error?.fields });
  return j;
}
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null && v !== false).map(([k, v]) => [k, v === true ? '1' : v])).toString();

export const backend = {
  accounts: true, canPrint: true,
  me: () => call('GET', '/me'), auth: (action, data) => call('POST', `/auth/${action}`, data), creditLog: () => call('GET', '/credits'),
  async upload(file) {
    const r = await fetch('/api/files', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) }, body: file }), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error?.message || '上傳失敗，請再試一次。'); return j;
  },
  fileUrl: (id) => `/api/files/${id}`,
  imageUrl: (a) => `/api/files/${a.file}`,
  imageBlob: async (a) => { const r = await fetch(`/api/files/${a.file}`); if (!r.ok) throw new Error('圖片下載失敗。'); return r.blob(); },
  createJob: (slug, payload, contextJob) => call('POST', '/jobs', { slug, payload, contextJob }), followUp: (id, instruction) => call('POST', `/jobs/${id}/follow-ups`, { instruction }), retryImages: (id) => call('POST', `/jobs/${id}/images`),
  thread: (id) => call('GET', `/jobs/${id}`), jobs: (o) => call('GET', `/jobs?${qs(o)}`), editJob: (id, d) => call('PATCH', `/jobs/${id}`, d), deleteJob: (id) => call('DELETE', `/jobs/${id}`),
  products: () => call('GET', '/products'), saveProduct: (p) => (p.id ? call('PUT', `/products/${p.id}`, p) : call('POST', '/products', p)), deleteProduct: (id) => call('DELETE', `/products/${id}`),
  admin: (method, path, data) => call(method, `/admin/${path}`, data), qs,
  saveFile(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30_000); },
};
