#!/usr/bin/env node
// lceda-carrier-mcp: zero-dependency MCP stdio server (JSON-RPC 2.0).
// Supports both newline-delimited JSON and Content-Length framed messages.

import { TOOLS } from './lib/tools.mjs';

const PROTOCOL_VERSION_FALLBACK = '2024-11-05';
const toolMap = new Map(TOOLS.map((t) => [t.name, t]));

const SERVER_INSTRUCTIONS = [
  '你是嘉立创EDA电路板拼板助手，本工具箱（lceda-carrier-mcp）帮你把“连线表 JSON”自动变成嘉立创EDA工程（原理图+PCB+自动布线+逐焊盘网络核对）。',
  '你不从零画电路，而是做“搭积木”：先用现成的模块包把电路拼起来。',
  '两类积木货架：① 插排卡槽包（调 list_slot_packs 查，板上焊排母插座，外插现成模块）；② 电路区块包（调 list_block_packs 查，把稳压芯片+电容等成熟电路直接焊在主板上，外部只连端口 ports）。',
  '标准流程：1) check_environment 体检；2) list_slot_packs 和/或 list_block_packs 挑现成的包（不要编造型号或脚序）；3) 写连线表（slots 放卡槽、blocks 放区块实例 {id, pack}，nets 用对象简写 {"网络名":["实例.端口或信号",...]} 最省事）调 validate_wiring_table；4) 若 ok=false，按 issues 里的 path/code/options/hint 只改出错字段重试（最多3轮，别整份重写）；5) 调 build_carrier_pcb 出板（默认独立隐藏会话，绝不占用或改动用户当前打开的工程窗口）。',
  '安全红线：B+/B-/M+/M- 大电流线永不进卡槽（代码硬拦）；同一物理脚不能进两个不同网络；针序未核实或参考图未实测（L0/L1）被拦截时，必须先向用户说明风险，得到同意后再设 allowUnverifiedPinout:true（板上会自动印“针序待核”或“参考图未实测”丝印）。',
  '验收诚实：只有 stage==="done"、netVerification.ok===true（mismatches 为空）、autoRouting.success===true 才算自动出板成功；自动布线通过不等于实物打板实测通过，下单前必须提醒用户核对丝印照片、跑 DRC、确认电压。'
].join('\n');

