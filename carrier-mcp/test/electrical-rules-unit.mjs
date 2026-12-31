// Unit tests for electrical cross-check rules (lib/electricalRules.mjs) and their integration
// into validateWiringTable. Zero-dependency node assertions. Uses temp dirs + real loadPacks + validateWiringTable.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBlockPacks, materializeBlockPlan, validateBlockPackShape } from '../lib/blocks.mjs';
import { loadPacks } from '../lib/packs.mjs';
import { validateWiringTable } from '../lib/wiring.mjs';
import { computeElectricalChecks, voltageFromNetName } from '../lib/electricalRules.mjs';

let passed = 0;
const ok = (name) => { passed++; console.log('PASS ' + name); };
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const lm = loadBlockPacks();
const lmPack = lm.byId.get('lm2596-5v-buck-charger');
const amsPack = lm.byId.get('ams1117-5v-to-3v3-ind');
assert.ok(lmPack && amsPack, '两个内置区块包都必须存在');

// Build a pack map = built-in slot packs + virtual packs of a materialized plan (written to a temp dir and reloaded by REAL loadPacks).
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lceda-electrical-test-'));
function buildPackMap(materialized, extraBlockDirs = []) {
  const vpDir = fs.mkdtempSync(path.join(tmpRoot, 'vp-'));
  for (const vp of materialized.virtualPacks) fs.writeFileSync(path.join(vpDir, vp.id + '.json'), JSON.stringify(vp));
  const { byId, invalidFiles } = loadPacks([vpDir, ...extraBlockDirs]);
  assert.deepEqual(invalidFiles, [], '虚拟包/合成包必须能通过 validatePackShape: ' + JSON.stringify(invalidFiles));
  return byId;
}
function runValidate(plan, blockMap, extraBlockDirs = []) {
  const m = materializeBlockPlan(plan, blockMap);
  assert.equal(m.ok, true, m.errors.join('\n'));
  const packMap = buildPackMap(m, extraBlockDirs);
  return { m, v: validateWiringTable(m.plan, packMap) };
}
const codes = (v) => v.electricalChecks.map((x) => x.code);
const textOf = (v, code) => v.electricalChecks.filter((x) => x.code === code).map((x) => x.message + ' ' + x.hint).join('\n');

// --- 1. Baseline: LM2596 alone (omit led-indicator) -> ok:true, no electricalChecks ---
{
  const { v } = runValidate({
    projectName: '基线_单LM2596',
    options: { allowUnverifiedPinout: true, strictWiring: false },
    blocks: [{ id: '电源1', pack: lmPack.id, omitGroups: ['led-indicator'] }],
    nets: { '12V_IN': ['电源1.DC_IN'], '5V_OUT': ['电源1.5V_OUT'], 'GND': ['电源1.GND'] }
  }, lm.byId);
  assert.equal(v.ok, true, v.errors.join('\n'));
  assert.deepEqual(v.electricalChecks, [], '基线不应有任何电气提醒: ' + JSON.stringify(v.electricalChecks));
  assert.ok(Array.isArray(v.warnings));
}
ok('基线：单独 LM2596 校验 ok:true 且 electricalChecks 为空数组（没有误报）');

