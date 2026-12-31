// bridge 会话安全红线 + 自动布线诚实验收 + EDA 脚本参数修正的纯离线单测（不启动嘉立创 EDA）
import assert from 'node:assert/strict';
import { EdaBridge } from '../lib/bridge.mjs';
import { evaluateAutoRoute } from '../lib/routeResult.mjs';
import { buildCarrierPcb } from '../lib/build.mjs';
import { SCH_BUILD_BODY, PCB_BUILD_BODY } from '../lib/edaScripts.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('ok - ' + name); }
  catch (e) { failed++; process.exitCode = 1; console.error('FAIL - ' + name + '\n' + (e && e.stack || e)); }
}

function mockBridgeWithSessions(sessions) {
  const b = new EdaBridge({ exePath: 'fake-lceda-pro.exe' });
  const calls = [];
  b.runCli = async (args) => {
    calls.push(args);
    if (args[0] === 'session' && args[1] === 'list') return sessions;
    if (args[0] === 'session' && args[1] === 'close') return { closed: true };
    throw new Error('unexpected runCli: ' + JSON.stringify(args));
  };
  return { b, calls };
}

await test('evaluateAutoRoute：success=true 但 failedNets 非空或布通数不足均判 false', () => {
  assert.equal(evaluateAutoRoute(null, { autoRouteEnabled: false }).ok, null);
  assert.equal(evaluateAutoRoute(null).ok, false);
  assert.equal(evaluateAutoRoute({ success: true, failedNets: [], successNetsCount: 5, totalNetsCount: 5 }).ok, true);
  const partial = evaluateAutoRoute({ success: true, failedNets: ['5V', 'GND'], successNetsCount: 3, totalNetsCount: 5 });
  assert.equal(partial.ok, false);
  assert.deepEqual(partial.failedNets, ['5V', 'GND']);
  assert.ok(partial.reason.includes('未布通'));
  assert.equal(evaluateAutoRoute({ success: true, failedNets: [], successNetsCount: 2, totalNetsCount: 5 }).ok, false);
  assert.equal(evaluateAutoRoute({ success: false, failedNets: [] }).ok, false);
});

await test('resolveSession：不回退 alive[0]、不自动选 origin=user 用户窗口', async () => {
  const userSess = { sessionId: 'U1', origin: 'user', headless: false, status: 'alive', title: '用户自己的工程' };
  const cliSess = { sessionId: 'C1', origin: 'cli', headless: true, status: 'alive', title: 'carrier_demo' };

  {
    const { b } = mockBridgeWithSessions([userSess, cliSess]);
    assert.equal(await b.resolveSession(), 'C1');
  }
  {
    const { b } = mockBridgeWithSessions([userSess]);
    await assert.rejects(() => b.resolveSession(), /origin=user/);
    await assert.rejects(() => b.resolveSession({ preferTitle: '不存在标题' }), /拒绝回退/);
    // 显式传 sessionId 属于明确授权，允许
    assert.equal(await b.resolveSession({ sessionId: 'U1' }), 'U1');
  }
  {
    const { b } = mockBridgeWithSessions([userSess, cliSess]);
    await assert.rejects(() => b.resolveSession({ preferTitle: '不存在' }), /拒绝回退/);
    await assert.rejects(() => b.resolveSession({ preferTitle: '用户自己的工程' }), /拒绝回退/);
    assert.equal(await b.resolveSession({ preferTitle: 'carrier_demo' }), 'C1');
  }
  {
    const cli2 = { sessionId: 'C2', origin: 'cli', headless: true, status: 'alive', title: 'other' };
    const { b } = mockBridgeWithSessions([userSess, cliSess, cli2]);
    await assert.rejects(() => b.resolveSession(), /显式传 sessionId/);
  }
  {
    // 兼容旧 CLI 无 origin 字段：按 headless 区分
    const { b } = mockBridgeWithSessions([
      { sessionId: 'V1', headless: false, status: 'alive', title: 'visible' },
      { sessionId: 'H1', headless: true, status: 'alive', title: 'hidden' }
    ]);
    assert.equal(await b.resolveSession(), 'H1');
  }
});

await test('closeSession：拒绝关闭 origin=user 会话；CLI 会话正常销毁；关闭失败不抛出且记录错误', async () => {
  const { b, calls } = mockBridgeWithSessions([
    { sessionId: 'U1', origin: 'user', headless: false, status: 'alive' },
    { sessionId: 'C1', origin: 'cli', headless: true, status: 'alive' }
  ]);
  const r1 = await b.closeSession('U1', true);
  assert.equal(r1.closed, false);
  assert.equal(r1.refused, true);
  assert.ok(!calls.some((a) => a[0] === 'session' && a[1] === 'close'), '不应向用户会话发出 session close');

  const r2 = await b.closeSession('C1', true);
  assert.equal(r2.closed, true);
  assert.ok(calls.some((a) => a[0] === 'session' && a[1] === 'close' && a.includes('C1')));

  const b2 = new EdaBridge({ exePath: 'fake' });
  b2.runCli = async (args) => {
    if (args[1] === 'list') return [{ sessionId: 'C9', origin: 'cli', headless: true, status: 'alive' }];
    throw new Error('CLI close timeout');
  };
  const r3 = await b2.closeSession('C9', true);
  assert.equal(r3.closed, false);
  assert.ok(b2.lastCloseError.includes('CLI close timeout'));
});

