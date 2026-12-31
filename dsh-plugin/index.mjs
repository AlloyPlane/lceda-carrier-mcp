// dsh-lceda-carrier: DeepSeek Harness 原生插件（Cordis bundle）。
// 不经通用 MCP 桥，直接复用 carrier-mcp 的工具 handler 注册原生 ctx.tools，配套系统提示、Skill 与面板 UI。
// 绝不 import server.mjs（它有 stdio 副作用）；所有 HTTP 接口除用户显式点击的环境体检外均只读/离线。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TOOLS } from '../carrier-mcp/lib/tools.mjs';
import { PROMPTS, SERVER_INSTRUCTIONS } from '../carrier-mcp/lib/prompts.mjs';

export const name = 'lceda-carrier';
export const inject = ['tools', 'webServer'];

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url));
const PKG_JSON = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'package.json'), 'utf8'));
const PLUGIN_VERSION = PKG_JSON.version || '0.1.0';

export const TOOL_SPECS = [
  { mcp: 'check_environment', native: 'carrier_check_environment', serial: false, parallelSafe: false, blurb: '检查嘉立创 EDA 与无头会话桥环境。' },
  { mcp: 'list_slot_packs', native: 'carrier_list_slot_packs', serial: false, parallelSafe: true, blurb: '列出插排卡槽模块包（货架引脚/核实状态/机械尺寸）。' },
  { mcp: 'list_block_packs', native: 'carrier_list_block_packs', serial: false, parallelSafe: true, blurb: '列出电路区块包（设计原理/功率底线/可裁剪白名单/对外端口）。' },
  { mcp: 'validate_wiring_table', native: 'carrier_validate_wiring_table', serial: false, parallelSafe: true, blurb: '纯离线校验连线表并做电气核算与端口净空/布局提醒（不动 EDA）。' },
  { mcp: 'build_carrier_pcb', native: 'carrier_build_pcb', serial: true, parallelSafe: false, blurb: '按连线表在独立隐藏会话生成嘉立创原理图+PCB+自动布线并逐焊盘核对（耗时数分钟，无 60s 超时墙）。' },
  { mcp: 'auto_route_pcb', native: 'carrier_auto_route_pcb', serial: true, parallelSafe: false, blurb: '对已打开的 PCB 执行自动布线并可做布线后核对。' },
  { mcp: 'run_eda_js', native: 'carrier_run_eda_js', serial: true, parallelSafe: false, blurb: '在嘉立创 EDA 会话中执行一段 JS API 脚本（通用扩展口，谨慎使用）。' }
];

const ALLOWED_KEYS = new Set([
  'type', 'oneOf', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const',
  'description', 'title', 'default', 'examples'
]);

export function sanitizeDshSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return { type: 'string' };
  const out = {};
  for (const k of Object.keys(schema)) {
    if (!ALLOWED_KEYS.has(k)) continue;
    if (k === 'properties' || k === 'type' || k === 'oneOf' || k === 'required' || k === 'items') continue;
    out[k] = schema[k];
  }

  let node;
  if (Array.isArray(schema.type)) {
    const branches = schema.type.map((t) => ({ type: t }));
    node = { oneOf: branches.length >= 2 ? branches : branches[0] || { type: 'string' } };
    if (node.oneOf.length < 2) node = node.oneOf[0];
  } else if (Array.isArray(schema.anyOf) || Array.isArray(schema.oneOf)) {
    const raw = schema.oneOf || schema.anyOf;
    const branches = raw.map((s) => sanitizeDshSchema(s));
    if (branches.length >= 2) node = { oneOf: branches };
    else node = branches[0] || { type: 'string' };
  } else {
    node = { ...out, type: typeof schema.type === 'string' ? schema.type : 'string' };
  }

  if (node.oneOf) {
    for (const k of ['description', 'title']) if (typeof schema[k] === 'string') node[k] = schema[k];
    return node;
  }

  if (node.type === 'object') {
    const propsIn = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
    const properties = {};
    for (const [k, v] of Object.entries(propsIn)) properties[k] = sanitizeDshSchema(v);
    if (Object.keys(properties).length) node.properties = properties;
    if (Array.isArray(schema.required)) {
      const req = schema.required.filter((r) => Object.hasOwn(properties, r));
      if (req.length) node.required = req;
    }
    if (typeof schema.additionalProperties === 'boolean') node.additionalProperties = schema.additionalProperties;
    else delete node.additionalProperties;
  } else if (node.type === 'array') {
    if (schema.items && typeof schema.items === 'object') {
      const items = sanitizeDshSchema(schema.items);
      if (items.type || items.oneOf) node.items = items;
    }
    if (Array.isArray(schema.enum)) node.enum = schema.enum;
  }
  return node;
}

