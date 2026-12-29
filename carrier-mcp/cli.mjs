#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG_ROOT = path.dirname(fileURLToPath(import.meta.url));
const LIB_DIR = path.join(PKG_ROOT, 'lib');

const USAGE = {
  description: 'carrier-mcp 命令行外壳：无需 AI / MCP，直接生成与校验扩展板连线表（stdout 仅输出一个 JSON 对象）',
  commands: {
    help: {
      desc: '显示本帮助（不带参数、--help 同效）',
      example: 'node cli.mjs help'
    },
    packs: {
      desc: '列出可用卡槽模块包与功能区块包',
      options: ['--packs-dir <目录>（可多次，或用分号分隔）', '--block-packs-dir <目录>（可多次）'],
      example: 'node cli.mjs packs --packs-dir ./my-packs'
    },
    validate: {
      desc: '展开功能区块并校验连线表',
      options: ['--plan <文件路径或内联JSON>', '--allow-unverified', '--packs-dir <目录>', '--block-packs-dir <目录>'],
      example: 'node cli.mjs validate --plan examples/wiring-verified-esp32-only.json'
    },
    ir: {
      desc: '输出展开后的中间表示 IR（lib/ir.mjs 未就绪时回退为原始展开 plan）',
      options: ['--plan <文件路径或内联JSON>', '--allow-unverified', '--packs-dir <目录>', '--block-packs-dir <目录>'],
      example: 'node cli.mjs ir --plan examples/wiring-verified-esp32-only.json'
    },
    build: {
      desc: '调用嘉立创EDA独立隐藏会话生成 PCB 并截图（会启动 EDA）',
      options: [
        '--plan <文件路径或内联JSON>', '--allow-unverified', '--packs-dir <目录>', '--block-packs-dir <目录>',
        '--out <截图PNG路径>', '--exe <lceda-pro.exe路径>', '--no-route', '--keep-session'
      ],
      example: 'node cli.mjs build --plan examples/wiring-verified-esp32-only.json --out work/out.png'
    }
  }
};

function hasLibModule(name) {
  return fs.existsSync(path.join(LIB_DIR, name));
}

function parseArgv(argv) {
  const positional = [];
  const flags = {};
  const spec = {
    '--packs-dir': { key: 'packsDirs', multi: true },
    '--block-packs-dir': { key: 'blockPacksDirs', multi: true },
    '--plan': { key: 'plan' },
    '--out': { key: 'out' },
    '--exe': { key: 'exe' },
    '--allow-unverified': { key: 'allowUnverified', bool: true },
    '--no-route': { key: 'noRoute', bool: true },
    '--keep-session': { key: 'keepSession', bool: true },
    '--help': { key: 'help', bool: true },
    '-h': { key: 'help', bool: true }
  };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    if (!arg.startsWith('-')) { positional.push(arg); continue; }
    let inlineVal;
    const eq = arg.indexOf('=');
    if (eq > 0) { inlineVal = arg.slice(eq + 1); arg = arg.slice(0, eq); }
    const s = spec[arg];
    if (!s) throw new Error('未知参数: ' + arg);
    if (s.bool) {
      flags[s.key] = true;
    } else {
      const val = inlineVal !== undefined ? inlineVal : argv[++i];
      if (val === undefined || (val.startsWith('--') && inlineVal === undefined)) {
        throw new Error('参数缺少取值: ' + arg);
      }
      if (s.multi) (flags[s.key] ||= []).push(val);
      else flags[s.key] = val;
    }
  }
  return { positional, flags };
}

function splitDirs(list) {
  const out = [];
  for (const item of list || []) {
    for (const part of String(item).split(';')) {
      const t = part.trim();
      if (t) out.push(path.resolve(t));
    }
  }
  return out;
}

