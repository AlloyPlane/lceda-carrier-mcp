// 元器件基础知识库 + MCP resources 单元测试（纯 Node 零外部依赖）。
// 运行：node test/component-guide-unit.mjs

import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  listComponentResources,
  readComponentResource,
  CORE_COMPONENT_RULES
} from '../lib/componentGuide.mjs';
import { listRoutingResources } from '../lib/routingGuide.mjs';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FULL_URI = 'lceda-carrier://guide/component-basics';

let failed = 0;
let passed = 0;

function record(name, ok, detail) {
  if (ok) {
    passed++;
    console.log('[PASS] ' + name);
  } else {
    failed++;
    const short = detail === undefined ? '' : ' -> ' + String(JSON.stringify(detail)).slice(0, 600);
    console.log('[FAIL] ' + name + short);
  }
}

let child = null;
let msgId = 1;
let buf = Buffer.alloc(0);
let stderrLog = '';
const pending = new Map();

function onData(chunk) {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length) {
    let s = 0;
    while (s < buf.length && (buf[s] === 10 || buf[s] === 13)) s++;
    if (s > 0) buf = buf.subarray(s);
    if (!buf.length) return;
    const nl = buf.indexOf(10);
    if (nl < 0) return;
    const line = buf.toString('utf8', 0, nl).trim();
    buf = buf.subarray(nl + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(p.timer);
        p.resolve(msg);
      }
    } catch {}
  }
}

function rpc(method, params, timeoutMs = 15000) {
  const id = msgId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error('RPC 超时: ' + method));
      }
    }, timeoutMs);
    pending.set(id, { resolve, timer });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

function testLibrary() {
  const resources = listComponentResources();
  record('库：资源列表非空且每项都有 uri/name/mimeType',
    Array.isArray(resources) && resources.length > 1 && resources.every((r) =>
      typeof r.uri === 'string' && r.uri.length > 0 &&
      typeof r.name === 'string' && r.name.length > 0 &&
      r.mimeType === 'text/markdown'), resources.length);

  const uris = resources.map((r) => r.uri);
  record('库：所有资源 URI 唯一（含整本 + 各分章）', new Set(uris).size === uris.length, uris);

  record('库：第一项是整本手册资源', resources[0].uri === FULL_URI, resources[0]);

  const full = readComponentResource(FULL_URI);
  record('库：整本可读且文本长度 > 4000 字符',
    Boolean(full && full.uri === FULL_URI && full.mimeType === 'text/markdown' && typeof full.text === 'string' && full.text.length > 4000),
    full ? { len: full.text.length } : null);

  const chapters = resources.slice(1);
  let chaptersOk = chapters.length >= 8;
  for (const ch of chapters) {
    const doc = readComponentResource(ch.uri);
    if (!(doc && doc.uri === ch.uri && doc.mimeType === 'text/markdown' && typeof doc.text === 'string' && doc.text.trim().length > 100 && doc.text.includes('## '))) {
      chaptersOk = false;
    }
  }
  record('库：每个分章 URI 都能读出非空且带章节标题的文本（至少 8 章）', chaptersOk, { chapters: chapters.length });

  record('库：未知 URI 返回 null（不抛异常）',
    readComponentResource('lceda-carrier://guide/component-basics/not-exist-999') === null &&
    readComponentResource('') === null &&
    readComponentResource(undefined) === null);

  record('库：CORE_COMPONENT_RULES 为 8~10 条非空核心铁律',
    Array.isArray(CORE_COMPONENT_RULES) && CORE_COMPONENT_RULES.length >= 8 && CORE_COMPONENT_RULES.length <= 10 &&
    CORE_COMPONENT_RULES.every((s) => typeof s === 'string' && s.trim().length > 10));

  const origCwd = process.cwd();
  try {
    process.chdir(os.tmpdir());
    const afterFull = readComponentResource(FULL_URI);
    const afterCh = readComponentResource(chapters[0].uri);
    record('库：切换到临时 cwd 后读取整本与分章依然成功（不依赖 cwd）',
      Boolean(afterFull && afterFull.text.length > 4000 && afterCh && afterCh.text.length > 100 && listComponentResources().length === resources.length));
  } finally {
    process.chdir(origCwd);
  }

  return resources;
}

