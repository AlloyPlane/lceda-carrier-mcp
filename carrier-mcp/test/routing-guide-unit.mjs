// PCB 布线与电源完整性手册 + MCP resources 集成离线单元测试（纯 Node 零外部依赖，不连接嘉立创 EDA）。
// 运行：node test/routing-guide-unit.mjs

import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  listRoutingResources,
  readRoutingResource,
  CORE_ROUTING_RULES,
  FULL_ROUTING_GUIDE_URI
} from '../lib/routingGuide.mjs';
import { listComponentResources } from '../lib/componentGuide.mjs';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FULL_URI = 'lceda-carrier://guide/pcb-routing';
const EXPECTED_SLUGS = [
  'return-path',
  'power-pdn-via',
  'power-branch-jumper',
  'header-trace-geometry',
  'routing-lanes-aesthetics',
  'mounting-hole-copper',
  'vendor-datasheet-ref',
  'lceda-eda-api-pitfalls',
  'checklist-numbers-sources'
];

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
  const resources = listRoutingResources();
  record('库：资源总数 = 1 整本 + 9 分章 = 10 项', resources.length === 10, resources.length);

  record('库：每项都有 uri/name/description 且 mimeType=text/markdown',
    resources.every((r) => typeof r.uri === 'string' && r.uri.length > 0 &&
      typeof r.name === 'string' && r.name.length > 0 &&
      typeof r.description === 'string' && r.description.length > 0 &&
      r.mimeType === 'text/markdown'));

  const uris = resources.map((r) => r.uri);
  record('库：URI 全部唯一且前缀正确',
    new Set(uris).size === uris.length && uris[0] === FULL_URI &&
    EXPECTED_SLUGS.every((s, i) => uris[i + 1] === FULL_URI + '/' + s),
    uris);

  const expectedFullUri = FULL_ROUTING_GUIDE_URI;
  record('库：导出常量 FULL_ROUTING_GUIDE_URI 与约定一致', expectedFullUri === FULL_URI, expectedFullUri);

  const full = readRoutingResource(FULL_URI);
  record('库：整本可读、含分章 URI 目录且长度 > 6000 字符',
    Boolean(full && full.uri === FULL_URI && full.mimeType === 'text/markdown' &&
      full.text.length > 6000 && full.text.includes(FULL_URI + '/return-path')),
    full && full.text.length);

  let chaptersOk = true;
  for (const ch of resources.slice(1)) {
    const doc = readRoutingResource(ch.uri);
    if (!(doc && doc.uri === ch.uri && doc.mimeType === 'text/markdown' &&
      doc.text.trim().length > 500 && doc.text.startsWith('## ') && doc.text.includes('本质判断'))) {
      chaptersOk = false;
    }
  }
  record('库：9 个分章全部非空、带二级标题且含本质判断段', chaptersOk);

  const sampleTopics = ['3V3', 'PCA9685', '2.54', '80mil', '0.5mm', 'metallization=false', 'pcb_Drc.check', 'Saturn PCB Toolkit', 'ESP32-S3', '于争'];
  const fullText = full.text;
  record('库：关键数字/术语/来源覆盖完整', sampleTopics.every((k) => fullText.includes(k)),
    sampleTopics.filter((k) => !fullText.includes(k)));

  record('库：未知 URI 与空输入返回 null（不抛异常）',
    readRoutingResource('lceda-carrier://guide/pcb-routing/not-exist-999') === null &&
    readRoutingResource('lceda-carrier://guide/component-basics') === null &&
    readRoutingResource('') === null &&
    readRoutingResource(undefined) === null &&
    readRoutingResource(null) === null);

  record('库：CORE_ROUTING_RULES 为 8~10 条非空核心铁律',
    Array.isArray(CORE_ROUTING_RULES) && CORE_ROUTING_RULES.length >= 8 && CORE_ROUTING_RULES.length <= 10 &&
    CORE_ROUTING_RULES.every((s) => typeof s === 'string' && s.trim().length > 15),
    CORE_ROUTING_RULES && CORE_ROUTING_RULES.length);

  const compUris = new Set(listComponentResources().map((r) => r.uri));
  record('库：与元器件资源 URI 无冲突',
    listRoutingResources().every((r) => !compUris.has(r.uri)));

  const origCwd = process.cwd();
  try {
    process.chdir(os.tmpdir());
    const afterFull = readRoutingResource(FULL_URI);
    const afterCh = readRoutingResource(FULL_URI + '/power-branch-jumper');
    record('库：切换到临时 cwd 后读取整本与分章依然成功（不依赖 cwd）',
      Boolean(afterFull && afterFull.text.length > 6000 && afterCh && afterCh.text.length > 500 &&
        listRoutingResources().length === 10));
  } finally {
    process.chdir(origCwd);
  }

  return resources;
}

