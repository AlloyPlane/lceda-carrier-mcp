import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'cli.mjs');

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('PASS: ' + name);
  } catch (e) {
    failed++;
    console.error('FAIL: ' + name + ' -> ' + (e && e.message ? e.message : e));
  }
}

function runCli(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 60000 });
  if (r.error) throw new Error('spawn 失败: ' + r.error.message);
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

check('help 与无参数返回 usage 且退出码 0', () => {
  for (const args of [[], ['help'], ['--help']]) {
    const r = runCli(args);
    assert(r.code === 0, `退出码应为 0，实际 ${r.code}，stderr=${r.stderr}`);
    assert(r.json && r.json.ok === true && r.json.usage, 'stdout JSON 结构不符: ' + r.stdout.slice(0, 300));
  }
});

check('packs 返回内置卡槽包且无非法包文件', () => {
  const r = runCli(['packs']);
  assert(r.code === 0, `退出码应为 0，实际 ${r.code}，stdout=${r.stdout.slice(0, 300)}`);
  assert(r.json && r.json.ok === true, 'ok 应为 true');
  assert(r.json.slotPacks && r.json.slotPacks.count >= 7, 'slotPacks.count 应 >= 7，实际 ' + (r.json.slotPacks && r.json.slotPacks.count));
  assert(Array.isArray(r.json.slotPacks.invalidPackFiles) && r.json.slotPacks.invalidPackFiles.length === 0, 'invalidPackFiles 应为空: ' + JSON.stringify(r.json.slotPacks.invalidPackFiles));
  assert(r.json.blockPacks && typeof r.json.blockPacks.count === 'number', '缺少 blockPacks 摘要');
});

check('validate 正向示例（含 --allow-unverified）', () => {
  const p1 = path.join(ROOT, 'examples', 'wiring-verified-esp32-only.json');
  const r1 = runCli(['validate', '--plan', p1]);
  assert(r1.code === 0 && r1.json && r1.json.ok === true, `第一个示例失败 code=${r1.code} out=${r1.stdout}`);

  const p2 = path.join(ROOT, 'examples', 'wiring-s3-mpu-pca-bts.json');
  const r2 = runCli(['validate', '--plan', p2, '--allow-unverified']);
  assert(r2.code === 0 && r2.json && r2.json.ok === true, `第二个示例失败 code=${r2.code} out=${r2.stdout}`);
});

check('validate 负向内联 JSON 报大电流校验错误', () => {
  const inline = JSON.stringify({
    projectName: 'X',
    slots: [{ id: '电机', pack: 'bts7960-ctrl-2x4' }],
    nets: [{ name: 'B+', pins: ['电机.1'] }]
  });
  const r = runCli(['validate', '--plan', inline]);
  assert(r.code === 1, '退出码应为 1，实际 ' + r.code + ' out=' + r.stdout);
  assert(r.json && r.json.ok === false, 'ok 应为 false: ' + r.stdout);
  assert(Array.isArray(r.json.errors) && r.json.errors.join('\n').includes('大电流'), 'errors 应包含“大电流”: ' + JSON.stringify(r.json.errors));
});

check('未知子命令 foobar 返回退出码 1 与 JSON 错误', () => {
  const r = runCli(['foobar']);
  assert(r.code === 1, '退出码应为 1，实际 ' + r.code);
  assert(r.json && r.json.ok === false, 'stdout 应为 ok:false 的 JSON: ' + r.stdout);
});

