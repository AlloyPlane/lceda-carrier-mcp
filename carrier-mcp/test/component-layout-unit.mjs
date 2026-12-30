// 纯 Node 单元测试：去耦电容距离（DECOUPLING_CAP_FAR）、铝电解离热源（ELECTROLYTIC_NEAR_HOT）、
// 电源线宽建议（POWER_TRACE_WIDTH）三类只提醒不阻断的布局检查。
// 不启动嘉立创 EDA。运行：node test/component-layout-unit.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPacks } from '../lib/packs.mjs';
import { validateWiringTable, computeLayout } from '../lib/wiring.mjs';
import { loadBlockPacks, materializeBlockPlan } from '../lib/blocks.mjs';
import { computeLayoutChecks } from '../lib/layoutRules.mjs';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEW_CODES = ['DECOUPLING_CAP_FAR', 'ELECTROLYTIC_NEAR_HOT', 'POWER_TRACE_WIDTH'];

const { byId: blockById } = loadBlockPacks();
const { byId: basePackById } = loadPacks();

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('[PASS] ' + name);
  } catch (e) {
    failed++;
    console.error('[FAIL] ' + name + '\n' + (e && e.stack ? e.stack : e));
    process.exitCode = 1;
  }
}

const codesOf = (v, code) => (v.layoutChecks || []).filter((c) => c.code === code);

// 用区块包跑真实 materializeBlockPlan + validateWiringTable，并带上卡槽包。
function runBlockPlan(rawPlan, extraPacks = new Map()) {
  const m = materializeBlockPlan(rawPlan, blockById);
  assert.equal(m.ok, true, '区块展开失败：' + m.errors.join('\n'));
  const packs = new Map(basePackById);
  for (const vp of m.virtualPacks) packs.set(vp.id, vp);
  for (const [k, v] of extraPacks) packs.set(k, v);
  const v = validateWiringTable(m.plan, packs);
  return { m, v };
}

function assertNeverBlocks(v) {
  for (const code of NEW_CODES) {
    assert.ok(!v.errors.some((e) => String(e).includes(code)), 'errors 里不应含新提醒代码 ' + code);
    assert.ok(!(v.issues || []).some((i) => i && i.code === code), 'issues 里不应含新提醒代码 ' + code);
  }
  for (const c of v.layoutChecks) {
    if (!NEW_CODES.includes(c.code)) continue;
    assert.equal(c.severity, 'warn');
    assert.equal(typeof c.message, 'string');
    assert.equal(typeof c.hint, 'string');
    assert.ok(c.hint.length > 0);
    assert.ok(v.warnings.includes(c.message + '（建议：' + c.hint + '）'), 'warnings 应同步收纳 message（建议：hint）');
  }
}

test('1. 默认布局不误报：LM2596 与 AMS1117 单独实例均无去耦过远/铝电解过热提醒', () => {
  const slimExample = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'examples', 'wiring-lm2596-slim.json'), 'utf8'));
  const lm = runBlockPlan(slimExample);
  assert.equal(lm.v.ok, true, JSON.stringify(lm.v.errors));
  assert.equal(codesOf(lm.v, 'DECOUPLING_CAP_FAR').length, 0, 'LM2596 默认 CIN_HF 不应报太远');
  assert.equal(codesOf(lm.v, 'ELECTROLYTIC_NEAR_HOT').length, 0, 'LM2596 默认 CIN/COUT 不应报离热源太近');
  // LM2596 声明 5V_OUT 端口 2.5A，产生线宽建议是预期提醒而不是错误：检查建议档位与文案。
  const tw = codesOf(lm.v, 'POWER_TRACE_WIDTH');
  assert.ok(tw.length >= 1 && tw.length <= 5, 'POWER_TRACE_WIDTH 条数应在 1~5 之间');
  const out5v = tw.find((c) => c.net === '5V_OUT');
  assert.ok(out5v, '5V_OUT 网络应给出线宽建议: ' + JSON.stringify(tw));
  assert.equal(out5v.suggestedWidthMm, 1.5, '2.5A 对应建议线宽 1.5mm');
  assert.ok(out5v.message.includes('2.5A') && out5v.message.includes('1.5mm'));
  assertNeverBlocks(lm.v);
  // 关掉线宽提醒后 LM2596 单独实例没有任何新提醒。
  const lmNoTw = runBlockPlan({ ...slimExample, options: { ...slimExample.options, traceWidthCheck: false } });
  assert.equal(lmNoTw.v.layoutChecks.length, 0, 'traceWidthCheck:false 后 lm2596-slim 应无任何 layoutChecks');

  const ams = runBlockPlan({
    projectName: 'AMS1117默认布局',
    options: { allowUnverifiedPinout: true },
    blocks: [{ id: 'U3V3', pack: 'ams1117-5v-to-3v3-ind' }],
    nets: { VIN5: ['U3V3.VIN'], OUT_3V3: ['U3V3.OUT_3V3'], GND: ['U3V3.GND'] }
  });
  assert.equal(ams.v.ok, true, JSON.stringify(ams.v.errors));
  assert.equal(codesOf(ams.v, 'DECOUPLING_CAP_FAR').length, 0, 'AMS1117 默认 CIN/COUT 距 U 5.25mm，不应报去耦太远');
  assert.equal(codesOf(ams.v, 'ELECTROLYTIC_NEAR_HOT').length, 0);
  assert.equal(codesOf(ams.v, 'POWER_TRACE_WIDTH').length, 0, 'AMS1117 端口最大 0.8A，不应报线宽提醒');
  assertNeverBlocks(ams.v);
});

