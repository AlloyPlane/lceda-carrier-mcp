// 连线意图核对纯离线单测：引脚角色推断、电源/地漏接、nc 声明、串口/I2C 配对、逻辑超压、官方引脚表互查
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadPacks, validatePackShape } from '../lib/packs.mjs';
import { validateWiringTable } from '../lib/wiring.mjs';
import { inferRoleFromName, resolvePinRole, computeWiringChecks } from '../lib/wiringIntent.mjs';
import { checkSilkLabels } from '../lib/pcbVerify.mjs';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(PKG_ROOT, 'cli.mjs');
const ESP = 'esp32-s3-devkitc-1-44p';
const MPU = 'mpu6050-gy521-8p';
const readExample = (f) => JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'examples', f), 'utf8'));

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('ok - ' + name); }
  catch (e) { failed++; process.exitCode = 1; console.error('FAIL - ' + name + '\n' + (e && e.stack || e)); }
}
const codes = (v) => v.wiringChecks.map((c) => c.code);
const blocking = (v) => v.wiringChecks.filter((c) => c.blocking).map((c) => c.code);

// 自定义测试包：带 MISO/MOSI 的 SPI 模块 + 官方引脚表互查用包
function makePackMap() {
  const { byId } = loadPacks();
  const spi = {
    id: 'test-spi-4p', name: '测试SPI模块', pinoutVerified: true, mechanicsVerified: true,
    instances: [{ subKey: 'MAIN', lcsc: 'C1', pinMap: { '1': 'VCC', '2': 'GND', '3': 'MISO', '4': 'MOSI' } }]
  };
  const ds = {
    id: 'test-ds-3p', name: '官方引脚表测试包', pinoutVerified: true, mechanicsVerified: true,
    datasheetRef: '官方原理图 p.1', datasheetPins: { '1': 'GND', '2': 'SDA', '3': 'SCL' },
    instances: [{ subKey: 'MAIN', lcsc: 'C2', pinMap: { '1': 'GND', '2': 'SCL', '3': 'SCL' } }]
  };
  const role = {
    id: 'test-role-3p', name: '显式角色测试包', pinoutVerified: true, mechanicsVerified: true,
    pinRoles: { 'X1': 'uart_tx', 'X2': 'uart_rx' },
    instances: [{ subKey: 'MAIN', lcsc: 'C3', pinMap: { '1': 'X1', '2': 'X2', '3': 'GND' } }]
  };
  byId.set(spi.id, spi); byId.set(ds.id, ds); byId.set(role.id, role);
  return byId;
}
const P = makePackMap();
const UV = { allowUnverifiedPinout: true }; // MPU/PCA 包针序未核实属既有拦截，测试表统一放行以便聚焦意图核对

await test('角色推断：常见信号名规律', () => {
  const expect = { GND: 'gnd', '3V3': 'power', '5V': 'power', VCC: 'power', 'V+': 'power', '12V': 'power', TX: 'uart_tx', RXD: 'uart_rx', SDA: 'i2c_sda', SCL: 'i2c_scl', MISO: 'spi_miso', MOSI: 'spi_mosi', SCK: 'spi_sck', CS: 'spi_cs', EN: 'enable', RST: 'reset', IO15: 'gpio', RPWM: 'pwm', L_IS: 'signal' };
  for (const [k, v] of Object.entries(expect)) assert.equal(inferRoleFromName(k), v, k);
  const esp = P.get(ESP);
  assert.equal(resolvePinRole(esp, esp.instances[0], '1'), 'gnd');
  assert.equal(resolvePinRole(esp, esp.instances[0], '15'), 'gpio');
  const role = P.get('test-role-3p');
  assert.equal(resolvePinRole(role, role.instances[0], '1'), 'uart_tx', '显式 pinRoles 应优先于名字推断');
});

await test('区块端口声明映射角色（power 0V=gnd、i2c SDA/SCL）', () => {
  const blk = { id: 'b', blockPorts: [{ name: 'GND', type: 'power', voltage: 0 }, { name: 'IN', type: 'power', voltage: 12 }, { name: 'SDA', type: 'i2c' }, { name: 'CLK', type: 'spi' }], instances: [{ subKey: 'M', pinMap: { '1': 'GND', '2': 'IN', '3': 'SDA', '4': 'CLK' } }] };
  const inst = blk.instances[0];
  assert.equal(resolvePinRole(blk, inst, '1'), 'gnd');
  assert.equal(resolvePinRole(blk, inst, '2'), 'power');
  assert.equal(resolvePinRole(blk, inst, '3'), 'i2c_sda');
  assert.equal(resolvePinRole(blk, inst, '4'), 'spi_sck');
});

