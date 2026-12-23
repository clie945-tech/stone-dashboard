import test from 'node:test';
import assert from 'node:assert/strict';
import { TASKS, checkClaims, cleanPayload, extractSvg, mergeAssets, parseDeliverables, taskBySlug, applyProduct } from '../public/js/catalog.js';
import { markdown, parseCsv, safeCsv, zip } from '../public/js/text.js';

test('八個任務的範例都能通過自己的欄位驗證，選項也都存在', () => {
  assert.equal(TASKS.length, 8);
  for (const t of TASKS) {
    assert.deepEqual(cleanPayload(t, t.sample).errors, {}, t.slug);
    for (const [k, v] of Object.entries(t.sample)) { const x = t.fields.find((y) => y.id === k); assert.ok(x, `${t.slug}.${k}`); if (x.options) for (const o of [v].flat()) assert.ok(x.options.includes(o), `${t.slug}.${k}: ${o}`); }
    for (const n of t.next) assert.ok(taskBySlug(n));
  }
});
test('必填欄位漏填會擋下來', () => assert.ok(cleanPayload(TASKS[0], {}).errors.product_category));
test('串流到一半也能解析，沒有標記時整份當成一個成果', () => {
  assert.deepEqual(parseDeliverables('前言\n=== A | doc ===\n內容\n=== B | im').map((d) => d.title), ['A']);
  assert.equal(parseDeliverables('=== A | doc ===\n1\n=== A | doc ===\n2')[1].title, 'A 2');
  assert.equal(parseDeliverables('沒有標記')[0].title, '成果');
});
test('追問只換掉有更動的項目', () => {
  const m = mergeAssets([{ title: 'A', body: '1' }, { title: 'B', body: '1' }], [{ title: 'B', body: '2' }, { title: 'C', body: '3' }]);
  assert.deepEqual(m.map((a) => [a.title, a.body, a.changed]), [['A', '1', false], ['B', '2', true], ['C', '3', true]]);
});
test('廣告用語檢查：抓得到違規字，否定句與內部文件不誤報', () => {
  const a = (title, body) => [{ title, type: 'doc', body }];
  assert.equal(checkClaims('agrifood', a('Facebook 貼文', '每天一杯，幫助降血壓')).length, 1);
  assert.equal(checkClaims('agrifood', a('Facebook 貼文', '本產品不具治療效果')).length, 0);
  assert.equal(checkClaims('agrifood', a('市場報告', '競品主打排毒')).length, 0);
  assert.equal(checkClaims('craft', a('官網介紹', '擺在桌上招財')).length, 1);
});
test('Markdown 不會執行 HTML，連結只接受 http(s)', () => {
  const h = markdown('<img src=x onerror=alert(1)> [x](javascript:alert(1)) **粗** [y](https://a.tw/?q="onx)\n\n| a |\n|---|\n| <b>1</b> |');
  assert.ok(!/<img|<b>|href="javascript/.test(h)); assert.ok(h.includes('<strong>粗</strong>') && h.includes('<table>')); assert.ok(!/"onx/.test(h));
});
test('CSV 解析引號，並中和試算表公式', () => {
  assert.deepEqual(parseCsv('a,"b,1"\n"x""y",2'), [['a', 'b,1'], ['x"y', '2']]);
  assert.ok(safeCsv('=1+1,-5').includes("'=1+1,-5"));
});
test('SVG 含 script 就拒絕', () => { assert.equal(extractSvg('<svg><script>1</script></svg>'), null); assert.match(extractSvg('好的 <svg viewBox="0 0 1 1"></svg> 完成'), /^<svg xmlns=/); });
test('產品檔案只帶入該任務有的欄位', () => assert.deepEqual(applyProduct(taskBySlug('agrifood-2-product-development'), { name: 'x', material: '米', price: '100' }), { raw_material: '米', price_range: '100' }));
test('ZIP 可以被標準工具解開', async () => {
  const { execFileSync } = await import('node:child_process'), fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-')), p = path.join(d, 'a.zip');
  fs.writeFileSync(p, Buffer.from(await zip([{ name: '文案.md', data: '你好' }, { name: 'b.txt', data: 'x' }]).arrayBuffer()));
  assert.equal(execFileSync('python3', ['-I', '-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(z.namelist()[0],z.read(z.namelist()[0]).decode())', p]).toString().trim(), '文案.md 你好');
  fs.rmSync(d, { recursive: true });
});
