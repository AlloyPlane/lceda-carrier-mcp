import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCarrierPcb } from '../lib/build.mjs';
import { TOOLS } from '../lib/tools.mjs';
import { SCH_BUILD_BODY, PCB_BUILD_BODY, PING_EDA_BODY } from '../lib/edaScripts.mjs';
import { PKG_ROOT } from '../lib/bridge.mjs';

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

function makeParallelMockBridge(n) {
  let sidSeq = 0;
  const openedSids = new Set();
  const closedCalls = [];
  const sessionByProject = new Map();
  const internalNames = [];
  const taskBySid = new Map();
  let schArrived = 0, barrierReleased = false, maxInFlight = 0, inFlight = 0;
  const waiters = [];
  const pngB64 = Buffer.from('fake-png-' + process.pid).toString('base64');

  const bridge = {
    async openSession(opts) {
      await new Promise((r) => setTimeout(r, 5 + Math.floor(Math.random() * 15)));
      const sid = 'sess-parallel-' + (++sidSeq);
      openedSids.add(sid);
      return sid;
    },
    async closeSession(sid, destroy) {
      closedCalls.push({ sid, destroy });
    },
    async resolveSession() { throw new Error('并行隔离测试不应走 resolveSession 复用会话'); },
    async invoke(call) {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        if (call.scriptBody === PING_EDA_BODY) {
          await new Promise((r) => setTimeout(r, 3));
          return { ok: true, sys: 'mock' };
        }
        if (call.scriptBody === SCH_BUILD_BODY) {
          assert.ok(openedSids.has(call.sessionId), 'SCH 脚本必须派给已打开的会话: ' + call.sessionId);
          const sid = call.sessionId;
          const tag = call.args.projectName;
          taskBySid.set(sid, tag);
          if (sessionByProject.has(tag)) throw new Error('同一工程被并发派了两次');
          sessionByProject.set(tag, sid);
          internalNames.push(call.args.projectInternalName);
          schArrived++;
          if (schArrived === n) {
            barrierReleased = true;
            while (waiters.length) waiters.pop()();
          } else {
            await new Promise((resolve, reject) => {
              const t = setTimeout(() => reject(new Error('并发屏障超时：有任务没走到 SCH 阶段')), 5000);
              waiters.push(() => { clearTimeout(t); resolve(); });
            });
          }
          return {
            projectUuid: 'proj-' + sid,
            pageUuid: 'pg-' + sid,
            schematicUuid: 'sch-' + sid,
            pcbUuid: 'pcb-' + sid,
            boardName: 'Board-' + sid,
            wireCount: call.args.wires.length
          };
        }
        if (call.scriptBody === PCB_BUILD_BODY) {
          const sid = call.sessionId;
          assert.equal(call.args.projectUuid, 'proj-' + sid, 'PCB 阶段必须沿用本任务自己 SCH 建出的工程 UUID（同会话）');
          await new Promise((r) => setTimeout(r, 2));
          return {
            mismatches: [],
            netChecked: call.args.expectedNets.length,
            importedCount: call.args.expectedCompCount,
            silkCreated: 3,
            outline: { widthMm: 60, heightMm: 40 },
            outOfBoard: [],
            autoRouting: { success: true, routedNets: 1, totalNets: 1 },
            b64: pngB64
          };
        }
        throw new Error('未预期的脚本调用');
      } finally {
        inFlight--;
      }
    }
  };

  return { bridge, openedSids, closedCalls, internalNames, taskBySid, get barrierReleased() { return barrierReleased; }, get maxInFlight() { return maxInFlight; } };
}