// --- 2. Cascade: LM2596 5V_OUT -> AMS1117 VIN, common GND, net named 5V_OUT ---
//     no INPUT_WINDOW_EXCEEDED; THERMAL_DISSIPATION reported (0.85W > 0.8W) with "0.85" in text.
{
  const { v } = runValidate({
    projectName: '级联_LM2596到AMS1117',
    options: { allowUnverifiedPinout: true, strictWiring: false },
    blocks: [
      { id: '电源1', pack: lmPack.id, omitGroups: ['led-indicator'] },
      { id: '稳压1', pack: amsPack.id }
    ],
    nets: { '5V_OUT': ['电源1.5V_OUT', '稳压1.VIN'], 'GND': ['电源1.GND', '稳压1.GND'] }
  }, lm.byId);
  assert.equal(v.ok, true, v.errors.join('\n'));
  assert.ok(!codes(v).includes('INPUT_WINDOW_EXCEEDED'), '5V 在 AMS1117 4.5~12V 窗口内，不应报 INPUT_WINDOW_EXCEEDED: ' + textOf(v, 'INPUT_WINDOW_EXCEEDED'));
  const th = v.electricalChecks.filter((x) => x.code === 'THERMAL_DISSIPATION');
  assert.equal(th.length, 1, '应恰好报 1 条 THERMAL_DISSIPATION: ' + JSON.stringify(v.electricalChecks));
  assert.ok(th[0].message.includes('0.85'), '文案应含 0.85: ' + th[0].message);
  assert.equal(th[0].severity, 'warn');
  assert.equal(th[0].slotId, '稳压1');
  assert.ok(/降额到约 \d+\.\d{2}A/.test(th[0].hint), 'hint 应给出 2 位小数降额电流: ' + th[0].hint);
  // The reminder lands in warnings as "message（建议：hint）"
  assert.ok(v.warnings.some((w) => w.includes('0.85W') && w.includes('（建议：') && w.includes('降额')), 'warnings 应包含电气提醒: ' + JSON.stringify(v.warnings));
  // Also verify ok is NOT affected: warnings present but ok stays true
  assert.equal(v.ok, true);
}
ok('级联：5V 喂 AMS1117 不报输入窗口，但报 THERMAL_DISSIPATION（0.85W > 0.8W，文案含 0.85）');

// --- 3. Net-name hints: 5V_OUT port on a net named "3V3" -> VOLTAGE_MISMATCH; net named "GND" with 5V_OUT -> VOLTAGE_MISMATCH ---
{
  const { v } = runValidate({
    projectName: '网络名_3V3接5V输出',
    options: { allowUnverifiedPinout: true, strictWiring: false },
    blocks: [{ id: '电源1', pack: lmPack.id, omitGroups: ['led-indicator'] }],
    nets: { '3V3': ['电源1.5V_OUT'], 'GND': ['电源1.GND'] }
  }, lm.byId);
  assert.equal(v.ok, true, '电气提醒不得影响 ok: ' + v.errors.join('\n'));
  const vm = v.electricalChecks.filter((x) => x.code === 'VOLTAGE_MISMATCH');
  assert.equal(vm.length, 1, JSON.stringify(v.electricalChecks));
  assert.ok(vm[0].message.includes('3.3V') && vm[0].message.includes('5V'), vm[0].message);
  assert.equal(vm[0].net, '3V3');

  const { v: v2 } = runValidate({
    projectName: '网络名_GND接5V输出',
    options: { allowUnverifiedPinout: true, strictWiring: false },
    blocks: [{ id: '电源1', pack: lmPack.id, omitGroups: ['led-indicator'] }],
    nets: { 'GND': ['电源1.5V_OUT', '电源1.GND'] }
  }, lm.byId);
  assert.equal(v2.ok, true, '电气提醒不得影响 ok: ' + v2.errors.join('\n'));
  const vm2 = v2.electricalChecks.filter((x) => x.code === 'VOLTAGE_MISMATCH');
  assert.equal(vm2.length, 1, JSON.stringify(v2.electricalChecks));
  assert.ok(vm2[0].message.includes('地线') && vm2[0].message.includes('5V'), vm2[0].message);
  assert.equal(vm2[0].net, 'GND');
}
ok('网络名提示：5V 输出接到名为 3V3 的网络、以及接进 GND 网络都报 VOLTAGE_MISMATCH');

