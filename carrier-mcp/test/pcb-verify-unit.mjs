import assert from 'node:assert/strict';
import {
  MIL,
  distPtSeg,
  distSegSeg,
  parseProtel2Netlist,
  compareNetlists,
  checkCopperGeometry,
  analyzePowerRailSafety,
  checkM3Clearance,
  buildPcbVerification,
  runPcbVerification,
  PCB_VERIFY_COLLECT_BODY
} from '../lib/pcbVerify.mjs';
import { computeViaBridgeSegments, VIA_BRIDGE_REPAIR_BODY } from '../lib/viaBridge.mjs';
import {
  routeOcto,
  makeExactClear,
  padOffsetAnchors,
  netCopperComponents,
  branchTargetsForOtherIslands,
  planNetRoutes
} from '../lib/octoRouter.mjs';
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

function mkTrack(net, layer, x1, y1, x2, y2, w = 0.4) { return { net, layer, x1, y1, x2, y2, w }; }
function mkPad(designator, pinNumber, net, x, y, extra = {}) {
  return { designator, pinNumber, net, x, y, w: 1.6, h: 1.6, throughHole: true, ...extra };
}
function isOcto(dx, dy) { return Math.abs(dx) < 1e-2 || Math.abs(dy) < 1e-2 || Math.abs(Math.abs(dx) - Math.abs(dy)) < 2e-2; }
function assertTurnsWithin90(segs) {
  for (let i = 0; i + 2 < segs.length; i++) {
    const a = segs[i], b = segs[i + 1], c = segs[i + 2];
    if (a.layer !== b.layer || b.layer !== c.layer) continue;
    const ux = b.x2 - b.x1, uy = b.y2 - b.y1, vx = c.x2 - c.x1, vy = c.y2 - c.y1;
    const deg = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy) * 180 / Math.PI;
    assert.ok(Math.abs(deg) <= 90.01, '出现 >90° 转角: ' + deg.toFixed(1));
  }
}

await test('距离函数：垂直交叉、平行、共线重叠', () => {
  assert.equal(distPtSeg(5, 1, 0, 0, 10, 0), 1);
  assert.equal(distPtSeg(-3, 4, 0, 0, 2, 0), 5);
  assert.equal(distSegSeg(0, 0, 10, 10, 0, 10, 10, 0), 0);
  assert.equal(distSegSeg(0, 0, 10, 0, 2, 0, 8, 0), 0);
  assert.ok(Math.abs(distSegSeg(0, 0, 10, 0, 0, 3, 10, 3) - 3) < 1e-9);
});

const SAMPLE_PROTEL = [
  'PROTEL NETLIST 2.0',
  '[', 'DESIGNATOR', 'J1', 'FOOTPRINT', 'HDR-1x3', 'DESCRIPTION', 'Connector (Inner-Box) 5mm', '*', ']',
  '[', 'DESIGNATOR', 'J2', 'FOOTPRINT', 'HDR-1x2', '*', ']',
  '(',
  'gnd',
  'J1-1 HDR-1x3-1 Passive',
  'J2-2 HDR-1x2-2 Passive',
  ')',
  '(',
  '5v_esp',
  'J1-2 HDR-1x3-2 Passive',
  'J2-1 HDR-1x2-1 Passive',
  ')',
  '(',
  'NET-A',
  'J1-3 HDR-1x3-3 Passive',
  'J3-1 X-1 Passive',
  ')'
].join('\n');

await test('Protel2 网表解析：网络块识别、大小写归一、NC 脚不入块、含 - 网络名', () => {
  const p = parseProtel2Netlist(SAMPLE_PROTEL);
  assert.equal(p.ok, true);
  assert.equal(p.netCount, 3);
  assert.equal(p.pinToNet['J1:1'], 'GND');
  assert.equal(p.pinToNet['J2:2'], 'GND');
  assert.equal(p.pinToNet['J1:2'], '5V_ESP');
  assert.equal(p.pinToNet['J1:3'], 'NET-A');
  assert.equal(p.pinToNet['J9:9'], undefined);
});

