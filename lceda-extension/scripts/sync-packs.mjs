import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PACKS_DIR = 'D:/扩展板/carrier-mcp/packs';
export const ROOT_DIR = path.resolve(HERE, '..');

export function syncPacks(packsDir = process.env.CARRIER_PACKS_SRC || DEFAULT_PACKS_DIR) {
  if (!fs.existsSync(packsDir)) {
    throw new Error('找不到内置卡槽包目录（只读引用，不修改）：' + packsDir);
  }
  const files = fs.readdirSync(packsDir).filter((f) => f.endsWith('.json')).sort();
  const byId = {};
  const skipped = [];
  for (const f of files) {
    const full = path.join(packsDir, f);
    let p;
    try {
      p = JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch (e) {
      skipped.push(f + ': JSON 解析失败 ' + e.message);
      continue;
    }
    if (!p || typeof p.id !== 'string' || !Array.isArray(p.instances) || !p.instances.length) {
      skipped.push(f + ': 缺少有效 id 或 instances');
      continue;
    }
    byId[p.id] = p;
  }
  const ids = Object.keys(byId).sort();
  const content =
    '/* 本文件由 scripts/sync-packs.mjs 自动生成，请勿手工编辑。\n' +
    ' * 数据来源（只读）：' + packsDir.replace(/\\/g, '/') + '/*.json（共 ' + ids.length + ' 个模块包）\n' +
    ' */\n' +
    'var CARRIER_PACKS = ' + JSON.stringify(byId, null, 2) + ';\n\n' +
    'if (typeof module !== "undefined" && module.exports) { module.exports = CARRIER_PACKS; }\n';

  fs.mkdirSync(path.join(ROOT_DIR, 'src'), { recursive: true });
  const outFile = path.join(ROOT_DIR, 'src', 'packs-data.js');
  fs.writeFileSync(outFile, content, 'utf8');
  return { count: ids.length, ids, skipped, outFile, packsDir };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const r = syncPacks();
  console.log('已同步模块包 ' + r.count + ' 个 -> ' + r.outFile);
  console.log(r.ids.join(', '));
  if (r.skipped.length) console.warn('跳过：', r.skipped);
}
