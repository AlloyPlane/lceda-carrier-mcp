import fs from 'node:fs';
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

console.log(`\n汇总: ${passed} 通过, ${failed} 失败`);
process.exit(failed === 0 ? 0 : 1);
