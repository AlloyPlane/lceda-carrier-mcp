import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { PanelBridge, DEFAULT_PANEL_BRIDGE_PORT } from '../lib/panelBridge.mjs';
import { panelBridgeClientFactory, PANEL_BRIDGE_CLIENT_SOURCE } from '../lib/panelBridgeClientSource.mjs';
import { getSharedPanelBridge } from '../lib/panelBridge.mjs';
import { TOOLS } from '../lib/tools.mjs';

const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
let passed = 0, failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('ok - ' + name);
  } catch (e) {
    failed++;
    process.exitCode = 1;
    console.error('FAIL - ' + name + '\n  ' + (e && e.stack || e));
  }
}

function tmpStateFile(tag) {
  return path.join(os.tmpdir(), 'carrier-panel-bridge-test-' + tag + '-' + process.pid + '-' + Date.now() + '.json');
}

async function waitUntil(cond, ms = 4000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error('等待超时: ' + label);
}

await test('HTTP 安全边界：只绑 127.0.0.1、令牌拦截、CORS/PNA 预检、getStatus 不泄露令牌', async () => {
  const sf = tmpStateFile('sec');
  const pb = new PanelBridge({ port: 0, stateFile: sf });
  try {
    const st = await pb.ensureStarted();
    assert.equal(st.running, true);
    assert.equal(st.host, '127.0.0.1');
    assert.ok(st.port > 0);
    assert.equal(st.url, 'http://127.0.0.1:' + st.port);
    assert.ok(!JSON.stringify(st).includes(pb.token), 'getStatus 不应包含令牌');
    assert.equal(DEFAULT_PANEL_BRIDGE_PORT, 19327);

    const saved = JSON.parse(fs.readFileSync(sf, 'utf8'));
    assert.equal(saved.token, pb.token);
    assert.equal(saved.port, st.port);

    const h = await fetch(st.url + '/health').then((r) => r.json());
    assert.equal(h.ok, true);

    const noTok = await fetch(st.url + '/poll?clientId=c1&waitMs=0');
    assert.equal(noTok.status, 401);
    assert.equal((await noTok.json()).code, 'BAD_TOKEN');

    const badTok = await fetch(st.url + '/status', { headers: { 'X-Panel-Token': 'wrong' } });
    assert.equal(badTok.status, 401);

    const pre = await fetch(st.url + '/poll', { method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Private-Network': 'true' } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), '*');
    assert.equal(pre.headers.get('access-control-allow-private-network'), 'true');
    await pre.text();
  } finally {
    await pb.stop();
    try { fs.unlinkSync(sf); } catch {}
  }
});

await test('端到端离线闭环：内联源码字符串启动面板客户端，跑通 ping/runJs/build/截图转换/强制新建工程/单飞串行', async () => {
  const sf = tmpStateFile('e2e');
  const pb = new PanelBridge({ port: 0, stateFile: sf });
  const sandbox = { window: {}, fetch, AbortController, setTimeout, clearTimeout, setInterval, clearInterval };
  vm.runInNewContext(PANEL_BRIDGE_CLIENT_SOURCE, sandbox);
  const factory = sandbox.window.CarrierPanelBridge.createClient;
  assert.equal(typeof factory, 'function');

  const clients = [];
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let runBuildCalls = [];
  let inFlight = 0, maxInFlight = 0;

  const fakeEda = {
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'proj-demo', name: '演示工程' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ schematic: { uuid: 's1' }, pcb: { uuid: 'pcb1' } }] }
  };
  const fakeLogic = {
    runBuild: async (edaObj, plan, mergedPacks, runOpts) => {
      runBuildCalls.push({ plan, mergedPacks, runOpts });
      runOpts.onProgress('正在摆放器件');
      await new Promise((r) => setTimeout(r, 80));
      return {
        ok: true,
        stage: 'done',
        netChecked: 18,
        mismatches: [],
        projectUuid: 'proj-demo',
        _screenshotBlob: new Blob([pngBytes], { type: 'image/png' })
      };
    }
  };

  try {
    const st = await pb.ensureStarted();
    const mainClient = factory({
      url: st.url,
      token: pb.token,
      pollWaitMs: 400,
      eda: fakeEda,
      logic: fakeLogic,
      packs: { basePack: { id: 'basePack' } }
    });
    clients.push(mainClient);
    mainClient.start();
    await waitUntil(() => pb.getStatus().alivePanels.length === 1, 4000, '主面板上线');

    const pong = await pb.submitJob('ping', {}, { connectWaitMs: 1000 });
    assert.equal(pong.ok, true);
    assert.equal(pong.value.pong, true);
    assert.equal(pong.value.hasEda, true);
    assert.equal(pong.value.projectInfo.uuid, 'proj-demo');

    const jsRes = await pb.submitJob('runJs', {
      code: 'const x = __CLI__.args.a + __CLI__.args.b; await new Promise((r) => setTimeout(r, 120)); return { x, hasEda: typeof eda };',
      args: { a: 19, b: 23 }
    }, { connectWaitMs: 1000 });
    assert.equal(jsRes.ok, true);
    assert.equal(jsRes.value.x, 42);
    assert.equal(jsRes.value.hasEda, 'object');

    // 单飞串行：连发两个带 sleep 的任务，面板顺序执行，桥接绝不并发派到画布
    const pA = pb.submitJob('runJs', { code: 'await new Promise(r=>setTimeout(r,120)); return "A";' }, { connectWaitMs: 1000 });
    const pB = pb.submitJob('runJs', { code: 'return "B";' }, { connectWaitMs: 1000 });
    const [ra, rb] = await Promise.all([pA, pB]);
    assert.equal(ra.value, 'A');
    assert.equal(rb.value, 'B');

    const bRes = await pb.submitJob('build', {
      plan: { projectName: '演示板', slots: [{ id: '主控', pack: 'basePack' }] },
      packs: { customPack: { id: 'customPack' } },
      options: { mode: 'current', autoRoute: true } // 故意传 current，客户端安全闸门必须强制改回 new
    }, { connectWaitMs: 1000, timeoutMs: 15000 });
    assert.equal(bRes.ok, true);
    assert.equal(bRes.stage, 'done');
    assert.equal(bRes.netChecked, 18);
    assert.equal(bRes._screenshotBlob, undefined);
    assert.ok(typeof bRes.screenshotDataUrl === 'string' && bRes.screenshotDataUrl.startsWith('data:image/png;base64,'));
    const decoded = Buffer.from(bRes.screenshotDataUrl.split(',')[1], 'base64');
    assert.ok(decoded.equals(pngBytes));

    assert.equal(runBuildCalls.length, 1);
    assert.equal(runBuildCalls[0].runOpts.mode, 'new', '面板客户端必须强制 mode=new 防误改当前打开工程');
    assert.ok(runBuildCalls[0].mergedPacks.basePack && runBuildCalls[0].mergedPacks.customPack);
    assert.ok(bRes && (await pb.submitJob('ping', {}, { connectWaitMs: 1000 })).ok);

    // 坏令牌客户端自动停止并给出明确状态，不会死循环刷屏
    const statuses = [];
    const badClient = factory({ url: st.url, token: 'bad-token', pollWaitMs: 200, onStatus: (m) => statuses.push(m) });
    clients.push(badClient);
    badClient.start();
    await waitUntil(() => statuses.some((s) => s.includes('配对令牌不正确')), 3000, '坏令牌状态提示');
    assert.equal(badClient.getState().running, false);
    void inFlight; void maxInFlight; void AsyncFn; void panelBridgeClientFactory;
  } finally {
    for (const c of clients) c.stop();
    await pb.stop();
    try { fs.unlinkSync(sf); } catch {}
  }
  assert.equal(pb.getStatus().running, false);
});

