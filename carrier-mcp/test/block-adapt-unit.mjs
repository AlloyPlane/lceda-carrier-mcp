import assert from 'node:assert/strict';
import { loadBlockPacks, materializeBlockPlan, validateBlockPackShape } from '../lib/blocks.mjs';
import { validateWiringTable, computeLayout } from '../lib/wiring.mjs';
import { computeLayoutChecks } from '../lib/layoutRules.mjs';

let passed = 0;
const ok = (name) => { passed++; console.log('PASS ' + name); };

const lm = loadBlockPacks();
const lmPack = lm.byId.get('lm2596-5v-buck-charger');
const amsPack = lm.byId.get('ams1117-5v-to-3v3-ind');

// --- 1. Built-in block packs load cleanly and pass shape validation ---
{
  if (lm.invalidFiles.length) console.error('invalidFiles:', JSON.stringify(lm.invalidFiles, null, 2));
  assert.deepEqual(lm.invalidFiles, [], '内置 block-packs 目录不应有 invalidFiles');
  assert.ok(lmPack && amsPack, '两个内置区块包都必须存在');
  assert.equal(lm.list.filter((p) => !p.__file.includes('_draft')).length, 2);
  assert.equal(validateBlockPackShape(lmPack).ok, true);
  assert.equal(validateBlockPackShape(amsPack).ok, true);
}
ok('loadBlockPacks 加载两个内置区块且无 invalidFiles');

// --- 2. designGuide / removableGroups content & shape contract ---
{
  for (const bp of [lmPack, amsPack]) {
    assert.ok(bp.designGuide && typeof bp.designGuide === 'object');
    assert.equal(typeof bp.designGuide.summary, 'string');
    assert.equal(typeof bp.designGuide.principle, 'string');
    assert.equal(typeof bp.designGuide.layoutLogic, 'string');
    assert.equal(typeof bp.designGuide.mixNotes, 'string');
    assert.ok(Array.isArray(bp.designGuide.nonNegotiable) && bp.designGuide.nonNegotiable.length > 0);
    assert.ok(Array.isArray(bp.designGuide.flexibleNotes) && bp.designGuide.flexibleNotes.length > 0);
    assert.ok(Array.isArray(bp.designGuide.adaptScenarios) && bp.designGuide.adaptScenarios.length >= 3);
    assert.equal(typeof bp.designGuide.partsWhy, 'object');
    for (const part of bp.parts) {
      assert.equal(typeof bp.designGuide.partsWhy[part.ref], 'string', bp.id + ' 缺少零件原理说明: ' + part.ref);
    }
    assert.ok(bp.removableGroups && typeof bp.removableGroups === 'object');
    assert.equal(validateBlockPackShape(bp).ok, true);
    // list_block_packs level passthrough contract: fields exist and validate cleanly.
    const summaryLike = {
      ...bp,
      designGuide: bp.designGuide || null,
      removableGroups: bp.removableGroups || null
    };
    assert.equal(validateBlockPackShape(summaryLike).ok, true);
  }
  assert.ok(lmPack.removableGroups['led-indicator'] && lmPack.removableGroups['usb-port']);
  assert.ok(amsPack.removableGroups['led-indicator']);
}
ok('内置区块 designGuide/removableGroups 字段齐全且通过形状校验');

// Shared fixtures
const mapOnlyBlocks = new Map([[lmPack.id, lmPack], [amsPack.id, amsPack]]);
const mkPlan = (blockInst, extraNets = {}) => ({
  projectName: '区块裁剪与位移测试',
  options: { allowUnverifiedPinout: true },
  blocks: [{ id: '电源1', pack: lmPack.id, ...blockInst }],
  nets: {
    '5V_OUT_NET': ['电源1.5V_OUT', '外部负载.5V'],
    'VIN_NET': ['电源1.DC_IN', '外部电源.12V'],
    'GND': ['电源1.GND', '外部电源.GND'],
    ...extraNets
  }
});
const subKeysOf = (mp) => mp.virtualPacks[0].instances.map((i) => i.subKey);
const allNetPins = (mp) => mp.plan.nets.flatMap((n) => n.pins);

