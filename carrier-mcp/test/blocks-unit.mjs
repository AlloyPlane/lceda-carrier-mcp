import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PKG_ROOT } from '../lib/bridge.mjs';
import { loadPacks } from '../lib/packs.mjs';
import { validateWiringTable, resolveSelector } from '../lib/wiring.mjs';
import { loadBlockPacks, materializeBlockPlan, validateBlockPackShape } from '../lib/blocks.mjs';

const ROOT = path.join(PKG_ROOT, 'work', 'test-block-packs');
fs.rmSync(ROOT, { recursive: true, force: true });
const dirA = path.join(ROOT, 'blocks-a');
const dirB = path.join(ROOT, 'blocks-b');
const slotDir = path.join(ROOT, 'mock-slots');
const vpDir = path.join(ROOT, 'virtual-packs');
for (const d of [dirA, dirB, slotDir, vpDir]) fs.mkdirSync(d, { recursive: true });

const writeJson = (dir, name, obj) => fs.writeFileSync(path.join(dir, name), JSON.stringify(obj, null, 2), 'utf8');

// --- Fixtures (self-contained, mock lcsc values only) ---
const ldoPack = {
  kind: 'circuit-block',
  id: 'mock-ldo',
  name: '测试LDO区块',
  silkTitle: 'MOCK-LDO',
  verifiedLevel: 'L0-reference',
  lcscVerified: false,
  unverifiedNote: '参考图未实测',
  parts: [
    { ref: 'U', lcsc: 'MOCK_U', pinCount: 3, offsetMm: [0, 0], sizeMm: [5, 5] },
    { ref: 'CIN', lcsc: 'MOCK_CIN', pinCount: 2 },
    { ref: 'COUT', lcsc: 'MOCK_COUT', pinCount: 2 }
  ],
  internalNets: [
    { name: 'IN_NODE', pins: ['U.3', 'CIN.1'] },
    { name: 'OUT_NODE', pins: ['U.2', 'COUT.1'] }
  ],
  ports: [
    { name: 'VIN', type: 'power', direction: 'in', voltage: 5, maxCurrentA: 0.5, net: 'IN_NODE' },
    { name: 'OUT_3V3', type: 'power', direction: 'out', voltage: 3.3, maxCurrentA: 0.5, net: 'OUT_NODE' },
    { name: 'VOUT_ALIAS', type: 'power', direction: 'out', voltage: 3.3, maxCurrentA: 0.5, net: 'OUT_NODE' },
    { name: 'GND', type: 'power', direction: 'bidirectional', voltage: 0, maxCurrentA: 0.5, pins: ['U.1', 'CIN.2', 'COUT.2'] }
  ]
};

const dividerPack = {
  kind: 'circuit-block',
  id: 'mock-divider',
  name: '测试分压区块',
  verifiedLevel: 'L0-reference',
  unverifiedNote: '这是一个非常非常长的未实测提醒文字需要被截断处理',
  parts: [
    { ref: 'R1', lcsc: 'MOCK_R1', pinCount: 2 },
    { ref: 'R2', lcsc: 'MOCK_R2', pinCount: 2 }
  ],
  internalNets: [{ name: 'FB_MID', pins: ['R1.2', 'R2.1'] }],
  ports: [
    { name: 'IN', type: 'signal', pins: ['R1.1'] },
    { name: 'FB', type: 'signal', pins: ['R2.2'] }
  ]
};

writeJson(dirA, 'ldo.json', ldoPack);
writeJson(dirA, 'divider.json', dividerPack);
// Bad block: power port missing voltage must go to invalidFiles.
writeJson(dirA, 'bad-power.json', {
  ...ldoPack,
  id: 'bad-power',
  ports: [{ name: 'VIN', type: 'power', maxCurrentA: 0.5, pins: ['U.3'] }]
});
// A .draft.json file directly inside dirA would be scanned (ends with .json); drafts live in _draft subdir.
fs.mkdirSync(path.join(dirA, '_draft'), { recursive: true });
writeJson(path.join(dirA, '_draft'), 'ignored.draft.json', { broken: true });