function readPlan(planArg) {
  if (planArg === undefined) throw new Error('请提供 --plan <连线表 JSON 文件路径或内联 JSON>');
  if (typeof planArg === 'object' && planArg !== null) return JSON.parse(JSON.stringify(planArg));
  const t = String(planArg).trim();
  if (!t) throw new Error('--plan 不能为空');
  if (t.startsWith('{')) return JSON.parse(t);
  const full = path.resolve(t);
  if (!fs.existsSync(full)) throw new Error('plan 文件不存在: ' + full);
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

function applyAllowUnverified(plan, flags) {
  if (flags.allowUnverified) {
    plan.options = {
      ...(plan.options || {}),
      allowUnverifiedPinout: true,
      allowProvisionalMechanics: true
    };
  }
  return plan;
}

function safeFileName(id, index) {
  const base = String(id || 'virtual-' + index).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100) || ('virtual-' + index);
  return base + '-' + index + '.json';
}

async function expandBlocks(plan, flags) {
  const blockDirs = splitDirs(flags.blockPacksDirs);
  const extraDirs = [...splitDirs(flags.packsDirs)];
  const hasBlocks = Array.isArray(plan.blocks) && plan.blocks.length > 0;
  if (!hasBlocks) return { expandedPlan: plan, extraDirs, blockSummary: null, virtualPacksDir: null, blockWarnings: [] };

  if (!hasLibModule('blocks.mjs')) {
    throw new Error('plan 包含 blocks 数组，但功能区块模块 lib/blocks.mjs 尚未就位，无法展开区块');
  }
  const { loadBlockPacks, materializeBlockPlan } = await import('./lib/blocks.mjs');
  const blockPacks = loadBlockPacks(blockDirs);
  const mp = materializeBlockPlan(plan, blockPacks.byId);
  if (!mp || mp.ok === false) {
    return {
      failed: {
        ok: false,
        stage: 'block-expand',
        errors: (mp && mp.errors) || ['区块展开失败'],
        warnings: (mp && mp.warnings) || [],
        blockSummary: (mp && mp.blockSummary) || null
      }
    };
  }

  const virtualPacksDir = path.join(PKG_ROOT, 'work', 'cli-virtual-packs', `${process.pid}-${Date.now()}`);
  const virtualPacks = Array.isArray(mp.virtualPacks) ? mp.virtualPacks : [];
  if (virtualPacks.length) {
    fs.mkdirSync(virtualPacksDir, { recursive: true });
    virtualPacks.forEach((p, i) => {
      fs.writeFileSync(path.join(virtualPacksDir, safeFileName(p && p.id, i)), JSON.stringify(p, null, 2), 'utf8');
    });
    extraDirs.push(virtualPacksDir);
  }
  const expandedPlan = mp.plan || plan;
  applyAllowUnverified(expandedPlan, flags);
  return {
    expandedPlan,
    extraDirs,
    blockSummary: mp.blockSummary ?? null,
    virtualPacksDir,
    blockWarnings: mp.warnings || []
  };
}

async function runPacks(flags) {
  const { packsCatalog } = await import('./lib/build.mjs');
  const dirs = splitDirs(flags.packsDirs);
  const slotPacks = packsCatalog(dirs);
  let blockPacks;
  if (hasLibModule('blocks.mjs')) {
    const { loadBlockPacks } = await import('./lib/blocks.mjs');
    const bp = loadBlockPacks(splitDirs(flags.blockPacksDirs));
    const list = bp.list || [];
    blockPacks = {
      count: list.length,
      invalidFiles: bp.invalidFiles || [],
      packs: list.map((p) => ({
        id: p.id,
        name: p.name,
        verifiedLevel: p.verifiedLevel ?? p._verified ?? null,
        ports: Array.isArray(p.ports) ? p.ports.map((pt) => (typeof pt === 'string' ? pt : pt && pt.name)).filter(Boolean) : [],
        partsCount: Array.isArray(p.parts) ? p.parts.length : (p.parts && typeof p.parts === 'object' ? Object.keys(p.parts).length : 0)
      }))
    };
  } else {
    blockPacks = { count: 0, notReady: true };
  }
  return { code: 0, result: { ok: true, slotPacks, blockPacks } };
}