test('2. DECOUPLING_CAP_FAR：partShiftMm 挪远 CIN_HF / AMS1117 CIN 触发，默认位置与 portCheck:false 不触发', () => {
  const base = {
    projectName: '去耦挪远测试',
    options: { allowUnverifiedPinout: true, traceWidthCheck: false },
    blocks: [{ id: 'B1', pack: 'lm2596-5v-buck-charger', partShiftMm: { CIN_HF: [-14, 0] } }],
    nets: {}
  };
  const far = runBlockPlan(base).v;
  assert.equal(far.ok, true, JSON.stringify(far.errors));
  const dec = codesOf(far, 'DECOUPLING_CAP_FAR');
  assert.equal(dec.length, 1, '只挪远 CIN_HF 时应恰好报 1 条: ' + JSON.stringify(dec));
  assert.equal(dec[0].subKey, 'CIN_HF');
  assert.equal(dec[0].slotId, 'B1');
  assert.equal(dec[0].severity, 'warn');
  assert.ok(dec[0].message.includes('17.0mm'), '实测盒边间距应约 17.0mm: ' + dec[0].message);
  assert.ok(dec[0].hint.includes('partShiftMm'));
  assertNeverBlocks(far);

  // partShiftMm 确实平移了零件相对位置：computeLayout 会按槽位包络左上角重锚 originMm，
  // 所以比较 CIN_HF 相对 U 的偏移变化，应精确等于 [-14, 0]。
  const baseNoShift = runBlockPlan({ ...base, blocks: [{ id: 'B1', pack: 'lm2596-5v-buck-charger' }] });
  const relToU = (m) => {
    const sr = m.plan.slots.map((s, index) => ({ plan: s, pack: m.virtualPacks.find((vp) => vp.id === s.pack), index }));
    const layout = computeLayout(m.plan, sr, m.plan.options || {});
    const cx = (sub) => layout.placementsOut.find((p) => p.slotId === 'B1' && p.subKey === sub).targetCenterMm;
    return [cx('CIN_HF')[0] - cx('U')[0], cx('CIN_HF')[1] - cx('U')[1]];
  };
  const r0 = relToU(baseNoShift.m);
  const r1 = relToU(materializeBlockPlan(base, blockById));
  assert.ok(Math.abs((r1[0] - r0[0]) - (-14)) < 0.05 && Math.abs(r1[1] - r0[1]) < 0.05, 'partShiftMm 应把 CIN_HF 相对 U 平移 [-14,0]: ' + JSON.stringify([r0, r1]));

  // 挪回去（默认位置）不报。
  const norm = runBlockPlan({ ...base, blocks: [{ id: 'B1', pack: 'lm2596-5v-buck-charger' }] }).v;
  assert.equal(codesOf(norm, 'DECOUPLING_CAP_FAR').length, 0);

  // portCheck:false 关闭全部布局提醒（errors / ok 与正常跑完全一致）。
  const off = runBlockPlan({ ...base, options: { ...base.options, portCheck: false } }).v;
  assert.deepEqual(off.layoutChecks, []);
  assert.equal(off.ok, far.ok);
  assert.deepEqual(off.errors, far.errors);

  // AMS1117 的 10uF 输入陶瓷 CIN 挪远 10mm 也触发（默认 5.25mm -> 约 15.3mm）。
  const ams = runBlockPlan({
    projectName: 'AMS1117去耦挪远',
    options: { allowUnverifiedPinout: true },
    blocks: [{ id: 'B1', pack: 'ams1117-5v-to-3v3-ind', partShiftMm: { CIN: [-10, 0] } }],
    nets: {}
  }).v;
  assert.equal(ams.ok, true, JSON.stringify(ams.errors));
  const adec = codesOf(ams, 'DECOUPLING_CAP_FAR');
  assert.equal(adec.length, 1);
  assert.equal(adec[0].subKey, 'CIN');
  assert.equal(adec[0].severity, 'warn');
  assertNeverBlocks(ams);
});