await test('逐脚网表比对：统一大写、NC 空网络兼容、四类异常都能报出', () => {
  const pads = [
    { des: 'J1', num: '1', net: 'gnd' },
    { des: 'J1', num: '2', net: '5V_ESP' },
    { des: 'J1', num: '4', net: '' },
    { des: 'J2', num: '2', net: '' },
    { des: 'J2', num: '1', net: 'WRONG_NET' },
    { des: 'J4', num: '9', net: 'PCB_ONLY_NET' }
  ];
  const r = compareNetlists(SAMPLE_PROTEL, pads);
  assert.equal(r.ok, false);
  assert.equal(r.checked, 4);
  assert.equal(r.mismatches.length, 2);
  const mJ2 = r.mismatches.find((m) => m.designator === 'J2' && m.pinNumber === '1');
  assert.equal(mJ2.schNet, '5V_ESP');
  assert.equal(mJ2.pcbNet, 'WRONG_NET');
  assert.equal(mJ2.code, 'NETLIST_PIN_MISMATCH');
  assert.ok(typeof mJ2.hint === 'string' && mJ2.hint.length > 0);
  assert.equal(r.missingInSch.length, 1);
  assert.equal(r.missingInSch[0].designator, 'J4');
  assert.equal(r.extraInSch.length, 2);
  const goodPads = [
    { designator: 'J1', pinNumber: '1', net: 'gnd' },
    { designator: 'J1', pinNumber: '2', net: '5v_esp' },
    { designator: 'J1', pinNumber: '4', net: '' },
    { designator: 'J1', pinNumber: '3', net: 'net-a' },
    { designator: 'J3', pinNumber: '1', net: 'NET-A' },
    { designator: 'J2', pinNumber: '1', net: '5V_ESP' },
    { designator: 'J2', pinNumber: '2', net: 'GND' }
  ];
  const okR = compareNetlists(SAMPLE_PROTEL, goodPads);
  assert.equal(okR.ok, true, JSON.stringify(okR));
});

await test('几何连通：L1 与 L2 交叉无过孔不导通；加过孔后导通', () => {
  const base = {
    pads: [mkPad('J1', '1', 'N1', 0, 0), mkPad('J2', '1', 'N1', 10, 0)],
    tracks: [mkTrack('N1', 1, 0, 0, 5, 0), mkTrack('N1', 2, 5, 0, 10, 0)],
    vias: []
  };
  const noVia = checkCopperGeometry(base);
  assert.equal(noVia.opens.length, 1);
  assert.equal(noVia.opens[0].net, 'N1');
  assert.equal(noVia.opens[0].islandCount, 2);
  const withVia = checkCopperGeometry({ ...base, vias: [{ net: 'N1', x: 5, y: 0, d: 0.61 }] });
  assert.equal(withVia.opens.length, 0);
  assert.equal(withVia.shorts.length, 0);
  assert.equal(withVia.ok, true);
});

await test('几何连通：SMD 贴片焊盘只在本层导电，插件焊盘跨层导电，非金属化孔不当导体', () => {
  const smdOnBottom = mkPad('R1', '1', 'B', 5, 0, { layer: 2, throughHole: false, w: 1.2, h: 1.2, r: undefined });
  const tL1 = mkTrack('A', 1, 0, 0, 10, 0);
  assert.equal(checkCopperGeometry({ tracks: [tL1], pads: [smdOnBottom], vias: [] }).shorts.length, 0);

  const thPad = mkPad('J9', '1', 'B', 5, 0, { layer: 12, met: true });
  const padA = mkPad('J8', '1', 'A', 0, 0);
  const sh = checkCopperGeometry({ tracks: [tL1], pads: [padA, thPad], vias: [] });
  assert.equal(sh.shorts.length, 1);
  assert.deepEqual(sh.shorts[0].nets.sort(), ['A', 'B']);

  const npth = { designator: 'MH1', pinNumber: 'MH', net: '', x: 5, y: 0, w: 4, h: 4, layer: 12, met: false };
  assert.equal(checkCopperGeometry({ tracks: [tL1], pads: [npth], vias: [] }).shorts.length, 0);
});

