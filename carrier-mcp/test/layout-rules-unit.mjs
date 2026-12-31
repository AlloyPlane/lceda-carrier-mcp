// Pure Node unit tests for layout/port-clearance geometry checks.
// Never starts LCEDA EDA or opens an EDA session. Run: node carrier-mcp/test/layout-rules-unit.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPacks } from '../lib/packs.mjs';
import { validateWiringTable, computeLayout } from '../lib/wiring.mjs';
import { loadBlockPacks, materializeBlockPlan, validateBlockPackShape } from '../lib/blocks.mjs';
import { computeLayoutChecks } from '../lib/layoutRules.mjs';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readExample = (name) => JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'examples', name), 'utf8'));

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

const usbPack = {
  id: 'mock-usb-a',
  name: 'Mock USB-A',
  pinoutVerified: true,
  mechanicsVerified: true,
  instances: [
    {
      subKey: 'J',
      lcsc: 'MOCK_USB_A',
      pinCount: 4,
      sizeMm: [17, 19],
      relCenterMm: [0, 0],
      partDesc: 'USB-A 母座',
      connector: { kind: 'usb-a', edge: 'top', plugClearanceMm: 15 },
      pinMap: { 1: 'VBUS', 2: 'D-', 3: 'D+', 4: 'GND' }
    }
  ]
};

const obsPack = {
  id: 'mock-obstacle',
  name: 'Mock Obstacle',
  pinoutVerified: true,
  mechanicsVerified: true,
  instances: [
    { subKey: 'U', lcsc: 'MOCK_OBS', pinCount: 2, sizeMm: [20, 20], relCenterMm: [0, 0], pinMap: { 1: 'A', 2: 'B' } }
  ]
};

const basePackMap = new Map([
  [usbPack.id, usbPack],
  [obsPack.id, obsPack]
]);

const codesOf = (v, code) => (v.layoutChecks || []).filter((c) => c.code === code);

test('1. 合成卡槽包：USB 正前方走廊被挡触发 PORT_FRONT_BLOCKED 且不阻断 ok', () => {
  const plan = {
    projectName: '端口走廊被挡测试',
    slots: [
      { id: 'USB1', pack: usbPack.id, originMm: [30, 40] },
      { id: 'BLK1', pack: obsPack.id, originMm: [30, 15] } // 障碍盒 x:[30,50] y:[15,35]，压住 y:[25,40] 走廊
    ],
    nets: []
  };
  const v = validateWiringTable(plan, basePackMap);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.ok(Array.isArray(v.layoutChecks));
  const blocked = codesOf(v, 'PORT_FRONT_BLOCKED');
  assert.ok(blocked.length >= 1, '应检出走廊被挡: ' + JSON.stringify(v.layoutChecks));
  assert.equal(blocked[0].severity, 'warn');
  assert.equal(blocked[0].slotId, 'USB1');
  assert.equal(blocked[0].subKey, 'J');
  assert.ok(typeof blocked[0].hint === 'string' && blocked[0].hint.length > 0);
  assert.ok(v.warnings.some((w) => w.includes('净空')), 'warnings 应并入含“净空”的提醒');
  assert.ok(v.layoutChecks.every((c) => typeof c.code === 'string' && c.severity === 'warn' && typeof c.message === 'string' && typeof c.hint === 'string'));
});

test('1b. 障碍挪到走廊外（侧面）后不再报 PORT_FRONT_BLOCKED', () => {
  const plan = {
    projectName: '走廊外测试',
    slots: [
      { id: 'USB1', pack: usbPack.id, originMm: [30, 40] },
      { id: 'BLK1', pack: obsPack.id, originMm: [80, 40] }
    ],
    nets: []
  };
  const v = validateWiringTable(plan, basePackMap);
  assert.equal(v.ok, true);
  assert.equal(codesOf(v, 'PORT_FRONT_BLOCKED').length, 0);
  assert.equal(codesOf(v, 'PORT_EDGE_SETBACK').length, 0);
});