const PROMPTS = [
  {
    name: 'carrier-board-workflow',
    description: '插排扩展板（焊排母插座、插现成模块）的标准拼板流程：查货架→写连线表→自纠校验→独立隐藏会话出板→核对汇报',
    arguments: [
      { name: 'requirement', description: '用户想要的板子需求或接线说明（哪些模块、谁连谁）', required: true }
    ],
    build: (args) => [
      '请用 lceda-carrier-mcp 帮我做一块插排扩展板（板上只焊插座/端子座，不画模块内部电路）。',
      '严格按以下步骤：',
      '1. 调 check_environment 确认环境 ok:true。',
      '2. 调 list_slot_packs 查现有卡槽包，把需求里的模块映射到现成 pack id，记下每个包的 pinoutVerified / mechanicsVerified 和 signals。若没有对应模块包，不要编造脚序，告诉我缺哪个模块包以及需要孔数/间距/实物丝印照片。',
      '3. 写连线表 JSON：projectName、slots:[{id, pack}]、nets 用对象简写（如 {"GND":["主控.GND"],"I2C_SDA":["主控.IO15"]}）。先调 validate_wiring_table。',
      '4. 校验失败时按 issues（path/code/options/hint）精准修改出错字段再验，最多3轮。遇到“针序未核实/孔数未核实”拦截：列出是哪几个模块未核实，问我是否同意先按未核实出板；只有我明确同意才加 allowUnverifiedPinout / allowProvisionalMechanics 为 true。',
      '5. 校验通过后调 build_carrier_pcb（保持默认 isolatedSession/headless，不动我当前打开的工程）。',
      '6. 检查返回：必须 stage==="done"、netVerification.ok===true、autoRouting.success===true。然后用中文白话向我汇报：工程路径 projectFile、截图路径 screenshotPath、位号对应表 designators、网络核对数、布线结果、所有 warnings，以及下单前必须人工核对的事项。',
      '',
      '我的需求：',
      args.requirement || '（未填写，请先问我要插哪些模块、怎么接线）'
    ].join('\n')
  },
  {
    name: 'block-board-workflow',
    description: '电路区块集成板（把芯片和外围元件直接焊在主板上，无插针模块）的拼板流程：优先复用区块包→只连对外端口→自纠校验→出板',
    arguments: [
      { name: 'requirement', description: '想要的功能和电源/信号需求', required: true }
    ],
    build: (args) => [
      '请用 lceda-carrier-mcp 帮我拼一块电路区块集成板（现成芯片和外围元件直接贴在主板上，焊插座的部分用卡槽包也可以混拼）。',
      '步骤：',
      '1. check_environment 体检。',
      '2. 调 list_block_packs 看有哪些现成电路区块包（看 parts、ports、verifiedLevel），同时如需插现成模块也调 list_slot_packs。优先复用现成区块，不要从零给芯片配电容电阻。',
      '3. 写连线表：blocks:[{ "id": "实例名", "pack": "区块包id" }]，slots 可空或放卡槽；nets 用对象简写，区块只连对外端口名（例如 "电源1.OUT_3V3"），区块内部接线和内部电容由引擎自动带上。不要试图引用区块内部未暴露的脚。',
      '4. 调 validate_wiring_table：若两个不同电源网络经区块内部短路报错、或端口名写错，按提示修正。若因区块为参考图未实测（L0/L1）被拦截，先向我说明“参考电路未打板实测”，经我同意后设 allowUnverifiedPinout:true 并在板上保留提醒丝印。',
      '5. 调 build_carrier_pcb 出板（独立隐藏会话），核对 netVerification.ok、autoRouting.success 和截图。',
      '6. 汇报工程路径、截图、端口连线清单、验证结果与未实测风险（不说成实物已验证）。',
      '',
      '我的需求：',
      args.requirement || '（未填写，请先问我需要什么功能模块和供电电压）'
    ].join('\n')
  },
  {
    name: 'repair-wiring-errors',
    description: '把 validate_wiring_table 返回的错误（errors + issues）转成最小改动的修正版连线表并重新校验（最多3轮）',
    arguments: [
      { name: 'planJson', description: '当前未通过校验的连线表 JSON 字符串', required: true },
      { name: 'errorsJson', description: 'validate_wiring_table 返回的 errors / issues 内容', required: true }
    ],
    build: (args) => [
      '请修复下面这份连线表 JSON，只改导致报错的部分，保留其余槽位、区块和网络不动，不要整份推倒重写。',
      '先阅读 issues 里的 path（出错位置）、code（错误码）、options（可选正确信号名）、hint（修改建议），逐项改对后调 validate_wiring_table 重新校验，直到 ok:true 或重试满 3 轮。',
      '铁律：不要为了让校验通过而把脚随便接到别的信号上（不确定的信号先查 list_slot_packs / list_block_packs，或停下来问我）；绝不把 B+/B-/M+/M- 加进网络；未经我同意不要擅自打开 allowUnverifiedPinout。',
      '',
      '当前连线表：',
      args.planJson || '{}',
      '',
      '校验报错：',
      args.errorsJson || ''
    ].join('\n')
  }
];
const promptMap = new Map(PROMPTS.map((p) => [p.name, p]));

function writeMessage(obj, framed) {
  const body = JSON.stringify(obj);
  if (framed) {
    const len = Buffer.byteLength(body, 'utf8');
    process.stdout.write('Content-Length: ' + len + '\r\n\r\n' + body);
  } else {
    process.stdout.write(body + '\n');
  }
}

function sendResult(id, result, framed) {
  writeMessage({ jsonrpc: '2.0', id, result }, framed);
}

function sendError(id, code, message, framed) {
  writeMessage({ jsonrpc: '2.0', id, error: { code, message } }, framed);
}

