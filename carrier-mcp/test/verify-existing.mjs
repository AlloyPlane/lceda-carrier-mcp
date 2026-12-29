// Standalone verification of an ALREADY built project via MCP stdio run_eda_js.
// Usage: node test/verify-existing.mjs [last-build-result.json 路径]
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const b = JSON.parse(fs.readFileSync(process.argv[2] || path.join(PKG_ROOT, 'work', 'last-build-result.json'), 'utf8'));
const exe = process.env.LCEDA_PRO_EXE || 'D:\\LCEDA-Pro\\lceda-pro.exe';

const child = spawn(process.execPath, [path.join(PKG_ROOT, 'server.mjs')], { cwd: PKG_ROOT, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
let buf = ''; let idSeq = 1; const pending = new Map();
child.stdout.on('data', (d) => {
  buf += d.toString('utf8');
  let idx;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim(); buf = buf.slice(idx + 1);
    if (!line) continue;
    const m = JSON.parse(line);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  }
});
function rpc(method, params, timeoutMs = 180000) {
  const id = idSeq++;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('rpc timeout')), timeoutMs);
    pending.set(id, (m) => { clearTimeout(t); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
async function callTool(name, args, timeoutMs) {
  const r = await rpc('tools/call', { name, arguments: args }, timeoutMs);
  return JSON.parse(r.result.content[0].text);
}

let sid = null;
try {
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'verify', version: '1' } });
  const opened = JSON.parse(execFileSync(exe, ['open', '--path', b.projectFile, '--headless', 'true'], { encoding: 'utf8', windowsHide: true, timeout: 120000 })).value;
  sid = opened.sessionId;
  console.log('opened verify session:', sid);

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

  const res = await callTool('run_eda_js', { sessionId: sid, args: { projectUuid: b.projectUuid, pcbUuid: b.pcbUuid }, code, timeoutMs: 180000 }, 210000);
  if (!res.ok) { console.error('run_eda_js FAILED:', JSON.stringify(res, null, 2)); process.exitCode = 1; }
  else {
    const v = res.value;
    console.log('compCount:', v.compCount, 'totalPads:', v.totalPads);
    console.log('summary:', JSON.stringify(v.summary, null, 2));
    const chinese = v.texts.filter((t) => /[一-龥]/.test(t || ''));
    console.log('chinese silk texts:', JSON.stringify(chinese));
    const totalNetCount = Object.values(v.summary).reduce((a, x) => a + x.netCount, 0);
    const okPersist = v.compCount === 5 && v.totalPads === 66 && Object.values(v.summary).every((x) => x.netCount > 0) && totalNetCount === 21;
    const okCn = chinese.includes('针序待核') && chinese.includes('顺序待核');
    console.log('persist ok:', okPersist, 'chinese silk ok:', okCn);
    if (v.b64) {
      const outPng = path.join(PKG_ROOT, 'work', 'reopen-verified.png');
      fs.writeFileSync(outPng, Buffer.from(v.b64, 'base64'));
      console.log('reopened screenshot saved:', outPng);
    }
    fs.writeFileSync(path.join(PKG_ROOT, 'work', 'reopen-verify-report.json'), JSON.stringify({ ok: okPersist && okCn, compCount: v.compCount, totalPads: v.totalPads, summary: v.summary, chinese }, null, 2), 'utf8');
    if (!okPersist || !okCn) process.exitCode = 1;
  }
} finally {
  if (sid) { try { execFileSync(exe, ['session', 'close', '--session', sid, '--destroy', 'true'], { windowsHide: true }); console.log('verify session closed & destroyed'); } catch {} }
  child.kill();
}