await test('4 路 buildCarrierPcb 并发共享同一 bridge：各自独立会话、同会话建 PCB、不串关会话、内部工程名与默认截图路径不撞车', async () => {
  const N = 4;
  const mock = makeParallelMockBridge(N);
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'carrier-par-build-'));
  const projectsDir = path.join(tmpRoot, 'projects');
  fs.mkdirSync(projectsDir, { recursive: true });
  const basePack = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'packs', 'esp32-s3-devkitc-1-44p.json'), 'utf8'));
  const madePngs = [];

  try {
    const runs = Array.from({ length: N }, (_, i) => {
      const packId = 'par-pack-' + i;
      const dir = path.join(tmpRoot, 'vp-' + i);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, packId + '.json'), JSON.stringify({ ...basePack, id: packId }), 'utf8');
      const plan = {
        projectName: '并行压测板' + i,
        slots: [{ id: '主控', pack: packId }],
        nets: { GND: ['主控.A.1', '主控.A.2'] }
      };
      return buildCarrierPcb({
        plan,
        packsDirs: [dir],
        projectsDir,
        verifyPcb: false,
        autoBridgeVias: false
      }, mock.bridge);
    });

    const results = await Promise.all(runs);
    assert.equal(mock.barrierReleased, true, '4 个任务必须真正并发推进（屏障全部到达）');
    assert.ok(mock.maxInFlight >= 2, '实际在途 EDA 调用应重叠，而非退化成串行');

    const sids = new Set();
    for (let i = 0; i < N; i++) {
      const r = results[i];
      assert.equal(r.ok, true, JSON.stringify(r.errors || r.warnings));
      assert.equal(r.stage, 'done');
      assert.equal(r.session.isolated, true);
      assert.equal(r.session.closedAfterBuild, true);
      assert.equal(r.session.sessionId, null);
      assert.ok(r.netVerification.ok && r.verification === null);
      assert.ok(r.screenshotPath && fs.existsSync(r.screenshotPath), '默认截图路径应已落盘');
      madePngs.push(r.screenshotPath);
    }
    // 截图路径互不冲突且内容对应自己的 b64
    assert.equal(new Set(madePngs).size, N, '4 张默认截图文件名必须互不相同');

    assert.equal(mock.openedSids.size, N, '应打开 4 个互不相同的独立会话');
    assert.equal(mock.closedCalls.length, N, '每个自有会话应各被关闭一次');
    const closedSids = mock.closedCalls.map((c) => c.sid).sort();
    assert.deepEqual(closedSids, [...mock.openedSids].sort(), '关闭的会话集合必须与各自打开的集合完全一致（无串关/漏关）');
    assert.equal(new Set(mock.internalNames).size, N, '内部工程名 projectInternalName 并发同毫秒也不能重复');
    void sids;
  } finally {
    for (const p of madePngs) { try { fs.unlinkSync(p); } catch {} }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

await test('显式指定 sessionId 时不接管会话生命周期（不关闭外部会话）', async () => {
  const closed = [];
  let usedSid = null;
  const bridge = {
    async openSession() { throw new Error('显式 sessionId 不应再开新会话'); },
    async closeSession(sid) { closed.push(sid); },
    async resolveSession({ sessionId }) { return sessionId; },
    async invoke(call) {
      if (call.scriptBody === SCH_BUILD_BODY) {
        usedSid = call.sessionId;
        return { projectUuid: 'p1', pageUuid: 'pg1', schematicUuid: 's1', pcbUuid: 'pcb1', boardName: 'B', wireCount: 1 };
      }
      if (call.scriptBody === PCB_BUILD_BODY) {
        assert.equal(call.sessionId, usedSid);
        return { mismatches: [], netChecked: call.args.expectedNets.length, importedCount: 1, silkCreated: 0, outline: {}, outOfBoard: [], autoRouting: { success: true }, b64: null };
      }
      return { ok: true };
    }
  };
  const r = await buildCarrierPcb({
    sessionId: 'ext-session-1',
    projectsDir: os.tmpdir(),
    verifyPcb: false,
    autoBridgeVias: false,
    plan: { projectName: '显式会话测试', slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }], nets: { GND: ['主控.A.1', '主控.A.2'] } }
  }, bridge);
  assert.equal(r.ok, true);
  assert.equal(usedSid, 'ext-session-1');
  assert.equal(r.session.isolated, false);
  assert.deepEqual(closed, [], '外部传入的 sessionId 建完不得被关闭');
});

await test('并发区块展开（validate_wiring_table blocks）虚拟包临时目录各自独立且结束后全部清理无残留', async () => {
  const valTool = TOOLS.find((t) => t.name === 'validate_wiring_table');
  assert.ok(valTool, 'validate_wiring_table 工具存在');
  const vpRoot = path.join(PKG_ROOT, 'work', 'virtual-packs');
  const before = new Set(fs.existsSync(vpRoot) ? fs.readdirSync(vpRoot) : []);
  const blockPacks = ['lm2596-5v-buck-charger', 'ams1117-5v-to-3v3-ind'];
  const tasks = Array.from({ length: 6 }, (_, i) => valTool.handler({
    plan: {
      projectName: '并发区块展开' + i,
      allowUnverifiedPinout: true,
      blocks: [{ id: '电源' + i, pack: blockPacks[i % blockPacks.length] }],
      nets: { GND: ['电源' + i + '.GND'] }
    }
  }));
  const results = await Promise.all(tasks);
  assert.equal(results.length, 6);
  for (const r of results) assert.ok(typeof r.ok === 'boolean');
  const after = fs.existsSync(vpRoot) ? fs.readdirSync(vpRoot).filter((d) => !before.has(d)) : [];
  assert.deepEqual(after, [], '并发区块展开结束后不得在 virtual-packs 下残留临时目录');
});

console.log('parallel-build-unit: passed=' + passed + ' failed=' + failed);