test('1c. 旋转 rotation=90 后开口由 top 转向 left，走廊随之旋转', () => {
  // rotation=90 时 USB 外接盒约 x:[29,48] y:[41,58]，开口朝 left，走廊 x:[14,29] y:[41,58]
  const leftObstacle = { id: 'L1', pack: obsPack.id, originMm: [5, 41] }; // 盒 x:[5,25] y:[41,61]
  const planRot90 = {
    projectName: '旋转90测试',
    slots: [{ id: 'USB1', pack: usbPack.id, originMm: [30, 40], rotation: 90 }, leftObstacle],
    nets: []
  };
  const v90 = validateWiringTable(planRot90, basePackMap);
  const b90 = codesOf(v90, 'PORT_FRONT_BLOCKED');
  assert.ok(b90.length >= 1, '旋转 90 后左侧障碍应挡住开口');
  assert.ok(b90.some((c) => c.message.includes('左侧')), '旋转后开口方向应显示为左侧: ' + JSON.stringify(b90));

  const v0 = validateWiringTable({ ...planRot90, slots: [{ id: 'USB1', pack: usbPack.id, originMm: [30, 40], rotation: 0 }, leftObstacle] }, basePackMap);
  assert.equal(codesOf(v0, 'PORT_FRONT_BLOCKED').length, 0, '未旋转时左侧障碍不在 top 走廊内');

  // 上方障碍在原 top 走廊里，但 rotation=90 后走廊已转向 left，不再被上方障碍挡住
  const aboveObstacle = { id: 'U1', pack: obsPack.id, originMm: [30, 15] }; // x:[30,50] 与 left 走廊 x:[14,29] 不交叠
  const vRotAbove = validateWiringTable({
    projectName: '旋转后上方不挡',
    slots: [{ id: 'USB1', pack: usbPack.id, originMm: [30, 40], rotation: 90 }, aboveObstacle],
    nets: []
  }, basePackMap);
  assert.equal(codesOf(vRotAbove, 'PORT_FRONT_BLOCKED').length, 0, '走廊转到左侧后上方障碍不应再触发 PORT_FRONT_BLOCKED');
});

test('2. PORT_EDGE_SETBACK：USB 缩在比别的模块更靠内的位置时触发，贴边时不报', () => {
  const setbackPlan = {
    projectName: '板边退让测试',
    slots: [
      { id: 'USB1', pack: usbPack.id, originMm: [30, 40] }, // box.y0 = 40
      { id: 'HIGH1', pack: obsPack.id, originMm: [60, 5] } // 盒 x:[60,80] 不占走廊，但 y0=5 更靠上
    ],
    nets: []
  };
  const v = validateWiringTable(setbackPlan, basePackMap);
  assert.equal(v.ok, true);
  assert.ok(codesOf(v, 'PORT_EDGE_SETBACK').length >= 1, '应检出 PORT_EDGE_SETBACK: ' + JSON.stringify(v.layoutChecks));
  assert.equal(codesOf(v, 'PORT_FRONT_BLOCKED').length, 0);

  const flush = validateWiringTable({
    ...setbackPlan,
    slots: [setbackPlan.slots[0], { id: 'HIGH1', pack: obsPack.id, originMm: [60, 40] }]
  }, basePackMap);
  assert.equal(codesOf(flush, 'PORT_EDGE_SETBACK').length, 0, '顶边齐平时不应报 PORT_EDGE_SETBACK');
});

test('2b. 显式 boardOutlineMm 下的 PORT_EDGE_SETBACK 距离计算', () => {
  const mk = (oy) => validateWiringTable({
    projectName: '固定板框测试',
    boardOutlineMm: { widthMm: 120, heightMm: 100 },
    slots: [{ id: 'USB1', pack: usbPack.id, originMm: [30, oy] }],
    nets: []
  }, basePackMap);
  assert.equal(codesOf(mk(8), 'PORT_EDGE_SETBACK').length, 0, 'box.y0=8 <= margin(10)+4 时不报');
  assert.ok(codesOf(mk(30), 'PORT_EDGE_SETBACK').length >= 1, 'box.y0=30 > 14 时应报');
});

test('3. INSTANCE_BOX_OVERLAP：槽位 originMm 重叠时告警且 ok 仍为 true', () => {
  const v = validateWiringTable({
    projectName: '重叠测试',
    slots: [
      { id: 'M1', pack: obsPack.id, originMm: [20, 20] },
      { id: 'M2', pack: obsPack.id, originMm: [30, 25] }
    ],
    nets: []
  }, basePackMap);
  assert.equal(v.ok, true);
  assert.ok(codesOf(v, 'INSTANCE_BOX_OVERLAP').length >= 1);
});

