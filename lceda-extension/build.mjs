// 纯 Node 内置模块打包脚本：生成官方格式的 .eext（标准 ZIP，DEFLATE 压缩，根目录含 extension.json）
// 用法：node build.mjs
// 不使用外部依赖、不执行任何第三方脚本，也不调用 Windows tar。

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { syncPacks, ROOT_DIR } from './scripts/sync-packs.mjs';
import { PANEL_BRIDGE_CLIENT_SOURCE } from '../carrier-mcp/lib/panelBridgeClientSource.mjs';

const ROOT = ROOT_DIR;
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');
const IFRAME_DIR = path.join(ROOT, 'iframe');

// ---------- CRC32（标准多项式 0xEDB88320，256 项查找表） ----------
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32(buf) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xFF];
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

// ---------- 从零构造标准 ZIP（仅文件项，无目录占位项，UTF-8 文件名标志位 0x0800） ----------
export function buildZip(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1; // 固定日期，保证同样输入得到同样字节

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034B50, 0);   // local file header signature
    lh.writeUInt16LE(20, 4);           // version needed (2.0)
    lh.writeUInt16LE(0x0800, 6);       // general purpose bit 11: UTF-8 filename
    lh.writeUInt16LE(8, 8);            // compression method: 8 = DEFLATE
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);           // extra field length

    chunks.push(lh, nameBuf, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014B50, 0);   // central directory signature
    ch.writeUInt16LE(20, 4);           // version made by
    ch.writeUInt16LE(20, 6);           // version needed
    ch.writeUInt16LE(0x0800, 8);       // flags
    ch.writeUInt16LE(8, 10);           // method
    ch.writeUInt16LE(dosTime, 12);
    ch.writeUInt16LE(dosDate, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);           // extra len
    ch.writeUInt16LE(0, 32);           // comment len
    ch.writeUInt16LE(0, 34);           // disk number start
    ch.writeUInt16LE(0, 36);           // internal attrs
    ch.writeUInt32LE(0, 38);           // external attrs
    ch.writeUInt32LE(offset, 42);      // relative offset of local header
    central.push(Buffer.concat([ch, nameBuf]));

    offset += lh.length + nameBuf.length + comp.length;
  }

  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054B50, 0);
  eocd.writeUInt16LE(0, 4);            // number of this disk
  eocd.writeUInt16LE(0, 6);            // disk with start of central directory
  eocd.writeUInt16LE(files.length, 8); // entries on this disk
  eocd.writeUInt16LE(files.length, 10);// total entries
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);           // comment length

  return Buffer.concat([...chunks, cdBuf, eocd]);
}

// 反向解析 ZIP 并逐文件解压校验 CRC 与字节内容（不依赖第三方库的自检）
export function verifyZip(buf, expectedMap) {
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054B50) { eocdPos = i; break; }
  }
  if (eocdPos < 0) throw new Error('ZIP 自检失败：找不到 End of Central Directory 记录');
  const count = buf.readUInt16LE(eocdPos + 10);
  const cdSize = buf.readUInt32LE(eocdPos + 12);
  const cdOffset = buf.readUInt32LE(eocdPos + 16);
  if (cdOffset + cdSize !== eocdPos) throw new Error('ZIP 自检失败：中央目录偏移或大小不一致');
  if (eocdPos + 22 + buf.readUInt16LE(eocdPos + 20) !== buf.length) throw new Error('ZIP 自检失败：文件尾部多余字节');

  let ptr = cdOffset;
  const names = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(ptr) !== 0x02014B50) throw new Error('ZIP 自检失败：中央目录项签名错误 @' + ptr);
    const flags = buf.readUInt16LE(ptr + 8);
    const method = buf.readUInt16LE(ptr + 10);
    const crc = buf.readUInt32LE(ptr + 16);
    const compSize = buf.readUInt32LE(ptr + 20);
    const uncompSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOff = buf.readUInt32LE(ptr + 42);
    const name = buf.toString('utf8', ptr + 46, ptr + 46 + nameLen);
    if (name.includes('\\') || name.startsWith('/')) throw new Error('ZIP 路径不规范: ' + name);
    if (flags & 1) throw new Error('ZIP 出现加密项，不符合规范: ' + name);
    names.push(name);

    // 核对本地文件头
    if (buf.readUInt32LE(localOff) !== 0x04034B50) throw new Error('ZIP 自检失败：本地文件头签名错误 ' + name);
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const lName = buf.toString('utf8', localOff + 30, localOff + 30 + lNameLen);
    if (lName !== name) throw new Error('ZIP 自检失败：本地头与中央目录文件名不一致');
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const compData = buf.subarray(dataStart, dataStart + compSize);
    if (method !== 8) throw new Error('ZIP 压缩方法非 DEFLATE: ' + name);
    const raw = zlib.inflateRawSync(compData);
    if (raw.length !== uncompSize) throw new Error('ZIP 解压长度不符: ' + name);
    if (crc32(raw) !== crc) throw new Error('ZIP CRC32 校验失败: ' + name);
    if (expectedMap && expectedMap[name] && !raw.equals(expectedMap[name])) {
      throw new Error('ZIP 内容与源文件不一致: ' + name);
    }
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  if (ptr !== eocdPos) throw new Error('ZIP 中央目录结束位置与 EOCD 不一致');
  if (!names.includes('extension.json')) throw new Error('ZIP 根目录缺少 extension.json');
  return { count, names };
}

