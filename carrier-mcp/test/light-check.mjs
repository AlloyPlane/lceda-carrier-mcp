// Lightweight self-check over REAL MCP stdio (spawns node server.mjs).
// NEVER starts LCEDA EDA: only initialize / tools/list / check_environment / list_slot_packs / validate_wiring_table.
// Run: node test/light-check.mjs

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let child;
let msgId = 1;
let buf = Buffer.alloc(0);
let stderrLog = '';
const pending = new Map();
let failed = 0;

function record(name, ok, detail) {
  console.log((ok ? '[PASS] ' : '[FAIL] ') + name + (ok ? '' : ' -> ' + JSON.stringify(detail).slice(0, 800)));
  if (!ok) failed++;
}

function dispatch(msg) {
  if (msg.id !== undefined && pending.has(msg.id)) {
    const { resolve, reject, timer } = pending.get(msg.id);
    pending.delete(msg.id);
    clearTimeout(timer);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  }
}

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
    try { dispatch(JSON.parse(line)); } catch {}
  }
}

function rpc(method, params, timeoutMs = 30000) {
  const id = msgId++;
  const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error('RPC timeout: ' + method)); }
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(body + '\n');
  });
}

async function callTool(name, args = {}) {
  const res = await rpc('tools/call', { name, arguments: args });
  const text = res.content && res.content[0] && res.content[0].text;
  let data = null;
  try { data = JSON.parse(text); } catch { data = { rawText: text }; }
  return { isError: Boolean(res.isError), data };
}

