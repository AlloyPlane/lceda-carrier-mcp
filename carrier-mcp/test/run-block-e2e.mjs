// E2E test on LCEDA Pro 4.1.148 via REAL MCP stdio: circuit block + ESP32 slot board.
// Never touches user GUI sessions. All sessions opened by build are isolated headless and destroyed.

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = process.env.LCEDA_PRO_EXE || 'D:\\LCEDA-Pro-4.1.148\\lceda-pro.exe';
const report = { startedAt: new Date().toISOString(), exe: EXE, steps: [], ok: false };
let child;
let msgId = 1;
let buf = Buffer.alloc(0);
let stderrLog = '';
const pending = new Map();
let verifySid = null;

function record(name, ok, detail) {
  report.steps.push({ name, ok, detail });
  console.log((ok ? '[PASS] ' : '[FAIL] ') + name + (ok ? '' : ' -> ' + JSON.stringify(detail).slice(0, 900)));
  if (!ok) throw new Error('E2E step failed: ' + name);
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
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, reject, timer } = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(timer);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    } catch {}
  }
}

function rpc(method, params, timeoutMs = 180000) {
  const id = msgId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error('RPC timeout: ' + method)); }
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

async function callTool(name, args = {}, timeoutMs = 180000) {
  const res = await rpc('tools/call', { name, arguments: args }, timeoutMs);
  const text = res.content && res.content[0] && res.content[0].text;
  let data = null;
  try { data = JSON.parse(text); } catch { data = { rawText: text }; }
  return { isError: Boolean(res.isError), data };
}