// --- 3. LM2596 baseline vs omit led-indicator ---
{
  const base = materializeBlockPlan(mkPlan({}), mapOnlyBlocks);
  assert.equal(base.ok, true, base.errors.join('\n'));
  assert.equal(base.virtualPacks[0].pinoutVerified, false, 'L0 区块 pinoutVerified 应为 false');
  assert.equal(base.blockSummary[0].partsCount, 11);
  assert.equal(base.blockSummary[0].designGuide, lmPack.designGuide);
  assert.equal(base.blockSummary[0].removableGroups, lmPack.removableGroups);
  assert.deepEqual(base.blockSummary[0].appliedOmitGroups, []);
  assert.deepEqual(base.blockSummary[0].appliedPartShiftMm, {});

  const r = materializeBlockPlan(mkPlan({ omitGroups: ['led-indicator'] }), mapOnlyBlocks);
  assert.equal(r.ok, true, r.errors.join('\n'));
  const subs = subKeysOf(r);
  assert.ok(!subs.includes('R1') && !subs.includes('DLED'));
  const des = r.blockSummary[0].designators;
  assert.ok(!('R1' in des) && !('DLED' in des));
  for (const pin of allNetPins(r)) {
    assert.ok(!pin.includes('电源1.R1.'), '外部/内部网络不应残留 R1 脚: ' + pin);
    assert.ok(!pin.includes('电源1.DLED.'), '外部/内部网络不应残留 DLED 脚: ' + pin);
  }
  const v5 = r.plan.nets.find((n) => n.name === '5V_OUT_NET');
  assert.ok(v5, '5V_OUT_NET 必须存在');
  for (const p of ['电源1.U.4', '电源1.L1.2', '电源1.COUT.1', '电源1.JOUT.1']) {
    assert.ok(v5.pins.includes(p), '5V_OUT_NET 应包含 ' + p);
  }
  assert.ok(!v5.pins.includes('电源1.R1.1'));
  assert.equal(r.blockSummary[0].partsCount, 9);
  assert.deepEqual(r.blockSummary[0].appliedOmitGroups, ['led-indicator']);
  assert.deepEqual(r.blockSummary[0].appliedPartShiftMm, {});
}
ok('LM2596 omitGroups:["led-indicator"] 干净移除指示灯且 5V 功率输出自洽');

// --- 4. omit usb-port ---
{
  const r = materializeBlockPlan(mkPlan({ omitGroups: ['usb-port'] }), mapOnlyBlocks);
  assert.equal(r.ok, true, r.errors.join('\n'));
  assert.ok(!subKeysOf(r).includes('JUSB'));
  assert.ok(!('JUSB' in r.blockSummary[0].designators));
  for (const pin of allNetPins(r)) assert.ok(!pin.includes('电源1.JUSB.'), '不应残留 JUSB 引脚: ' + pin);
  // USB_DCP_NODE had only JUSB.2 / JUSB.3 and must be gone without dangling pins.
  assert.ok(!r.plan.nets.some((n) => n.pins.length === 2 && n.pins.every((p) => p.startsWith('电源1.JUSB.'))));
  const v5 = r.plan.nets.find((n) => n.name === '5V_OUT_NET');
  const gnd = r.plan.nets.find((n) => n.name === 'GND');
  const vin = r.plan.nets.find((n) => n.name === 'VIN_NET');
  assert.ok(v5 && v5.pins.length >= 5, '5V_OUT 端口仍正常展开');
  assert.ok(gnd && gnd.pins.length >= 7, 'GND 端口仍正常展开');
  assert.ok(vin && vin.pins.includes('电源1.U.1') && vin.pins.includes('电源1.CIN.1'), 'DC_IN 输入仍正常展开');
}
ok('LM2596 omitGroups:["usb-port"] 移除 JUSB 且 USB_DCP_NODE 无残留');

// --- 5. omit both groups together ---
{
  const r = materializeBlockPlan(mkPlan({ omitGroups: ['usb-port', 'led-indicator'] }), mapOnlyBlocks);
  assert.equal(r.ok, true, r.errors.join('\n'));
  const subs = subKeysOf(r);
  for (const gone of ['R1', 'DLED', 'JUSB']) assert.ok(!subs.includes(gone) && !(gone in r.blockSummary[0].designators));
  for (const pin of allNetPins(r)) {
    for (const gone of ['R1', 'DLED', 'JUSB']) assert.ok(!pin.startsWith('电源1.' + gone + '.'), '残留脚: ' + pin);
  }
  assert.equal(r.blockSummary[0].partsCount, 8);
  assert.deepEqual(r.blockSummary[0].appliedOmitGroups, ['usb-port', 'led-indicator']);
}
ok('同时 omit usb-port + led-indicator 全部干净移除且主输出正常');

