// End-to-end test of lceda-carrier-mcp over REAL MCP stdio (spawns node server.mjs).
// Never touches any pre-existing user session. All sessions opened here are destroyed in finally.

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const report = { startedAt: new Date().toISOString(), steps: [], ok: false };
let child;
let msgId = 1;
let buf = Buffer.alloc(0);
const pending = new Map();
let stderrLog = '';
let verifySid = null;

function record(name, ok, detail) {
  report.steps.push({ name, ok, detail });
  console.log((ok ? '[PASS] ' : '[FAIL] ') + name + (ok ? '' : ' -> ' + JSON.stringify(detail).slice(0, 800)));
  if (!ok) throw new Error('E2E step failed: ' + name);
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
    if (buf.toString('utf8', 0, 15).toLowerCase().startsWith('content-length:')) {
      const he = buf.indexOf('\r\n\r\n');
      if (he < 0) return;
      const m = buf.toString('utf8', 0, he).match(/content-length:\s*(\d+)/i);
      const len = parseInt(m[1], 10);
      if (buf.length < he + 4 + len) return;
      const body = JSON.parse(buf.toString('utf8', he + 4, he + 4 + len));
      buf = buf.subarray(he + 4 + len);
      dispatch(body);
    } else {
      const nl = buf.indexOf(10);
      if (nl < 0) return;
      const line = buf.toString('utf8', 0, nl).trim();
      buf = buf.subarray(nl + 1);
      if (!line) continue;
      dispatch(JSON.parse(line));
    }
  }
}