await test('几何连通：两不同网络相碰报短路，同网断两截报断路，补线后恢复；支持原理图网络归属', () => {
  const shortCase = checkCopperGeometry({
    tracks: [mkTrack('5V_A', 1, 0, 0, 10, 0), mkTrack('GND', 1, 5, -5, 5, 5)],
    pads: [mkPad('J1', '1', '5V_A', 0, 0), mkPad('J2', '1', 'GND', 5, 5)],
    vias: []
  });
  assert.equal(shortCase.shorts.length, 1);
  assert.equal(shortCase.ok, false);

  const openInput = {
    tracks: [mkTrack('SIG', 1, 0, 0, 3, 0), mkTrack('SIG', 1, 7, 0, 10, 0)],
    pads: [mkPad('J1', '1', 'SIG', 0, 0), mkPad('J2', '1', 'SIG', 10, 0)],
    vias: []
  };
  assert.equal(checkCopperGeometry(openInput).opens.length, 1);
  openInput.tracks.push(mkTrack('SIG', 1, 3, 0, 7, 0));
  assert.equal(checkCopperGeometry(openInput).ok, true);

  const schPinMap = { 'J1:1': 'MCU_TX', 'J2:1': 'SENSOR_RX' };
  const schShort = checkCopperGeometry({
    tracks: [mkTrack('X', 1, 0, 0, 10, 0)],
    pads: [mkPad('J1', '1', '', 0, 0), mkPad('J2', '1', '', 10, 0)],
    pinToNet: schPinMap
  });
  assert.equal(schShort.shorts.length, 1);
  assert.deepEqual(schShort.shorts[0].nets.sort(), ['MCU_TX', 'SENSOR_RX']);

  const merged = checkCopperGeometry({
    tracks: [mkTrack('5V_A', 1, 0, 0, 10, 0)],
    pads: [mkPad('J1', '1', '5V_A', 0, 0), mkPad('J2', '1', '5V_B', 10, 0, { r: 0.8, w: 1.6, h: 1.6, shape: 'circle', throughHole: false, layer: 1 })],
    allowedSharedNetGroups: [['5V_A', '5V_B']]
  });
  assert.equal(merged.shorts.length, 0);
});

await test('5V_ 电源分路混并报 powerRailShort，分离供电域声明产生提示', () => {
  const r = analyzePowerRailSafety({
    tracks: [mkTrack('5V_ZERO', 1, 0, 0, 10, 0)],
    pads: [mkPad('J1', '1', '5V_ZERO', 0, 0), mkPad('J8', '1', '5V_SERVO', 10, 0)],
    powerDomains: ['5V_ZERO', '5V_SERVO']
  });
  assert.equal(r.powerRailShorts.length, 1);
  assert.equal(r.powerRailShorts[0].severity, 'critical');
  assert.equal(r.domainWarnings.length, 1);

  const v = buildPcbVerification({
    drcState: 'passed', drcTotal: 0, netlistProtel: '',
    tracks: [mkTrack('5V_ZERO', 1, 0, 0, 10, 0)],
    vias: [],
    pads: [
      { des: 'J1', num: '1', net: '5V_ZERO', x: 0, y: 0, layer: 12, met: true, pad: ['ELLIPSE', 65, 65] },
      { des: 'J8', num: '1', net: '5V_SERVO', x: 10, y: 0, layer: 12, met: true, pad: ['ELLIPSE', 65, 65] }
    ]
  }, { wantNetlist: false });
  assert.equal(v.powerRailShorts.length, 1);
  assert.equal(v.ok, false);
});

await test('M3 净距硬检查：铜皮距孔心 ≥4mm（中心线需加半线宽/半径），边界严格判定', () => {
  const m3 = [{ x: 0, y: 0 }];
  const okT = checkM3Clearance({ m3, tracks: [{ net: 'N', layer: 1, x1: 0, y1: 5, x2: 10, y2: 5, w: 1.0 }], vias: [] });
  assert.equal(okT.ok, true);
  const badT = checkM3Clearance({ m3, tracks: [{ net: 'N', layer: 1, x1: 0, y1: 4.1, x2: 10, y2: 4.1, w: 0.5 }], vias: [] });
  assert.equal(badT.ok, false);
  assert.equal(badT.violations[0].type, 'track');
  const badV = checkM3Clearance({ m3, tracks: [], vias: [{ net: 'N', x: 4.2, y: 0, d: 0.61 }] });
  assert.equal(badV.violations.length, 1);
  assert.equal(badV.violations[0].type, 'via');
  const farV = checkM3Clearance({ m3, tracks: [], vias: [{ net: 'N', x: 4.4, y: 0, d: 0.61 }] });
  assert.equal(farV.ok, true);
});

