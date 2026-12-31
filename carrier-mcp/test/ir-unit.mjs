// Pure Node unit tests for normalizeWiringPlan / validateWiringTable / buildIR.
// Never starts LCEDA EDA or opens an EDA session. Run: node test/ir-unit.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateWiringTable, normalizeWiringPlan } from '../lib/wiring.mjs';
import { buildIR } from '../lib/ir.mjs';
import { loadPacks } from '../lib/packs.mjs';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { byId } = loadPacks();
const packObj = Object.fromEntries(byId.entries());

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('[PASS] ' + name);
  } catch (e) {
    console.error('[FAIL] ' + name + '\n' + (e && e.stack ? e.stack : e));
    process.exitCode = 1;
  }
}

const readExample = (name) => JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'examples', name), 'utf8'));

test('1. 原示例 esp32-only 校验通过且结果兼容', () => {
  const raw = readExample('wiring-verified-esp32-only.json');
  const snapshot = JSON.stringify(raw);
  const v = validateWiringTable(raw, byId);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.deepEqual(v.errors, []);
  assert.equal(v.summary.physicalComponentCount, 2);
  assert.ok(Array.isArray(v.normalizedPlan.nets));
  assert.equal(v.resolved.normalizedPlan, v.normalizedPlan);
  assert.deepEqual(v.resolved.resolvedNets.map((n) => n.name), ['SIG_A']);
  assert.equal(v.resolved.resolvedNets[0].pins.length, 2);
  assert.equal(JSON.stringify(raw), snapshot, '入参不应被修改');
});

test('1b. 原示例 s3-mpu-pca-bts 校验通过且器件数/网络解析正确', () => {
  const raw = readExample('wiring-s3-mpu-pca-bts.json');
  const v = validateWiringTable(raw, byId);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.summary.physicalComponentCount, 5);
  assert.ok(Array.isArray(v.normalizedPlan.nets));
  assert.ok(v.resolved.resolvedNets.find((n) => n.name === 'GND').pins.length >= 4);
});

test('2. nets 对象简写展开后与数组写法 resolvedNets 完全一致', () => {
  const base = readExample('wiring-s3-mpu-pca-bts.json');
  const shorthand = { ...base, nets: {} };
  for (const n of base.nets) shorthand.nets[n.name] = [...n.pins];
  const v1 = validateWiringTable(base, byId);
  const v2 = validateWiringTable(shorthand, byId);
  assert.equal(v2.ok, true, JSON.stringify(v2.errors));
  assert.ok(Array.isArray(v2.normalizedPlan.nets));
  assert.deepEqual(v2.resolved.resolvedNets, v1.resolved.resolvedNets);
  // connect / endpoints 字段兼容
  const alt = { projectName: 'ALT', options: { allowUnverifiedPinout: true, strictWiring: false }, slots: base.slots, nets: [{ name: 'GND', connect: ['主控.GND', '陀螺仪.GND'] }] };
  const va = validateWiringTable(alt, byId);
  assert.equal(va.ok, true, JSON.stringify(va.errors));
  assert.equal(va.normalizedPlan.nets[0].pins.length, 2);
});

test('3. 对象简写网络值不是数组 / nets 类型非法时不抛异常且报错', () => {
  const bad1 = { projectName: 'BAD', slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }], nets: { GND: '主控.GND' } };
  const v1 = validateWiringTable(bad1, byId);
  assert.equal(v1.ok, false);
  assert.ok(v1.errors.some((e) => e.includes('网络 "GND" 的引脚列表必须是数组')), JSON.stringify(v1.errors));

  for (const badNets of ['GND', 123, true]) {
    const v = validateWiringTable({ projectName: 'BAD2', slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }], nets: badNets }, byId);
    assert.equal(v.ok, false);
    assert.ok(v.errors.length > 0);
  }
  // normalizeWiringPlan 对非对象输入也不抛异常
  assert.doesNotThrow(() => normalizeWiringPlan(null));
  assert.doesNotThrow(() => normalizeWiringPlan('foo'));
});

test('4. 裸槽位 id 引用给出友好提示', () => {
  const plan = { projectName: 'BARE', slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }], nets: { N1: ['主控', '主控.IO7'] } };
  const v = validateWiringTable(plan, byId);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes('请写明具体信号或脚号')), JSON.stringify(v.errors));
});