// Merge the built-in block map with block packs loaded from extra dirs (later wins on same id).
function blockMapWith(extraDirs) {
  const extra = loadBlockPacks(extraDirs);
  assert.deepEqual(extra.invalidFiles, [], '合成区块包必须通过形状校验: ' + JSON.stringify(extra.invalidFiles));
  return new Map([...lm.byId, ...extra.byId]);
}
// --- 4. Input window: synthetic block (power in port voltageRangeV) fed by net named 12V ---
//     [4.5,12] -> no report (12 within window); [4.5,5.5] -> INPUT_WINDOW_EXCEEDED.
function syntheticBlock(id, range) {
  // Minimal AMS1117-like block: U (4-pin SOT-223) + CIN + COUT, in/out/gnd ports.
  return {
    kind: 'circuit-block',
    id,
    name: '合成稳压测试块 ' + id,
    verifiedLevel: 'L0-reference',
    parts: [
      { ref: 'U', lcsc: 'MOCK', pinCount: 4 },
      { ref: 'CIN', lcsc: 'MOCK', pinCount: 2 },
      { ref: 'COUT', lcsc: 'MOCK', pinCount: 2 }
    ],
    internalNets: [
      { name: 'IN_NODE', pins: ['U.3', 'CIN.1'] },
      { name: 'OUT_NODE', pins: ['U.2', 'U.4', 'COUT.1'] },
      { name: 'GND_NODE', pins: ['U.1', 'CIN.2', 'COUT.2'] }
    ],
    ports: [
      { name: 'VIN', type: 'power', direction: 'in', voltage: 5, maxCurrentA: 0.8, net: 'IN_NODE', voltageRangeV: range },
      { name: 'OUT_3V3', type: 'power', direction: 'out', voltage: 3.3, maxCurrentA: 0.5, net: 'OUT_NODE' },
      { name: 'GND', type: 'power', direction: 'bidirectional', voltage: 0, maxCurrentA: 0.8, net: 'GND_NODE' }
    ],
    thermalModel: { kind: 'linear', maxDissipationW: 0.8 }
  };
}
{
  // Wide window: 12V is inside [4.5, 12] -> no INPUT_WINDOW_EXCEEDED
  const dirA = fs.mkdtempSync(path.join(tmpRoot, 'blk-a-'));
  fs.writeFileSync(path.join(dirA, 'syn-wide.json'), JSON.stringify(syntheticBlock('syn-wide', [4.5, 12])));
  const blocksA = blockMapWith([dirA]);
  const { v } = runValidate({
    projectName: '输入窗口_12V在窗口内',
    options: { allowUnverifiedPinout: true, strictWiring: false },
    blocks: [{ id: 'S1', pack: 'syn-wide' }],
    nets: { '12V': ['S1.VIN'], '3V3': ['S1.OUT_3V3'], 'GND': ['S1.GND'] }
  }, blocksA);
  assert.equal(v.ok, true, v.errors.join('\n'));
  assert.ok(!codes(v).includes('INPUT_WINDOW_EXCEEDED'), '12 在 [4.5,12] 内不应报: ' + textOf(v, 'INPUT_WINDOW_EXCEEDED'));

  // Narrow window: 12V is outside [4.5, 5.5] -> INPUT_WINDOW_EXCEEDED
  const dirB = fs.mkdtempSync(path.join(tmpRoot, 'blk-b-'));
  fs.writeFileSync(path.join(dirB, 'syn-narrow.json'), JSON.stringify(syntheticBlock('syn-narrow', [4.5, 5.5])));
  const blocksB = blockMapWith([dirB]);
  const { v: v2 } = runValidate({
    projectName: '输入窗口_12V超出窗口',
    options: { allowUnverifiedPinout: true, strictWiring: false },
    blocks: [{ id: 'S2', pack: 'syn-narrow' }],
    nets: { '12V': ['S2.VIN'], '3V3': ['S2.OUT_3V3'], 'GND': ['S2.GND'] }
  }, blocksB);
  assert.equal(v2.ok, true, '电气提醒不得影响 ok: ' + v2.errors.join('\n'));
  const iw = v2.electricalChecks.filter((x) => x.code === 'INPUT_WINDOW_EXCEEDED');
  assert.equal(iw.length, 1, JSON.stringify(v2.electricalChecks));
  assert.ok(iw[0].message.includes('4.5~5.5V') && iw[0].message.includes('12V'), iw[0].message);
  assert.equal(iw[0].slotId, 'S2');
}
ok('输入窗口：12V 落在 [4.5,12] 内不报，落在 [4.5,5.5] 外报 INPUT_WINDOW_EXCEEDED');