await test('过孔搭接子段：孔心前后 1.5mm 严格裁在原线内、端点贴孔可补、去重、不跨网', () => {
  const segs = computeViaBridgeSegments({
    tracks: [mkTrack('N1', 1, 0, 0, 10, 0, 0.5), mkTrack('N2', 2, 0, 0, 10, 0, 0.8)],
    vias: [{ net: 'N1', x: 5, y: 0, d: 0.61 }]
  });
  assert.equal(segs.length, 1);
  assert.equal(segs[0].layer, 1);
  assert.equal(segs[0].net, 'N1');
  assert.ok(Math.abs(segs[0].x1 - 3.5) < 1e-3 && Math.abs(segs[0].x2 - 6.5) < 1e-3);
  assert.ok(segs[0].x1 > 0 && segs[0].x2 < 10);

  const endSeg = computeViaBridgeSegments({
    tracks: [mkTrack('N1', 2, 20, 5, 0, 5, 0.4)],
    vias: [{ net: 'n1', x: 20, y: 5, d: 0.61 }, { net: 'N1', x: 19.5, y: 5, d: 0.61 }]
  });
  assert.equal(endSeg.length, 1);
  assert.ok(Math.abs(endSeg[0].x1 - 20) < 1e-3 && Math.abs(endSeg[0].x2 - 18.5) < 1e-3);

  const far = computeViaBridgeSegments({
    tracks: [mkTrack('N1', 1, 0, 0, 10, 0)],
    vias: [{ net: 'N1', x: 5, y: 0.2, d: 0.61 }]
  });
  assert.equal(far.length, 0);

  const shortL = computeViaBridgeSegments({
    tracks: [mkTrack('N1', 1, 0, 0, 0.2, 0)],
    vias: [{ net: 'N1', x: 0.1, y: 0 }]
  });
  assert.equal(shortL.length, 0);
});

await test('八方向布线：稀疏车道、八方向段、>90° 禁转、真实矩形焊盘净距与 M3 避让', () => {
  const ob = {
    outline: { x0: -5, y0: -5, x1: 50, y1: 50 },
    m3: [{ x: 10, y: 10 }],
    pads: [
      { net: 'N1', x: 0, y: 20, w: 1.6, h: 1.6, padRaw: ['RECT', 63, 63, 0] },
      { net: 'N1', x: 30, y: 20, w: 1.6, h: 1.6, padRaw: ['RECT', 63, 63, 0] },
      { net: 'OTHER', x: 15, y: 14, w: 2.0, h: 6.0, padRaw: ['RECT', 78.74, 236.2, 0] }
    ],
    tracks: [{ net: 'OTHER', layer: 1, x1: 12, y1: 17, x2: 18, y2: 17, w: 0.6 }],
    vias: []
  };
  const src = padOffsetAnchors(0, 20, { layers: [1, 2], offsetMm: 0.7 });
  const dst = padOffsetAnchors(30, 20, { layers: [1, 2], offsetMm: 0.7 });
  assert.equal(src.length, 9);
  const r = routeOcto('N1', src, dst, 0.4, ob, { allowVias: true, minSep: 0.5, rasterClr: 0.25 });
  assert.ok(r && r.segs.length > 0, 'routeOcto 应找到路径');
  assert.ok(r.segs.every((s) => isOcto(s.x2 - s.x1, s.y2 - s.y1)));
  assertTurnsWithin90(r.segs);

  const clr = makeExactClear('N1', r.widthMm, ob, { rasterClr: 0.25 });
  for (const s of r.segs) assert.ok(clr.segClear(s.x1, s.y1, s.x2, s.y2, s.layer), '输出线段净距复核不通过');

  const m3Check = checkM3Clearance({
    m3: ob.m3,
    tracks: r.segs.map((s) => ({ ...s, w: r.widthMm, net: 'N1' })),
    vias: r.vias.map((v) => ({ ...v, net: 'N1', d: 0.61 }))
  });
  assert.equal(m3Check.ok, true, JSON.stringify(m3Check.violations));
});