function cli(args, timeoutMs = 60000) {
  const out = execFileSync(EXE, args, { encoding: 'utf8', windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(out);
}

function aliveSessions() {
  const parsed = cli(['session', 'list']);
  const list = parsed.value || parsed.sessions || (Array.isArray(parsed) ? parsed : []);
  return list.filter((s) => s && s.status === 'alive');
}

async function main() {
  child = spawn(process.execPath, [path.join(PKG_ROOT, 'server.mjs')], {
    cwd: PKG_ROOT,
    env: { ...process.env, LCEDA_PRO_EXE: EXE },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  });
  child.stdout.on('data', onData);
  child.stderr.on('data', (d) => { stderrLog += d.toString('utf8'); });

  const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'block-e2e', version: '1.0' } });
  record('initialize 返回版本 1.1.0 且携带给 AI 的开工说明 instructions', init.serverInfo?.version === '1.1.0' && typeof init.instructions === 'string' && init.instructions.includes('list_block_packs'), { serverInfo: init.serverInfo });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  const tl = await rpc('tools/list', {});
  record('tools/list 返回 7 个工具', tl.tools?.length === 7 && tl.tools.some((t) => t.name === 'list_block_packs'), tl.tools?.map((t) => t.name));

  const bps = (await callTool('list_block_packs')).data;
  const psu = (bps.blockPacks || []).find((b) => b.id === 'ams1117-5v-to-3v3-ind');
  record('list_block_packs 能找到 AMS1117 电源区块并列出 3 个对外端口', Boolean(psu && psu.ports.length === 3 && psu.verifiedLevel === 'L0-reference'), psu ? { ports: psu.ports.map((p) => p.name) } : bps);

  const aliveBefore = aliveSessions().length;
  const env = (await callTool('check_environment')).data;
  record('check_environment 默认指向 4.1.148 且无存活会话被误占', env.exePath.includes('4.1.148') && env.aliveSessions.length === 0, { exePath: env.exePath, aliveSessions: env.aliveSessions });

  const plan = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'examples', 'wiring-block-psu-esp32.json'), 'utf8'));
  plan.projectName = '示例_电源区块混拼_' + new Date().toISOString().replace(/\D/g, '').slice(0, 14);

  const neg = (await callTool('build_carrier_pcb', { plan, autoRoute: true })).data;
  const aliveAfterNeg = aliveSessions().length;
  record('负向：未同意放行未实测区块时 build 在 validate 阶段拦截，返回 issues 且不新建任何 EDA 会话',
    neg.ok === false && neg.stage === 'validate' && Array.isArray(neg.issues) && neg.issues.some((i) => i.code === 'PINOUT_UNVERIFIED') && aliveAfterNeg === aliveBefore,
    { ok: neg.ok, stage: neg.stage, errors: neg.errors, aliveBefore, aliveAfterNeg });

  const shotBuild = path.join(PKG_ROOT, 'work', 'screenshots', 'block-4148-psu-esp32-build.png');
  const shotReopen = path.join(PKG_ROOT, 'work', 'screenshots', 'block-4148-psu-esp32-reopen.png');
  fs.mkdirSync(path.dirname(shotBuild), { recursive: true });

  const t0 = Date.now();
  const built = (await callTool('build_carrier_pcb', {
    plan,
    allowUnverifiedPinout: true,
    autoRoute: true,
    screenshotPath: shotBuild
  }, 900000)).data;
  report.buildDurationSec = Math.round((Date.now() - t0) / 1000);
  report.buildResult = built;

  record('正向：stage === done 且 ok === true', built.ok === true && built.stage === 'done', { ok: built.ok, stage: built.stage, warnings: built.warnings, autoRouteError: built.autoRouteError });
  record('正向：逐焊盘网络核对通过（mismatches 为空且核对数=18）', Boolean(built.netVerification && built.netVerification.ok === true && built.netVerification.mismatches.length === 0 && built.netVerification.checked === 18), built.netVerification);
  record('正向：自动布线成功', Boolean(built.autoRouting && built.autoRouting.success === true), built.autoRouting);
  record('正向：区块5个零件自动分到 U1/C1/C2/R1/D1 位号', ['U1', 'C1', 'C2', 'R1', 'D1'].every((d) => (built.designators || []).some((x) => x.designator === d)), built.designators);
  record('正向：构建独立会话已自动销毁且存活会话数不变', built.session?.closedAfterBuild === true && aliveSessions().length === aliveBefore, built.session);

  console.log('>>> 重新从磁盘打开工程，回读 PCB 丝印与内部网络并截图...');
  const opened = cli(['open', '--path', built.projectFile, '--headless', 'true'], 120000).value;
  verifySid = opened.sessionId;
  const code = [
    'const A = __CLI__.args;',
    'const sleep = (ms) => new Promise((r) => setTimeout(r, ms));',
    'try { if (eda.dmt_Project.waitForReady) await eda.dmt_Project.waitForReady(); } catch (e) {}',
    'let ready = false;',
    'for (let i = 0; i < 15; i++) {',
    '  try { const info = await eda.dmt_Project.getCurrentProjectInfo(); if (info && info.data && info.data.some((x) => x.pcb && x.pcb.uuid === A.pcbUuid)) { ready = true; break; } } catch (e) {}',
    '  await sleep(1500);',
    '}',
    'if (!ready) throw new Error("当前会话未加载目标 PCB 所属工程");',
    'const tabId = await eda.dmt_EditorControl.openDocument(A.pcbUuid);',
    'await eda.dmt_EditorControl.waitForDocumentReady(tabId, 30000);',
    'await eda.dmt_EditorControl.activateDocument(tabId);',
    'await sleep(3000);',
    'const comps = (await eda.pcb_PrimitiveComponent.getAll()) || [];',
    'const padNetsByDes = {};',
    'let totalPads = 0;',
    'for (const c of comps) {',
    '  const des = c.getState_Designator();',
    '  const pads = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId())) || [];',
    '  totalPads += pads.length;',
    '  padNetsByDes[des] = pads.map((p) => p.getState_Net()).filter(Boolean);',
    '}',
    'const ss = (await eda.pcb_PrimitiveString.getAll()) || [];',
    'const texts = ss.map((s) => { try { return s.getState_Text(); } catch (e) { return ""; } });',
    'let b64 = null;',
    'try {',
    '  await eda.dmt_EditorControl.activateDocument(tabId);',
    '  await eda.dmt_EditorControl.zoomToAllPrimitives(tabId);',
    '  await sleep(2500);',
    '  const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(tabId);',
    '  const bytes = new Uint8Array(await blob.arrayBuffer());',
    '  let bin = ""; const chunk = 0x8000;',
    '  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));',
    '  b64 = btoa(bin);',
    '} catch (e) { b64 = null; }',
    'return { compCount: comps.length, totalPads: totalPads, padNetsByDes: padNetsByDes, texts: texts, b64: b64 };'
  ].join('\n');
  const vr = (await callTool('run_eda_js', { sessionId: verifySid, args: { pcbUuid: built.pcbUuid }, code, timeoutMs: 120000 }, 150000)).data;
  const val = vr.value || {};
  report.reopenVerify = { compCount: val.compCount, totalPads: val.totalPads, padNetsByDes: val.padNetsByDes, texts: val.texts };

  record('重开工程后共 7 个 PCB 器件且所有器件都有已分配网络的焊盘',
    val.compCount === 7 && Object.keys(val.padNetsByDes || {}).length === 7 && Object.values(val.padNetsByDes || {}).every((arr) => arr.length > 0),
    { compCount: val.compCount, padNetsByDes: val.padNetsByDes });

  const silkTexts = val.texts || [];
  record('重开后 PCB 实际丝印包含“参考图未实测”和区块标题“AMS1117-3V3”',
    silkTexts.includes('参考图未实测') && silkTexts.includes('AMS1117-3V3'),
    silkTexts.filter((t) => /[一-龥A-Za-z]/.test(t || '')));

  const r1Nets = val.padNetsByDes?.R1 || [];
  const dNets = val.padNetsByDes?.D1 || [];
  const uNets = val.padNetsByDes?.U1 || [];
  const sharedInternal = r1Nets.filter((n) => dNets.includes(n) && /^NINT_/.test(n));
  record('区块内部限流回路（R1 与 D1 之间）在 PCB 焊盘上同网络、为自动内部网络 NINT_* 且与 U1 其它网络隔离',
    sharedInternal.length === 1 && !uNets.includes(sharedInternal[0]),
    { sharedInternal, r1Nets, dNets });

  if (val.b64) fs.writeFileSync(shotReopen, Buffer.from(val.b64, 'base64'));
  record('重开后实测截图已保存', fs.existsSync(shotReopen) && fs.statSync(shotReopen).size > 10000, { shotReopen, size: fs.existsSync(shotReopen) ? fs.statSync(shotReopen).size : 0 });

  report.ok = true;
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(PKG_ROOT, 'work', 'e2e-block-4148-report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('\nBLOCK E2E ALL PASSED in ' + report.buildDurationSec + 's');
}

main().catch((err) => {
  report.ok = false;
  report.error = String(err && err.stack || err);
  if (stderrLog) report.stderrTail = stderrLog.slice(-2000);
  try { fs.writeFileSync(path.join(PKG_ROOT, 'work', 'e2e-block-4148-report.json'), JSON.stringify(report, null, 2), 'utf8'); } catch {}
  console.error('BLOCK E2E FAILED:', err.message || err);
}).finally(() => {
  if (verifySid) { try { cli(['session', 'close', '--session', verifySid, '--destroy', 'true']); } catch {} verifySid = null; }
  if (child && !child.killed) child.kill();
  setTimeout(() => process.exit(report.ok ? 0 : 1), 500);
});