await test('正向：两份官方示例 ok:true 且无阻断项；电源地齐全时零意图提醒', () => {
  for (const f of ['wiring-s3-mpu-pca-bts.json', 'wiring-verified-esp32-only.json']) {
    const v = validateWiringTable(readExample(f), P);
    assert.equal(v.ok, true, f + ': ' + JSON.stringify(v.errors));
    assert.deepEqual(blocking(v), []);
    assert.ok(Array.isArray(v.wiringChecks));
    assert.equal(v.summary.strictWiring, true);
  }
  const good = {
    options: UV, projectName: 'good', slots: [{ id: '主控', pack: ESP }, { id: '陀螺仪', pack: MPU }], nc: ['主控.RST', '主控.TX', '主控.RX'],
    nets: [
      { name: 'GND', pins: ['主控.GND', '陀螺仪.GND'] },
      { name: 'VCC_3V3', pins: ['主控.3V3', '陀螺仪.VCC'] },
      { name: 'I2C_SDA', pins: ['主控.IO15', '陀螺仪.SDA'] },
      { name: 'I2C_SCL', pins: ['主控.IO7', '陀螺仪.SCL'] }
    ]
  };
  const v = validateWiringTable(good, P);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.deepEqual(codes(v), [], '电源地齐全、功能脚都声明了 nc 时不应有任何意图提醒: ' + JSON.stringify(v.wiringChecks));
  assert.equal(v.summary.ncDeclared, 3);
});

await test('漏接电源/地被拦截：POWER_NOT_CONNECTED、GND_NOT_CONNECTED；nc 显式声明后放行', () => {
  const noPower = { options: UV, projectName: 'x', slots: [{ id: '主控', pack: ESP }, { id: '陀螺仪', pack: MPU }], nets: [{ name: 'GND', pins: ['主控.GND', '陀螺仪.GND'] }, { name: 'VCC_3V3', pins: ['陀螺仪.VCC'] }, { name: 'SDA', pins: ['主控.IO15', '陀螺仪.SDA'] }] };
  const v = validateWiringTable(noPower, P);
  assert.equal(v.ok, false);
  assert.ok(blocking(v).includes('POWER_NOT_CONNECTED'), JSON.stringify(v.wiringChecks));
  assert.ok(v.issues.some((i) => i.code === 'POWER_NOT_CONNECTED' && /^slots\[0\]$/.test(i.path)), JSON.stringify(v.issues));
  assert.ok(v.errors.some((e) => /槽位 主控/.test(e) && /电源脚/.test(e)));

  const noGnd = { options: UV, projectName: 'x', slots: [{ id: '主控', pack: ESP }, { id: '陀螺仪', pack: MPU }], nets: [{ name: 'VCC_3V3', pins: ['主控.3V3', '陀螺仪.VCC'] }, { name: 'SDA', pins: ['主控.IO15', '陀螺仪.SDA'] }] };
  assert.ok(blocking(validateWiringTable(noGnd, P)).includes('GND_NOT_CONNECTED'));

  // 模块由自身 USB 供电：在 nc 里显式声明电源脚后不再拦截，但 GND 仍必须共地
  const ext = { ...noPower, nc: ['主控.5V', '主控.3V3'] };
  const v2 = validateWiringTable(ext, P);
  assert.ok(!blocking(v2).includes('POWER_NOT_CONNECTED'), JSON.stringify(v2.wiringChecks));
  assert.ok(v2.summary.unconnected[0].ncDeclared >= 2, 'nc 声明的电源脚应计入 ncDeclared: ' + v2.summary.unconnected[0].ncDeclared);
  // 纯机械卡槽（一个脚都不接）不触发电源/地要求
  const mech = { projectName: 'm', slots: [{ id: '主控', pack: ESP }, { id: '备用', pack: ESP }], nets: [{ name: 'N', pins: ['主控.IO1', '主控.IO2'] }], nc: ['主控.5V', '主控.3V3', '主控.GND'] };
  const v3 = validateWiringTable(mech, P);
  assert.ok(!codes(v3).some((c) => c === 'POWER_NOT_CONNECTED' || c === 'GND_NOT_CONNECTED'), JSON.stringify(v3.wiringChecks));
});

