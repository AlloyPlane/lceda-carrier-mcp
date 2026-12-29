import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
let jsChecked = 0;
let jsonChecked = 0;

function walk(dir, onFile) {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === 'work' || ent.name === '.git' || ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, onFile);
    else onFile(full);
  }
}

function checkJs(file) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', timeout: 15000 });
  if (r.status !== 0) errors.push(`JS 语法错误 ${path.relative(ROOT, file)}: ${(r.stderr || '').slice(0, 300)}`);
  else jsChecked++;
}

for (const sub of ['carrier-mcp/lib', 'carrier-mcp/scripts', 'carrier-mcp/server.mjs', 'carrier-mcp/cli.mjs', 'lceda-extension/src', 'lceda-extension/iframe']) {
  const target = path.join(ROOT, sub);
  if (fs.existsSync(target) && fs.statSync(target).isFile()) checkJs(target);
  else walk(target, (f) => { if (/\.(mjs|cjs|js)$/.test(f)) checkJs(f); });
}

for (const sub of ['carrier-mcp/packs', 'carrier-mcp/block-packs', 'carrier-mcp/examples']) {
  walk(path.join(ROOT, sub), (f) => {
    if (!f.endsWith('.json') || f.includes('_draft')) return;
    try { JSON.parse(fs.readFileSync(f, 'utf8')); jsonChecked++; }
    catch (e) { errors.push(`JSON 解析失败 ${path.relative(ROOT, f)}: ${e.message}`); }
  });
}

if (errors.length) {
  console.error(`typecheck FAILED (${errors.length} 个问题):\n` + errors.join('\n'));
  process.exit(1);
}
console.log(`typecheck OK: ${jsChecked} 个 JS/MJS 文件语法通过，${jsonChecked} 个包/示例 JSON 解析通过`);