// --- 6. Invalid omitGroups ---
{
  for (const bad of [['power-loop'], ['no-such-group']]) {
    const r = materializeBlockPlan(mkPlan({ omitGroups: bad }), mapOnlyBlocks);
    assert.equal(r.ok, false, '非法组名必须拦截');
    const msg = r.errors.join('\n');
    assert.ok(msg.includes('led-indicator') && msg.includes('usb-port'), '错误应列出可用组名: ' + msg);
    assert.ok(msg.includes('不影响 5V 主输出') || msg.includes('不用电源指示灯'), '错误应列出各组 why: ' + msg);
    assert.ok(msg.includes('功率回路主件'), '错误应说明功率主件不可裁剪');
  }
  assert.equal(materializeBlockPlan(mkPlan({ omitGroups: 'led-indicator' }), mapOnlyBlocks).ok, false);
  assert.equal(materializeBlockPlan(mkPlan({ omitGroups: [123] }), mapOnlyBlocks).ok, false);

  // Referencing a removed part directly in external nets also fails cleanly instead of dangling.
  const dangling = materializeBlockPlan(mkPlan({ omitGroups: ['led-indicator'] }, { X: ['电源1.R1.1', '外部电源.12V'] }), mapOnlyBlocks);
  assert.equal(dangling.ok, false);
  assert.ok(dangling.errors.some((e) => e.includes('引用的区块引脚不存在')));
}
ok('非法 omitGroups 报错清晰列出可用组名，直接引用已删零件脚也会拦截');

// --- 7. partShiftMm moves coordinates without changing nets ---
{
  const base = materializeBlockPlan(mkPlan({}), mapOnlyBlocks);
  const shifted = materializeBlockPlan(mkPlan({ partShiftMm: { JUSB: [0, -2] } }), mapOnlyBlocks);
  assert.equal(shifted.ok, true, shifted.errors.join('\n'));
  const jusbBase = base.virtualPacks[0].instances.find((i) => i.subKey === 'JUSB');
  const jusbNew = shifted.virtualPacks[0].instances.find((i) => i.subKey === 'JUSB');
  assert.deepEqual(jusbNew.relCenterMm, [jusbBase.relCenterMm[0], jusbBase.relCenterMm[1] - 2]);
  assert.deepEqual(shifted.plan.nets, base.plan.nets, 'partShiftMm 只改坐标，所有展开网络必须完全一致');
  assert.deepEqual(shifted.blockSummary[0].appliedPartShiftMm, { JUSB: [0, -2] });

  // Boundary values +-20 allowed
  const edge = materializeBlockPlan(mkPlan({ partShiftMm: { JUSB: [20, -20] } }), mapOnlyBlocks);
  assert.equal(edge.ok, true);

  // Original-index fallback does not jump when an earlier part without offsetMm is omitted.
  const noOffsetPack = {
    kind: 'circuit-block',
    id: 'mock-no-offset',
    parts: [
      { ref: 'R1', lcsc: 'MOCK', pinCount: 2 },
      { ref: 'R2', lcsc: 'MOCK', pinCount: 2 },
      { ref: 'R3', lcsc: 'MOCK', pinCount: 2 }
    ],
    ports: [
      { name: 'P1', pins: ['R2.1', 'R3.1'] },
      { name: 'GND', pins: ['R1.2', 'R2.2', 'R3.2'] }
    ],
    removableGroups: { 'first-r': { parts: ['R1'], why: '测试基准回退' } }
  };
  const noMap = new Map([[noOffsetPack.id, noOffsetPack]]);
  const plain = materializeBlockPlan({ blocks: [{ id: 'b1', pack: noOffsetPack.id }], nets: { N1: ['b1.P1'] } }, noMap);
  const omitFirst = materializeBlockPlan({ blocks: [{ id: 'b1', pack: noOffsetPack.id, omitGroups: ['first-r'] }], nets: { N1: ['b1.P1'] } }, noMap);
  assert.equal(omitFirst.ok, true, omitFirst.errors.join('\n'));
  const r2Before = plain.virtualPacks[0].instances.find((i) => i.subKey === 'R2').relCenterMm;
  const r2After = omitFirst.virtualPacks[0].instances.find((i) => i.subKey === 'R2').relCenterMm;
  assert.deepEqual(r2After, r2Before, '省略前面的零件后，后续无 offsetMm 零件默认坐标不应跳动');
}
ok('partShiftMm 坐标生效且电气网络不变、默认网格基准不随裁剪跳动');