await test('串口 TX 对 TX、I2C SDA/SCL 同网、SPI MISO/MOSI 同网均被拦截', () => {
  const ttx = { projectName: 't', slots: [{ id: 'A', pack: ESP }, { id: 'B', pack: ESP }], nc: ['A.RST', 'B.RST'], nets: [{ name: 'GND', pins: ['A.GND', 'B.GND'] }, { name: 'T', pins: ['A.TX', 'B.TX'] }] };
  const v1 = validateWiringTable(ttx, P);
  assert.equal(v1.ok, false);
  assert.ok(blocking(v1).includes('UART_TX_TX_CONNECTED'));
  assert.ok(v1.wiringChecks.find((c) => c.code === 'UART_TX_TX_CONNECTED').net === 'T');
  // TX 接 RX 是正确接法，不得误报
  const okSerial = { ...ttx, nets: [{ name: 'GND', pins: ['A.GND', 'B.GND'] }, { name: 'T', pins: ['A.TX', 'B.RX'] }, { name: 'R', pins: ['A.RX', 'B.TX'] }] };
  const v1b = validateWiringTable({ ...okSerial, nc: [] }, P);
  assert.ok(!codes(v1b).includes('UART_TX_TX_CONNECTED'));

  const i2cShort = { options: UV, projectName: 'i', slots: [{ id: '主控', pack: ESP }, { id: '陀螺仪', pack: MPU }], nets: [{ name: 'GND', pins: ['主控.GND', '陀螺仪.GND'] }, { name: 'VCC_3V3', pins: ['主控.3V3', '陀螺仪.VCC'] }, { name: 'I2C', pins: ['主控.IO15', '主控.IO7', '陀螺仪.SDA', '陀螺仪.SCL'] }] };
  assert.ok(blocking(validateWiringTable(i2cShort, P)).includes('I2C_SDA_SCL_SHORTED'));

  const spiShort = { projectName: 's', slots: [{ id: 'A', pack: 'test-spi-4p' }, { id: 'B', pack: 'test-spi-4p' }], nets: [{ name: 'GND', pins: ['A.GND', 'B.GND'] }, { name: 'VCC', pins: ['A.VCC', 'B.VCC'] }, { name: 'DATA', pins: ['A.MISO', 'A.MOSI'] }] };
  const v3 = validateWiringTable(spiShort, P);
  assert.ok(blocking(v3).includes('SPI_MISO_MOSI_SHORTED'), JSON.stringify(v3.wiringChecks));
});

await test('逻辑电平超压：ESP32(3.3V) 的 IO 接 5V 网络被 LOGIC_OVERVOLTAGE 拦截，电源脚接 5V 不误报', () => {
  const bad = { options: UV, projectName: 'bad', slots: [{ id: '主控', pack: ESP }, { id: '舵机', pack: 'pca9685-16ch-servo' }], nets: [{ name: 'GND', pins: ['主控.GND', '舵机.GND'] }, { name: 'VCC_3V3', pins: ['主控.3V3', '舵机.VCC'] }, { name: '5V', pins: ['主控.5V', '主控.IO15', '舵机.V+'] }] };
  const v = validateWiringTable(bad, P);
  assert.equal(v.ok, false);
  const ov = v.wiringChecks.filter((c) => c.code === 'LOGIC_OVERVOLTAGE');
  assert.equal(ov.length, 1, JSON.stringify(v.wiringChecks));
  assert.equal(ov[0].net, '5V');
  assert.ok(/IO15/.test(ov[0].message));
  // 同一根 5V 上电源脚（5V 引脚本身）不应被当作信号脚重复报
  const ok5 = { ...bad, nets: bad.nets.map((n) => n.name === '5V' ? { name: '5V', pins: ['主控.5V', '舵机.V+'] } : n) };
  assert.equal(validateWiringTable(ok5, P).ok, true);
});