test('2b. DECOUPLING_CAP_FAR 边界与无网络信息兜底（直接调 computeLayoutChecks 合成摆位）', () => {
  const mk = (capGapMm, extraChip = false) => {
    const insts = [
      { subKey: 'C1', pinCount: 2, sizeMm: [2, 2], relCenterMm: [0, 0], partDesc: '100nF 陶瓷电容', pinMap: { 1: null, 2: null } },
      { subKey: 'U1', pinCount: 4, sizeMm: [10, 10], relCenterMm: [6 + capGapMm, 0], partDesc: '稳压芯片', pinMap: { 1: 'P1', 2: 'P2', 3: 'P3', 4: 'P4' } }
    ];
    if (extraChip) {
      insts.push({ subKey: 'U2', pinCount: 4, sizeMm: [10, 10], relCenterMm: [0, 40], partDesc: '稳压芯片', pinMap: { 1: 'Q1', 2: 'Q2', 3: 'Q3', 4: 'Q4' } });
    }
    const pack = { id: 'syn', instances: insts };
    const plan = { projectName: 'syn', slots: [{ id: 'S1', pack: 'syn' }], nets: [] };
    const slotResolved = [{ plan: plan.slots[0], pack, index: 0 }];
    const layout = computeLayout(plan, slotResolved, {});
    return computeLayoutChecks(plan, slotResolved, layout, { portCheck: true });
  };
  // C1 半宽 1，U1 半宽 5，中心距 = 6 + gap -> 盒边间距正好为 gap。
  assert.equal(mk(8).layoutChecks.filter((c) => c.code === 'DECOUPLING_CAP_FAR').length, 0, '盒边正好 8mm 不应报');
  assert.equal(mk(8.2).layoutChecks.filter((c) => c.code === 'DECOUPLING_CAP_FAR').length, 1, '盒边 >8mm 且无网络信息时单芯片槽应兜底配对报');
  assert.equal(mk(8.2, true).layoutChecks.filter((c) => c.code === 'DECOUPLING_CAP_FAR').length, 0, '无网络信息且同槽两个芯片时不瞎配');
  // 畸形输入兜底不抛异常。
  assert.deepEqual(computeLayoutChecks({ options: { portCheck: false } }, [], { placementsOut: [{}] }, {}), { warnings: [], layoutChecks: [] });
});

test('3. ELECTROLYTIC_NEAR_HOT：partShiftMm 把 CIN 朝 U 挪近触发；默认与 >=5mm 不报；跨槽热源也生效', () => {
  const shifted = runBlockPlan({
    projectName: '铝电解靠近热源',
    options: { allowUnverifiedPinout: true, traceWidthCheck: false },
    blocks: [{ id: 'B1', pack: 'lm2596-5v-buck-charger', partShiftMm: { CIN: [3, 0] } }],
    nets: {}
  });
  const v = shifted.v;
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  const hot = codesOf(v, 'ELECTROLYTIC_NEAR_HOT');
  assert.equal(hot.length, 1, 'CIN 挪近后应恰好报 1 条 ELECTROLYTIC_NEAR_HOT: ' + JSON.stringify(v.layoutChecks));
  assert.equal(hot[0].subKey, 'CIN');
  assert.equal(hot[0].severity, 'warn');
  assert.ok(hot[0].message.includes('2.5mm'), 'CIN 挪近 3mm 后盒边间距应为 2.5mm: ' + hot[0].message);
  assert.equal(codesOf(v, 'DECOUPLING_CAP_FAR').length, 0, 'CIN_HF 没动不应报去耦太远');
  assertNeverBlocks(v);
  // 与 portCheck:false 对比：新增提醒不改变 ok 和 errors。
  const off = runBlockPlan({
    projectName: '铝电解靠近热源',
    options: { allowUnverifiedPinout: true, traceWidthCheck: false, portCheck: false },
    blocks: [{ id: 'B1', pack: 'lm2596-5v-buck-charger', partShiftMm: { CIN: [3, 0] } }],
    nets: {}
  }).v;
  assert.equal(off.ok, v.ok);
  assert.deepEqual(off.errors, v.errors);

  // 边界：合成摆位跨槽位测试 4.9mm 报、5.0mm 不报。
  const runGap = (gap) => {
    const capPack = { id: 'capP', instances: [{ subKey: 'CIN', pinCount: 2, sizeMm: [10, 10], relCenterMm: [0, 0], partDesc: '470uF 铝电解电容', pinMap: { 1: 'A', 2: 'G' } }] };
    const hotPack = { id: 'hotP', instances: [{ subKey: 'U', pinCount: 5, sizeMm: [10, 10], relCenterMm: [0, 0], partDesc: '降压芯片', pinMap: { 1: 'A', 2: 'B', 3: 'G', 4: 'C', 5: 'D' } }] };
    const plan = { projectName: '跨槽热源', slots: [{ id: 'S1', pack: 'capP' }, { id: 'S2', pack: 'hotP' }], nets: [] };
    const slotResolved = [{ plan: plan.slots[0], pack: capPack, index: 0 }, { plan: plan.slots[1], pack: hotPack, index: 1 }];
    const layout = computeLayout(plan, slotResolved, {});
    // 直接指定第二个 placement 中心，令盒边精确为 gap（两盒半宽各 5，中心距 = 10 + gap）。
    const capCx = layout.placementsOut[0].targetCenterMm[0];
    layout.placementsOut[1].targetCenterMm = [capCx + 10 + gap, layout.placementsOut[0].targetCenterMm[1]];
    return computeLayoutChecks(plan, slotResolved, layout, { portCheck: true, traceWidthCheck: false });
  };
  assert.equal(runGap(5).layoutChecks.filter((c) => c.code === 'ELECTROLYTIC_NEAR_HOT').length, 0, '跨槽盒边正好 5.0mm 不报');
  const near5 = runGap(4.9).layoutChecks.filter((c) => c.code === 'ELECTROLYTIC_NEAR_HOT');
  assert.equal(near5.length, 1, '跨槽盒边 4.9mm 应报');
  assert.equal(near5[0].otherSlotId, 'S2');
});