await test('支路目标排除源铜岛、焊盘偏移锚点、离线整网规划不污染源障碍物列表', () => {
  const ob = {
    outline: { x0: -5, y0: -5, x1: 45, y1: 30 },
    m3: [],
    pads: [
      { net: 'SIG', x: 0, y: 10, layer: 1, padRaw: ['ELLIPSE', 1.6, 63] },
      { net: 'SIG', x: 10, y: 10, layer: 1, padRaw: ['ELLIPSE', 1.6, 63] },
      { net: 'SIG', x: 30, y: 10, layer: 1, padRaw: ['ELLIPSE', 1.6, 63] }
    ],
    tracks: [{ net: 'SIG', layer: 1, x1: 0, y1: 10, x2: 10, y2: 10, w: 0.4 }],
    vias: []
  };
  assert.equal(netCopperComponents('SIG', ob).length, 2);
  const dst = branchTargetsForOtherIslands('SIG', { x: 0, y: 10 }, ob);
  assert.ok(dst.length >= 1 && dst.every((it) => Math.hypot(it.x - 0, it.y - 10) > 1));

  const tracksBefore = ob.tracks.length, viasBefore = ob.vias.length;
  const planned = planNetRoutes('SIG', [0.4], ob, { allowVias: true, tries: [{ rasterClr: 0.24, viaCost: 30 }] });
  assert.equal(planned.ok, true, JSON.stringify(planned.failedRemainingIslands));
  assert.equal(ob.tracks.length, tracksBefore);
  assert.equal(ob.vias.length, viasBefore);
  assert.ok(planned.tracksNew.length >= 1);

  const geom = checkCopperGeometry({
    tracks: [...ob.tracks.map((t) => ({ ...t })), ...planned.tracksNew],
    vias: [...ob.vias.map((v) => ({ ...v })), ...planned.viasNew],
    pads: ob.pads.map((p) => ({ ...p, throughHole: false }))
  });
  assert.equal(geom.opens.length, 0);
  assert.equal(geom.shorts.length, 0);
});

await test('verification 聚合：好板全过，坏板如实 ok=false 且保留约定字段结构', () => {
  const protel = '(\nSIG\nJ1-1 A-1 Passive\nJ2-1 A-1 Passive\n)\n';
  const goodSnap = {
    drcState: 'passed', drcTotal: 0, noConnectionCount: 0,
    netlistProtel: protel,
    tracks: [mkTrack('SIG', 1, 0, 0, 10, 0)],
    vias: [],
    pads: [
      { des: 'J1', num: '1', net: 'sig', x: 0, y: 0, layer: 12, met: true, pad: ['ELLIPSE', 65, 65] },
      { des: 'J2', num: '1', net: 'SIG', x: 10, y: 0, layer: 12, met: true, pad: ['ELLIPSE', 65, 65] }
    ],
    m3: []
  };
  const okV = buildPcbVerification(goodSnap, { bridgedSegments: 3 });
  assert.equal(okV.ok, true, JSON.stringify(okV.warnings));
  assert.equal(okV.bridgedSegments, 3);
  assert.equal(okV.netlistMismatches.length, 0);
  assert.equal(okV.silkLabels.skipped, true, '未传 silkExpect 时丝印核对应标记 skipped');

  // 丝印脚号计入 verification.ok：脚号印在别的焊盘旁 → silkLabels.ok=false → 整体 ok=false 并进 issues
  const silkExpect = [{ designator: 'J1', pinNumber: '1', label: 'SIG' }, { designator: 'J2', pinNumber: '1', label: 'SIG' }];
  const silkGood = buildPcbVerification({ ...goodSnap, silks: [{ text: 'SIG', x: 0, y: 3.5, layer: 3 }, { text: 'SIG', x: 10, y: 3.5, layer: 3 }] }, { silkExpect });
  assert.equal(silkGood.ok, true, JSON.stringify(silkGood.silkLabels));
  assert.equal(silkGood.silkLabels.checked, 2);
  const silkBad = buildPcbVerification({ ...goodSnap, silks: [{ text: 'SIG', x: 5, y: 3.5, layer: 3 }] }, { silkExpect });
  assert.equal(silkBad.silkLabels.ok, false);
  assert.equal(silkBad.ok, false, '丝印缺失/过远必须让 verification.ok 变 false');
  assert.ok(silkBad.issues.some((i) => /SILK_LABEL_(MISSING|FAR)/.test(i.code)), JSON.stringify(silkBad.issues));
  assert.ok(silkBad.warnings.some((w) => /丝印/.test(w)));

  const badSnap = {
    ...goodSnap,
    drcState: 'failed', drcTotal: 4, noConnectionCount: 2,
    drcViolations: [{ errorType: 'No Connection' }],
    netlistProtel: '(\nOTHER\nJ1-1 A-1 Passive\nJ2-1 A-1 Passive\n)',
    tracks: [mkTrack('OTHER', 1, 0, 0, 3, 0), mkTrack('OTHER', 1, 7, 0, 10, 0)],
    m3: [{ x: 1, y: 0.5 }]
  };
  const badV = buildPcbVerification(badSnap, { bridgedSegments: 2 });
  for (const k of ['drcState', 'drcTotal', 'netlistMismatches', 'geometryShorts', 'geometryOpens', 'bridgedSegments', 'ok']) {
    assert.ok(Object.prototype.hasOwnProperty.call(badV, k), '缺少字段 ' + k);
  }
  assert.equal(badV.ok, false);
  assert.equal(badV.drcOk, false);
  assert.equal(badV.netlistOk, false);
  assert.equal(badV.geometryOk, false);
  assert.equal(badV.m3Ok, false);
  assert.ok(badV.warnings.length >= 4);
});