test('5. buildIR 合法 plan 输出完整 IR，非法 plan 返回 ok:false', () => {
  const raw = readExample('wiring-s3-mpu-pca-bts.json');
  for (const pm of [byId, { byId }, packObj, { byId: packObj }]) {
    const ir = buildIR(raw, pm);
    assert.equal(ir.ok, true, JSON.stringify(ir.errors));
    assert.equal(ir.irVersion, '1.0');
    assert.equal(ir.sourceFormat, 'wiring-table-v1');
    const totalPins = ir.nets.reduce((acc, n) => acc + n.pins.length, 0);
    assert.equal(ir.expectedNets.length, totalPins);
    assert.equal(ir.components.length, 5);
    assert.equal(new Set(ir.components.map((c) => c.designator)).size, 5);
    assert.ok(ir.placements.every((pl) => pl.designator));
    assert.ok(Array.isArray(ir.safety.highCurrentNets) && ir.safety.highCurrentNets.includes('B+'));
    assert.equal(ir.meta.generator, 'lceda-carrier-mcp');
  }

  const bplus = { projectName: 'P', options: { allowUnverifiedPinout: true }, slots: [{ id: '电机', pack: 'bts7960-ctrl-2x4' }], nets: { 'B+': ['电机.1'] } };
  const irBad1 = buildIR(bplus, byId);
  assert.equal(irBad1.ok, false);
  assert.ok(irBad1.errors.some((e) => e.includes('大电流')));

  const twoNets = { projectName: 'P', options: { allowUnverifiedPinout: true }, slots: [{ id: '陀螺仪', pack: 'mpu6050-gy521-8p' }], nets: { N1: ['陀螺仪.3'], N2: ['陀螺仪.3'] } };
  const irBad2 = buildIR(twoNets, byId);
  assert.equal(irBad2.ok, false);
  assert.ok(irBad2.errors.some((e) => e.includes('同一个物理脚')));

  const dupDes = {
    projectName: 'P',
    slots: [
      { id: '陀螺仪', pack: 'mpu6050-gy521-8p', designators: { MAIN: 'U1' } },
      { id: '舵机', pack: 'pca9685-16ch-servo', designators: { MAIN: 'U1' } }
    ],
    nets: { GND: ['陀螺仪.GND', '舵机.GND'] },
    options: { allowUnverifiedPinout: true, strictWiring: false }
  };
  const irBad3 = buildIR(dupDes, byId);
  assert.equal(irBad3.ok, false);
  assert.ok(irBad3.errors.some((e) => e.includes('位号重复')));
});

test('6. issues 结构化 code 与 path 覆盖各类典型错误', () => {
  const espSlot = { id: '主控', pack: 'esp32-s3-devkitc-1-44p' };
  const cases = [
    { plan: { slots: [espSlot] }, code: 'MISSING_PROJECT_NAME', path: 'projectName' },
    { plan: { projectName: 'X', slots: [] }, code: 'EMPTY_SLOTS', path: 'slots' },
    { plan: { projectName: 'X', slots: [espSlot], nets: { N1: ['不存在.IO1'] } }, code: 'UNKNOWN_SLOT', path: 'nets[0].pins[0]' },
    { plan: { projectName: 'X', slots: [espSlot], nets: [{ name: 'N1', pins: ['主控.IO7', '主控.IO999'] }] }, code: 'UNKNOWN_SIGNAL', path: 'nets[0].pins[1]' },
    { plan: { projectName: 'X', options: { allowUnverifiedPinout: true }, slots: [espSlot], nets: { N1: ['主控.IO7'], N2: ['主控.IO7'] } }, code: 'PIN_IN_MULTIPLE_NETS', path: 'nets[1].pins[0]' },
    { plan: { projectName: 'X', options: { allowUnverifiedPinout: true }, slots: [{ id: '电机', pack: 'bts7960-ctrl-2x4' }], nets: { 'B+': ['电机.1'] } }, code: 'HIGH_CURRENT_FORBIDDEN' },
    { plan: { projectName: 'X', slots: [{ id: '陀螺仪', pack: 'mpu6050-gy521-8p' }] }, code: 'PINOUT_UNVERIFIED' },
    { plan: { projectName: 'X', options: { allowUnverifiedPinout: true }, slots: [{ id: '音频', pack: 'synthetic-mech-unverified-pack' }] }, code: 'MECHANICS_UNVERIFIED' }
  ];
  byId.set('synthetic-mech-unverified-pack', { ...byId.get('mpu6050-gy521-8p'), id: 'synthetic-mech-unverified-pack', pinoutVerified: true, mechanicsVerified: false }); // @内部 用合成包测机械未核实，避免依赖会被核实的真实卡槽包
  for (const c of cases) {
    const v = validateWiringTable(c.plan, byId);
    assert.equal(v.ok, false);
    const issue = (v.issues || []).find((it) => it.code === c.code);
    assert.ok(issue, '缺少 issue code ' + c.code + '，实际: ' + JSON.stringify(v.issues));
    assert.equal(issue.path, c.path || issue.path, c.code + ' path 不符: ' + issue.path);
    assert.equal(typeof issue.message, 'string');
  }
  // 关键文案与 hint 保持兼容
  const pinoutV = validateWiringTable(cases[6].plan, byId);
  assert.ok(pinoutV.issues.find((i) => i.code === 'PINOUT_UNVERIFIED').hint === '拿实物丝印照片核实后改包，或显式设 allowUnverifiedPinout: true 并在板上印待核字');
  assert.ok(pinoutV.errors.join('').includes('针序未核实'));
  const multiV = validateWiringTable(cases[4].plan, byId);
  const multiIssue = multiV.issues.find((i) => i.code === 'PIN_IN_MULTIPLE_NETS');
  assert.ok(multiIssue.hint.includes('N1') && multiIssue.hint.includes('N2'));
  assert.ok(multiIssue.options === undefined || Array.isArray(multiIssue.options));
  const unkSig = validateWiringTable(cases[3].plan, byId).issues.find((i) => i.code === 'UNKNOWN_SIGNAL');
  assert.ok(Array.isArray(unkSig.options) && unkSig.options.includes('IO7'));
  assert.ok(validateWiringTable(cases[5].plan, byId).errors.join('').includes('大电流'));
  assert.ok(validateWiringTable(cases[7].plan, byId).errors.join('').includes('机械孔数'));
});

if (process.exitCode) {
  console.log('IR UNIT TESTS FAILED');
} else {
  console.log('ALL IR UNIT TESTS PASSED (' + passed + ')');
}