export function createSerialQueue() {
  let tail = Promise.resolve();
  return (task) => {
    const run = tail.then(() => task(), () => task());
    tail = run.then(() => undefined, () => undefined);
    return run;
  };
}

function toLosslessObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return JSON.parse(JSON.stringify(value));
  return { value: value === undefined ? null : value };
}

function renderToolText(value, maxChars) {
  let text = JSON.stringify(value);
  if (text.length <= maxChars) return text;
  const keep = text.slice(0, maxChars);
  return keep + `\n…[原生输出共 ${text.length} 字符，超过插件 maxRenderChars=${maxChars} 已截断前段；可精简入参或在侧边栏「载板工坊」面板离线浏览全量货架/校验详情。]`;
}

export function mapNativeToolNames(text) {
  let s = String(text);
  for (const spec of TOOL_SPECS) {
    s = s.split(spec.mcp).join(spec.native);
  }
  s = s.replace(/lceda-carrier-mcp/g, '嘉立创载板原生插件（dsh-lceda-carrier）');
  return s;
}

function stripFrontmatter(md) {
  const s = String(md || '');
  const m = s.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, content: s };
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx > 0) data[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return { data, content: s.slice(m[0].length).trimStart() };
}

function buildSystemSection({ repoRoot, skillDir, maxCharsNote }) {
  return [
    '# 嘉立创载板/集成板拼板（dsh 原生插件 dsh-lceda-carrier 已挂载）',
    '本环境已原生挂载 7 个 `carrier_*` 工具（无 60s MCP 超时墙、货架全量 JSON 不被 10KB 截断）与 Skill `lceda-carrier`（完整拼板手册，写复杂连线表前建议先加载它）。可用用户斜杠流程：`/carrier-board-workflow`（插排板）、`/block-board-workflow`（电路区块集成板）、`/repair-wiring-errors`（按结构化 issues 修连线表）。',
    '工具名对照：' + TOOL_SPECS.map((s) => `${s.native}（= ${s.mcp}）`).join('、') + '。下文与 Skill 中提到的原名工具均改用对应 `carrier_*` 名调用。',
    '安全红线（最高优先级）：① B+/B-/M+/M- 大电流线永不进卡槽；同一物理脚不能进两个不同网络；多路 5V 正极板内绝不互并只共 GND。② 针序未核实或参考图未实测（L0/L1）被拦截时，必须先向用户说明风险，得到同意后才在 plan 内设 allowUnverifiedPinout:true（板上自动印待核丝印），绝不擅自绕过。③ 建板用 carrier_build_pcb 默认独立隐藏会话，不改动用户当前打开的 EDA 窗口；修改已有工程前必须先征得用户同意。④ PCA9685 独立供舵机电时必须提醒用户拔除 VCC↔V+ 跳帽。',
    '验收诚实：只有 stage==="done"、ok===true、netVerification.ok===true、autoRouting.success===true 且 failedNets 为空（autoRouteCheck.ok===true），且 verifyPcb 未关闭时 verification.ok===true 才算自动出板成功。verification.ok=false 时读 verification.issues 处理；POWER_RAIL_SHORT 或 COPPER_SHORT 属短路红线必须立即整改。自动出板通过不等于实物实测通过，下单前必须提醒核对丝印照片、跑 DRC、确认电压。',
    '标准流程：1) carrier_check_environment 体检；2) carrier_list_slot_packs / carrier_list_block_packs 挑现成的包（绝不编造型号、LCSC 或脚序）；3) 写连线表（slots 放卡槽、blocks 放电路区块 {id,pack}，nets 对象简写）调 carrier_validate_wiring_table；4) 若 ok=false，按 issues 的 path/code/options/hint 只改出错字段重试（相同错误连续 2 次或满 3 轮即停，向用户求助，别整份重写、别原参盲重）；先处理 warnings/layoutChecks（端口朝板外、插拔净空走廊、去耦贴脚、怕热件离热源）和 electricalChecks（电压/电流/输入窗口/LDO 发热）；5) 用户同意后调 carrier_build_pcb 出板。',
    '复用与电路底线：插排整块复用；电路区块先读 designGuide（原理、partsWhy、nonNegotiable、adaptScenarios）再复用，omitGroups 只能从 removableGroups 白名单选，partShiftMm 单轴≤20mm 不改电气连线。绝不删续流二极管/输入电容等功率主件、不把固定电压稳压芯片硬改电压；超能力需求用派生草稿脚手架流程（标 verifiedLevel:"L0-reference"）并核实真实 LCSC 与脚序。',
    `完整手册文件（可用读文件工具按需查阅）：${path.join(repoRoot, 'carrier-mcp', 'DESIGN-RULES.md')}、${path.join(repoRoot, 'carrier-mcp', 'COMPONENT-GUIDE.md')}、${path.join(repoRoot, 'carrier-mcp', 'ROUTING-GUIDE.md')}；Skill 目录 ${skillDir}。`,
    `提示：插件已做 EDA 重任务串行队列与详细输出保护（单条工具结果最多渲染约 ${maxCharsNote} 字符）。`
  ].join('\n');
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > limit) {
        reject(new Error('请求体过大（上限 2MB）'));
        try { req.destroy(); } catch {}
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function apply(ctx, config = {}) {
  const repoRoot = path.resolve(config.repoRoot || process.env.LCEDA_CARRIER_REPO || path.join(PLUGIN_DIR, '..'));
  const mcpDir = path.join(repoRoot, 'carrier-mcp');
  const skillDir = path.resolve(config.skillDir || path.join(repoRoot, 'skills', 'lceda-carrier'));
  const skillFile = path.join(skillDir, 'SKILL.md');
  const maxRenderChars = Number.isFinite(Number(config.maxRenderChars)) && Number(config.maxRenderChars) >= 4000
    ? Number(config.maxRenderChars)
    : 48000;
  const serializeEdaTools = config.serializeEdaTools !== false;
  const disposers = [];
  const enqueueEda = createSerialQueue();
  const toolMap = new Map(TOOLS.map((t) => [t.name, t]));

  for (const spec of TOOL_SPECS) {
    const tool = toolMap.get(spec.mcp);
    if (!tool) throw new Error('carrier-mcp 缺少工具 ' + spec.mcp);
    const runHandler = async (args) => toLosslessObject(await tool.handler(args || {}));
    const definition = {
      name: spec.native,
      description: `[嘉立创载板/集成板] ${spec.blurb} ${tool.description || ''}（原生工具，等价原 MCP 工具 ${spec.mcp}；无需再加 mcp__ 前缀）`,
      parameters: sanitizeDshSchema(tool.inputSchema),
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: renderToolText(value, maxRenderChars) }]
      },
      async execute(args) {
        return spec.serial && serializeEdaTools ? enqueueEda(() => runHandler(args)) : runHandler(args);
      }
    };
    if (spec.parallelSafe) definition.isConcurrencySafe = () => true;
    disposers.push(ctx.tools.register(definition));
  }

  const getSvc = (n) => (typeof ctx.get === 'function' ? ctx.get(n) : ctx[n]);

  const sp = getSvc('systemPrompt');
  if (sp && typeof sp.section === 'function') {
    disposers.push(sp.section({
      name: 'lceda-carrier:rules',
      order: 450,
      interpolate: false,
      text: () => buildSystemSection({ repoRoot, skillDir, maxCharsNote: maxRenderChars })
    }));
  }

  const skills = getSvc('skills');
  if (skills && typeof skills.registerProvider === 'function') {
    const providerName = 'lceda-carrier';
    const skillEntries = [
      { name: 'lceda-carrier', kind: 'file' },
      ...PROMPTS.map((p) => ({ name: p.name, kind: 'prompt', prompt: p }))
    ];
    const readSkill = () => {
      const raw = fs.readFileSync(skillFile, 'utf8');
      const { data, content } = stripFrontmatter(raw);
      return { description: data.description || '嘉立创 EDA 载板/电路区块集成板标准拼板流程、安全红线与元器件/布局/布线铁律', content };
    };
    disposers.push(skills.registerProvider((control) => {
      let timer = null;
      let watcher = null;
      const scheduleInvalidate = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          try { if (!control.signal.aborted) control.invalidate(); } catch {}
        }, 150);
      };
      try {
        watcher = fs.watch(skillDir, (eventType, filename) => {
          if (!filename || String(filename) === 'SKILL.md') scheduleInvalidate();
        });
        control.signal.addEventListener('abort', () => {
          clearTimeout(timer);
          try { watcher && watcher.close(); } catch {}
        }, { once: true });
      } catch {}

      return {
        name: providerName,
        async list(options) {
          if (options && options.signal && options.signal.aborted) return [];
          const candidates = [];
          for (const entry of skillEntries) {
            let description;
            try {
              description = entry.kind === 'file' ? readSkill().description : entry.prompt.description;
            } catch {
              continue;
            }
            candidates.push({
              name: entry.name,
              description,
              invocation: { modelInvocable: true, userInvocable: true },
              source: 'plugin',
              rank: 400,
              provider: providerName,
              path: entry.kind === 'file' ? skillFile : `dsh-lceda-carrier://prompts/${entry.name}.md`,
              resourceBase: entry.kind === 'file' ? skillDir : mcpDir
            });
          }
          return candidates;
        },
        async get(candidate) {
          const entry = skillEntries.find((e) => e.name === (candidate && candidate.name));
          if (!entry) return undefined;
          let description;
          let content;
          if (entry.kind === 'file') {
            const s = readSkill();
            description = s.description;
            content = s.content;
          } else {
            description = entry.prompt.description;
            content = [
              '> 本流程由 dsh 原生插件提供。用户在斜杠命令后附带的文字即为本流程的「我的需求/输入」；若用户未给出必要输入，先简短追问再执行。',
              '> 全程使用原生 `carrier_*` 工具（不带 mcp__ 前缀）。',
              '',
              mapNativeToolNames(entry.prompt.build({ requirement: '（见用户本轮消息中斜杠命令后附带的文字；若未填写请先向用户确认）' }))
            ].join('\n');
          }
          return {
            name: entry.name,
            description,
            invocation: { modelInvocable: true, userInvocable: true },
            source: 'plugin',
            provider: providerName,
            content,
            path: entry.kind === 'file' ? skillFile : `dsh-lceda-carrier://prompts/${entry.name}.md`,
            resourceBase: entry.kind === 'file' ? skillDir : mcpDir
          };
        }
      };
    }));
  }

  const ws = getSvc('webServer');
  if (ws && typeof ws.register === 'function') {
    const routes = [
      {
        path: '/lceda-carrier/status',
        method: 'GET',
        run: async () => ({
          ok: true,
          plugin: { name: PKG_JSON.name, version: PLUGIN_VERSION, repoRoot, mcpDir, skillDir, skillExists: fs.existsSync(skillFile) },
          tools: TOOL_SPECS.map((s) => ({ name: s.native, mcpName: s.mcp, blurb: s.blurb })),
          toolCount: TOOL_SPECS.length,
          prompts: PROMPTS.map((p) => ({ name: p.name, description: p.description })),
          skillSlashName: 'lceda-carrier',
          serverInstructionsChars: SERVER_INSTRUCTIONS.length,
          maxRenderChars
        })
      },
      {
        path: '/lceda-carrier/catalog',
        method: 'GET',
        run: async () => {
          const [slots, blocks] = await Promise.all([
            toolMap.get('list_slot_packs').handler({}),
            toolMap.get('list_block_packs').handler({})
          ]);
          return { ok: true, slots, blocks };
        }
      },
      {
        path: '/lceda-carrier/validate',
        method: 'POST',
        run: async (body) => {
          let plan = body.plan;
          if (!plan && typeof body.planText === 'string' && body.planText.trim()) {
            try { plan = JSON.parse(body.planText); } catch (e) { return { ok: false, parseError: true, error: '连线表 JSON 解析失败：' + e.message, errors: ['JSON 语法错误：' + e.message] }; }
          }
          if (!plan && body.planPath) plan = { planPath: body.planPath };
          const args = { plan };
          if (Array.isArray(body.packsDirs)) args.packsDirs = body.packsDirs;
          if (Array.isArray(body.blockPacksDirs)) args.blockPacksDirs = body.blockPacksDirs;
          const r = await toolMap.get('validate_wiring_table').handler(args);
          return {
            ok: Boolean(r.ok),
            errors: r.errors || [],
            issues: r.issues || [],
            warnings: r.warnings || [],
            layoutChecks: r.layoutChecks || [],
            electricalChecks: r.electricalChecks || [],
            summary: r.summary || null
          };
        }
      },
      {
        path: '/lceda-carrier/env-check',
        method: 'POST',
        run: async (body) => {
          // 只在用户显式点击面板「环境体检」按钮时调用；探测会话/可选启动桥接，可能耗时数十秒。
          return toLosslessObject(await toolMap.get('check_environment').handler(body || {}));
        }
      }
    ];

    for (const r of routes) {
      disposers.push(ws.register({
        kind: 'exact',
        path: r.path,
        handler: async (req, res) => {
          if (req.method !== r.method && !(r.method === 'GET' && req.method === 'HEAD')) {
            sendJson(res, 405, { ok: false, error: 'method not allowed: 请用 ' + r.method });
            return;
          }
          try {
            const body = r.method === 'POST' ? JSON.parse((await readBody(req)) || '{}') : {};
            const result = await r.run(body);
            sendJson(res, 200, result);
          } catch (e) {
            sendJson(res, 500, { ok: false, error: String((e && e.message) || e) });
          }
        }
      }));
    }
  }

  ctx.effect(() => () => {
    for (const dispose of disposers.splice(0).reverse()) {
      try { if (typeof dispose === 'function') dispose(); } catch {}
    }
  }, 'lceda-carrier: dispose native registrations');

  return undefined;
}

export { buildSystemSection, mapNativeToolNames as remapToolNames, stripFrontmatter, pathToFileURL };