// --- 8. Invalid partShiftMm cases ---
{
  const badCases = [
    [{ JUSB: [25, 0] }, /20/],
    [{ JUSB: [0, -20.1] }, /20/],
    [{ JUSB: [0] }, /dx/],
    [{ JUSB: ['a', 0] }, /dx/],
    [{ JUSB: [0, NaN] }, /dx/],
    [{ NO_SUCH_PART: [1, 0] }, /可用零件 ref/],
    [{ R1: [1, 0] }, null] // combined with omit below
  ];
  for (const [shift, re] of badCases.slice(0, 6)) {
    const r = materializeBlockPlan(mkPlan({ partShiftMm: shift }), mapOnlyBlocks);
    assert.equal(r.ok, false, '应拦截非法 partShiftMm: ' + JSON.stringify(shift));
    assert.equal(r.errors.some((e) => (re ? re.test(e) : true)), true, r.errors.join('\n'));
  }
  const conflict = materializeBlockPlan(mkPlan({ omitGroups: ['led-indicator'], partShiftMm: { R1: [1, 0] } }), mapOnlyBlocks);
  assert.equal(conflict.ok, false);
  assert.ok(conflict.errors.some((e) => e.includes('已省掉的零件不能再位移')), conflict.errors.join('\n'));
  assert.equal(materializeBlockPlan(mkPlan({ partShiftMm: [1, 2] }), mapOnlyBlocks).ok, false);
}
ok('partShiftMm 超 20mm/格式错误/未知 ref/与省略冲突均报错清晰');

// --- 9. validateBlockPackShape rejects unsafe removableGroups & bad designGuide ---
{
  const baseFixture = {
    kind: 'circuit-block',
    id: 'mock-safe',
    parts: [
      { ref: 'R1', lcsc: 'MOCK', pinCount: 2 },
      { ref: 'U', lcsc: 'MOCK', pinCount: 2 }
    ],
    internalNets: [{ name: 'N_R', pins: ['R1.1', 'R1.2'] }, { name: 'N_G', pins: ['U.2'] }],
    ports: [
      { name: 'P1', pins: ['R1.1'] },
      { name: 'PG', net: 'N_G' }
    ]
  };
  const killP1 = { ...baseFixture, removableGroups: { 'grp': { parts: ['R1'], why: 'x' } } };
  const r1 = validateBlockPackShape(killP1);
  assert.equal(r1.ok, false);
  assert.ok(r1.errors.some((e) => e.includes('端口 P1') && e.includes('删空')), r1.errors.join('\n'));

  // Port via net: removing R1 empties N_R net.
  const killByNet = { ...baseFixture, ports: [{ name: 'PN', net: 'N_R' }], removableGroups: { 'grp': { parts: ['R1'] } } };
  assert.equal(validateBlockPackShape(killByNet).ok, false);

  // Union of pins + net keeps remaining U pin -> safe.
  const unionSafe = {
    ...baseFixture,
    ports: [{ name: 'PUnion', pins: ['R1.1'], net: 'N_G' }],
    removableGroups: { 'grp': { parts: ['R1'], why: 'ok' } }
  };
  assert.equal(validateBlockPackShape(unionSafe).ok, true, validateBlockPackShape(unionSafe).errors.join('\n'));

  // Other malformed removableGroups
  assert.equal(validateBlockPackShape({ ...baseFixture, removableGroups: { 'bad name': { parts: ['R1'] } } }).ok, false);
  assert.equal(validateBlockPackShape({ ...baseFixture, removableGroups: { 'a.b': { parts: ['R1'] } } }).ok, false);
  assert.equal(validateBlockPackShape({ ...baseFixture, removableGroups: { g: { parts: [] } } }).ok, false);
  assert.equal(validateBlockPackShape({ ...baseFixture, removableGroups: { g: { parts: ['NOPE'] } } }).ok, false);
  assert.equal(validateBlockPackShape({ ...baseFixture, removableGroups: { g: { parts: ['R1', 'R1'] } } }).ok, false);
  assert.equal(validateBlockPackShape({ ...baseFixture, removableGroups: { g: { parts: ['R1'], why: 123 } } }).ok, false);

  // Bad designGuide shapes
  assert.equal(validateBlockPackShape({ ...baseFixture, designGuide: 'text' }).ok, false);
  assert.equal(validateBlockPackShape({ ...baseFixture, designGuide: { summary: 5 } }).ok, false);
  assert.equal(validateBlockPackShape({ ...baseFixture, designGuide: { partsWhy: { NOPE: 'x' } } }).ok, false);
  assert.equal(validateBlockPackShape({ ...baseFixture, designGuide: { partsWhy: { R1: 42 } } }).ok, false);
  assert.equal(validateBlockPackShape({ ...baseFixture, designGuide: { nonNegotiable: [1] } }).ok, false);
  assert.equal(validateBlockPackShape({ ...baseFixture, designGuide: { flexibleNotes: 'no' } }).ok, false);
  assert.equal(validateBlockPackShape({ ...baseFixture, designGuide: { adaptScenarios: [{ scenario: 's' }] } }).ok, false);
}
ok('validateBlockPackShape 拦截端口删空红线与非法 designGuide/removableGroups 类型');