function inlineJsForHtml(code) {
  // 防止内联 JS 中出现 </script 提前闭合 script 标签，并避免 HTML 注释符 <!-- 干扰解析
  return code.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
}

function main() {
  const sync = syncPacks();
  console.log('[1/5] 已从 ' + sync.packsDir + ' 只读同步 ' + sync.count + ' 个模块包 -> src/packs-data.js');
  if (sync.skipped.length) console.warn('  跳过文件：', sync.skipped.join('; '));

  const manifestPath = path.join(ROOT, 'extension.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!/^[a-z0-9]{32}$/.test(manifest.uuid)) throw new Error('extension.json 的 uuid 不符合 32 位小写字母数字规范');
  if (!/^[a-z0-9-]{5,30}$/.test(manifest.name)) throw new Error('extension.json 的 name 不符合命名规范');

  // 生成入口 dist/index.js（纯脚本，非 ESM）
  const entryCode = fs.readFileSync(path.join(SRC, 'index.js'), 'utf8');
  if (/(^|\n)\s*(import\s+[\w*{]|export\s+(function|const|let|var|default|class))/.test(entryCode)) {
    throw new Error('src/index.js 不能包含 ES Module import/export 语法');
  }
  // 避免触发官方导入器的外部交互权限安全警告弹窗（仅使用 sys_IFrame / sys_Dialog）
  if (/(sys_ClientUrl|sys_FileSystem|sys_HeaderMenu|sys_RightClickMenu|sys_WebSocket|sys_Window)/.test(entryCode)) {
    throw new Error('src/index.js 含有会触发导入安全警告的接口关键字');
  }
  fs.mkdirSync(DIST, { recursive: true });
  fs.writeFileSync(path.join(DIST, 'index.js'), entryCode, 'utf8');

  // 生成自包含 iframe/index.html（内联 CSS、模块包数据、核心逻辑）
  const tpl = fs.readFileSync(path.join(SRC, 'iframe-template.html'), 'utf8');
  const packsCode = fs.readFileSync(path.join(SRC, 'packs-data.js'), 'utf8');
  const logicCode = fs.readFileSync(path.join(SRC, 'logic.js'), 'utf8');
  if (!tpl.includes('/*__CARRIER_PACKS_DATA__*/') || !tpl.includes('/*__CARRIER_LOGIC_JS__*/') || !tpl.includes('/*__PANEL_BRIDGE_CLIENT__*/')) {
    throw new Error('iframe 模板缺少内联占位符');
  }
  // 使用 split/join 而不是 String.replace，避免代码里出现 $& 等特殊替换符被误解
  let html = tpl.split('/*__CARRIER_PACKS_DATA__*/').join(inlineJsForHtml(packsCode));
  html = html.split('/*__CARRIER_LOGIC_JS__*/').join(inlineJsForHtml(logicCode));
  html = html.split('/*__PANEL_BRIDGE_CLIENT__*/').join(inlineJsForHtml(PANEL_BRIDGE_CLIENT_SOURCE));
  fs.mkdirSync(IFRAME_DIR, { recursive: true });
  fs.writeFileSync(path.join(IFRAME_DIR, 'index.html'), html, 'utf8');
  console.log('[2/5] 已生成 dist/index.js (' + Buffer.byteLength(entryCode) + ' B) 与自包含 iframe/index.html (' + Buffer.byteLength(html) + ' B)');

  const files = [
    { name: 'extension.json', data: Buffer.from(fs.readFileSync(manifestPath)) },
    { name: 'dist/index.js', data: Buffer.from(entryCode, 'utf8') },
    { name: 'iframe/index.html', data: Buffer.from(html, 'utf8') },
    { name: '.edaignore', data: Buffer.from(fs.readFileSync(path.join(SRC, 'edaignore.txt'), 'utf8')) }
  ];
  const readmePath = path.join(ROOT, 'README.md');
  if (fs.existsSync(readmePath)) {
    files.push({ name: 'README.md', data: Buffer.from(fs.readFileSync(readmePath)) });
  }

  const zipBuf = buildZip(files);
  const outName = manifest.name + '_v' + manifest.version + '.eext';
  const outFile = path.join(DIST, outName);
  fs.writeFileSync(outFile, zipBuf);
  console.log('[3/5] 已写出扩展包：' + outFile + '（' + zipBuf.length + ' 字节）');

  const expectedMap = {};
  for (const f of files) expectedMap[f.name] = f.data;
  const verify = verifyZip(zipBuf, expectedMap);
  console.log('[4/5] 自研 ZIP/CRC32/DEFLATE 反向解压自检通过：' + verify.names.join(', '));

  // 校验官方导入器使用的 .edaignore 不会误伤包内文件
  const edaignore = files.find((f) => f.name === '.edaignore').data.toString('utf8');
  for (const n of verify.names) {
    for (const line of edaignore.split(/\r?\n/)) {
      const rule = line.trim();
      if (!rule || rule.startsWith('#')) continue;
      if (rule.endsWith('/') && rule.startsWith('/') && n.startsWith(rule.slice(1))) {
        throw new Error('.edaignore 误伤包内文件 ' + n + '（规则 ' + rule + '）');
      }
      if (rule.startsWith('/') && rule.slice(1) === n) {
        throw new Error('.edaignore 误伤包内文件 ' + n);
      }
    }
  }
  console.log('[5/5] extension.json 位于 ZIP 根目录、.edaignore 过滤规则检查通过');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
