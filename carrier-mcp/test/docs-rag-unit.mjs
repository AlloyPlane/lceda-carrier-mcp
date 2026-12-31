// 本地文档检索（docsRag + CLI search-docs）纯离线单测：不启动嘉立创、不联网、不调模型
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildDocsIndex, searchDocs, chunkMarkdown, tokenize } from '../lib/docsRag.mjs'; // @处理

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // @内部
const REPO_ROOT = fs.existsSync(path.join(PKG_ROOT, '..', '扩展板整体设计指南与战略.md')) ? path.dirname(PKG_ROOT) : PKG_ROOT; // @内部
const CLI = path.join(PKG_ROOT, 'cli.mjs'); // @内部

let passed = 0, failed = 0; // @内部
async function test(name, fn) { // @内部
  try { await fn(); passed++; console.log('ok - ' + name); }
  catch (e) { failed++; process.exitCode = 1; console.error('FAIL - ' + name + '\n' + (e && e.stack || e)); }
}

await test('建索引与缓存复用：块数合理、二次走缓存', () => { // @处理
  const r1 = buildDocsIndex({ rootDir: REPO_ROOT, force: true });
  assert.equal(r1.ok, true);
  assert.ok(r1.chunksCount >= 200, '块数应 >=200，实际 ' + r1.chunksCount);
  assert.ok(fs.existsSync(r1.indexPath), '索引缓存文件应存在');
  const r2 = buildDocsIndex({ rootDir: REPO_ROOT });
  assert.equal(r2.fromCache, true);
  assert.equal(r2.chunksCount, r1.chunksCount);
});

await test('切块器：超长块按句再切、面包屑标题保留', () => { // @处理
  const md = '## 标题甲\n\n' + ('这是一段测试文字，用来验证超长段落切分逻辑。'.repeat(120)) + '\n';
  const chunks = chunkMarkdown(md, 'demo.md', 'current');
  assert.ok(chunks.length >= 2);
  for (const c of chunks) {
    assert.ok(c.text.length <= 1050, '单块长度应受控: ' + c.text.length);
    assert.ok(c.heading.includes('标题甲'));
  }
  assert.ok(tokenize('PCA9685 跳帽 B+').includes('pca9685') && tokenize('PCA9685 跳帽 B+').includes('跳帽'));
});

await test('默认只搜现行层，--all 能命中 docs/archive 归档全文', () => { // @处理
  const cur = searchDocs('Circuit IR v2 canonicalJson SHA-256', { rootDir: REPO_ROOT, limit: 5 });
  assert.equal(cur.ok, true);
  assert.ok(cur.results.every((r) => r.tier === 'current' && !r.file.includes('docs/archive/')), '默认结果不得混入归档层: ' + JSON.stringify(cur.results.map((r) => r.file)));
  assert.ok(cur.archiveOnlyMatches > 0, '应提示归档层另有相关命中');
  const all = searchDocs('Circuit IR v2 canonicalJson SHA-256', { rootDir: REPO_ROOT, limit: 10, includeArchive: true });
  assert.ok(all.results.some((r) => r.file.startsWith('carrier-mcp/docs/archive/')), '加 includeArchive 后应命中归档全文');
});

await test('返回片段与行号区间真实可回读', () => { // @处理
  const r = searchDocs('PCA9685 跳帽', { rootDir: REPO_ROOT, limit: 2, snippetChars: 400 });
  assert.ok(r.results.length >= 1);
  for (const item of r.results) {
    const abs = path.join(REPO_ROOT, item.file);
    assert.ok(fs.existsSync(abs), '命中文件存在: ' + abs);
    const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
    const [s, e] = item.lines.split('-').map(Number);
    assert.ok(s >= 1 && e >= s && e <= lines.length, '行号区间合法: ' + item.lines);
    assert.ok(item.snippet.length <= 404, '片段不超过 snippetChars: ' + item.snippet.length);
    const slice = lines.slice(s - 1, e).join('').replace(/\s+/g, '');
    assert.ok(slice.includes('PCA9685') || slice.includes('跳帽'), '行号区间内容应与主题相关');
  }
});

await test('字节硬顶：高频词 + 大 limit 也不突破 maxBytes', () => { // @处理
  for (const cap of [6000, 3000]) {
    const r = searchDocs('布线 电源 模块 电容', { rootDir: REPO_ROOT, limit: 15, maxBytes: cap });
    assert.equal(r.ok, true);
    const bytes = Buffer.byteLength(JSON.stringify(r), 'utf8');
    assert.ok(bytes <= cap, `返回 ${bytes}B 应 <= ${cap}B`);
  }
  assert.equal(searchDocs('', {}).ok, false);
});

await test('CLI search-docs 与 index-docs 输出单 JSON 且符合硬顶', () => { // @处理
  const r = spawnSync(process.execPath, [CLI, 'search-docs', '自动布线 failedNets 验收', '--limit', '3', '--max-bytes', '5000'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, true);
  assert.ok(Buffer.byteLength(r.stdout, 'utf8') <= 5200, 'stdout JSON 字节应接近/不超 maxBytes: ' + Buffer.byteLength(r.stdout, 'utf8'));
  assert.ok(j.results.length >= 1);

  const ri = spawnSync(process.execPath, [CLI, 'index-docs'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(ri.status, 0);
  assert.equal(JSON.parse(ri.stdout).ok, true);

  const rBad = spawnSync(process.execPath, [CLI, 'search-docs'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(rBad.status, 1);
  assert.equal(JSON.parse(rBad.stdout).ok, false);
});

console.log(`\ndocs-rag-unit: passed=${passed} failed=${failed}`);