async function testServer(routingResources) {
  // 故意用 os.tmpdir() 作为子进程 cwd，验证 server.mjs 跨目录启动也能读到布线手册。
  child = spawn(process.execPath, [path.join(PKG_ROOT, 'server.mjs')], {
    cwd: os.tmpdir(),
    env: { ...process.env, LCEDA_PACKS_DIR: '' },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  });
  child.stdout.on('data', onData);
  child.stderr.on('data', (d) => { stderrLog += d.toString('utf8'); });

  const initMsg = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'routing-guide-unit', version: '1.0' } });
  const init = initMsg.result || {};
  record('服务：initialize capabilities.resources 存在',
    Boolean(init.capabilities && init.capabilities.resources), init.capabilities);
  record('服务：initialize instructions 注入「布线与验收铁律」与布线手册整本 URI',
    typeof init.instructions === 'string' &&
    init.instructions.includes('布线与验收铁律') &&
    init.instructions.includes('lceda-carrier://guide/pcb-routing'), init.instructions && init.instructions.length);
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  const listMsg = await rpc('resources/list', {});
  const expectedTotal = listComponentResources().length + routingResources.length;
  record('服务：resources/list 数量为元器件(10)+布线(10)=20，且与库合并结果完全一致',
    Boolean(listMsg.result && listMsg.result.resources.length === expectedTotal &&
      JSON.stringify(listMsg.result.resources) === JSON.stringify([...listComponentResources(), ...routingResources])),
    listMsg.error || (listMsg.result && listMsg.result.resources && listMsg.result.resources.length));

  const fullUri = routingResources[0].uri;
  const fullReadMsg = await rpc('resources/read', { uri: fullUri });
  const fullContents = fullReadMsg.result && fullReadMsg.result.contents;
  const expectedFull = readRoutingResource(fullUri);
  record('服务：resources/read 布线整本返回正确文本',
    Array.isArray(fullContents) && fullContents.length === 1 &&
    fullContents[0].uri === fullUri && fullContents[0].mimeType === 'text/markdown' &&
    fullContents[0].text === expectedFull.text);

  const chUri = FULL_URI + '/header-trace-geometry';
  const chReadMsg = await rpc('resources/read', { uri: chUri });
  const chContents = chReadMsg.result && chReadMsg.result.contents;
  record('服务：resources/read 布线分章返回正确文本',
    Array.isArray(chContents) && chContents.length === 1 &&
    chContents[0].uri === chUri && chContents[0].text === readRoutingResource(chUri).text);

  const compUri = 'lceda-carrier://guide/component-basics/resistors';
  const compReadMsg = await rpc('resources/read', { uri: compUri });
  record('服务：原有元器件分章 resources/read 仍可正常读取',
    Boolean(compReadMsg.result && compReadMsg.result.contents && compReadMsg.result.contents[0].text.includes('## ')));

  const unknownUri = 'lceda-carrier://guide/pcb-routing/unknown-chapter-test';
  const unknownMsg = await rpc('resources/read', { uri: unknownUri });
  record('服务：未知布线 URI 返回 error.code === -32002',
    Boolean(unknownMsg.error && unknownMsg.error.code === -32002 && String(unknownMsg.error.message).includes(unknownUri)),
    unknownMsg);

  const toolsMsg = await rpc('tools/list', {});
  record('服务：tools/list 恰好 7 个工具（数量与内容不变）',
    Boolean(toolsMsg.result && Array.isArray(toolsMsg.result.tools) && toolsMsg.result.tools.length === 7),
    toolsMsg.result && toolsMsg.result.tools && toolsMsg.result.tools.map((t) => t.name));

  const promptsMsg = await rpc('prompts/list', {});
  record('服务：prompts/list 恰好 3 个提示词（数量不变）',
    Boolean(promptsMsg.result && Array.isArray(promptsMsg.result.prompts) && promptsMsg.result.prompts.length === 3),
    promptsMsg.result && promptsMsg.result.prompts && promptsMsg.result.prompts.map((p) => p.name));
}

async function main() {
  const routingResources = testLibrary();
  try {
    await testServer(routingResources);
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
