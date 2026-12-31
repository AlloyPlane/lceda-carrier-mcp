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
    },
    'derive-block': {
      desc: '从现有电路区块包派生一份新区块包草稿脚手架（改电压/电流/接口时用；草稿默认写到 block-packs/_draft/ 不会被自动加载，须核实 LCSC 与脚序后移到自定义目录再 --block-packs-dir 加载）',
      options: [
        '--from <源区块包id>（必填）', '--id <新区块id>（必填，不能与内置 id 重名）', '--name <名称>（可选）',
        '--silk <丝印标题>（可选）', '--out <输出目录>（可选，默认 block-packs/_draft/）', '--block-packs-dir <目录>（查源包时可加）'
      ],
      example: 'node cli.mjs derive-block --from lm2596-5v-buck-charger --id lm2596-12v-buck --name "LM2596 12V降压"'
    },
    'search-docs': { // @接口
      desc: '本地轻量 RAG 检索项目文档（BM25 + 中文分词，纯离线不调模型）：只返回最相关的几小段片段与行号区间，默认只搜现行有效文档，避免一搜几万字',
      options: [
        '<查询词...> 或 --query <查询词>（必填其一）',
        '--limit <条数，默认4，最大20>', '--max-bytes <返回JSON字节硬顶，默认6000>',
        '--snippet-chars <单条片段字数上限，默认700>', '--all（连同历史调研与已归档草案一起搜）',
        '--root <文档根目录>（默认自动探测仓库根，找不到则搜包内文档）', '--rebuild（强制重建索引缓存）'
      ],
      example: 'node cli.mjs search-docs "自动布线 failedNets 验收" --limit 3'
    },
    'index-docs': { // @接口
      desc: '预先构建/刷新文档检索索引缓存（写入 work/docs-index.json，已被 gitignore 忽略）',
      options: ['--root <文档根目录>', '--rebuild（强制重建）'],
      example: 'node cli.mjs index-docs'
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
    '--from': { key: 'from' },
    '--id': { key: 'id' },
    '--name': { key: 'name' },
    '--silk': { key: 'silk' },
    '--allow-unverified': { key: 'allowUnverified', bool: true },
    '--no-route': { key: 'noRoute', bool: true },
    '--keep-session': { key: 'keepSession', bool: true },
    '--query': { key: 'query' },
    '--root': { key: 'rootDir' },
    '--limit': { key: 'limit' },
    '--max-bytes': { key: 'maxBytes' },
    '--snippet-chars': { key: 'snippetChars' },
    '--all': { key: 'all', bool: true },
    '--rebuild': { key: 'rebuild', bool: true },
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
    layoutChecks: v.layoutChecks || [],
    electricalChecks: v.electricalChecks || [], // @接口 电气核算提醒（电压匹配/电流预算/输入窗口/线性稳压发热），只提醒不阻断 ok
    wiringChecks: v.wiringChecks || [], // @接口 连线意图核对（电源/地漏接、nc 矛盾、TX 对 TX、SDA/SCL 同网、逻辑超压），blocking=true 的已阻断 ok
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

const DERIVE_BLOCK_ID_RE = /^[a-z0-9][a-z0-9-]*$/; // @内部 新区块 id 只允许小写字母、数字和连字符（与内置 id 风格一致）
const DEFAULT_DERIVE_OUT_DIR = path.join(PKG_ROOT, 'block-packs', '_draft'); // @内部 草稿默认目录：loadBlockPacks 只扫顶层，_draft 子目录永远不会被自动加载
const DERIVE_CHECKLIST = [ // @接口 派生草稿核对清单（写进新区块包 deriveChecklist，白话提醒按步骤核实）
  '① 按源区块包 designGuide.adaptScenarios 的思路和数据手册改芯片型号/反馈电阻/电容耐压，不要硬改固定电压芯片的输出。',
  '② 每个改动的零件都重新在立创商城核实真实 LCSC 编号（立创商城元器件编号），查不到就保留 TODO_FILL_REAL_LCSC 占位，绝不编造。',
  '③ 按数据手册核对每个新零件的封装脚序与 pinCount，并逐脚核对 internalNets 里的脚号。',
  '④ 改 name/silkTitle/description，用一句白话说明这次派生相对源区块改了什么。',
  '⑤ 按新方案更新 ports 的 voltage/maxCurrentA/voltageRangeV（建议输入电压窗口）和 thermalModel（linear 填 maxDissipationW 或 switching 填 efficiency）。',
  '⑥ 改好后把文件移出自定义目录（不要留在 _draft），用 --block-packs-dir 或 MCP 的 blockPacksDirs 加载后跑 validate 看 electricalChecks。',
  '⑦ 保持 verifiedLevel:"L0-reference" 未实测标注并保留 unverifiedNote，打板实测后再升等级并补 testEvidence。'
]; // @接口

function runDeriveBlock(flags) {
  if (!flags.from) throw new Error('请提供 --from <源区块包id>');
  if (!flags.id) throw new Error('请提供 --id <新区块id>');
  if (typeof flags.id !== 'string' || !DERIVE_BLOCK_ID_RE.test(flags.id)) {
    return { code: 1, result: { ok: false, cmd: 'derive-block', error: '新区块 id "' + flags.id + '" 格式不合法：只能用小写字母、数字和连字符，且以字母或数字开头（如 lm2596-12v-buck）' } };
  }
  if (flags.from === flags.id) {
    return { code: 1, result: { ok: false, cmd: 'derive-block', error: '--id 不能与 --from 相同（' + flags.id + '），请给派生区块起一个新 id' } };
  }
  if (!hasLibModule('blocks.mjs')) {
    return { code: 1, result: { ok: false, cmd: 'derive-block', error: '功能区块模块 lib/blocks.mjs 尚未就位，无法派生区块包' } };
  }
  return loadBlockPacksAsync(splitDirs(flags.blockPacksDirs)).then((blockPacks) => finishDeriveBlock(flags, blockPacks));
} // @接口 derive-block 子命令：复制源区块包为派生草稿（改 id/name/silk，标 L0 未核实，附核对清单，拒绝覆盖）

async function loadBlockPacksAsync(dirs) { // @内部
  const { loadBlockPacks } = await import('./lib/blocks.mjs');
  return loadBlockPacks(dirs);
} // @内部

function finishDeriveBlock(flags, blockPacks) { // @接口
  const src = blockPacks.byId.get(flags.from);
  if (!src) {
    const ids = [...blockPacks.byId.keys()].sort();
    return {
      code: 1,
      result: {
        ok: false,
        cmd: 'derive-block',
        error: '找不到源区块包 "' + flags.from + '"。可用区块包 id：' + (ids.length ? ids.join(', ') : '（一个都没有）'),
        availableIds: ids
      }
    };
  }
  if (blockPacks.byId.has(flags.id)) {
    return { code: 1, result: { ok: false, cmd: 'derive-block', error: '新区块 id "' + flags.id + '" 已存在（内置或已加载目录里有同名包），请换一个 --id' } };
  }

  const outDir = flags.out ? path.resolve(String(flags.out)) : DEFAULT_DERIVE_OUT_DIR;
  const outFile = path.join(outDir, flags.id + '.json');
  if (fs.existsSync(outFile)) {
    return {
      code: 1,
      result: { ok: false, cmd: 'derive-block', outFile, error: '目标文件已存在，拒绝覆盖：' + outFile + '。请换一个 --id，或手动删掉旧文件后再跑' }
    };
  }

  const stripInternal = (obj) => {
    const copy = JSON.parse(JSON.stringify(obj));
    for (const k of Object.keys(copy)) if (k.startsWith('__')) delete copy[k];
    return copy;
  };
  const draft = stripInternal(src);
  draft.id = flags.id;
  draft.name = flags.name ? String(flags.name) : String(src.name || src.id) + '（派生）';
  draft.silkTitle = flags.silk ? String(flags.silk) : flags.id;
  draft.verifiedLevel = 'L0-reference';
  draft.lcscVerified = false;
  draft.unverifiedNote = '派生草稿未核实';
  delete draft.testEvidence;
  draft.derivedFrom = src.id;
  draft.deriveChecklist = [...DERIVE_CHECKLIST];
  draft.description = '[派生草稿] 本区块由 "' + src.id + '" 派生而来，尚未核实。' + (draft.description ? ' 原说明：' + draft.description : '');

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(draft, null, 2), 'utf8');

  const cliRel = path.relative(process.cwd(), path.join(PKG_ROOT, 'cli.mjs')).replace(/\\/g, '/') || 'cli.mjs';
  const loadHint = 'node ' + cliRel + ' validate --plan <连线表> --block-packs-dir "' + outDir + '" --allow-unverified';
  return {
    code: 0,
    result: {
      ok: true,
      cmd: 'derive-block',
      sourceId: src.id,
      outFile,
      checklist: draft.deriveChecklist,
      nextSteps: [
        '打开 ' + outFile + '，按 checklist 逐条改器件型号/反馈电阻/电容耐压、ports 的 voltage/maxCurrentA/voltageRangeV 与 thermalModel。',
        '每个改动的零件去立创商城核实真实 LCSC 编号、按数据手册核对封装脚序与 pinCount，查不到的保留 TODO_FILL_REAL_LCSC 占位，绝不编造。',
        '改好后把文件移到一个自定义目录（不要留在 _draft，它不会被自动加载），再用 --block-packs-dir 或 MCP 的 blockPacksDirs 指向该目录加载，例如：' + loadHint,
        '跑 validate 时看 electricalChecks（电压匹配/电流预算/输入窗口/线性稳压发热）和 layoutChecks，有提醒先改接法或降额，不要硬接。',
        '保持 verifiedLevel:"L0-reference" 与 unverifiedNote，打板实测后再升等级并补 testEvidence。'
      ],
      note: '草稿写在 _draft 或指定目录时不会被自动扫描加载；文件已标记 derivedFrom/lcscVerified:false/verifiedLevel:L0-reference，核实前不可下单。'
    }
  };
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
    case 'derive-block': return await runDeriveBlock(flags);
    case 'search-docs': { // @入口
      const { searchDocs } = await import('./lib/docsRag.mjs');
      const query = [flags.query, ...positional.slice(1)].filter(Boolean).join(' ').trim();
      const out = searchDocs(query, {
        rootDir: flags.rootDir, limit: Number(flags.limit) || undefined,
        maxBytes: Number(flags.maxBytes) || undefined, snippetChars: Number(flags.snippetChars) || undefined,
        includeArchive: Boolean(flags.all), rebuild: Boolean(flags.rebuild)
      });
      return { code: out.ok === false ? 1 : 0, result: out };
    }
    case 'index-docs': { // @入口
      const { buildDocsIndex } = await import('./lib/docsRag.mjs');
      const out = buildDocsIndex({ rootDir: flags.rootDir, force: Boolean(flags.rebuild) });
      return { code: 0, result: out };
    }
    default:
      throw new Error('未知子命令: ' + cmd + '（可用子命令：help, packs, validate, ir, build, derive-block, search-docs, index-docs）');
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