test('4. LAYOUT_SPRAWL 触发与 options.portCheck=false 总开关', () => {
  const sprawl = validateWiringTable({
    projectName: '板面过散测试',
    options: { boardMarginMm: 25 },
    slots: [
      { id: 'M1', pack: obsPack.id, originMm: [20, 20] },
      { id: 'M2', pack: obsPack.id, originMm: [60, 20] }
    ],
    nets: []
  }, basePackMap);
  assert.ok(codesOf(sprawl, 'LAYOUT_SPRAWL').length === 1, 'boardMarginMm=25 应产生且只产生一条 LAYOUT_SPRAWL');

  const off = validateWiringTable({
    projectName: '关闭检查测试',
    options: { boardMarginMm: 25, portCheck: false },
    slots: [
      { id: 'USB1', pack: usbPack.id, originMm: [30, 40] },
      { id: 'BLK1', pack: obsPack.id, originMm: [30, 15] },
      { id: 'BLK2', pack: obsPack.id, originMm: [31, 16] }
    ],
    nets: []
  }, basePackMap);
  assert.deepEqual(off.layoutChecks, [], 'portCheck=false 时 layoutChecks 必须为空');
  assert.ok(!off.warnings.some((w) => /净空被挡|插座离板边过远|元件外框重叠|板面布局偏散/.test(w)));

  // 直接调 computeLayoutChecks 传畸形 layout 也不抛异常
  const direct = computeLayoutChecks({}, [], { placementsOut: [{ targetCenterMm: [NaN, 0] }], marginMm: 30 }, { portCheck: true });
  assert.deepEqual(direct, { warnings: [], layoutChecks: [] });
});

const mockBlock = {
  kind: 'circuit-block',
  id: 'mock-usb-c-block',
  name: '测试USB-C区块',
  silkTitle: 'MOCK-USBC',
  verifiedLevel: 'L0-reference',
  lcscVerified: false,
  unverifiedNote: '参考图未实测',
  parts: [
    { ref: 'J1', lcsc: 'MOCK_USBC', pinCount: 4, offsetMm: [0, 0], sizeMm: [9, 8], partDesc: 'USB Type-C 母座', connector: { kind: 'usb-c', edge: 'right', plugClearanceMm: 12 } },
    { ref: 'R1', lcsc: 'MOCK_R', pinCount: 2, offsetMm: [-15, 0], sizeMm: [4, 3] }
  ],
  internalNets: [{ name: 'VBUS_IN', pins: ['J1.1', 'R1.1'] }],
  ports: [
    { name: 'VBUS', type: 'power', direction: 'in', voltage: 5, maxCurrentA: 1, net: 'VBUS_IN' },
    { name: 'GND', type: 'power', direction: 'bidirectional', voltage: 0, maxCurrentA: 1, pins: ['J1.4'] }
  ]
};