function createFakeEda(opts = {}) {
  const state = {
    lines: [],
    vias: [{ id: 'v1', net: '5V_ESP', xMm: 5, yMm: 10, dMm: 0.61 }],
    saved: 0,
    drcCalls: 0,
    openedDocs: [],
    nextId: 100
  };
  state.lines.push({ id: 'l1', net: '5V_ESP', layer: 1, x1Mm: 0, y1Mm: 10, x2Mm: 10, y2Mm: 10, wMm: 0.4 });

  const wrapLine = (l) => ({
    getState_PrimitiveId: () => l.id,
    getState_Net: () => l.net,
    getState_Layer: () => l.layer,
    getState_StartX: () => l.x1Mm * MIL,
    getState_StartY: () => -l.y1Mm * MIL,
    getState_EndX: () => l.x2Mm * MIL,
    getState_EndY: () => -l.y2Mm * MIL,
    getState_LineWidth: () => l.wMm * MIL
  });
  const wrapVia = (v) => ({
    getState_PrimitiveId: () => v.id,
    getState_Net: () => v.net,
    getState_X: () => v.xMm * MIL,
    getState_Y: () => -v.yMm * MIL,
    getState_Diameter: () => v.dMm * MIL
  });
  const makePin = (p) => ({
    getState_PadNumber: () => p.num,
    getState_Net: () => p.net,
    getState_X: () => p.xMm * MIL,
    getState_Y: () => -p.yMm * MIL,
    getState_Layer: () => p.layer,
    getState_Metallization: () => p.met,
    getState_Rotation: () => 0,
    getState_Pad: () => p.padRaw
  });
  const padsByComp = {
    c1: [makePin({ num: '1', net: '5V_ESP', xMm: 0, yMm: 10, layer: 12, met: true, padRaw: ['ELLIPSE', 65, 65] })],
    c2: [makePin({ num: '1', net: opts.pcbSecondNet || '5V_ESP', xMm: 10, yMm: 10, layer: 12, met: true, padRaw: ['ELLIPSE', 65, 65] })]
  };
  const m3Pad = { getState_Metallization: () => false, getState_X: () => 30 * MIL, getState_Y: () => -30 * MIL };

  const eda = {
    dmt_EditorControl: {
      openDocument: async (id) => { state.openedDocs.push(id); return 'tab_' + id; },
      waitForDocumentReady: async () => true,
      activateDocument: async (tab) => { state.activeTab = tab; return true; }
    },
    dmt_Board: { getAllBoardsInfo: async () => [{ schematic: { uuid: 'sch1', page: opts.pageUuid ? [{ uuid: opts.pageUuid }] : undefined }, pcb: { uuid: 'pcb1' } }] },
    sch_Netlist: {
      getNetlist: async (fmt) => {
        assert.equal(fmt, 'Protel2');
        return '(\n5V_ESP\nJ1-1 P-1 Passive\nJ2-1 P-1 Passive\n)';
      }
    },
    pcb_Document: { save: async () => { state.saved++; return true; } },
    pcb_Drc: {
      check: async () => { state.drcCalls++; return []; },
      getDrcResult: async () => {
        // 模拟实测现象：桥接子段创建前报 No Connection，补齐桥接后 DRC 清零
        if (!opts.drcAlwaysFail && state.lines.length > 1) return { state: 'passed', totalCount: 0, violations: [] };
        return {
          state: 'failed', totalCount: 1,
          violations: [{ ruleName: 'Common', errorType: 'No Connection', obj1: 'l1', position: { x: 5 * MIL, y: -10 * MIL }, layerIds: [1] }]
        };
      }
    },
    pcb_PrimitiveLine: {
      getAll: async () => state.lines.map(wrapLine),
      create: async (net, layer, x1, y1, x2, y2, wMil) => {
        const l = { id: 'new_' + (state.nextId++), net, layer, x1Mm: x1 / MIL, y1Mm: -y1 / MIL, x2Mm: x2 / MIL, y2Mm: -y2 / MIL, wMm: wMil / MIL };
        state.lines.push(l);
        return l.id;
      }
    },
    pcb_PrimitiveVia: { getAll: async () => state.vias.map(wrapVia) },
    pcb_PrimitiveComponent: {
      getAll: async () => [
        { getState_Designator: () => 'J1', getState_PrimitiveId: () => 'c1' },
        { getState_Designator: () => 'J2', getState_PrimitiveId: () => 'c2' }
      ],
      getAllPinsByPrimitiveId: async (id) => padsByComp[id] || []
    },
    pcb_PrimitivePad: { getAll: async () => [m3Pad] }
  };
  return { eda, state };
}