const blocksModulePath = path.join(ROOT, 'lib', 'blocks.mjs');
if (fs.existsSync(blocksModulePath)) {
  check('区块包展开与 validate 集成（lib/blocks.mjs 已存在）', () => {
    const dir = path.join(ROOT, 'work', 'test-cli-block');
    const packDir = path.join(dir, 'block-packs');
    fs.mkdirSync(packDir, { recursive: true });
    const blockPack = {
      kind: 'circuit-block',
      id: 'test-cli-cap-block',
      name: '测试电容区块',
      verifiedLevel: 'L0-reference',
      parts: [{ ref: 'C1', lcsc: 'MOCK_C', pinCount: 2 }],
      ports: [
        { name: 'GND', pins: ['C1.1'] },
        { name: 'VCC', pins: ['C1.2'] }
      ]
    };
    fs.writeFileSync(path.join(packDir, 'test-cli-cap-block.json'), JSON.stringify(blockPack, null, 2), 'utf8');
    const plan = {
      projectName: '测试CLI区块展开',
      options: { allowUnverifiedPinout: true },
      blocks: [{ id: '电源电容', pack: 'test-cli-cap-block' }]
    };
    const planPath = path.join(dir, 'plan-with-blocks.json');
    fs.writeFileSync(planPath, JSON.stringify(plan, null, 2), 'utf8');

    const r = runCli(['validate', '--plan', planPath, '--block-packs-dir', packDir, '--allow-unverified']);
    assert(r.code === 0 && r.json && r.json.ok === true, `区块 validate 失败 code=${r.code}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    assert(r.json.blockSummary !== undefined, '输出中缺少 blockSummary: ' + r.stdout);
  });
} else {
  console.log('SKIP: lib/blocks.mjs 尚不存在，跳过区块包展开集成测试');
}

// ---------- derive-block 子命令与电气核算（electricalChecks）相关测试 ----------
const ELECTRICAL_LANDED = fs.existsSync(path.join(ROOT, 'lib', 'electricalRules.mjs')); // 内部：另一智能体的电气核算模块是否已落地，未落地时相关断言放宽

check('derive-block 成功生成派生草稿（L0 未核实、derivedFrom 正确、清单非空）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carrier-derive-'));
  try {
    const r = runCli(['derive-block', '--from', 'lm2596-5v-buck-charger', '--id', 'test-derived-psu', '--out', tmp]);
    assert(r.code === 0, `退出码应为 0，实际 ${r.code}，out=${r.stdout} stderr=${r.stderr}`);
    assert(r.json && r.json.ok === true && r.json.cmd === 'derive-block', '应返回 ok:true 与 cmd:derive-block: ' + r.stdout.slice(0, 300));
    const outFile = r.json.outFile;
    assert(typeof outFile === 'string' && fs.existsSync(outFile), 'outFile 应存在: ' + outFile);
    assert(Array.isArray(r.json.checklist) && r.json.checklist.length >= 7, 'checklist 应至少 7 条');
    assert(Array.isArray(r.json.nextSteps) && r.json.nextSteps.length >= 3, 'nextSteps 应至少 3 条');
    const d = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    assert(d.id === 'test-derived-psu', '草稿 id 应为 test-derived-psu');
    assert(d.verifiedLevel === 'L0-reference', 'verifiedLevel 应为 L0-reference');
    assert(d.lcscVerified === false, 'lcscVerified 应为 false');
    assert(d.derivedFrom === 'lm2596-5v-buck-charger', 'derivedFrom 应为源包 id');
    assert(d.unverifiedNote === '派生草稿未核实', 'unverifiedNote 应为 派生草稿未核实');
    assert(Array.isArray(d.deriveChecklist) && d.deriveChecklist.length > 0, 'deriveChecklist 应非空');
    assert(d.testEvidence === undefined, '派生草稿不应带 testEvidence');
    assert(!Object.keys(d).some((k) => k.startsWith('__')), '草稿不应含 __file 等加载时附加的内部字段');
    assert(d.name.endsWith('（派生）'), '默认 name 应以（派生）结尾');
    assert(d.silkTitle === 'test-derived-psu', '默认 silkTitle 应为新 id');
    assert(Array.isArray(d.ports) && d.ports.length === 3, 'ports 应原样复制 3 个');

    const r2 = runCli(['derive-block', '--from', 'lm2596-5v-buck-charger', '--id', 'test-derived-psu', '--out', tmp]);
    assert(r2.code === 1, '同 id 重跑应退出码 1，实际 ' + r2.code);
    assert(r2.json && r2.json.ok === false && /拒绝覆盖/.test(r2.json.error || ''), '同 id 重跑应 ok:false 且提示拒绝覆盖: ' + r2.stdout);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

check('derive-block 对不存在的源包 / 重名内置 id / 非法 id 报 ok:false', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carrier-derive-neg-'));
  try {
    const r = runCli(['derive-block', '--from', 'no-such-pack', '--id', 'x-neg-1', '--out', tmp]);
    assert(r.code === 1 && r.json && r.json.ok === false, 'no-such-pack 应 ok:false: ' + r.stdout);
    assert(Array.isArray(r.json.availableIds) && r.json.availableIds.includes('lm2596-5v-buck-charger'), '应列出可用 id');
    const r2 = runCli(['derive-block', '--from', 'lm2596-5v-buck-charger', '--id', 'ams1117-5v-to-3v3-ind', '--out', tmp]);
    assert(r2.code === 1 && r2.json && r2.json.ok === false && /已存在/.test(r2.json.error || ''), '与内置 id 重名应 ok:false: ' + r2.stdout);
    const r3 = runCli(['derive-block', '--from', 'lm2596-5v-buck-charger', '--id', 'Bad_ID', '--out', tmp]);
    assert(r3.code === 1 && r3.json && r3.json.ok === false, '非法 id 应 ok:false: ' + r3.stdout);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

check('validate 两个新示例 ok:true，输出含 electricalChecks 数组，级联示例含 THERMAL_DISSIPATION（未落地则放宽）', () => {
  const slim = runCli(['validate', '--plan', path.join(ROOT, 'examples', 'wiring-lm2596-slim.json'), '--allow-unverified']);
  assert(slim.code === 0 && slim.json && slim.json.ok === true, `lm2596-slim 应 ok:true code=${slim.code} out=${slim.stdout.slice(0, 400)}`);
  assert(Array.isArray(slim.json.electricalChecks), 'validate 输出应含 electricalChecks 数组: ' + slim.stdout.slice(0, 300));
  assert(slim.json.electricalChecks.length === 0, 'lm2596-slim 的 electricalChecks 应为空: ' + JSON.stringify(slim.json.electricalChecks));
  const bs = (slim.json.blockSummary || [])[0] || {};
  assert(Array.isArray(bs.appliedOmitGroups) && bs.appliedOmitGroups.includes('led-indicator'), '应应用 omitGroups led-indicator: ' + JSON.stringify(bs.appliedOmitGroups));
  assert(bs.appliedPartShiftMm && Array.isArray(bs.appliedPartShiftMm.JUSB) && bs.appliedPartShiftMm.JUSB[1] === -1, '应应用 partShiftMm JUSB [0,-1]: ' + JSON.stringify(bs.appliedPartShiftMm));
  assert(Array.isArray(slim.json.layoutChecks) && slim.json.layoutChecks.filter((c) => c && c.code !== 'POWER_TRACE_WIDTH').length === 0, 'lm2596-slim 不应有布局提醒: ' + JSON.stringify(slim.json.layoutChecks));

  const cas = runCli(['validate', '--plan', path.join(ROOT, 'examples', 'wiring-psu-cascade.json'), '--allow-unverified']);
  assert(cas.code === 0 && cas.json && cas.json.ok === true, `psu-cascade 应 ok:true code=${cas.code} out=${cas.stdout.slice(0, 400)}`);
  assert(Array.isArray(cas.json.electricalChecks), 'validate 输出应含 electricalChecks 数组: ' + cas.stdout.slice(0, 300));
  const codes = cas.json.electricalChecks.map((c) => c && c.code);
  const thermal = codes.includes('THERMAL_DISSIPATION');
  if (ELECTRICAL_LANDED) {
    assert(thermal, '电气核算落地后，级联示例应含 THERMAL_DISSIPATION，实际 codes=' + JSON.stringify(codes));
    const layoutCodes = (cas.json.layoutChecks || []).map((c) => c && c.code).filter((c) => c === 'INSTANCE_BOX_OVERLAP' || c === 'LAYOUT_SPRAWL');
    assert(layoutCodes.length === 0, '级联示例不应有 INSTANCE_BOX_OVERLAP/LAYOUT_SPRAWL: ' + JSON.stringify(cas.json.layoutChecks));
  } else {
    console.log('  (放宽) lib/electricalRules.mjs 尚未落地，electricalChecks codes=' + JSON.stringify(codes) + '，跳过 THERMAL_DISSIPATION 严格断言');
  }
  for (const c of cas.json.electricalChecks) {
    assert(c && typeof c.code === 'string' && c.severity === 'warn', 'electricalChecks 元素应含 code 与 severity:"warn": ' + JSON.stringify(c));
  }
  const thermalWarn = (cas.json.warnings || []).some((w) => /THERMAL_DISSIPATION|发热/.test(String(w)));
  if (ELECTRICAL_LANDED && thermal) assert(thermalWarn, '有 THERMAL_DISSIPATION 时 warnings 应同步有人话文案');
});

console.log(`\n汇总: ${passed} 通过, ${failed} 失败`);
process.exit(failed === 0 ? 0 : 1);