// --- 5. Current budget: synthetic block with two "in" power ports on LM2596 2.5A output ---
//     0.8A + 0.8A -> no report; 1.5A + 1.5A -> CURRENT_BUDGET_EXCEEDED (text contains "3A" or "3").
function consumerBlock(id, cur1, cur2) {
  return {
    kind: 'circuit-block',
    id,
    name: '合成双用电口测试块 ' + id,
    verifiedLevel: 'L0-reference',
    parts: [
      { ref: 'U', lcsc: 'MOCK', pinCount: 2 },
      { ref: 'U2', lcsc: 'MOCK', pinCount: 2 }
    ],
    internalNets: [
      { name: 'A_NODE', pins: ['U.1'] },
      { name: 'B_NODE', pins: ['U2.1'] },
      { name: 'GND_NODE', pins: ['U.2', 'U2.2'] }
    ],
    ports: [
      { name: 'VDD_A', type: 'power', direction: 'in', voltage: 5, maxCurrentA: cur1, net: 'A_NODE' },
      { name: 'VDD_B', type: 'power', direction: 'in', voltage: 5, maxCurrentA: cur2, net: 'B_NODE' },
      { name: 'GND', type: 'power', direction: 'bidirectional', voltage: 0, maxCurrentA: cur1 + cur2, net: 'GND_NODE' }
    ]
  };
}
{
  const dirC = fs.mkdtempSync(path.join(tmpRoot, 'blk-c-'));
  fs.writeFileSync(path.join(dirC, 'cons-ok.json'), JSON.stringify(consumerBlock('cons-ok', 0.8, 0.8)));
  fs.writeFileSync(path.join(dirC, 'cons-over.json'), JSON.stringify(consumerBlock('cons-over', 1.5, 1.5)));
  const blocks = blockMapWith([dirC]);
  const planFor = (packId) => ({
    projectName: '电流预算_' + packId,
    options: { allowUnverifiedPinout: true, strictWiring: false },
    blocks: [
      { id: '电源1', pack: lmPack.id, omitGroups: ['led-indicator'] },
      { id: '负载1', pack: packId }
    ],
    nets: {
      '5V_OUT': ['电源1.5V_OUT', '负载1.VDD_A', '负载1.VDD_B'],
      'GND': ['电源1.GND', '负载1.GND']
    }
  });
  const { v } = runValidate(planFor('cons-ok'), blocks);
  assert.equal(v.ok, true, v.errors.join('\n'));
  assert.ok(!codes(v).includes('CURRENT_BUDGET_EXCEEDED'), '0.8+0.8=1.6A 低于 2.5A 不应报: ' + textOf(v, 'CURRENT_BUDGET_EXCEEDED'));

  const { v: v2 } = runValidate(planFor('cons-over'), blocks);
  assert.equal(v2.ok, true, '电气提醒不得影响 ok: ' + v2.errors.join('\n'));
  const cb = v2.electricalChecks.filter((x) => x.code === 'CURRENT_BUDGET_EXCEEDED');
  assert.equal(cb.length, 1, JSON.stringify(v2.electricalChecks));
  assert.ok(cb[0].message.includes('3A') || /\b3\b/.test(cb[0].message), '文案应含 3A 或 3: ' + cb[0].message);
  assert.equal(cb[0].slotId, '电源1');
}
ok('电流预算：0.8A+0.8A 接 2.5A 输出不报，1.5A+1.5A 报 CURRENT_BUDGET_EXCEEDED（含 3A）');