// --- 10. blockSummary fields + AMS1117 omit + layout checks smoke (no crash, ok not blocked by layoutChecks) ---
{
  const amsMp = materializeBlockPlan({
    projectName: 'AMS1117 省灯测试',
    options: { allowUnverifiedPinout: true },
    blocks: [{ id: '稳压1', pack: amsPack.id, omitGroups: ['led-indicator'] }],
    nets: { '5V': ['稳压1.VIN', '外部.5V'], '3V3': ['稳压1.OUT_3V3', '外部.3V3'], 'GND': ['稳压1.GND', '外部.GND'] }
  }, mapOnlyBlocks);
  assert.equal(amsMp.ok, true, amsMp.errors.join('\n'));
  assert.equal(amsMp.blockSummary[0].partsCount, 3);
  assert.deepEqual(amsMp.blockSummary[0].appliedOmitGroups, ['led-indicator']);
  assert.equal(amsMp.blockSummary[0].designGuide, amsPack.designGuide);
  assert.ok(amsMp.blockSummary[0].designators.U && amsMp.blockSummary[0].designators.CIN);

  // Put CIN into JUSB's top plug corridor via partShiftMm (within +-20mm).
  const r = materializeBlockPlan(mkPlan({ partShiftMm: { CIN: [20, -20] } }), mapOnlyBlocks);
  assert.equal(r.ok, true, r.errors.join('\n'));

  const mockSlotPack = {
    id: 'mock-mcu-4p',
    name: '测试4P排针',
    pinoutVerified: true,
    mechanicsVerified: true,
    instances: [{ subKey: 'J', lcsc: 'MOCK_HDR', pinCount: 4, pinMap: { 1: '5V', 2: 'IO1', 3: 'GND', 4: 'IO2' } }]
  };
  const packMap = new Map();
  for (const vp of r.virtualPacks) packMap.set(vp.id, vp);
  packMap.set(mockSlotPack.id, mockSlotPack);
  const wiringPlan = {
    ...r.plan,
    projectName: '布局检查联跑测试',
    slots: [{ id: '主控', pack: mockSlotPack.id }, ...r.plan.slots],
    nets: r.plan.nets.map((n) => ({
      ...n,
      pins: n.pins.map((p) => p.replace('外部负载.5V', '主控.5V').replace('外部电源.GND', '主控.GND')).filter((p) => !p.startsWith('外部'))
    })).filter((n) => n.pins.length >= 2)
  };
  // Ensure 外部电源 references resolve via a mock slot signal so validateWiringTable sees clean nets.
  const v = validateWiringTable(wiringPlan, packMap);
  assert.equal(v.ok, true, '布局检查只提醒不阻断 ok: ' + v.errors.join('\n'));
  assert.ok(Array.isArray(v.layoutChecks));

  const slotResolved = wiringPlan.slots.map((s, index) => ({ plan: s, pack: packMap.get(s.pack), index }));
  const layout = computeLayout(wiringPlan, slotResolved, { portCheck: true });
  const lc = computeLayoutChecks(wiringPlan, slotResolved, layout, { portCheck: true });
  assert.ok(Array.isArray(lc.layoutChecks) && Array.isArray(lc.warnings));
  console.log('  (布局检查 codes: ' + lc.layoutChecks.map((x) => x.code).join(', ') + ')');
}
ok('blockSummary 完整元数据 + AMS1117 裁剪 + 位移后布局净空检查正常跑通不阻断 ok');

console.log('\nAll ' + passed + ' block adaptation unit test groups passed.');