await test('nc 声明矛盾与无法解析：NC_PIN_CONNECTED、UNKNOWN_NC_REF；槽位级 nc 相对引用可用', () => {
  const contra = { options: UV, projectName: 'c', slots: [{ id: '主控', pack: ESP }, { id: '陀螺仪', pack: MPU }], nc: ['陀螺仪.SDA'], nets: [{ name: 'GND', pins: ['主控.GND', '陀螺仪.GND'] }, { name: 'VCC_3V3', pins: ['主控.3V3', '陀螺仪.VCC'] }, { name: 'SDA', pins: ['主控.IO15', '陀螺仪.SDA'] }] };
  const v = validateWiringTable(contra, P);
  assert.ok(blocking(v).includes('NC_PIN_CONNECTED'));

  const unk = validateWiringTable({ ...contra, nc: ['不存在的槽.IO1'] }, P);
  assert.equal(unk.ok, false);
  assert.ok(unk.issues.some((i) => i.code === 'UNKNOWN_NC_REF' && i.path === 'nc[0]'), JSON.stringify(unk.issues));
  assert.ok(validateWiringTable({ ...contra, nc: '主控.RST' }, P).issues.some((i) => i.code === 'INVALID_NC'));

  const slotNc = { options: UV, projectName: 'n', slots: [{ id: '主控', pack: ESP, nc: ['RST', 'TX', 'RX'] }, { id: '陀螺仪', pack: MPU }], nets: [{ name: 'GND', pins: ['主控.GND', '陀螺仪.GND'] }, { name: 'VCC_3V3', pins: ['主控.3V3', '陀螺仪.VCC'] }, { name: 'SDA', pins: ['主控.IO15', '陀螺仪.SDA'] }] };
  const v2 = validateWiringTable(slotNc, P);
  assert.equal(v2.ok, true, JSON.stringify(v2.errors));
  assert.ok(v2.summary.ncDeclared >= 3, 'ncDeclared=' + v2.summary.ncDeclared);
  assert.ok(!v2.wiringChecks.some((c) => c.code === 'PIN_UNDECLARED_UNCONNECTED' && /TX|RX|RST/.test(c.message)), '槽位级相对引用应能声明本槽位的串口/复位脚: ' + JSON.stringify(v2.wiringChecks));
});

await test('功能脚空着未声明 nc 只给 warn 不阻断；I2C 只接一根给 I2C_BUS_INCOMPLETE', () => {
  const v = validateWiringTable(readExample('wiring-verified-esp32-only.json'), P);
  assert.equal(v.ok, true);
  const un = v.wiringChecks.filter((c) => c.code === 'PIN_UNDECLARED_UNCONNECTED');
  assert.ok(un.length >= 1 && un.every((c) => c.severity === 'warn' && c.blocking === false));
  assert.ok(un.some((c) => /RST/.test(c.message)) && un.some((c) => /TX/.test(c.message) && /RX/.test(c.message)));

  const half = { options: UV, projectName: 'h', slots: [{ id: '主控', pack: ESP }, { id: '陀螺仪', pack: MPU }], nc: ['主控.RST', '主控.TX', '主控.RX'], nets: [{ name: 'GND', pins: ['主控.GND', '陀螺仪.GND'] }, { name: 'VCC_3V3', pins: ['主控.3V3', '陀螺仪.VCC'] }, { name: 'SDA', pins: ['主控.IO15', '陀螺仪.SDA'] }] };
  const v2 = validateWiringTable(half, P);
  assert.equal(v2.ok, true);
  assert.ok(codes(v2).includes('I2C_BUS_INCOMPLETE') && /SCL/.test(v2.wiringChecks.find((c) => c.code === 'I2C_BUS_INCOMPLETE').message));
});

await test('strictWiring:false 时确定性错误降级为提醒，不影响 ok', () => {
  const ttx = { projectName: 't', slots: [{ id: 'A', pack: ESP }, { id: 'B', pack: ESP }], nets: [{ name: 'T', pins: ['A.TX', 'B.TX'] }], options: { strictWiring: false } };
  const v = validateWiringTable(ttx, P);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.ok(codes(v).includes('UART_TX_TX_CONNECTED'));
  assert.ok(v.wiringChecks.every((c) => c.blocking === false));
  assert.equal(v.summary.strictWiring, false);
  const off = validateWiringTable({ ...ttx, options: { intentCheck: false } }, P);
  assert.deepEqual(codes(off), []);
  assert.equal(off.ok, true);
});