// 带 blockPorts 电流声明的合成负载包，用来精确控制线宽电流估算。
function makePortPack(id, ports) {
  const pinMap = {};
  ports.forEach((p, i) => { pinMap[String(i + 1)] = p.name; });
  return {
    id,
    name: id,
    pinoutVerified: true,
    mechanicsVerified: true,
    blockPorts: ports,
    instances: [{ subKey: 'J1', lcsc: 'MOCK_' + id, pinCount: ports.length, sizeMm: [8, 8], relCenterMm: [0, 0], partDesc: '端口排针', pinMap }]
  };
}

test('4. POWER_TRACE_WIDTH：2.5A 负载与多口排序取前 5、GND 只报 1 条且 >=1.5A 才报、信号网排除', () => {
  const loadPack = makePortPack('mock-load-25', [
    { name: 'LOAD_IN', type: 'power', direction: 'in', voltage: 5, maxCurrentA: 2.5 },
    { name: 'GND', type: 'power', direction: 'bidirectional', voltage: 0, maxCurrentA: 2.5 }
  ]);
  const v = runBlockPlan({
    projectName: '5V带2.5A负载',
    options: { allowUnverifiedPinout: true },
    slots: [{ id: 'LOAD1', pack: loadPack.id, originMm: [100, 0] }],
    blocks: [{ id: 'B1', pack: 'lm2596-5v-buck-charger' }],
    nets: { '5V_MAIN': ['B1.5V_OUT', 'LOAD1.LOAD_IN'], GND: ['B1.GND', 'LOAD1.GND'] }
  }, new Map([[loadPack.id, loadPack]])).v;
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  const tw = codesOf(v, 'POWER_TRACE_WIDTH');
  assert.ok(tw.length >= 1 && tw.length <= 5, 'POWER_TRACE_WIDTH 应在 1~5 条之间: ' + tw.length);
  const main5v = tw.find((c) => c.net === '5V_MAIN');
  assert.ok(main5v, '5V_MAIN 应报线宽提醒');
  assert.equal(main5v.suggestedWidthMm, 1.5);
  assert.ok(main5v.message.includes('2.5A'));
  assert.equal(codesOf(v, 'POWER_TRACE_WIDTH').filter((c) => c.net === 'GND').length, 1, 'GND 最多 1 条');
  assertNeverBlocks(v);

  // 合成 7 个高电流电源口 + 1 个 GND(3A) + 1 个信号口(9A)，验证最多 5 条、按电流降序、信号网不报。
  const manyPorts = [];
  for (let i = 1; i <= 7; i++) manyPorts.push({ name: '12V_P' + i, type: 'power', direction: 'in', voltage: 12, maxCurrentA: 1 + i * 0.3 });
  manyPorts.push({ name: 'GND', type: 'power', direction: 'bidirectional', voltage: 0, maxCurrentA: 3 });
  manyPorts.push({ name: 'SIG_CUR', type: 'signal', maxCurrentA: 9 });
  const manyPack = makePortPack('mock-many-pwr', manyPorts);
  // makePortPack 的实例 subKey 是 J1，pinMap 值就是端口名，因此 "MP1.<portName>" 可按信号名选中对应脚。
  // 单脚网络也会进入 resolvedNets（只多一条无需布线的普通 warning），足够驱动线宽估算。
  const mplan = { projectName: '多口限流排序测试', slots: [{ id: 'MP1', pack: manyPack.id }], nets: {} };
  for (const p of manyPorts) mplan.nets['NET_' + p.name] = ['MP1.' + p.name];
  const mres = validateWiringTable(mplan, new Map([[manyPack.id, manyPack]]));
  assert.equal(mres.ok, true, JSON.stringify(mres.errors));
  const mtw = codesOf(mres, 'POWER_TRACE_WIDTH');
  assert.equal(mtw.length, 5, '最多 5 条 POWER_TRACE_WIDTH: ' + JSON.stringify(mtw));
  for (let i = 1; i < mtw.length; i++) {
    assert.ok(mtw[i - 1].estimatedCurrentA >= mtw[i].estimatedCurrentA, '应按预估电流从大到小排序');
  }
  assert.ok(!mtw.some((c) => String(c.net).includes('SIG_CUR')), '信号网络即使标了 maxCurrentA 也不应报线宽');
  assert.ok(mtw.every((c) => c.code === 'POWER_TRACE_WIDTH' && c.severity === 'warn'));
  assertNeverBlocks(mres);

  // GND 电流 < 1.5A（1.2A）不报 GND，且没有其它 >=1A 网时整体为空。
  const gndSmall = makePortPack('mock-gnd-small', [
    { name: 'GND', type: 'power', direction: 'bidirectional', voltage: 0, maxCurrentA: 1.2 },
    { name: 'IO_PWR', type: 'signal', maxCurrentA: 5 }
  ]);
  const gres = validateWiringTable({
    projectName: '小电流GND测试',
    slots: [{ id: 'G1', pack: gndSmall.id }],
    nets: { GND: ['G1.GND'], SIG_IO: ['G1.IO_PWR'] }
  }, new Map([[gndSmall.id, gndSmall]]));
  assert.equal(codesOf(gres, 'POWER_TRACE_WIDTH').length, 0, 'GND 1.2A (<1.5A) 不应报线宽提醒');
});