test('5. 区块 part.connector 与 partDesc 透传 + 走廊遮挡生效 + schema 校验', () => {
  const shape = validateBlockPackShape(mockBlock);
  assert.equal(shape.ok, true, JSON.stringify(shape.errors));

  const blockMap = new Map([[mockBlock.id, mockBlock]]);
  const rawBase = {
    projectName: '区块端口透传测试',
    options: { allowUnverifiedPinout: true, strictWiring: false },
    slots: [],
    blocks: [{ id: 'USBC1', pack: mockBlock.id, originMm: [40, 40] }],
    nets: {}
  };
  const m = materializeBlockPlan(rawBase, blockMap);
  assert.equal(m.ok, true, m.errors.join('\n'));
  const vp = m.virtualPacks[0];
  const j1 = vp.instances.find((i) => i.subKey === 'J1');
  const r1 = vp.instances.find((i) => i.subKey === 'R1');
  assert.deepEqual(j1.connector, { kind: 'usb-c', edge: 'right', plugClearanceMm: 12 });
  assert.equal(j1.partDesc, 'USB Type-C 母座');
  assert.equal('connector' in r1, false, '未声明 connector 的零件不应带 undefined/null 字段');
  assert.equal('partDesc' in r1, false, '未声明 partDesc 的零件不应带 partDesc 字段');

  // 用 computeLayout 精确算出 J1 外接盒，再把障碍放到 right 走廊正前方
  const slotResolved = m.plan.slots.map((s, i) => ({ plan: s, pack: vp, index: i }));
  const lay = computeLayout(m.plan, slotResolved, m.plan.options);
  const jp = lay.placementsOut.find((p) => p.subKey === 'J1');
  const jBoxX1 = jp.targetCenterMm[0] + 4.5;
  const jBoxY0 = jp.targetCenterMm[1] - 4;
  // J1 朝 right 走廊：x:[jBoxX1, jBoxX1+12]；放障碍盒 x:[jBoxX1+2, jBoxX1+22], y:[jBoxY0, jBoxY0+20]
  const obsOrigin = [jBoxX1 + 2, jBoxY0];

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lceda-layout-test-'));
  try {
    fs.writeFileSync(path.join(tmpDir, vp.id + '.json'), JSON.stringify(vp), 'utf8');
    fs.writeFileSync(path.join(tmpDir, obsPack.id + '.json'), JSON.stringify(obsPack), 'utf8');
    const { byId: loaded, invalidFiles } = loadPacks([tmpDir]);
    assert.deepEqual(invalidFiles, [], '虚拟包经磁盘读写后仍应通过 loadPacks');

    const m2 = materializeBlockPlan({
      ...rawBase,
      slots: [{ id: 'BLK1', pack: obsPack.id, originMm: obsOrigin }]
    }, blockMap);
    assert.equal(m2.ok, true, m2.errors.join('\n'));
    const v = validateWiringTable(m2.plan, loaded);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
    const b = codesOf(v, 'PORT_FRONT_BLOCKED');
    assert.ok(b.length >= 1, '区块内 USB-C 右侧开口前方障碍应被检出: ' + JSON.stringify(v.layoutChecks));
    assert.ok(b.some((c) => c.slotId === 'USBC1' && c.subKey === 'J1' && c.message.includes('USB-C')));
    assert.ok(b.some((c) => c.message.includes('右侧')), 'edge right 未旋转应朝右侧');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 非法 connector 格式
  const badConnectors = [
    [{ connector: { edge: 'up' } }, 'top/bottom/left/right'],
    [{ connector: { edge: 'right', plugClearanceMm: -1 } }, 'plugClearanceMm'],
    [{ connector: { edge: 'top', kind: '' } }, 'kind'],
    [{ connector: { edge: 'top', protrudeMm: -0.5 } }, 'protrudeMm'],
    [{ connector: [] }, 'connector']
  ];
  for (const [patch, kw] of badConnectors) {
    const bad = { ...mockBlock, parts: [{ ...mockBlock.parts[0], ...patch }] };
    const r = validateBlockPackShape(bad);
    assert.equal(r.ok, false, '应拒绝: ' + JSON.stringify(patch));
    assert.ok(r.errors.some((e) => e.includes(kw)), '错误信息应包含 ' + kw + ': ' + JSON.stringify(r.errors));
  }
});

test('6. 现有官方包与示例零回归 + lm2596 区块稳定性（不断言其具体坐标）', () => {
  const { byId } = loadPacks();
  const v = validateWiringTable(readExample('wiring-verified-esp32-only.json'), byId);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.ok(Array.isArray(v.layoutChecks));

  const { byId: blockById } = loadBlockPacks();
  const lm = blockById.get('lm2596-5v-buck-charger');
  assert.ok(lm, '应能找到官方区块 lm2596-5v-buck-charger');
  const m = materializeBlockPlan({
    projectName: 'LM2596 稳定性测试',
    options: { allowUnverifiedPinout: true },
    blocks: [{ id: 'PWR1', pack: 'lm2596-5v-buck-charger' }]
  }, blockById);
  assert.equal(m.ok, true, m.errors.join('\n'));
  const merged = new Map(byId);
  for (const p of m.virtualPacks) merged.set(p.id, p);
  const vv = validateWiringTable(m.plan, merged);
  assert.ok(Array.isArray(vv.layoutChecks));
  assert.ok(vv.layoutChecks.every((c) => typeof c.code === 'string' && typeof c.message === 'string'));

  // 畸形 sizeMm / originMm 输入不抛异常
  const weirdPack = {
    id: 'weird', name: '畸形包',
    instances: [{ subKey: 'A', lcsc: 'MOCK_X', pinCount: 2, sizeMm: ['bad', -3], connector: { edge: 'top', plugClearanceMm: 12 }, pinMap: { 1: 'X' } }]
  };
  const wv = validateWiringTable({
    projectName: '畸形输入测试',
    slots: [{ id: 'W1', pack: 'weird', originMm: [NaN, 'oops'] }, { id: 'W2', pack: 'weird' }],
    nets: []
  }, new Map([['weird', weirdPack]]));
  assert.ok(Array.isArray(wv.layoutChecks));
});

console.log('\nAll ' + passed + ' layout-rules unit test groups passed.');