// dirB overrides mock-ldo with the same id.
writeJson(dirB, 'ldo-override.json', { ...ldoPack, name: '覆盖后的LDO', silkTitle: 'OVERRIDE' });

// Mock ordinary slot pack for loadPacks + validateWiringTable.
writeJson(slotDir, 'mock-mcu.json', {
  id: 'mock-4p',
  name: '测试4P插座',
  pinoutVerified: true,
  mechanicsVerified: true,
  instances: [
    { subKey: 'J', lcsc: 'MOCK_HDR', pinCount: 4, pinMap: { 1: '5V', 2: '3V3', 3: 'GND', 4: 'IO4' } }
  ]
});

let passed = 0;
const ok = (name) => { passed++; console.log('PASS ' + name); };

// --- Test 0: loadBlockPacks + shape validation ---
{
  const r = loadBlockPacks([dirA, dirB]);
  assert.equal(r.invalidFiles.length, 1, '应只有 1 个坏包进 invalidFiles: ' + JSON.stringify(r.invalidFiles));
  assert.equal(r.invalidFiles[0].errors.some((e) => /voltage/.test(e)), true);
  assert.equal(r.byId.get('mock-ldo').silkTitle, 'OVERRIDE', '后面的目录应覆盖同名 id');
  assert.equal(r.byId.has('ignored.draft'), false);
  assert.ok(r.list.some((p) => p.id === 'mock-divider'));
  // Shape check: duplicate pin in two internalNets rejected.
  const dupShape = validateBlockPackShape({
    ...ldoPack,
    internalNets: [{ name: 'A', pins: ['U.3'] }, { name: 'B', pins: ['U.3'] }]
  });
  assert.equal(dupShape.ok, false);
  assert.ok(dupShape.errors.some((e) => e.includes('同时出现在两个内部网络')));
}
ok('loadBlockPacks 加载、覆盖、坏包 invalidFiles、内部网络一脚两网拦截、_draft 子目录跳过');

// --- Test 1: single block + slot mix, port expansion & NINT internal net ---
{
  const { byId } = loadBlockPacks([dirA, dirB]);
  const raw = {
    projectName: '区块混拼测试',
    options: { allowUnverifiedPinout: true },
    slots: [{ id: '主控', pack: 'mock-4p' }],
    blocks: [{ id: '电源1', pack: 'mock-ldo', originMm: [20, 20] }],
    nets: {
      '3V3': ['电源1.OUT_3V3', '主控.3V3'],
      '5V': ['电源1.VIN', '主控.5V']
    }
  };
  const r = materializeBlockPlan(raw, byId);
  assert.equal(r.ok, true, r.errors.join('\n'));
  assert.ok(Array.isArray(r.plan.nets));
  assert.equal(r.plan.blocks, undefined);
  assert.equal(r.plan.slots.length, 2);
  assert.equal(r.virtualPacks.length, 1);
  assert.equal(r.blockSummary.length, 1);
  assert.equal(r.blockSummary[0].blockId, '电源1');
  assert.equal(r.blockSummary[0].pack, 'mock-ldo');

  const n3v3 = r.plan.nets.find((n) => n.name === '3V3');
  assert.ok(n3v3.pins.includes('电源1.U.2'), 'U.2 应进 3V3');
  assert.ok(n3v3.pins.includes('电源1.COUT.1'), 'COUT.1 应随 OUT_NODE 自动进 3V3');
  assert.ok(n3v3.pins.includes('主控.3V3'));

  const n5v = r.plan.nets.find((n) => n.name === '5V');
  assert.ok(n5v.pins.includes('电源1.U.3') && n5v.pins.includes('电源1.CIN.1'));

  const nint = r.plan.nets.find((n) => n.name.startsWith('NINT_'));
  assert.ok(nint, '未对外引用的内部组应生成 NINT_ 网络');
  assert.ok(/^NINT_[0-9A-F]{8}_\d+$/.test(nint.name), 'NINT 名称应 ASCII 安全: ' + nint.name);
  assert.ok(nint.pins.includes('电源1.U.1') && nint.pins.includes('电源1.CIN.2') && nint.pins.includes('电源1.COUT.2'));

  // Port alias should resolve via pinAliases to the same physical pins.
  const vp = r.virtualPacks[0];
  const aliasRes = resolveSelector(r.plan.slots.find((s) => s.id === '电源1'), vp, 'VOUT_ALIAS');
  assert.ok(Array.isArray(aliasRes), 'pinAliases 别名应可解析');
  assert.deepEqual(aliasRes.map((p) => p.subKey + '.' + p.pinNumber).sort(), ['COUT.1', 'U.2']);
}
ok('单区块+卡槽混拼：端口展开带内部电容脚、NINT 自动内部网络、pinAliases 别名');