async function handleRequest(msg, framed) {
  if (!msg || typeof msg !== 'object') return;
  const method = msg.method;
  const id = msg.id;
  const isNotification = id === undefined || id === null;

  if (method === 'initialize') {
    sendResult(id, {
      protocolVersion: (msg.params && msg.params.protocolVersion) || PROTOCOL_VERSION_FALLBACK,
      capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
      serverInfo: { name: 'lceda-carrier-mcp', version: '1.1.0' },
      instructions: SERVER_INSTRUCTIONS
    }, framed);
    return;
  }
  if (method === 'ping') {
    if (!isNotification) sendResult(id, {}, framed);
    return;
  }
  if (typeof method === 'string' && method.startsWith('notifications/')) return;

  if (method === 'resources/list') {
    if (!isNotification) sendResult(id, { resources: [] }, framed);
    return;
  }
  if (method === 'prompts/list') {
    if (!isNotification) {
      sendResult(id, { prompts: PROMPTS.map((p) => ({ name: p.name, description: p.description, arguments: p.arguments })) }, framed);
    }
    return;
  }
  if (method === 'prompts/get') {
    if (isNotification) return;
    const p = msg.params && promptMap.get(msg.params.name);
    if (!p) { sendError(id, -32602, 'Unknown prompt: ' + (msg.params && msg.params.name), framed); return; }
    const args = (msg.params && msg.params.arguments) || {};
    sendResult(id, {
      description: p.description,
      messages: [{ role: 'user', content: { type: 'text', text: p.build(args) } }]
    }, framed);
    return;
  }

  if (method === 'tools/list') {
    sendResult(id, {
      tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))
    }, framed);
    return;
  }

  if (method === 'tools/call') {
    const name = msg.params && msg.params.name;
    const tool = toolMap.get(name);
    if (!tool) { sendError(id, -32602, 'Unknown tool: ' + name, framed); return; }
    const args = (msg.params && msg.params.arguments) || {};
    try {
      const out = await tool.handler(args);
      sendResult(id, {
        content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out, null, 2) }]
      }, framed);
    } catch (e) {
      sendResult(id, {
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: String(e && e.message || e) }, null, 2) }],
        isError: true
      }, framed);
    }
    return;
  }

  if (!isNotification) sendError(id, -32601, 'Method not found: ' + String(method), framed);
}

let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (true) {
    // strip leading blank lines
    let start = 0;
    while (start < buf.length && (buf[start] === 10 || buf[start] === 13)) start++;
    if (start > 0) buf = buf.subarray(start);
    if (buf.length === 0) return;

    if (buf.toString('utf8', 0, 15).toLowerCase().startsWith('content-length:')) {
      const he = buf.indexOf('\r\n\r\n');
      if (he < 0) return;
      const header = buf.toString('utf8', 0, he);
      const m = header.match(/content-length:\s*(\d+)/i);
      if (!m) { buf = buf.subarray(he + 4); continue; }
      const len = parseInt(m[1], 10);
      if (buf.length < he + 4 + len) return;
      const bodyStr = buf.toString('utf8', he + 4, he + 4 + len);
      buf = buf.subarray(he + 4 + len);
      try { handleRequest(JSON.parse(bodyStr), true); } catch (e) { process.stderr.write('[lceda-carrier-mcp] parse error: ' + e.message + '\n'); }
    } else {
      const nl = buf.indexOf(10);
      if (nl < 0) return;
      const line = buf.toString('utf8', 0, nl).replace(/\r$/, '');
      buf = buf.subarray(nl + 1);
      if (!line.trim()) continue;
      try { handleRequest(JSON.parse(line), false); } catch (e) { process.stderr.write('[lceda-carrier-mcp] bad line: ' + e.message + '\n'); }
    }
  }
});

process.stdin.on('end', () => { process.exit(0); });
process.stderr.write('[lceda-carrier-mcp] stdio server started, tools=' + TOOLS.length + ', prompts=' + PROMPTS.length + '\n');