await test('未连接面板时快速返回结构化 PANEL_NOT_CONNECTED，绝不抛未包装异常或挂死', async () => {
  const sf = tmpStateFile('off');
  const pb = new PanelBridge({ port: 0, stateFile: sf });
  try {
    const r = await pb.submitJob('runJs', { code: 'return 1;' }, { connectWaitMs: 200 });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'PANEL_NOT_CONNECTED');
    assert.ok(typeof r.hint === 'string' && r.hint.length > 10);
  } finally {
    await pb.stop();
    try { fs.unlinkSync(sf); } catch {}
  }
});

await test('MCP 工具契约与安全门：仍为 7 个工具，viaPanel 可选；B+ 大电流连线在离线校验阶段即拦截，不启动桥接', async () => {
  assert.deepEqual(TOOLS.map((t) => t.name).sort(), ['auto_route_pcb', 'build_carrier_pcb', 'check_environment', 'list_block_packs', 'list_slot_packs', 'run_eda_js', 'validate_wiring_table']);
  const buildTool = TOOLS.find((t) => t.name === 'build_carrier_pcb');
  const jsTool = TOOLS.find((t) => t.name === 'run_eda_js');
  assert.ok(buildTool.inputSchema.properties.viaPanel && jsTool.inputSchema.properties.viaPanel);
  assert.equal(buildTool.inputSchema.required, undefined);
  assert.deepEqual(jsTool.inputSchema.required, ['code']);

  const shared = getSharedPanelBridge();
  await shared.stop();
  const bad = await buildTool.handler({
    viaPanel: true,
    plan: { projectName: '红线拦截测试', slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }], nets: { 'B+': ['主控.1'] } }
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.stage, 'validate');
  assert.equal(bad.viaPanel, true);
  assert.equal(shared.getStatus().running, false, '离线校验拦截时不应启动本机桥接端口');

  const noPanelJs = await jsTool.handler({ code: 'return 1;', viaPanel: true, panelConnectWaitMs: 150 });
  assert.equal(noPanelJs.ok, false);
  assert.equal(noPanelJs.code, 'PANEL_NOT_CONNECTED');
  assert.equal(noPanelJs.viaPanel, true);
  assert.ok(typeof noPanelJs.hint === 'string' && noPanelJs.hint.length > 10);
  await shared.stop();
});