// --- Test 2: short circuit between two external net names ---
{
  const { byId } = loadBlockPacks([dirA, dirB]);
  const r = materializeBlockPlan({
    projectName: '短路测试',
    slots: [{ id: '主控', pack: 'mock-4p' }],
    blocks: [{ id: '电源1', pack: 'mock-ldo' }],
    nets: [
      { name: '5V', pins: ['电源1.OUT_3V3'] },
      { name: '3V3', pins: ['电源1.COUT.1'] }
    ]
  }, byId);
  assert.equal(r.ok, false);
  assert.equal(r.plan, null);
  assert.deepEqual(r.virtualPacks, []);
  assert.ok(r.errors.some((e) => e.includes('短接') && e.includes('5V') && e.includes('3V3')), r.errors.join('\n'));
}
ok('外部不同网络引用同一内部节点触发短接报错');

// --- Test 3: designator allocation without collisions ---
{
  const { byId } = loadBlockPacks([dirA, dirB]);
  const r = materializeBlockPlan({
    projectName: '位号测试',
    slots: [{ id: '主控', pack: 'mock-4p' }],
    blocks: [{ id: '电源1', pack: 'mock-ldo' }, { id: '电源2', pack: 'mock-ldo' }],
    nets: []
  }, byId);
  assert.equal(r.ok, true, r.errors.join('\n'));
  const d1 = r.plan.slots.find((s) => s.id === '电源1').designators;
  const d2 = r.plan.slots.find((s) => s.id === '电源2').designators;
  assert.deepEqual(Object.values(d1), ['U1', 'C1', 'C2']);
  assert.deepEqual(Object.values(d2), ['U2', 'C3', 'C4']);
  const all = [...Object.values(d1), ...Object.values(d2), 'J1'];
  assert.equal(new Set(all).size, all.length);
  assert.notEqual(r.virtualPacks[0].id, r.virtualPacks[1].id);
}
ok('位号分配跨区块递增且不与卡槽 J1 冲突、虚拟包 id 唯一');