await test('EDA scriptBody 离线 mock 执行：Y 轴取反与单位换算正确、桥接落盘、采集顺序先原理图后 PCB', async () => {
  const { eda, state } = createFakeEda();
  const fnBody = new AsyncFn('eda', '__CLI__', VIA_BRIDGE_REPAIR_BODY);
  const br = await fnBody(eda, { args: { save: true } });
  assert.equal(br.bridgesCount, 1);
  assert.equal(br.createdCount, 1);
  assert.equal(br.drcState, 'passed');
  assert.equal(br.drcTotal, 0);
  assert.equal(state.saved, 1);
  const added = state.lines[1];
  assert.ok(Math.abs(added.y1Mm - 10) < 1e-6 && Math.abs(added.x1Mm - 3.5) < 1e-3, JSON.stringify(added));

  const colBody = new AsyncFn('eda', '__CLI__', PCB_VERIFY_COLLECT_BODY);
  const snap = await colBody(eda, { args: { pcbUuid: 'pcb1', schematicUuid: 'sch1' } });
  assert.deepEqual(state.openedDocs, ['sch1', 'pcb1']);
  assert.ok(state.activeTab === 'tab_pcb1');
  assert.equal(snap.tracks.length, 2);
  assert.ok(snap.tracks.every((t) => Math.abs(t.y1 - 10) < 1e-4));
  assert.equal(snap.pads.length, 2);
  assert.equal(snap.m3.length, 1);
  assert.ok(Math.abs(snap.m3[0].x - 30) < 1e-4 && Math.abs(snap.m3[0].y - 30) < 1e-4);
  assert.equal(snap.drcTotal, 0);
});

await test('runPcbVerification 全流程 mock：桥接修复后复查转好；真实断路/网表不符绝不谎报 ok', async () => {
  const { eda } = createFakeEda();
  const mockBridge = {
    invoke: async ({ scriptBody, args }) => new AsyncFn('eda', '__CLI__', scriptBody)(eda, { args })
  };
  const v = await runPcbVerification(mockBridge, 'offline-sid', { pcbUuid: 'pcb1', schematicUuid: 'sch1', autoBridgeVias: true, verifyPcb: true });
  assert.equal(v.bridgedSegments, 1);
  assert.equal(v.drcTotal, 0);
  assert.equal(v.ok, true, JSON.stringify(v));

  const bad = createFakeEda({ pcbSecondNet: 'WRONG' });
  const badBridge = { invoke: async ({ scriptBody, args }) => new AsyncFn('eda', '__CLI__', scriptBody)(bad.eda, { args }) };
  const vBad = await runPcbVerification(badBridge, 'offline-sid', { pcbUuid: 'pcb1', schematicUuid: 'sch1', autoBridgeVias: true, verifyPcb: true });
  assert.equal(vBad.ok, false);
  assert.equal(vBad.netlistMismatches.length, 1);
  assert.equal(vBad.geometryOpens.length, 0);

  const openBoard = createFakeEda();
  openBoard.state.lines.length = 0;
  openBoard.state.lines.push({ id: 'a', net: '5V_ESP', layer: 1, x1Mm: 0, y1Mm: 10, x2Mm: 3, y2Mm: 10, wMm: 0.4 });
  openBoard.state.vias.length = 0;
  const openBridge = { invoke: async ({ scriptBody, args }) => new AsyncFn('eda', '__CLI__', scriptBody)(openBoard.eda, { args }) };
  const vOpen = await runPcbVerification(openBridge, 'offline-sid', { pcbUuid: 'pcb1', schematicUuid: 'sch1', autoBridgeVias: false, verifyPcb: true, runDrc: false });
  assert.equal(vOpen.ok, false);
  assert.equal(vOpen.geometryOpens.length, 1);
});