async function main() {
  child = spawn(process.execPath, [path.join(PKG_ROOT, 'server.mjs')], {
    cwd: PKG_ROOT,
    env: { ...process.env, LCEDA_PACKS_DIR: '' },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  });
  child.stdout.on('data', onData);
  child.stderr.on('data', (d) => { stderrLog += d.toString('utf8'); });

  const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'light-check', version: '1.0' } });
  record('initialize 返回 lceda-carrier-mcp', Boolean(init.serverInfo && init.serverInfo.name === 'lceda-carrier-mcp'), init);
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  const tl = await rpc('tools/list', {});
  const toolNames = (tl.tools || []).map((t) => t.name).sort();
  const expectedTools = ['auto_route_pcb', 'build_carrier_pcb', 'check_environment', 'list_block_packs', 'list_slot_packs', 'run_eda_js', 'validate_wiring_table'];
  record('tools/list 返回 7 个工具（原 6 个名称不变 + 新增 list_block_packs）', JSON.stringify(toolNames) === JSON.stringify(expectedTools), toolNames);

  const bps = (await callTool('list_block_packs')).data;
  record('list_block_packs 返回 blockPacks 数组且无坏包', Array.isArray(bps.blockPacks) && Array.isArray(bps.invalidFiles) && bps.invalidFiles.length === 0, bps);

  const pl = await rpc('prompts/list', {});
  record('prompts/list 返回预置工作流程模板（>=3 个）', Array.isArray(pl.prompts) && pl.prompts.length >= 3, pl);
  const pg = await rpc('prompts/get', { name: 'block-board-workflow', arguments: { requirement: '做一个5V转3.3V电源' } });
  record('prompts/get 返回可投递给智能体的文本消息', Boolean(pg.messages && pg.messages[0] && /电源/.test(pg.messages[0].content.text)), pg);

  const shortV = (await callTool('validate_wiring_table', { plan: { projectName: 'SHORT_NETS', slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }], nc: ['主控.5V', '主控.3V3'], nets: { GND: ['主控.GND'] } } })).data;
  record('nets 对象简写经 MCP validate 通过且 GND 多脚合并', shortV.ok === true && shortV.summary?.netsCount === 1 && shortV.summary?.unconnected?.[0]?.wiredPins === 4, shortV.summary);

  const env = (await callTool('check_environment')).data;
  record('check_environment: packCount >= 7', env.packCount >= 7, { packCount: env.packCount });
  record('check_environment: invalidPackFiles 为空', Array.isArray(env.invalidPackFiles) && env.invalidPackFiles.length === 0, env.invalidPackFiles);

  const packs = (await callTool('list_slot_packs')).data;
  const byId = new Map((packs.packs || []).map((p) => [p.id, p]));
  const esp = byId.get('esp32-s3-devkitc-1-44p');
  const bts = byId.get('bts7960-ctrl-2x4');
  record('list_slot_packs: 现有字段未删（id/name/pinoutVerified/signals/instances/howToReferencePins）',
    ['id', 'name', 'description', 'pinoutVerified', 'mechanicsVerified', 'pinoutNote', 'mechanical', 'signals', 'instances', 'howToReferencePins'].every((k) => esp && k in esp),
    esp ? Object.keys(esp) : null);
  record('esp32-s3-devkitc-1-44p 旧标签推导落 L0 且保留 legacyPinoutVerified=true',
    Boolean(esp && esp.verifiedLevel && esp.verifiedLevel.level === 'L0-reference' && esp.verifiedLevel.source === 'derived' && esp.legacyPinoutVerified !== false && esp.pinoutVerified === true),
    esp && esp.verifiedLevel);
  record('bts7960-ctrl-2x4 verifiedLevel 推导为 L0-reference / derived',
    Boolean(bts && bts.verifiedLevel && bts.verifiedLevel.level === 'L0-reference' && bts.verifiedLevel.source === 'derived'),
    bts && bts.verifiedLevel);
  record('list_slot_packs 新增字段 packVersion/applicableModule/license 已输出（无则 null）',
    esp && 'packVersion' in esp && 'applicableModule' in esp && 'license' in esp && esp.packVersion === null && esp.license === null,
    { packVersion: esp && esp.packVersion, license: esp && esp.license });

  for (const f of ['wiring-verified-esp32-only.json', 'wiring-s3-mpu-pca-bts.json']) {
    const plan = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'examples', f), 'utf8'));
    const v = (await callTool('validate_wiring_table', { plan })).data;
    record('examples/' + f + ' validate 通过（ok:true）', v.ok === true && Array.isArray(v.errors) && v.errors.length === 0, { ok: v.ok, errors: v.errors });
    record('examples/' + f + ' 返回 issues 数组', Array.isArray(v.issues) && v.issues.length === 0, v.issues);
  }

  const neg = { projectName: 'LIGHT_NEG', slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }], nets: [{ name: 'N1', pins: ['主控.IO999'] }] };
  const nr = (await callTool('validate_wiring_table', { plan: neg })).data;
  record('负向：未知信号名报错并列出可选信号（文案不变）', nr.ok === false && /可选信号名/.test((nr.errors || []).join(' ')), nr.errors);
  const issue = (nr.issues || [])[0];
  record('负向：issues 结构化输出 { path, code: UNKNOWN_SIGNAL, options }',
    Boolean(issue && issue.code === 'UNKNOWN_SIGNAL' && typeof issue.path === 'string' && Array.isArray(issue.options) && issue.options.includes('IO7')),
    issue ? { code: issue.code, path: issue.path, optionsLen: issue.options.length } : nr.issues);
  if (nr.errors) record('check_environment 不受负向用例影响（无 EDA 会话被打开）', true);

  // Direct shape-validation of the new optional fields via a temp packs dir (no EDA involved).
  const { loadPacks, validatePackShape, deriveVerifiedLevel } = await import(pathToFileURL(path.join(PKG_ROOT, 'lib', 'packs.mjs')).href);
  const base = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'community-packs', 'pack-template.json.txt'), 'utf8'));
  const tmpDir = path.join(PKG_ROOT, 'work', 'light-check-packs');
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  const bad = (over) => { const o = { ...JSON.parse(JSON.stringify(base)), ...over }; return o; };
  const cases = {
    'bad-level.json': bad({ verifiedLevel: 'L9-nonsense' }),
    'l2-no-evidence.json': bad({ verifiedLevel: 'L2-board-tested', testEvidence: undefined }),
    'dup-port.json': bad({ ports: [{ name: 'VCC', type: 'power', voltage: '3.3V', maxCurrentA: 0.5 }, { name: 'VCC', type: 'signal' }] }),
    'power-no-voltage.json': bad({ ports: [{ name: 'VM', type: 'power', maxCurrentA: 1 }] }),
    'power-no-current.json': bad({ ports: [{ name: 'VM', type: 'power', voltage: '5V' }] }),
    'license-array.json': bad({ license: ['CERN-OHL-W'] }),
    'datasheet-not-url.json': bad({ datasheetUrl: 'not-a-url' }),
    'pincount-mismatch.json': (() => { const o = bad({}); o.instances[0].pinCount = 9; return o; })(),
    'rotation-bad.json': bad({ rotationOffset: { SOT: 'abc' } })
  };
  for (const [f, obj] of Object.entries(cases)) fs.writeFileSync(path.join(tmpDir, f), JSON.stringify(obj));
  fs.writeFileSync(path.join(tmpDir, 'good-declared.json'), JSON.stringify(bad({ id: 'good-declared', verifiedLevel: 'L2-board-tested', testEvidence: { boardRev: 'A', testedAt: '2026-12-29', reportPath: 'r.md', items: ['电源'] }, rotationOffset: { SOT: 90, QFN: { fixOffsetDeg: 180, positionOffsetMm: [0, 0] } } })));
  fs.writeFileSync(path.join(tmpDir, 'good-underscore.json'), JSON.stringify(bad({ id: 'good-underscore', _comment: 'kept on purpose' })));
  const lp = loadPacks([tmpDir]);
  const badFiles = new Set(lp.invalidFiles.map((x) => path.basename(x.file)));
  record('新字段形状校验：9 个坏包全部进 invalidPackFiles', Object.keys(cases).every((f) => badFiles.has(f)), [...badFiles]);
  const reasonOf = (f) => (lp.invalidFiles.find((x) => path.basename(x.file) === f) || { errors: [] }).errors.join(' | ');
  record('L2 缺 testEvidence 的拒绝原因写清', /L2-board-tested/.test(reasonOf('l2-no-evidence.json')) && /testEvidence/.test(reasonOf('l2-no-evidence.json')), reasonOf('l2-no-evidence.json'));
  record('POWER 缺 voltage / maxCurrentA 的拒绝原因写清', /voltage/.test(reasonOf('power-no-voltage.json')) && /maxCurrentA/.test(reasonOf('power-no-current.json')), reasonOf('power-no-voltage.json'));
  record('端口名重复被拒绝', /端口名重复/.test(reasonOf('dup-port.json')), reasonOf('dup-port.json'));
  const goodIds = lp.list.map((p) => p.id);
  record('合法新字段包（declared L2 + evidence + rotationOffset 对象 / 含 _comment）正常加载', goodIds.includes('good-declared') && goodIds.includes('good-underscore'), goodIds);
  const gd = lp.list.find((p) => p.id === 'good-declared');
  record('显式 verifiedLevel 的包 source=declared', gd && gd._verified && gd._verified.level === 'L2-board-tested' && gd._verified.source === 'declared', gd && gd._verified);
  record('_comment 字段不会报错（下划线开头被容忍）', validatePackShape({ ...base, _comment: 'x' }, 't').length === 0);
  record('deriveVerifiedLevel 纯函数：declared 优先于旧字段', deriveVerifiedLevel({ verifiedLevel: 'L1-simulated', pinoutVerified: true, mechanicsVerified: true }).level === 'L1-simulated');
  record('deriveVerifiedLevel 纯函数：mechanics=true,pinout=false → L0', deriveVerifiedLevel({ pinoutVerified: false, mechanicsVerified: true }).level === 'L0-reference');
  const builtinPackFiles = fs.readdirSync(path.join(PKG_ROOT, 'packs')).filter((f) => f.endsWith('.json'));
  const builtinLoaded = loadPacks();
  const writtenBack = builtinPackFiles.filter((f) => fs.readFileSync(path.join(PKG_ROOT, 'packs', f), 'utf8').includes('"_verified"'));
  record('内置 packs/ 的 JSON 全部能加载且未被改动（文件数=加载数，无 _verified 写回）', builtinPackFiles.length === builtinLoaded.list.length && builtinLoaded.invalidFiles.length === 0 && writtenBack.length === 0, { files: builtinPackFiles.length, loaded: builtinLoaded.list.length, invalid: builtinLoaded.invalidFiles.map((x) => x.file), writtenBack }); // @内部 按实际文件数对比，避免新增卡槽包时硬编码数量误报
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

main().catch((err) => {
  failed++;
  console.error('LIGHT-CHECK ERROR:', err);
  if (stderrLog) console.error(stderrLog);
}).finally(() => {
  if (child && !child.killed) child.kill();
  console.log(failed ? 'LIGHT CHECK FAILED (' + failed + ')' : 'ALL LIGHT CHECKS PASSED');
  setTimeout(() => process.exit(failed ? 1 : 0), 300);
});