async function runValidate(flags) {
  const plan = applyAllowUnverified(readPlan(flags.plan), flags);
  const ex = await expandBlocks(plan, flags);
  if (ex.failed) return { code: 1, result: ex.failed };
  const { loadPacks } = await import('./lib/packs.mjs');
  const { validateWiringTable } = await import('./lib/wiring.mjs');
  const { byId } = loadPacks(ex.extraDirs);
  const v = validateWiringTable(ex.expandedPlan, byId);
  const result = {
    ok: !!v.ok,
    stage: 'validate',
    errors: v.errors || [],
    warnings: [...ex.blockWarnings, ...(v.warnings || [])],
    issues: v.issues || [],
    summary: v.summary || {},
    blockSummary: ex.blockSummary
  };
  if (ex.virtualPacksDir) result.virtualPacksDir = ex.virtualPacksDir;
  return { code: v.ok ? 0 : 1, result };
}

async function runIr(flags) {
  const plan = applyAllowUnverified(readPlan(flags.plan), flags);
  const ex = await expandBlocks(plan, flags);
  if (ex.failed) return { code: 1, result: ex.failed };
  const { loadPacks } = await import('./lib/packs.mjs');
  const packMap = loadPacks(ex.extraDirs);
  if (hasLibModule('ir.mjs')) {
    const { buildIR } = await import('./lib/ir.mjs');
    const ir = buildIR(ex.expandedPlan, packMap);
    return { code: ir && ir.ok === false ? 1 : 0, result: ir };
  }
  const { validateWiringTable } = await import('./lib/wiring.mjs');
  const v = validateWiringTable(ex.expandedPlan, packMap.byId);
  const result = {
    ok: !!v.ok,
    stage: 'ir',
    irVersion: '0.0-fallback',
    plan: ex.expandedPlan,
    warnings: [...ex.blockWarnings, 'IR 模块 lib/ir.mjs 尚未就位，回退输出展开后的原始连线表 plan', ...(v.warnings || [])],
    errors: v.errors || [],
    blockSummary: ex.blockSummary
  };
  if (ex.virtualPacksDir) result.virtualPacksDir = ex.virtualPacksDir;
  return { code: v.ok ? 0 : 1, result };
}

async function runBuild(flags) {
  const plan = applyAllowUnverified(readPlan(flags.plan), flags);
  const ex = await expandBlocks(plan, flags);
  if (ex.failed) return { code: 1, result: ex.failed };
  ex.expandedPlan.options = {
    headless: true,
    isolatedSession: true,
    ...(ex.expandedPlan.options || {})
  };
  const { buildCarrierPcb } = await import('./lib/build.mjs');
  const { EdaBridge } = await import('./lib/bridge.mjs');
  const b = await buildCarrierPcb({
    plan: ex.expandedPlan,
    packsDirs: ex.extraDirs,
    screenshotPath: flags.out ? path.resolve(flags.out) : undefined,
    autoRoute: !flags.noRoute,
    keepSessionOpen: !!flags.keepSession
  }, new EdaBridge(flags.exe ? { exePath: flags.exe } : undefined));
  const result = { ...b };
  if (ex.blockSummary !== null) result.blockSummary = ex.blockSummary;
  if (ex.virtualPacksDir) result.virtualPacksDir = ex.virtualPacksDir;
  return { code: result.ok === true ? 0 : 1, result };
}

async function main() {
  const { positional, flags } = parseArgv(process.argv.slice(2));
  const cmd = positional[0] || (flags.help ? 'help' : null);
  if (!cmd || cmd === 'help' || cmd === '--help') {
    return { code: 0, result: { ok: true, usage: USAGE } };
  }
  switch (cmd) {
    case 'packs': return await runPacks(flags);
    case 'validate': return await runValidate(flags);
    case 'ir': return await runIr(flags);
    case 'build': return await runBuild(flags);
    default:
      throw new Error('未知子命令: ' + cmd + '（可用子命令：help, packs, validate, ir, build）');
  }
}

main()
  .then(({ code, result }) => {
    process.stdout.write(JSON.stringify(result) + '\n', () => process.exit(code));
  })
  .catch((err) => {
    const msg = err && err.message ? err.message : String(err);
    try { process.stderr.write('[cli error] ' + msg + '\n'); } catch {}
    process.stdout.write(JSON.stringify({ ok: false, error: msg }) + '\n', () => process.exit(1));
  });