async function testServer(expectedResources) {
  // 故意用 os.tmpdir() 作为子进程 cwd，验证 server.mjs 跨目录启动也能读到手册。
  child = spawn(process.execPath, [path.join(PKG_ROOT, 'server.mjs')], {
    cwd: os.tmpdir(),
    env: { ...process.env, LCEDA_PACKS_DIR: '' },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  });
  child.stdout.on('data', onData);
  child.stderr.on('data', (d) => { stderrLog += d.toString('utf8'); });

  const initMsg = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'component-guide-unit', version: '1.0' } });
  const init = initMsg.result || {};
  record('服务：initialize capabilities.resources 存在',
    Boolean(init.capabilities && init.capabilities.resources), init.capabilities);
  record('服务：initialize instructions 自动注入“元器件接线常识铁律”和整本资源 URI',
    typeof init.instructions === 'string' &&
    init.instructions.includes('元器件接线常识铁律') &&
    init.instructions.includes('lceda-carrier://guide/component-basics'), init.instructions && init.instructions.slice(0, 200));
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  const listMsg = await rpc('resources/list', {});
  const expectedAllResources = [...expectedResources, ...listRoutingResources()];
  record('服务：resources/list 返回列表与元器件+布线库函数合并结果一致',
    Boolean(listMsg.result && JSON.stringify(listMsg.result.resources) === JSON.stringify(expectedAllResources)),
    listMsg.error || (listMsg.result && listMsg.result.resources && listMsg.result.resources.length));

  const fullUri = expectedResources[0].uri;
  const fullReadMsg = await rpc('resources/read', { uri: fullUri });
  const fullContents = fullReadMsg.result && fullReadMsg.result.contents;
  record('服务：resources/read 整本返回 {contents:[{uri,mimeType,text}]} 且内容非空',
    Array.isArray(fullContents) && fullContents.length === 1 &&
    fullContents[0].uri === fullUri && fullContents[0].mimeType === 'text/markdown' &&
    typeof fullContents[0].text === 'string' && fullContents[0].text.length > 4000,
    fullReadMsg.error || (fullContents && fullContents[0] && fullContents[0].text && fullContents[0].text.length));

  const chapterUri = expectedResources[1].uri;
  const chapterReadMsg = await rpc('resources/read', { uri: chapterUri });
  const chContents = chapterReadMsg.result && chapterReadMsg.result.contents;
  const expectedCh = readComponentResource(chapterUri);
  record('服务：resources/read 分章返回 {contents:[{uri,mimeType,text}]} 且与库切分一致',
    Array.isArray(chContents) && chContents.length === 1 &&
    chContents[0].uri === chapterUri && chContents[0].mimeType === 'text/markdown' &&
    chContents[0].text === expectedCh.text,
    chapterReadMsg.error || (chContents && chContents[0] && chContents[0].uri));

  const unknownUri = 'lceda-carrier://guide/component-basics/unknown-chapter-test';
  const unknownMsg = await rpc('resources/read', { uri: unknownUri });
  record('服务：resources/read 未知 URI 返回 error.code === -32002',
    Boolean(unknownMsg.error && unknownMsg.error.code === -32002 && String(unknownMsg.error.message).includes(unknownUri)),
    unknownMsg);

  const toolsMsg = await rpc('tools/list', {});
  record('服务：tools/list 恰好 7 个工具（数量不变）',
    Boolean(toolsMsg.result && Array.isArray(toolsMsg.result.tools) && toolsMsg.result.tools.length === 7),
    toolsMsg.result && toolsMsg.result.tools && toolsMsg.result.tools.map((t) => t.name));

  const promptsMsg = await rpc('prompts/list', {});
  record('服务：prompts/list 恰好 3 个提示词（数量不变）',
    Boolean(promptsMsg.result && Array.isArray(promptsMsg.result.prompts) && promptsMsg.result.prompts.length === 3),
    promptsMsg.result && promptsMsg.result.prompts && promptsMsg.result.prompts.map((p) => p.name));
}

async function main() {
  const expectedResources = testLibrary();
  try {
    await testServer(expectedResources);
  } finally {
    if (child && !child.killed) {
      try { child.stdin.end(); } catch {}
      child.kill();
    }
    for (const p of pending.values()) clearTimeout(p.timer);
    pending.clear();
  }
}

main().catch((err) => {
  failed++;
  console.log('[FAIL] 测试过程抛出异常: ' + (err && err.stack || err));
  if (stderrLog) console.log('server stderr: ' + stderrLog.slice(0, 1000));
}).finally(() => {
  if (child && !child.killed) child.kill();
  console.log('汇总: ' + passed + ' 通过, ' + failed + ' 失败');
  setTimeout(() => process.exit(failed ? 1 : 0), 200);
});