// --- 6. electricalCheck:false -> empty; shape validation rejects bad voltageRangeV / thermalModel.kind; built-ins pass ---
{
  const plan = {
    projectName: '关闭电气核算',
    options: { allowUnverifiedPinout: true, strictWiring: false, electricalCheck: false },
    blocks: [
      { id: '电源1', pack: lmPack.id, omitGroups: ['led-indicator'] },
      { id: '稳压1', pack: amsPack.id }
    ],
    nets: { '5V_OUT': ['电源1.5V_OUT', '稳压1.VIN'], 'GND': ['电源1.GND', '稳压1.GND'] }
  };
  const { v } = runValidate(plan, lm.byId);
  assert.equal(v.ok, true, v.errors.join('\n'));
  assert.deepEqual(v.electricalChecks, [], 'electricalCheck:false 应返回空数组');
  assert.ok(!v.warnings.some((w) => w.includes('线性稳压发热')), '关闭后 warnings 不应含电气提醒');

  // Direct call with Map-based resolvedNets also works and honours the flag.
  const empty = computeElectricalChecks({}, [], new Map(), { electricalCheck: false });
  assert.deepEqual(empty, { warnings: [], electricalChecks: [] });

  // Shape validation rejects [16, 8] (min >= max)
  const badRange = JSON.parse(JSON.stringify(amsPack));
  badRange.id = 'bad-range';
  badRange.ports.find((p) => p.name === 'VIN').voltageRangeV = [16, 8];
  const r1 = validateBlockPackShape(badRange);
  assert.equal(r1.ok, false);
  assert.ok(r1.errors.some((e) => e.includes('voltageRangeV') && e.includes('min < max')), r1.errors.join('\n'));
  // ... and non-numeric / wrong length
  const badRange2 = JSON.parse(JSON.stringify(amsPack));
  badRange2.id = 'bad-range2';
  badRange2.ports.find((p) => p.name === 'VIN').voltageRangeV = [4.5, '12'];
  assert.equal(validateBlockPackShape(badRange2).ok, false);
  const badRange3 = JSON.parse(JSON.stringify(amsPack));
  badRange3.id = 'bad-range3';
  badRange3.ports.find((p) => p.name === 'VIN').voltageRangeV = [4.5];
  assert.equal(validateBlockPackShape(badRange3).ok, false);

  // thermalModel.kind must be linear | switching
  const badTm = JSON.parse(JSON.stringify(amsPack));
  badTm.id = 'bad-tm';
  badTm.thermalModel = { kind: 'magic', maxDissipationW: 0.8 };
  const r2 = validateBlockPackShape(badTm);
  assert.equal(r2.ok, false);
  assert.ok(r2.errors.some((e) => e.includes('thermalModel.kind')), r2.errors.join('\n'));
  // linear without positive maxDissipationW
  const badTm2 = JSON.parse(JSON.stringify(amsPack));
  badTm2.id = 'bad-tm2';
  badTm2.thermalModel = { kind: 'linear', maxDissipationW: -1 };
  assert.equal(validateBlockPackShape(badTm2).ok, false);
  // switching with efficiency out of (0, 1]
  const badTm3 = JSON.parse(JSON.stringify(lmPack));
  badTm3.id = 'bad-tm3';
  badTm3.thermalModel = { kind: 'switching', efficiency: 1.2 };
  assert.equal(validateBlockPackShape(badTm3).ok, false);
  // thermalModel not an object
  const badTm4 = JSON.parse(JSON.stringify(amsPack));
  badTm4.id = 'bad-tm4';
  badTm4.thermalModel = 'linear';
  assert.equal(validateBlockPackShape(badTm4).ok, false);
  // deriveChecklist must be a string array (valid one accepted, invalid rejected)
  const goodDc = JSON.parse(JSON.stringify(amsPack));
  goodDc.id = 'good-dc';
  goodDc.deriveChecklist = ['核对 VIN 脚序', '核对 LCSC'];
  assert.equal(validateBlockPackShape(goodDc).ok, true, validateBlockPackShape(goodDc).errors.join('\n'));
  const badDc = JSON.parse(JSON.stringify(amsPack));
  badDc.id = 'bad-dc';
  badDc.deriveChecklist = ['ok', 42];
  assert.equal(validateBlockPackShape(badDc).ok, false);

  // Built-in packs carry the new fields and still pass; loadBlockPacks has no invalidFiles.
  assert.deepEqual(lmPack.ports.find((p) => p.name === 'DC_IN').voltageRangeV, [8, 16]);
  assert.deepEqual(lmPack.thermalModel, { kind: 'switching', efficiency: 0.8 });
  assert.deepEqual(amsPack.ports.find((p) => p.name === 'VIN').voltageRangeV, [4.5, 12]);
  assert.deepEqual(amsPack.thermalModel, { kind: 'linear', maxDissipationW: 0.8 });
  assert.equal(validateBlockPackShape(lmPack).ok, true);
  assert.equal(validateBlockPackShape(amsPack).ok, true);
  assert.deepEqual(loadBlockPacks().invalidFiles, []);
  // Virtual pack passthrough fields exist and blockSummary carries thermalModel.
  const m = materializeBlockPlan({
    projectName: '透传字段', options: { allowUnverifiedPinout: true, strictWiring: false },
    blocks: [{ id: '稳压1', pack: amsPack.id, omitGroups: ['led-indicator'] }],
    nets: { '5V': ['稳压1.VIN'] }
  }, lm.byId);
  assert.equal(m.ok, true, m.errors.join('\n'));
  const vp = m.virtualPacks[0];
  assert.ok(Array.isArray(vp.blockPorts) && vp.blockPorts.some((p) => p.name === 'VIN' && p.voltageRangeV));
  assert.deepEqual(vp.blockThermal, { kind: 'linear', maxDissipationW: 0.8 });
  assert.equal(vp.blockSourceId, amsPack.id);
  assert.deepEqual(m.blockSummary[0].thermalModel, { kind: 'linear', maxDissipationW: 0.8 });
  // blockPorts is a deep copy: mutating it must not touch the source pack.
  vp.blockPorts[0].name = 'MUTATED';
  assert.notEqual(amsPack.ports[0].name, 'MUTATED');
}
ok('electricalCheck:false 返回空；形状校验拒绝 [16,8]/kind:"magic" 等；内置包带新字段仍通过且无 invalidFiles');