// --- Test 4: real loadPacks + validateWiringTable safety gate ---
{
  const { byId: bMap } = loadBlockPacks([dirA, dirB]);
  const mk = (allow) => materializeBlockPlan({
    projectName: '真实校验链路测试',
    ...(allow === undefined ? {} : { options: { allowUnverifiedPinout: allow } }),
    slots: [{ id: '主控', pack: 'mock-4p' }],
    blocks: [{ id: '电源1', pack: 'mock-ldo' }],
    nets: [{ name: '3V3', pins: ['电源1.OUT_3V3', '主控.3V3'] }, { name: 'GND', pins: ['电源1.GND', '主控.GND'] }]
  }, bMap);

  const rNoFlag = mk(undefined);
  assert.equal(rNoFlag.ok, true);
  const vp = rNoFlag.virtualPacks[0];
  assert.equal(vp.pinoutVerified, false);
  assert.equal(vp.silkUnverifiedNote, '参考图未实测');
  assert.equal(rNoFlag.plan.options.allowUnverifiedPinout, undefined, 'materialize 不得擅自把未设置改成 true');
  assert.ok(rNoFlag.warnings.some((w) => w.includes('allowUnverifiedPinout')));

  // Save virtual packs and mock slot pack to temp dirs and load with REAL loadPacks.
  for (const p of rNoFlag.virtualPacks) writeJson(vpDir, p.id + '.json', p);
  const { byId: loadedPacks, invalidFiles } = loadPacks([slotDir, vpDir]);
  assert.deepEqual(invalidFiles, [], '虚拟包必须能通过 validatePackShape: ' + JSON.stringify(invalidFiles));

  const vAllow = validateWiringTable(rNoFlag.plan, loadedPacks);
  assert.equal(vAllow.ok, false, '未开 allowUnverifiedPinout 必须被拦截');
  assert.ok(vAllow.errors.some((e) => e.includes('针序未核实')));

  const rAllow = mk(true);
  assert.equal(rAllow.ok, true);
  const vAllow2 = validateWiringTable(rAllow.plan, loadedPacks);
  assert.equal(vAllow2.ok, true, '开启 allowUnverifiedPinout 后应通过: ' + vAllow2.errors.join('\n'));

  // Long silk note truncation
  const rLong = materializeBlockPlan({
    projectName: '长提醒字',
    blocks: [{ id: '分压1', pack: 'mock-divider' }]
  }, bMap);
  assert.equal(rLong.ok, true);
  const vpLong = rLong.virtualPacks[0];
  assert.ok(Array.from(vpLong.silkUnverifiedNote).length <= 12);
  assert.ok(rLong.warnings.some((w) => w.includes('截断')));
}
ok('真实 loadPacks + validateWiringTable 安全门（开/关 allowUnverifiedPinout）及长提醒字截断');

// --- Test 5: internal-only pins have pinMap null and are absent from signalsOfPack ---
{
  const { byId } = loadBlockPacks([dirA, dirB]);
  const r = materializeBlockPlan({
    projectName: '内部脚pinMap测试',
    blocks: [{ id: '分压1', pack: 'mock-divider' }],
    nets: [{ name: 'FB_IN', pins: ['分压1.IN'] }]
  }, byId);
  assert.equal(r.ok, true, r.errors.join('\n'));
  const vp = r.virtualPacks[0];
  const r1 = vp.instances.find((i) => i.subKey === 'R1');
  const r2 = vp.instances.find((i) => i.subKey === 'R2');
  assert.equal(r1.pinMap['2'], null);
  assert.equal(r2.pinMap['1'], null);
  assert.equal(r1.pinMap['1'], 'IN');

  // Verify via real loadPacks + signalsOfPack + resolveSelector exact 3-part ref.
  const localVpDir = path.join(ROOT, 'vp-null-test');
  fs.mkdirSync(localVpDir, { recursive: true });
  writeJson(localVpDir, vp.id + '.json', vp);
  const { byId: pMap } = loadPacks([localVpDir]);
  const { signalsOfPack } = await import('../lib/packs.mjs');
  const sigs = signalsOfPack(pMap.get(vp.id));
  assert.ok(sigs.includes('IN') && sigs.includes('FB'));
  assert.ok(!sigs.includes('FB_MID') && !sigs.includes('null') && !sigs.includes(''));

  // Exact 3-part pin ref inside a block resolves through validateWiringTable selector logic.
  const slotPlan = r.plan.slots[0];
  const exact = resolveSelector(slotPlan, vp, 'R1.2');
  assert.ok(Array.isArray(exact) && exact[0].pinNumber === '2' && exact[0].subKey === 'R1');
}
ok('内部专用脚 pinMap 为 null、不出现在可选信号列表、三段式精确脚可解析');

console.log('\nAll ' + passed + ' block unit test groups passed.');
