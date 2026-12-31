#!/usr/bin/env node
// 打包 Qoder 官方标准插件（.qoder-plugin/plugin.json + .mcp.json + skills/ + runtime/ 自包含运行时）。
// 纯 Node.js 零依赖生成真 ZIP，解压后 MCP 走 Qoder 内置 ${QODER_NODE_RUNTIME} 运行，对方电脑无需预装 Node。
// 用法：node carrier-mcp/scripts/build-qoder-plugin.mjs [--out 目录或xxx.zip] [--stage 目录]

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const SCRIPT_FILE = fileURLToPath(import.meta.url);
const PKG_ROOT = path.resolve(path.dirname(SCRIPT_FILE), '..');
const REPO_ROOT = path.dirname(PKG_ROOT);

const CRC_TABLE = (() => { // @内部
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) { // @内部
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const DOS_TIME = 0; // 固定时间戳保证同源码产物字节可复现
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // @内部

export function createZipBuffer(fileEntries) { // @接口
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of fileEntries) {
    const nameBuf = Buffer.from(String(entry.name).replace(/\\/g, '/'), 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const crc = crc32(raw);
    const comp = zlib.deflateRawSync(raw, { level: 9 });
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, comp);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(DOS_TIME, 12);
    cd.writeUInt16LE(DOS_DATE, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    cd.writeUInt32LE(offset, 42);
    centralParts.push(cd, nameBuf);
    offset += local.length + nameBuf.length + comp.length;
  }
  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(fileEntries.length, 8);
  eocd.writeUInt16LE(fileEntries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

export function listZipEntries(zipBuf) { // @接口
  const b = Buffer.isBuffer(zipBuf) ? zipBuf : fs.readFileSync(zipBuf);
  let eocdPos = -1;
  const minPos = Math.max(0, b.length - 65557);
  for (let i = b.length - 22; i >= minPos; i--) {
    if (b.readUInt32LE(i) === 0x06054b50) { eocdPos = i; break; }
  }
  if (eocdPos < 0) throw new Error('不是有效 ZIP（找不到 EOCD 目录结尾记录）');
  const count = b.readUInt16LE(eocdPos + 10);
  let pos = b.readUInt32LE(eocdPos + 16);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (b.readUInt32LE(pos) !== 0x02014b50) throw new Error('ZIP 中央目录损坏');
    const nameLen = b.readUInt16LE(pos + 28);
    const extraLen = b.readUInt16LE(pos + 30);
    const commentLen = b.readUInt16LE(pos + 32);
    out.push({
      name: b.toString('utf8', pos + 46, pos + 46 + nameLen),
      method: b.readUInt16LE(pos + 10),
      crc: b.readUInt32LE(pos + 16),
      compressedSize: b.readUInt32LE(pos + 20),
      size: b.readUInt32LE(pos + 24),
      localOffset: b.readUInt32LE(pos + 42)
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

export function readZipEntry(zipBuf, entry) { // @接口
  const b = Buffer.isBuffer(zipBuf) ? zipBuf : fs.readFileSync(zipBuf);
  const p = entry.localOffset;
  if (b.readUInt32LE(p) !== 0x04034b50) throw new Error('ZIP 本地文件头损坏: ' + entry.name);
  const nameLen = b.readUInt16LE(p + 26);
  const extraLen = b.readUInt16LE(p + 28);
  const start = p + 30 + nameLen + extraLen;
  const comp = b.subarray(start, start + entry.compressedSize);
  const raw = entry.method === 0 ? Buffer.from(comp) : zlib.inflateRawSync(comp);
  if (crc32(raw) !== entry.crc) throw new Error('ZIP CRC 校验失败: ' + entry.name);
  return raw;
}

function copyFile(src, dst) { // @内部
  if (!fs.existsSync(src)) return false;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  return true;
}

function copyTopJsonFiles(srcDir, dstDir, extraNames = []) { // @内部
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const f of fs.readdirSync(srcDir).sort()) {
    const full = path.join(srcDir, f);
    if (!fs.statSync(full).isFile()) continue;
    if (f.endsWith('.json') || extraNames.includes(f)) fs.copyFileSync(full, path.join(dstDir, f));
  }
}

function copyDirMjs(srcDir, dstDir) { // @内部
  if (!fs.existsSync(srcDir)) return;
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, ent.name);
    const d = path.join(dstDir, ent.name);
    if (ent.isDirectory()) copyDirMjs(s, d);
    else if (ent.name.endsWith('.mjs')) copyFile(s, d);
  }
}

function walkFiles(dir, base = dir) { // @内部
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(full, base));
    else if (ent.isFile()) out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out.sort();
}

export function buildQoderPlugin(opts = {}) { // @接口
  const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
  const version = pkg.version || '1.0.0';
  const stageDir = path.resolve(opts.stageDir || path.join(PKG_ROOT, 'work', 'qoder-plugin-stage'));
  const outArg = opts.outZip ? path.resolve(opts.outZip) : path.join(PKG_ROOT, 'work', 'lceda-carrier-qoder-plugin.zip');
  const zipPath = outArg.toLowerCase().endsWith('.zip') ? outArg : path.join(outArg, 'lceda-carrier-qoder-plugin.zip');

  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(stageDir, '.qoder-plugin'), { recursive: true });

  const runtimeDir = path.join(stageDir, 'runtime');
  for (const f of ['server.mjs', 'cli.mjs', 'package.json', 'README.md', 'AGENT-PROMPT.md', 'DESIGN-RULES.md', 'COMPONENT-GUIDE.md', 'ROUTING-GUIDE.md', 'config.local.example.json']) {
    copyFile(path.join(PKG_ROOT, f), path.join(runtimeDir, f));
  }
  copyDirMjs(path.join(PKG_ROOT, 'lib'), path.join(runtimeDir, 'lib'));
  copyTopJsonFiles(path.join(PKG_ROOT, 'packs'), path.join(runtimeDir, 'packs'));
  copyTopJsonFiles(path.join(PKG_ROOT, 'block-packs'), path.join(runtimeDir, 'block-packs'), ['SCHEMA.md']);
  copyTopJsonFiles(path.join(PKG_ROOT, 'examples'), path.join(runtimeDir, 'examples'));

  if (!fs.existsSync(path.join(runtimeDir, 'server.mjs'))) throw new Error('缺少 runtime/server.mjs');
  if (!fs.existsSync(path.join(runtimeDir, 'COMPONENT-GUIDE.md'))) throw new Error('缺少 runtime/COMPONENT-GUIDE.md');
  if (!fs.existsSync(path.join(runtimeDir, 'ROUTING-GUIDE.md'))) throw new Error('缺少 runtime/ROUTING-GUIDE.md');
  if (fs.existsSync(path.join(runtimeDir, 'config.local.json'))) throw new Error('禁止把本机 config.local.json 打进发布包');

  const manifest = {
    name: 'lceda-carrier',
    displayName: '嘉立创扩展板出板工具箱',
    version,
    description: '在嘉立创EDA专业版里拼画插排扩展板与电源区块板：7 个 MCP 工具、元器件常识与 PCB 布线手册资源、标准作业 Skill，自动布线并逐焊盘核对网络。', // @接口
    author: { name: 'AlloyPlane' },
    license: 'MIT',
    keywords: ['qoder-plugin', 'lceda', 'pcb', 'eda', 'electronics'],
    skills: './skills/',
    mcpServers: './.mcp.json'
  };
  fs.writeFileSync(path.join(stageDir, '.qoder-plugin', 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  const mcpConfig = {
    mcpServers: {
      'lceda-carrier': {
        command: '${QODER_NODE_RUNTIME}',
        args: ['${QODER_PLUGIN_ROOT}/runtime/server.mjs'],
        cwd: '${QODER_PLUGIN_ROOT}/runtime',
        timeout: 120000
      }
    }
  };
  fs.writeFileSync(path.join(stageDir, '.mcp.json'), JSON.stringify(mcpConfig, null, 2) + '\n', 'utf8');

  const skillDirSrc = path.join(REPO_ROOT, 'skills', 'lceda-carrier');
  if (!fs.existsSync(path.join(skillDirSrc, 'SKILL.md'))) throw new Error('缺少标准 Skill 源文件: ' + path.join(skillDirSrc, 'SKILL.md'));
  fs.cpSync(skillDirSrc, path.join(stageDir, 'skills', 'lceda-carrier'), { recursive: true }); // @处理 连同按需阅读的 references/ 一起打包
  copyFile(path.join(REPO_ROOT, 'LICENSE'), path.join(stageDir, 'LICENSE'));

  const pluginReadme = [
    '# 嘉立创扩展板出板工具箱（Qoder 插件）',
    '',
    '装上后你只需用大白话提需求（例如“帮我用 ESP32-S3 开发板和 MPU6050 陀螺仪画一块插排扩展板”或“给我画一块 12V 转 5V 带 USB 口的电源板”），AI 会自动调用嘉立创EDA专业版画原理图、摆 PCB、自动布线并核对网络。',
    '',
    '## 运行前提',
    '- **Windows 10 / 11** + **嘉立创EDA专业版**（`lceda-pro.exe`，本工具会自动搜索常见安装目录）。',
    '- **不用自己装 Node**：插件通过 `${QODER_NODE_RUNTIME}`（Qoder 内置 Node）启动 `runtime/server.mjs`。',
    '- 如果嘉立创EDA装在非标准目录：在 Qoder 的 MCP 设置里给 `lceda-carrier` 服务加上环境变量 `LCEDA_PRO_EXE`（值指向你的 `lceda-pro.exe` 完整路径），或用 `runtime/cli.mjs` 旁放 `config.local.json`（格式参考 `config.local.example.json`）。',
    '',
    '## 包含什么',
    '- **7 个 MCP 工具**：环境体检、查卡槽包、查电路区块包、校验连线表、建板出图、单独自动布线、EDA 内执行 JS 逃生口。',
    '- **3 个预置流程提示词** + **自动注入的接线/布局/电气铁律**（每次连接自动生效）。',
    '- **MCP resources 元器件手册**：整本 `lceda-carrier://guide/component-basics` 及 9 个分章（也可直接读 `runtime/COMPONENT-GUIDE.md`）。',
    '- **MCP resources PCB 布线手册**：整本 `lceda-carrier://guide/pcb-routing` 及 9 个分章（回流路径与电源分路、线宽过孔、2.54 排针粗线几何、直线车道图、M3 安装孔、嘉立创 EDA 接口坑、四重核对验收；也可直接读 `runtime/ROUTING-GUIDE.md`）。核心布线铁律已随连接自动注入 `instructions`。',
    '- **Skill `lceda-carrier`**（`skills/lceda-carrier/SKILL.md`）：标准拼板流程、派生改型指引、布线与电源完整性规则、四重核对验收、电源分路/模块跳帽/安装孔人工核对清单与下单前检查。',
    '',
    '## 安全提醒（重要）',
    '- 内置电路区块与未实测卡槽为 `L0-reference`（参考图未实测：按参考电路画好并核对过网络，但没打板通电测过），或针序未实测模块被拦截时，AI 必须先向你说明风险、经你同意后才放行，板上会印“参考图未实测/针序待核”丝印。',
    '- 自动布线通过不等于可直接下单：下单前必须人工核对极性与丝印、跑 DRC（设计规则检查）、按外壳补 M3 安装孔（本工具默认矩形板框不自动放安装孔）、核对电源主干线宽。',
    '- 卸载：在 Qoder 的扩展/插件页找到“嘉立创扩展板出板工具箱”卸载即可。',
    ''
  ].join('\n');
  fs.writeFileSync(path.join(stageDir, 'README.md'), pluginReadme, 'utf8');

  const relFiles = walkFiles(stageDir);
  const entries = relFiles.map((rel) => ({ name: rel, data: fs.readFileSync(path.join(stageDir, rel)) }));
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });
  fs.writeFileSync(zipPath, createZipBuffer(entries));

  return { ok: true, zipPath, sizeBytes: fs.statSync(zipPath).size, filesCount: entries.length, version, stageDir };
}

function parseArgs(argv) { // @内部
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') out.outZip = argv[++i];
    else if (a === '--stage') out.stageDir = argv[++i];
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(SCRIPT_FILE)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.log('用法: node build-qoder-plugin.mjs [--out 目录或xxx.zip] [--stage 目录]');
    } else {
      console.log(JSON.stringify(buildQoderPlugin(args), null, 2));
    }
  } catch (e) {
    console.error('BUILD QODER PLUGIN FAILED:', (e && e.stack) || String(e));
    process.exit(1);
  }
}