// --- 7. Regression: existing examples keep ok unchanged, electricalChecks is an array ---
{
  const slotPacks = loadPacks();
  const files = ['wiring-verified-esp32-only.json', 'wiring-s3-mpu-pca-bts.json'];
  for (const f of files) {
    const plan = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', f), 'utf8'));
    const v = validateWiringTable(plan, slotPacks.byId);
    assert.equal(v.ok, true, f + ' ok 不应变化: ' + v.errors.join('\n'));
    assert.ok(Array.isArray(v.electricalChecks), f + ' electricalChecks 应为数组');
    assert.deepEqual(v.electricalChecks, [], f + ' 普通卡槽示例不应有电气提醒（卡槽包不声明电压）');
  }
  // Block example (needs allowUnverifiedPinout) also materializes + validates with an array result.
  const blkPlan = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'wiring-block-psu-esp32.json'), 'utf8'));
  blkPlan.options.allowUnverifiedPinout = true;
  const mm = materializeBlockPlan(blkPlan, lm.byId);
  assert.equal(mm.ok, true, mm.errors.join('\n'));
  const packMap = buildPackMap(mm);
  const v = validateWiringTable(mm.plan, packMap);
  assert.equal(v.ok, true, v.errors.join('\n'));
  assert.ok(Array.isArray(v.electricalChecks));
  // Net "5V_IN" only has a block VIN port (declared 5V) -> no source port, so Vin falls back to the port's own 5V.
  // The LDO rule still fires because (5-3.3)*0.5 = 0.85W > 0.8W; no VOLTAGE_MISMATCH / INPUT_WINDOW_EXCEEDED though.
  assert.ok(!codes(v).includes('VOLTAGE_MISMATCH'), 'AMS1117 示例不应报电压不匹配: ' + textOf(v, 'VOLTAGE_MISMATCH'));
  assert.ok(!codes(v).includes('INPUT_WINDOW_EXCEEDED'), 'AMS1117 示例 5V 在 4.5~12V 窗口内不应报输入窗口: ' + textOf(v, 'INPUT_WINDOW_EXCEEDED'));
  assert.ok(codes(v).includes('THERMAL_DISSIPATION'), 'AMS1117 示例满载 0.5A 发热 0.85W 应报 THERMAL_DISSIPATION: ' + JSON.stringify(v.electricalChecks));
  assert.equal(v.ok, true, '电气提醒不得影响 ok');
  // Early-return shapes also carry electricalChecks: []
  const bad = validateWiringTable({ slots: [] }, slotPacks.byId);
  assert.deepEqual(bad.electricalChecks, []);
  const bad2 = validateWiringTable('nope', slotPacks.byId);
  assert.deepEqual(bad2.electricalChecks, []);
}
ok('回归：现有示例 ok 不变、electricalChecks 为数组；卡槽示例无提醒、区块示例仅报 LDO 发热；早期返回也带 electricalChecks:[]');