await test('真机红线：优先用 pageUuid 打开原理图取网表，过孔桥接先激活目标 PCB，问题项带 code/hint', async () => {
  const mkRunner = (fake) => ({ invoke: async ({ scriptBody, args }) => new AsyncFn('eda', '__CLI__', scriptBody)(fake.eda, { args }) });

  const f1 = createFakeEda({ pageUuid: 'page1' });
  const v1 = await runPcbVerification(mkRunner(f1), 'sid', { pcbUuid: 'pcb1', pageUuid: 'page1', schematicUuid: 'sch1', autoBridgeVias: true, verifyPcb: true });
  assert.equal(v1.ok, true, JSON.stringify(v1.warnings));
  assert.deepEqual(f1.state.openedDocs, ['pcb1', 'page1', 'pcb1']);
  assert.equal(f1.state.activeTab, 'tab_pcb1');
  assert.ok(v1.drcByType && typeof v1.drcByType === 'object');
  assert.ok(Array.isArray(v1.issues) && v1.issueCounts && typeof v1.issueCounts === 'object');

  const f2 = createFakeEda({ pageUuid: 'page1' });
  const v2 = await runPcbVerification(mkRunner(f2), 'sid', { pcbUuid: 'pcb1', schematicUuid: 'sch1', autoBridgeVias: false, verifyPcb: true });
  assert.equal(v2.netlistOk, true);
  assert.equal(v2.drcOk, false);
  assert.deepEqual(f2.state.openedDocs, ['page1', 'pcb1']);

  const fBad = createFakeEda({ pageUuid: 'page1', pcbSecondNet: 'WRONG' });
  const vBad = await runPcbVerification(mkRunner(fBad), 'sid', { pcbUuid: 'pcb1', autoBridgeVias: false, verifyPcb: true });
  assert.equal(vBad.ok, false);
  assert.ok(vBad.issues.some((i) => i.code === 'NETLIST_PIN_MISMATCH' && i.designator === 'J2' && i.pinNumber === '1' && typeof i.hint === 'string'));
  assert.ok(vBad.issueCounts.NETLIST_PIN_MISMATCH >= 1);

  const m3V = checkM3Clearance({ m3: [{ x: 0, y: 0 }], tracks: [{ net: 'N', layer: 1, x1: 0, y1: 1, x2: 5, y2: 1, w: 0.4 }], vias: [] });
  assert.equal(m3V.violations[0].code, 'M3_CLEARANCE');
});

await test('MCP 契约红线：仍为固定 7 个工具，新增参数均为可选且 schema 合法', () => {
  const names = TOOLS.map((t) => t.name).sort();
  assert.deepEqual(names, ['auto_route_pcb', 'build_carrier_pcb', 'check_environment', 'list_block_packs', 'list_slot_packs', 'run_eda_js', 'validate_wiring_table']);
  const buildTool = TOOLS.find((t) => t.name === 'build_carrier_pcb');
  assert.ok(buildTool.inputSchema.properties.verifyPcb && buildTool.inputSchema.properties.autoBridgeVias);
  assert.equal(buildTool.inputSchema.required, undefined);
  const arTool = TOOLS.find((t) => t.name === 'auto_route_pcb');
  assert.ok(arTool.inputSchema.properties.verifyPcb && arTool.inputSchema.properties.autoBridgeVias);
});

console.log('pcb-verify-unit: passed=' + passed + ' failed=' + failed);
