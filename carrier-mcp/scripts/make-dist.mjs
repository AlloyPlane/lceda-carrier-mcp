import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
const outDir = process.argv[2] ? path.resolve(process.argv[2]) : path.dirname(PKG_ROOT);
const zipName = 'lceda-carrier-mcp-v' + pkg.version + '.zip';
const stageRoot = path.join(PKG_ROOT, 'work', 'dist-stage');
const stagePkg = path.join(stageRoot, 'lceda-carrier-mcp');

fs.rmSync(stageRoot, { recursive: true, force: true });
fs.mkdirSync(stagePkg, { recursive: true });

const topFiles = ['server.mjs', 'cli.mjs', 'package.json', 'README.md', 'AGENT-PROMPT.md', 'DESIGN-RULES.md', 'COMPONENT-GUIDE.md', 'ROUTING-GUIDE.md', 'config.local.example.json'];
for (const f of topFiles) {
  const src = path.join(PKG_ROOT, f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(stagePkg, f));
}
for (const dir of ['lib', 'packs', 'block-packs', 'docs', 'examples', 'community-packs']) {
  const srcDir = path.join(PKG_ROOT, dir);
  if (fs.existsSync(srcDir)) fs.cpSync(srcDir, path.join(stagePkg, dir), { recursive: true });
}

fs.mkdirSync(outDir, { recursive: true });
const zipPath = path.join(outDir, zipName);
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

const bsdtar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
execFileSync(bsdtar, ['-a', '-cf', 'archive.zip', 'lceda-carrier-mcp'], { cwd: stageRoot, stdio: 'inherit' });
fs.renameSync(path.join(stageRoot, 'archive.zip'), zipPath);
fs.rmSync(stageRoot, { recursive: true, force: true });

const fd = fs.openSync(zipPath, 'r');
const head = Buffer.alloc(4);
fs.readSync(fd, head, 0, 4, 0);
fs.closeSync(fd);
const isZip = head[0] === 0x50 && head[1] === 0x4b;
if (!isZip) {
  fs.unlinkSync(zipPath);
  throw new Error('生成的压缩包不是有效 ZIP（缺少 PK 文件头），请检查打包工具');
}

console.log(JSON.stringify({ ok: true, zipPath, sizeBytes: fs.statSync(zipPath).size }, null, 2));