await test('官方引脚表互查：包 pinMap 与 datasheetPins 不一致报 PACK_PINMAP_DATASHEET_MISMATCH', () => {
  const v = validateWiringTable({ projectName: 'd', slots: [{ id: 'D', pack: 'test-ds-3p' }], nets: [{ name: 'GND', pins: ['D.1'] }, { name: 'S', pins: ['D.2', 'D.3'] }] }, P);
  assert.ok(blocking(v).includes('PACK_PINMAP_DATASHEET_MISMATCH'));
  const m = v.wiringChecks.find((c) => c.code === 'PACK_PINMAP_DATASHEET_MISMATCH').message;
  assert.ok(/官方原理图/.test(m) && /SDA/.test(m));
});

await test('包字段类型校验：logicVoltageV / pinRoles / datasheetPins 类型错报错；ESP32 包声明 3.3V', () => {
  assert.ok(validatePackShape({ id: 'a', instances: [{ subKey: 'M', lcsc: 'C', pinMap: { '1': 'GND' } }], logicVoltageV: '3.3' }, 'a.json').some((e) => /logicVoltageV/.test(e)));
  assert.ok(validatePackShape({ id: 'a', instances: [{ subKey: 'M', lcsc: 'C', pinMap: { '1': 'GND' } }], pinRoles: ['x'] }, 'a.json').some((e) => /pinRoles/.test(e)));
  assert.ok(validatePackShape({ id: 'a', instances: [{ subKey: 'M', lcsc: 'C', pinMap: { '1': 'GND' } }], fiveVoltTolerant: 'IO1' }, 'a.json').some((e) => /fiveVoltTolerant/.test(e)));
  assert.equal(P.get(ESP).logicVoltageV, 3.3);
  assert.deepEqual(validatePackShape(P.get(ESP), 'esp.json'), []);
});

await test('computeWiringChecks 容错：空输入与异常输入返回空结果', () => {
  assert.deepEqual(computeWiringChecks({ slotResolved: [], resolvedNets: [], pinOwner: new Map(), ncKeys: new Set(), opts: {} }).wiringChecks, []);
  assert.deepEqual(computeWiringChecks({ slotResolved: null, resolvedNets: null, pinOwner: null, ncKeys: null, opts: { intentCheck: false } }).wiringChecks, []);
});

await test('CLI validate 输出含 wiringChecks 数组与 summary.ncDeclared，正向示例退出码 0', () => {
  const r = spawnSync(process.execPath, [CLI, 'validate', '--plan', path.join(PKG_ROOT, 'examples', 'wiring-s3-mpu-pca-bts.json')], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, true);
  assert.ok(Array.isArray(j.wiringChecks), 'validate 输出应含 wiringChecks: ' + r.stdout.slice(0, 300));
  assert.equal(typeof j.summary.ncDeclared, 'number');
  const bad = { projectName: 'cli-bad', slots: [{ id: 'A', pack: ESP }, { id: 'B', pack: ESP }], nets: [{ name: 'T', pins: ['A.TX', 'B.TX'] }] };
  const tmp = path.join(PKG_ROOT, 'work', 'intent-unit-bad.json');
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(bad));
  const rb = spawnSync(process.execPath, [CLI, 'validate', '--plan', tmp], { encoding: 'utf8', timeout: 30000 });
  fs.rmSync(tmp, { force: true });
  assert.equal(rb.status, 1);
  const jb = JSON.parse(rb.stdout);
  assert.equal(jb.ok, false);
  assert.ok(jb.wiringChecks.some((c) => c.code === 'UART_TX_TX_CONNECTED' && c.blocking === true));
  assert.ok(jb.issues.some((i) => i.code === 'UART_TX_TX_CONNECTED'));
});