await test('edaScripts：createProject 第 3 参 teamUuid 不传磁盘路径；importChanges 两版兼容写法 + 3 次重试', () => {
  assert.ok(SCH_BUILD_BODY.includes('createProject(A.projectName, A.projectInternalName, undefined, undefined,'));
  assert.ok(!SCH_BUILD_BODY.includes('createProject(A.projectName, A.projectInternalName, A.projectsDir'));
  // 4.1.78 代理 importChanges(t, i=false) 需 force=true 防假成功；4.1.148 代理 importChanges(t) 只取首参、忽略第 2 参且默认非交互全量
  assert.ok(PCB_BUILD_BODY.includes('await eda.pcb_Document.importChanges(A.schematicUuid, true)'));
  assert.ok(PCB_BUILD_BODY.includes('importChanges 三次均返回 false'));
});

await test('buildCarrierPcb：autoRouting.success=true 但 failedNets 非空时整体 ok=false 且写 warning', async () => {
  const runCase = async (ar, options = {}) => {
    const fakeBridge = {
      async resolveSession({ preferTitle }) { assert.ok(preferTitle); return 'S1'; },
      async closeSession() { throw new Error('非 owned 会话不应被关闭'); },
      async invoke({ scriptBody, args }) {
        if (scriptBody === SCH_BUILD_BODY) {
          return { projectUuid: 'pu-offline-1', boardName: args.projectName, schematicUuid: 'su1', pageUuid: 'pg1', pcbUuid: 'pc1', wireCount: args.wires.length };
        }
        if (scriptBody === PCB_BUILD_BODY) {
          return {
            importedCount: args.expectedCompCount, silkCreated: 0, silkFrameCreated: 0,
            outline: { x0: 0, x1: 1000, yTop: 0, yBot: -1000 }, outOfBoard: [],
            autoRouting: ar, autoRouteError: null,
            netChecked: args.expectedNets.length, mismatches: [], b64: null
          };
        }
        throw new Error('unexpected script invoke');
      }
    };
    return buildCarrierPcb({
      plan: {
        projectName: '离线布线验收测试板_' + Math.random().toString(36).slice(2, 7),
        slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }],
        nets: { GND: ['主控.GND'] },
        options: { verifyPcb: false, screenshot: false, autoBridgeVias: false, isolatedSession: false, strictWiring: false, ...options }
      }
    }, fakeBridge);
  };

  const bad = await runCase({ success: true, totalNetsCount: 2, successNetsCount: 1, failedNets: ['3V3'], duration: 100 });
  assert.equal(bad.stage, 'done');
  assert.equal(bad.netVerification.ok, true);
  assert.equal(bad.autoRouting.success, true, '原始 autoRouting.success 保留');
  assert.equal(bad.autoRouteCheck.ok, false);
  assert.equal(bad.ok, false, '有未布通网络时整体 ok 必须为 false');
  assert.ok(bad.warnings.some((w) => w.includes('自动布线未全部布通') && w.includes('3V3')));

  const good = await runCase({ success: true, totalNetsCount: 2, successNetsCount: 2, failedNets: [], duration: 100 });
  assert.equal(good.ok, true);
  assert.equal(good.autoRouteCheck.ok, true);

  const off = await runCase(null, { autoRoute: false });
  assert.equal(off.ok, true);
  assert.equal(off.autoRouteCheck.ok, null);
});

await test('协议防截断与响应帧：SERVER_INSTRUCTIONS 前两条 ≤980B，server.mjs 对客户端响应帧不回 -32601', async () => {
  const { SERVER_INSTRUCTIONS } = await import('../lib/prompts.mjs');
  const lines = SERVER_INSTRUCTIONS.split('\n');
  const first2Bytes = Buffer.byteLength(lines.slice(0, 2).join('\n'), 'utf8');
  assert.ok(first2Bytes <= 980, '前两条合计 ' + first2Bytes + 'B 应 ≤980B');
  assert.ok(lines[0].includes('安全红线') && lines[1].includes('验收诚实') && lines[1].includes('autoRouteCheck'));

  const { spawn } = await import('node:child_process');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const serverPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../server.mjs');
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [serverPath], { stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '';
    const responses = [];
    const timer = setTimeout(() => { child.kill(); reject(new Error('server stdio timeout, got: ' + JSON.stringify(responses))); }, 15000);
    child.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line) responses.push(JSON.parse(line));
      }
      // 1 条 initialize + 1 条 tools/list 应收到 2 条响应；响应帧 id=999 不应产生任何回包
      if (responses.length === 2) {
        clearTimeout(timer);
        child.kill();
        assert.equal(responses[0].id, 1);
        assert.equal(responses[1].id, 2);
        assert.equal(responses[1].result.tools.length, 7);
        resolve();
      }
    });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 999, result: { action: 'accept' } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
  });
});

console.log(`\nbridge-safety-unit: passed=${passed} failed=${failed}`);