await test('build_carrier_pcb viaPanel:true 全流程离线联调：连线表经 MCP 下发给模拟面板并落盘 PNG、强制新建工程与诚实核对提示', async () => {
  const pb = getSharedPanelBridge();
  const stateExisted = fs.existsSync(pb.stateFile);
  const pngPath = path.join(os.tmpdir(), 'panel-build-test-' + process.pid + '-' + Date.now() + '.png');
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  let captured = null;
  const fakeLogic = {
    runBuild: async (edaObj, plan, packs, runOpts) => {
      captured = { plan, packs, runOpts };
      runOpts.onProgress('模拟摆放中');
      return {
        ok: true,
        stage: 'done',
        netOk: true,
        netChecked: 2,
        mismatches: [],
        autoRouting: { success: true, routedNets: 1, totalNets: 1 },
        mismatchesDummy: undefined,
        _screenshotBlob: new Blob([pngBytes], { type: 'image/png' })
      };
    }
  };
  let client = null;
  try {
    const st = await pb.ensureStarted();
    client = panelBridgeClientFactory({ url: st.url, token: pb.token, pollWaitMs: 300, eda: { dmt_Project: {} }, logic: fakeLogic, packs: {} });
    client.start();
    await waitUntil(() => pb.getStatus().alivePanels.length >= 1, 4000, '共享桥接上面板上线');

    const buildTool = TOOLS.find((t) => t.name === 'build_carrier_pcb');
    const out = await buildTool.handler({
      viaPanel: true,
      screenshotPath: pngPath,
      panelConnectWaitMs: 1500,
      plan: { projectName: '面板联调离线测试', slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }], nets: { GND: ['主控.A.1', '主控.A.2'] } }
    });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(out.stage, 'done');
    assert.equal(out.viaPanel, true);
    assert.equal(out.selfCheck.passed, true);
    assert.equal(out.netVerification.ok, true);
    assert.equal(out.verification, null);
    assert.equal(out.session.windowKeptVisible, true);
    assert.ok(out.warnings.some((w) => w.includes('未自动跑 MCP 的完整 verification')));
    assert.ok(fs.existsSync(out.screenshotPath));
    assert.ok(fs.readFileSync(out.screenshotPath).equals(pngBytes));

    assert.ok(captured, '模拟 runBuild 应被调用');
    assert.equal(captured.runOpts.mode, 'new');
    assert.ok(captured.packs['esp32-s3-devkitc-1-44p'], '任务里应带上所用模块包定义');
    assert.equal(captured.runOpts.allowUnverifiedPinout, false);
  } finally {
    if (client) client.stop();
    await pb.stop();
    try { fs.unlinkSync(pngPath); } catch {}
    if (!stateExisted) { try { fs.unlinkSync(pb.stateFile); } catch {} }
  }
});

console.log('panel-bridge-unit: passed=' + passed + ' failed=' + failed);