await test('丝印脚号核对：对齐通过、错位/缺失/压焊盘/过远分别报出，无期望表时跳过', () => {
  const pads = [
    { des: 'J1', num: '1', net: 'GND', x: 0, y: 0, pad: ['ELLIPSE', 65, 65] },
    { des: 'J1', num: '2', net: '3V3', x: 2.54, y: 0, pad: ['ELLIPSE', 65, 65] },
    { des: 'J1', num: '3', net: 'IO15', x: 5.08, y: 0, pad: ['ELLIPSE', 65, 65] }
  ];
  const expect = [{ designator: 'J1', pinNumber: '1', label: 'GND' }, { designator: 'J1', pinNumber: '2', label: '3V3' }, { designator: 'J1', pinNumber: '3', label: 'IO15' }];
  const good = checkSilkLabels([{ text: 'GND', x: 0, y: 3.5, layer: 3 }, { text: '3V3', x: 2.54, y: 3.5, layer: 3 }, { text: 'IO15', x: 5.08, y: 3.5, layer: 3 }], pads, expect);
  assert.equal(good.ok, true);
  assert.equal(good.checked, 3);
  assert.equal(good.skipped, false);

  // 上下排印反：写着 GND 的丝印落在 3V3 焊盘旁
  const mis = checkSilkLabels([{ text: 'GND', x: 2.54, y: 3.5, layer: 3 }, { text: '3V3', x: 0, y: 3.5, layer: 3 }, { text: 'IO15', x: 5.08, y: 3.5, layer: 3 }], pads, expect);
  assert.equal(mis.ok, false);
  assert.equal(mis.mismatches.length, 2);
  assert.equal(mis.mismatches[0].code, 'SILK_LABEL_MISALIGNED');
  const m1 = mis.mismatches.find((m) => m.text === 'GND');
  assert.equal(m1.pad, 'J1.2', 'GND 丝印应被判定落在 3V3 焊盘旁');
  assert.equal(m1.expected, '3V3');

  const miss = checkSilkLabels([{ text: 'GND', x: 0, y: 3.5, layer: 3 }], pads, expect);
  assert.equal(miss.ok, false);
  assert.deepEqual(miss.missing.map((m) => m.pad + ':' + m.code).sort(), ['J1.2:SILK_LABEL_MISSING', 'J1.3:SILK_LABEL_MISSING']);

  const over = checkSilkLabels([{ text: 'GND', x: 0, y: 0.3, layer: 3 }], pads, expect);
  assert.equal(over.overPads.length, 0, '压在自己焊盘上不算（本就对齐）');
  const tight = [{ des: 'J2', num: '1', net: 'GND', x: 0, y: 0, pad: ['ELLIPSE', 65, 65] }, { des: 'J2', num: '2', net: '3V3', x: 0.8, y: 0, pad: ['ELLIPSE', 65, 65] }];
  const tightExpect = [{ designator: 'J2', pinNumber: '1', label: 'GND' }, { designator: 'J2', pinNumber: '2', label: '3V3' }];
  // 对上了自己焊盘、但文字锚点压在相邻焊盘上
  const overOther = checkSilkLabels([{ text: 'GND', x: 0.3, y: 0, layer: 3 }, { text: '3V3', x: 0.8, y: 3.5, layer: 3 }], tight, tightExpect);
  assert.ok(overOther.overPads.some((o) => o.code === 'SILK_OVER_PAD' && o.pad === 'J2.2'), JSON.stringify(overOther.overPads));
  assert.equal(overOther.ok, false);
  // 文字压在别人焊盘上但最近的是自己 → 只报错位，不重复报压焊盘
  const misOver = checkSilkLabels([{ text: 'IO15', x: 2.54, y: 0.2, layer: 3 }], pads, expect);
  assert.ok(misOver.mismatches.length === 1 && misOver.overPads.length === 0, JSON.stringify(misOver));

  const far = checkSilkLabels([{ text: 'GND', x: 0, y: 12, layer: 3 }, { text: '3V3', x: 2.54, y: 3.5, layer: 3 }, { text: 'IO15', x: 5.08, y: 3.5, layer: 3 }], pads, expect);
  assert.ok(far.missing.some((m) => m.code === 'SILK_LABEL_FAR' && m.pad === 'J1.1'), JSON.stringify(far.missing));

  // 底层丝印（非 3 层）与标题文字不参与；无期望表或空表跳过
  assert.equal(checkSilkLabels([{ text: 'GND', x: 0, y: 3.5, layer: 4 }], pads, expect).ok, false);
  assert.equal(checkSilkLabels([{ text: 'ESP32', x: 0, y: -5, layer: 3 }], pads, expect).missing.length, 3);
  assert.equal(checkSilkLabels([], pads, null).skipped, true);
  assert.equal(checkSilkLabels([], pads, []).skipped, true);
});

console.log(`\nwiring-intent-unit: passed=${passed} failed=${failed}`);