test('4b. POWER_TRACE_WIDTH 开关：options.traceWidthCheck:false 只关线宽，不影响其它布局检查；opts 直传也生效', () => {
  const plan = {
    projectName: '线宽开关测试',
    options: { allowUnverifiedPinout: true, traceWidthCheck: false },
    blocks: [{ id: 'B1', pack: 'lm2596-5v-buck-charger', partShiftMm: { CIN_HF: [-14, 0], CIN: [3, 0] } }],
    nets: {}
  };
  const off = runBlockPlan(plan).v;
  assert.equal(codesOf(off, 'POWER_TRACE_WIDTH').length, 0, 'traceWidthCheck:false 时 POWER_TRACE_WIDTH 应为空');
  assert.equal(codesOf(off, 'DECOUPLING_CAP_FAR').length, 1, '去耦过远提醒不受影响');
  assert.equal(codesOf(off, 'ELECTROLYTIC_NEAR_HOT').length, 1, '铝电解近热源提醒不受影响');
  assert.equal(off.ok, true);
  assertNeverBlocks(off);

  // opts 直传 traceWidthCheck:false（plan.options 不设）也关闭线宽提醒。
  const base = { ...plan, options: { allowUnverifiedPinout: true } };
  const m = materializeBlockPlan(base, blockById);
  const slotResolved = m.plan.slots.map((s, index) => ({ plan: s, pack: m.virtualPacks.find((vp) => vp.id === s.pack), index }));
  const layout = computeLayout(m.plan, slotResolved, { ...m.plan.options });
  const direct = computeLayoutChecks(m.plan, slotResolved, layout, { ...m.plan.options, traceWidthCheck: false });
  assert.equal(direct.layoutChecks.filter((c) => c.code === 'POWER_TRACE_WIDTH').length, 0);
  assert.equal(direct.layoutChecks.filter((c) => c.code === 'DECOUPLING_CAP_FAR').length, 1);
});

console.log(`\ncomponent-layout-unit: ${passed} 组通过, ${failed} 组失败`);
process.exit(failed === 0 ? 0 : 1);