// --- Net-name voltage parser spot checks ---
{
  assert.equal(voltageFromNetName('GND'), 0);
  assert.equal(voltageFromNetName('地'), 0);
  assert.equal(voltageFromNetName('0V'), 0);
  assert.equal(voltageFromNetName('3V3'), 3.3);
  assert.equal(voltageFromNetName('3.3V'), 3.3);
  assert.equal(voltageFromNetName('5V'), 5);
  assert.equal(voltageFromNetName('12V'), 12);
  assert.equal(voltageFromNetName('3.7V'), 3.7);
  assert.equal(voltageFromNetName('SIG_A'), null);
  assert.equal(voltageFromNetName(''), null);
}
ok('网络名电压解析：GND/地/0V→0，3V3/3.3V→3.3，5V→5，12V→12，解析不到→null');

// Robustness: a crash inside the electrical module must never fail validation.
{
  const packMap = buildPackMap(materializeBlockPlan({
    projectName: '崩溃兜底', options: { allowUnverifiedPinout: true, strictWiring: false },
    blocks: [{ id: '稳压1', pack: amsPack.id }], nets: { '5V': ['稳压1.VIN'] }
  }, lm.byId));
  const plan = {
    projectName: '崩溃兜底', options: { allowUnverifiedPinout: true, strictWiring: false },
    slots: [{ id: '稳压1', pack: [...packMap.keys()].find((k) => k.startsWith('vblk_')) }],
    nets: [{ name: '5V', pins: ['稳压1.VIN'] }]
  };
  const v = validateWiringTable(plan, packMap);
  assert.equal(v.ok, true, v.errors.join('\n'));
  assert.ok(Array.isArray(v.electricalChecks));
  // Passing garbage to computeElectricalChecks directly is also safe.
  const r = computeElectricalChecks(null, null, null, {});
  assert.deepEqual(r, { warnings: [], electricalChecks: [] });
  const r2 = computeElectricalChecks({}, [{ plan: { id: 'x' }, pack: { blockPorts: 'not-array', blockThermal: { kind: 'linear', maxDissipationW: 1 }, instances: null }, index: 0 }], [{ name: '5V', pins: [{ slotId: 'x', subKey: 'U', pinNumber: '1' }] }], {});
  assert.deepEqual(r2, { warnings: [], electricalChecks: [] });
}
ok('兜底：核算模块拿到垃圾输入时返回空结果，校验 ok 不受影响');

fs.rmSync(tmpRoot, { recursive: true, force: true });
console.log('\nAll ' + passed + ' electrical rules unit test groups passed.');