function rpc(method, params, timeoutMs = 120000) {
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

async function callTool(name, args = {}, timeoutMs = 120000) {
  const res = await rpc('tools/call', { name, arguments: args }, timeoutMs);
  const text = res.content && res.content[0] && res.content[0].text;
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { parsed = { rawText: text }; }
  return { isError: Boolean(res.isError), data: parsed };
}

function cli(args, timeoutMs = 60000) {
  const exe = process.env.LCEDA_PRO_EXE || 'D:\\LCEDA-Pro-4.1.148\\lceda-pro.exe';
  const out = execFileSync(exe, args, { encoding: 'utf8', windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(out);
}

async function main() {
  child = spawn(process.execPath, [path.join(PKG_ROOT, 'server.mjs')], {
    cwd: PKG_ROOT,
    env: { ...process.env },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  });
  child.stdout.on('data', onData);
  child.stderr.on('data', (d) => { stderrLog += d.toString('utf8'); });

  const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'e2e-test', version: '1.0' } });
  record('initialize', init.serverInfo && init.serverInfo.name === 'lceda-carrier-mcp', init);
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  const tl = await rpc('tools/list', {});
  const toolNames = (tl.tools || []).map((t) => t.name).sort();
  const expectedTools = ['auto_route_pcb', 'build_carrier_pcb', 'check_environment', 'list_block_packs', 'list_slot_packs', 'run_eda_js', 'validate_wiring_table'];
  record('tools/list 返回 7 个工具', JSON.stringify(toolNames) === JSON.stringify(expectedTools), toolNames);

  const envRes = await callTool('check_environment');
  record('check_environment 环境检查', envRes.data.ok === true && envRes.data.packCount >= 7 && envRes.data.invalidPackFiles.length === 0, envRes.data);
  report.env = envRes.data;

  const packsRes = await callTool('list_slot_packs');
  record('list_slot_packs 模块包齐全', packsRes.data.count >= 7 && packsRes.data.packs.some((p) => p.id === 'bts7960-ctrl-2x4'), packsRes.data.count);

  const negCases = [
    {
      name: 'B+ 大电流网络禁入卡槽',
      plan: { projectName: 'NEG_B', options: { allowUnverifiedPinout: true }, slots: [{ id: '电机', pack: 'bts7960-ctrl-2x4' }], nets: [{ name: 'B+', pins: ['电机.1'] }] },
      expectErr: '大电流'
    },
    {
      name: '未核实针序默认拦截（MPU6050）',
      plan: { projectName: 'NEG_PIN', slots: [{ id: '陀螺仪', pack: 'mpu6050-gy521-8p' }], nets: [{ name: 'I2C_SDA', pins: ['陀螺仪.SDA', '陀螺仪.SCL'] }] },
      expectErr: '针序未核实'
    },
    {
      name: '音频暂定孔数默认拦截',
      plan: { projectName: 'NEG_AUD', options: { allowUnverifiedPinout: true }, slots: [{ id: '音频', pack: 'audio-ics43434-max98357-10p' }], nets: [{ name: 'A1', pins: ['音频.1', '音频.2'] }] },
      expectErr: '机械孔数'
    },
    {
      name: '同一物理脚分到两个网络拦截',
      plan: { projectName: 'NEG_DUP', options: { allowUnverifiedPinout: true }, slots: [{ id: '陀螺仪', pack: 'mpu6050-gy521-8p' }], nets: [{ name: 'N1', pins: ['陀螺仪.3'] }, { name: 'N2', pins: ['陀螺仪.3'] }] },
      expectErr: '同一个物理脚'
    },
    {
      name: '未知信号名报错并列出可选信号',
      plan: { projectName: 'NEG_SIG', slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }], nets: [{ name: 'N1', pins: ['主控.IO999', '主控.IO7'] }] },
      expectErr: '可选信号名'
    },
    {
      name: 'build_carrier_pcb 在连线表非法时直接拒绝、不碰 EDA',
      tool: 'build_carrier_pcb',
      plan: { projectName: 'NEG_BUILD', options: { allowUnverifiedPinout: true }, slots: [{ id: '电机', pack: 'bts7960-ctrl-2x4' }], nets: [{ name: 'M-', pins: ['电机.RPWM'] }] },
      expectErr: '大电流',
      stageValidate: true
    }
  ];
  for (const nc of negCases) {
    const res = await callTool(nc.tool || 'validate_wiring_table', { plan: nc.plan });
    const errText = (res.data.errors || []).join(' | ');
    const ok = res.data.ok === false && errText.includes(nc.expectErr) && (!nc.stageValidate || res.data.stage === 'validate');
    record('负向安全测试：' + nc.name, ok, res.data);
  }

  const customDir = path.join(PKG_ROOT, 'work', 'test-custom-pack');
  fs.mkdirSync(customDir, { recursive: true });
  const customPack = {
    id: 'test-custom-8p',
    name: '外部目录自定义8P测试包',
    pinoutVerified: true,
    mechanicsVerified: true,
    silkTitle: 'CUSTOM8P',
    instances: [{ subKey: 'MAIN', lcsc: 'C2833314', pinCount: 8, sizeMm: [24, 6], relCenterMm: [12, 5], pinMap: { 1: 'S1', 2: 'S2', 3: 'S3', 4: 'S4', 5: 'S5', 6: 'S6', 7: 'GND', 8: 'VCC' } }]
  };
  fs.writeFileSync(path.join(customDir, 'custom.json'), JSON.stringify(customPack, null, 2));
  const customRes = await callTool('list_slot_packs', { packsDirs: [customDir] });
  const cp = customRes.data.packs.find((p) => p.id === 'test-custom-8p');
  record('外部目录新增模块包（不改核心代码）', Boolean(cp && cp.pinoutVerified === true && cp.instances[0].pinCount === 8), cp ? cp.id : customRes.data);

  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
  const projectName = 'TEST_MCP插排_' + stamp;
  const shotOut = path.join(PKG_ROOT, 'work', projectName + '.png');
  const plan = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'examples', 'wiring-s3-mpu-pca-bts.json'), 'utf8'));
  plan.projectName = projectName;
  plan.options.headless = true;
  plan.options.isolatedSession = true;
  plan.options.keepSessionOpen = false;

  const vPos = await callTool('validate_wiring_table', { plan });
  record('正向连线表 validate_wiring_table 通过', vPos.data.ok === true && vPos.data.summary.physicalComponentCount === 5, vPos.data);

  const sessionsBefore = cli(['session', 'list']).value || [];
  const userAliveBefore = sessionsBefore.filter((s) => s.status === 'alive').map((s) => s.sessionId);

  console.log('>>> 开始调用 build_carrier_pcb 真实生成（独立隐藏会话，最长约 3~6 分钟）...');
  const buildRes = await callTool('build_carrier_pcb', { plan, screenshotPath: shotOut }, 900000);
  const b = buildRes.data;
  fs.writeFileSync(path.join(PKG_ROOT, 'work', 'last-build-result.json'), JSON.stringify(b, null, 2));
  report.build = b;
  record('build_carrier_pcb 返回成功', b.ok === true, b);
  record('PCB 焊盘网络逐个核对 0 不一致', b.netVerification && b.netVerification.ok === true && b.netVerification.mismatches.length === 0, b.netVerification);
  record('自动布线执行成功', b.autoRouting && b.autoRouting.success === true, b.autoRouting || b.autoRouteError);
  record('工程文件已写入磁盘', Boolean(b.projectFile && fs.existsSync(b.projectFile)), { projectFile: b.projectFile, projectDir: b.projectDir });

  const sessionsAfter = cli(['session', 'list']).value || [];
  const bSid = b.session && b.session.sessionId;
  const ownedStillAlive = b.session && b.session.isolated && sessionsAfter.some((s) => s.sessionId === bSid && s.status === 'alive');
  record('独立构建会话已自动销毁关闭', b.session.closedAfterBuild === true && !ownedStillAlive, b.session);
  const userStillAlive = userAliveBefore.filter((id) => sessionsAfter.some((s) => s.sessionId === id && s.status === 'alive'));
  record('原有用户会话未被关闭', userStillAlive.length === userAliveBefore.length, { before: userAliveBefore.length, after: userStillAlive.length });

  console.log('>>> 重新从磁盘打开工程，独立核对焊盘网络与丝印并截图...');
  try {
    const opened = cli(['open', '--path', b.projectFile, '--headless', 'true'], 120000).value;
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
      'const summary = {};',
      'let totalPads = 0;',
      'for (const c of comps) {',
      '  const des = c.getState_Designator();',
      '  const pads = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId())) || [];',
      '  totalPads += pads.length;',
      '  const nets = pads.map((p) => p.getState_Net()).filter(Boolean);',
      '  summary[des] = { padCount: pads.length, netCount: nets.length, sampleNet: nets[0] || null };',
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
      'return { compCount: comps.length, totalPads: totalPads, summary: summary, texts: texts, b64: b64 };'
    ].join('\n');
    const vr = await callTool('run_eda_js', { sessionId: verifySid, args: { pcbUuid: b.pcbUuid }, code, timeoutMs: 120000 }, 150000);
    if (!vr.data || vr.data.ok === false) throw new Error('重开复核 run_eda_js 失败: ' + JSON.stringify(vr.data));
    const val = vr.data.value || {};
    const totalNetCount = Object.values(val.summary || {}).reduce((a, x) => a + x.netCount, 0);
    report.reopenVerify = { compCount: val.compCount, totalPads: val.totalPads, totalNetCount, summary: val.summary, texts: (val.texts || []).filter((t) => /[一-龥]/.test(t || '')) };
    record('重新打开工程后器件与焊盘网络持久保存', val.compCount === 5 && val.totalPads === 66 && Object.values(val.summary || {}).every((x) => x.netCount > 0) && totalNetCount === 21, report.reopenVerify);
    record('中文丝印 针序待核/顺序待核 未乱码', Array.isArray(val.texts) && val.texts.includes('针序待核') && val.texts.includes('顺序待核'), val.texts);
    if (val.b64) fs.writeFileSync(shotOut, Buffer.from(val.b64, 'base64'));
    record('实测截图 PNG 已保存', fs.existsSync(shotOut) && fs.statSync(shotOut).size > 10000, { shotOut, size: fs.existsSync(shotOut) ? fs.statSync(shotOut).size : 0 });
  } finally {
    if (verifySid) { try { cli(['session', 'close', '--session', verifySid, '--destroy', 'true']); } catch {} verifySid = null; }
  }

  report.ok = true;
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(PKG_ROOT, 'work', 'e2e-report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('ALL E2E PASSED.');
}

main().catch((err) => {
  report.ok = false;
  report.error = String(err && err.stack || err);
  report.stderrLog = stderrLog;
  try {
    fs.mkdirSync(path.join(PKG_ROOT, 'work'), { recursive: true });
    fs.writeFileSync(path.join(PKG_ROOT, 'work', 'e2e-report.json'), JSON.stringify(report, null, 2));
  } catch {}
  console.error('E2E ERROR:', err);
  process.exitCode = 1;
}).finally(async () => {
  if (verifySid) { try { cli(['session', 'close', '--session', verifySid, '--destroy', 'true']); } catch {} }
  if (child && !child.killed) child.kill();
  setTimeout(() => process.exit(process.exitCode || 0), 500);
});
