// 零依赖本地文档检索（轻量 RAG：标题分块 + 中文双字分词 + BM25 打分 + 现行/归档分层 + 返回字节硬顶）
// 纯离线、不调用任何向量/LLM API；只返回命中片段与行号区间，防止整篇 Read 或宽泛 Grep 撑爆上下文。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url)); // @内部
const PKG_ROOT = path.resolve(MODULE_DIR, '..'); // @内部

const DEFAULT_MAX_BYTES = 6000; // @内部 单次检索返回 JSON 硬顶（远低于客户端 10KB 截断线）
const DEFAULT_SNIPPET_CHARS = 700; // @内部
const DEFAULT_LIMIT = 4; // @内部
const TARGET_CHUNK_CHARS = 850; // @内部 目标块大小（字符）
const MAX_CHUNK_CHARS = 1000; // @内部 单块软上限（超长段落按句再切）

function toPosix(p) { return String(p).replace(/\\/g, '/'); } // @内部

export function resolveDocsRoot(rootDir) { // @接口
  if (rootDir) {
    const abs = path.resolve(rootDir);
    if (fs.existsSync(path.join(abs, 'carrier-mcp')) || fs.existsSync(path.join(abs, '扩展板整体设计指南与战略.md'))) {
      return { root: abs, mode: 'repo' };
    }
    return { root: abs, mode: fs.existsSync(path.join(abs, 'server.mjs')) || fs.existsSync(path.join(abs, 'cli.mjs')) ? 'package' : 'repo' };
  }
  const envRoot = process.env.LCEDA_DOCS_ROOT;
  if (envRoot && fs.existsSync(envRoot)) return resolveDocsRoot(envRoot);
  for (const start of [process.cwd(), PKG_ROOT]) {
    let dir = path.resolve(start);
    for (let i = 0; i < 6; i++) {
      if (fs.existsSync(path.join(dir, '扩展板整体设计指南与战略.md')) && fs.existsSync(path.join(dir, 'carrier-mcp'))) {
        return { root: dir, mode: 'repo' };
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return { root: PKG_ROOT, mode: 'package' };
}

function walkMd(dir, out = []) { // @内部
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (['node_modules', 'work', 'dist'].includes(e.name)) continue;
      walkMd(p, out);
    } else if (e.name.endsWith('.md')) {
      out.push(p);
    }
  }
  return out;
}

function listSourceFiles(root, mode) { // @内部
  const files = new Set();
  const add = (p) => { if (fs.existsSync(p) && fs.statSync(p).isFile()) files.add(path.resolve(p)); };
  const addTopMd = (dir) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) if (e.isFile() && e.name.endsWith('.md')) add(path.join(dir, e.name));
  };
  if (mode === 'repo') {
    const cm = path.join(root, 'carrier-mcp');
    addTopMd(root);
    addTopMd(cm);
    for (const sub of ['调研', 'skills', 'dsh-plugin']) {
      for (const f of walkMd(path.join(root, sub))) add(f);
    }
    for (const f of walkMd(path.join(cm, 'docs'))) add(f);
    for (const sub of ['lceda-extension']) addTopMd(path.join(root, sub));
    for (const f of walkMd(path.join(cm, 'community-packs'))) add(f);
    add(path.join(cm, 'packs', 'SCHEMA.md'));
    add(path.join(cm, 'block-packs', 'SCHEMA.md'));
  } else {
    addTopMd(root);
    for (const f of walkMd(path.join(root, 'docs'))) add(f);
    for (const f of walkMd(path.join(root, 'community-packs'))) add(f);
    add(path.join(root, 'packs', 'SCHEMA.md'));
    add(path.join(root, 'block-packs', 'SCHEMA.md'));
  }
  return [...files].sort();
}

const ARCHIVE_CARD_NAMES = new Set([ // @内部 原路径精炼卡（默认检索让位给正式路线图，搜归档时可见）
  'general-pcb-roadmap-draft.md',
  'external-agent-ecosystem-draft.md',
  'universal-circuit-ir-design.md',
  'llm-agent-pcb-tool-use-research.md',
  'opensource-pcb-automation-research.md'
]);

export function classifyTier(relFile) { // @接口
  const p = toPosix(relFile);
  if (p.includes('docs/archive/')) return 'archive';
  if (p.includes('/docs/') && ARCHIVE_CARD_NAMES.has(p.slice(p.lastIndexOf('/') + 1))) return 'archive';
  if (p.startsWith('调研/') && p !== '调研/README.md') return 'archive';
  return 'current';
}

function splitLongText(text, maxChars = MAX_CHUNK_CHARS) { // @内部
  if (text.length <= maxChars) return [text];
  const parts = [];
  let rest = text;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf('。', maxChars);
    if (cut < Math.floor(maxChars * 0.5)) cut = rest.lastIndexOf('；', maxChars);
    if (cut < Math.floor(maxChars * 0.5)) cut = rest.lastIndexOf('\n', maxChars);
    if (cut < Math.floor(maxChars * 0.5)) cut = maxChars;
    parts.push(rest.slice(0, cut + 1));
    rest = rest.slice(cut + 1);
  }
  if (rest.trim()) parts.push(rest);
  return parts;
}

export function chunkMarkdown(markdown, relFile, tier) { // @接口
  const lines = String(markdown).split(/\r?\n/);
  const stack = []; // {level, title}
  const raw = [];
  let cur = { startLine: 1, buf: [], heading: '' };
  let inFence = false;
  const flush = () => {
    if (!cur.buf.length) return;
    raw.push({ startLine: cur.startLine, endLine: cur.endLine, heading: cur.heading, text: cur.buf.join('\n') });
    cur = { startLine: cur.endLine + 1, buf: [], heading: cur.heading };
  };
  lines.forEach((line, idx) => {
    const ln = idx + 1;
    if (/^```/.test(line.trim())) inFence = !inFence;
    const m = !inFence ? line.match(/^(#{1,4})\s+(.+?)\s*$/) : null;
    if (m) {
      flush();
      const level = m[1].length;
      const title = m[2].replace(/\s+#*$/, '');
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      stack.push({ level, title });
      cur.heading = stack.map((s) => s.title).join(' > ');
      cur.startLine = ln;
      cur.buf = [line];
      cur.endLine = ln;
      return;
    }
    if (!cur.buf.length) cur.startLine = ln;
    cur.buf.push(line);
    cur.endLine = ln;
    const joined = cur.buf.join('\n');
    if (joined.length >= TARGET_CHUNK_CHARS && line.trim() === '') {
      flush();
    }
  });
  flush();

  const out = [];
  for (const r of raw) {
    const clean = r.text.trim();
    if (!clean || clean.length < 20) continue;
    const headingLineCount = r.text.slice(0, r.text.indexOf('\n') + 1 || r.text.length).startsWith('#') ? 1 : 0;
    const pieces = splitLongText(clean);
    if (pieces.length === 1) {
      out.push({ file: toPosix(relFile), startLine: r.startLine, endLine: r.endLine, heading: r.heading, tier, text: clean });
    } else {
      let offset = 0;
      for (const piece of pieces) {
        const startOffset = clean.indexOf(piece.slice(0, Math.min(30, piece.length)), offset);
        const before = startOffset >= 0 ? clean.slice(0, startOffset) : '';
        const lineDelta = before.split('\n').length - 1;
        const afterLen = before.length + piece.length;
        const after = clean.slice(0, afterLen);
        const startLine = r.startLine + Math.max(headingLineCount, lineDelta);
        const endLine = r.startLine + after.split('\n').length - 1;
        out.push({ file: toPosix(relFile), startLine, endLine, heading: r.heading, tier, text: piece.trim() });
        offset = startOffset >= 0 ? startOffset + piece.length : offset + piece.length;
      }
    }
  }
  out.forEach((c, i) => { c.id = toPosix(relFile) + '#' + (i + 1); c.bytes = Buffer.byteLength(c.text, 'utf8'); });
  return out;
}

export function tokenize(text) { // @接口
  const s = String(text || '').toLowerCase();
  const tokens = [];
  for (const m of s.matchAll(/b\+|b-|m\+|m-/g)) tokens.push(m[0]);
  const cleaned = s.replace(/b\+|b-|m\+|m-/g, ' ');
  for (const m of cleaned.matchAll(/[a-z0-9_]{2,}/g)) tokens.push(m[0]);
  for (const m of s.matchAll(/[一-鿿]+/g)) {
    const seg = m[0];
    if (seg.length === 1) tokens.push(seg);
    else for (let i = 0; i < seg.length - 1; i++) tokens.push(seg.slice(i, i + 2));
  }
  return tokens;
}

function compactTokens(tokens) { // @内部
  const tf = Object.create(null);
  for (const t of tokens) tf[t] = (tf[t] || 0) + 1;
  return tf;
}

function makeSignature(files) { // @内部
  return files.map((f) => { const st = fs.statSync(f); return toPosix(f) + ':' + st.size + ':' + Math.round(st.mtimeMs); }).join('|');
}

export function buildDocsIndex({ rootDir, force = false } = {}) { // @接口
  const { root, mode } = resolveDocsRoot(rootDir);
  const files = listSourceFiles(root, mode);
  const signature = makeSignature(files);
  const workDir = path.join(root, 'carrier-mcp', 'work');
  const cacheDir = mode === 'repo' && fs.existsSync(path.join(root, 'carrier-mcp')) ? workDir : path.join(root, 'work');
  try { fs.mkdirSync(cacheDir, { recursive: true }); } catch {}
  const indexPath = path.join(cacheDir, 'docs-index.json');

  if (!force && fs.existsSync(indexPath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      if (cached && cached.version === 1 && cached.signature === signature && Array.isArray(cached.chunks)) {
        return { ok: true, fromCache: true, indexPath, root, mode, docsCount: files.length, chunksCount: cached.chunks.length };
      }
    } catch {}
  }

  const chunks = [];
  for (const f of files) {
    const rel = toPosix(path.relative(root, f));
    const tier = classifyTier(rel);
    const text = fs.readFileSync(f, 'utf8');
    for (const c of chunkMarkdown(text, rel, tier)) {
      const tf = compactTokens(tokenize(c.heading + ' ' + c.text));
      const headingTf = compactTokens(tokenize(c.heading));
      chunks.push({ ...c, dl: Object.values(tf).reduce((a, b) => a + b, 0), tf, headingTf });
    }
  }
  const payload = { version: 1, signature, builtAt: new Date().toISOString(), root, mode, chunks };
  fs.writeFileSync(indexPath, JSON.stringify(payload), 'utf8');
  return { ok: true, fromCache: false, indexPath, root, mode, docsCount: files.length, chunksCount: chunks.length };
}

function loadChunks(rootDir, force) { // @内部
  const meta = buildDocsIndex({ rootDir, force });
  const data = JSON.parse(fs.readFileSync(meta.indexPath, 'utf8'));
  return { meta, chunks: data.chunks };
}

function makeSnippet(text, queryTokens, snippetChars) { // @内部
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= snippetChars) return flat;
  let bestPos = 0;
  let bestScore = -1;
  for (const qt of [...new Set(queryTokens)]) {
    if (qt.length < 2) continue;
    let idx = flat.toLowerCase().indexOf(qt.toLowerCase());
    while (idx >= 0) {
      const window = flat.slice(Math.max(0, idx - 120), idx + 220).toLowerCase();
      let localScore = 0;
      for (const t of new Set(queryTokens)) if (window.includes(t)) localScore++;
      if (localScore > bestScore) { bestScore = localScore; bestPos = idx; }
      idx = flat.toLowerCase().indexOf(qt.toLowerCase(), idx + Math.max(8, qt.length));
    }
  }
  const start = Math.max(0, Math.min(flat.length - snippetChars, bestPos - 120));
  return (start > 0 ? '…' : '') + flat.slice(start, start + snippetChars) + (start + snippetChars < flat.length ? '…' : '');
}

export function searchDocs(query, options = {}) { // @接口
  const t0 = Date.now();
  const limit = Math.max(1, Math.min(20, Number(options.limit) || DEFAULT_LIMIT));
  const maxBytes = Math.max(1500, Number(options.maxBytes) || DEFAULT_MAX_BYTES);
  const snippetChars = Math.max(120, Math.min(2000, Number(options.snippetChars) || DEFAULT_SNIPPET_CHARS));
  const includeArchive = Boolean(options.includeArchive || options.all);
  const q = String(query || '').trim();
  if (!q) return { ok: false, error: 'query 不能为空（传入要查的主题关键词或一句问题）' };

  const { meta, chunks } = loadChunks(options.rootDir, Boolean(options.rebuild));
  const qTokens = [...new Set(tokenize(q))];
  const qPhrase = q.replace(/\s+/g, '').toLowerCase();

  // 统计 BM25 df（默认只在现行层池子里算 IDF，避免归档草案把现行术语权重冲淡）
  const active = includeArchive ? chunks : chunks.filter((c) => c.tier !== 'archive');
  const N = active.length || 1;
  const avgdl = active.reduce((a, c) => a + c.dl, 0) / N || 1;
  const df = Object.create(null);
  for (const t of qTokens) {
    let n = 0;
    for (const c of active) if (c.tf[t]) n++;
    df[t] = n;
  }

  const scored = [];
  let archiveExtra = 0;
  for (const c of chunks) {
    let score = 0;
    for (const t of qTokens) {
      const tf = c.tf[t] || 0;
      if (!tf) continue;
      const idf = Math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5));
      const k1 = 1.5, b = 0.75;
      score += idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * c.dl / avgdl));
      const htf = c.headingTf[t] || 0;
      if (htf) score += idf * 1.8;
    }
    if (score <= 0) continue;
    if (qPhrase.length >= 2 && c.text.replace(/\s+/g, '').toLowerCase().includes(qPhrase)) score *= 1.35;
    if (c.tier === 'archive') {
      if (!includeArchive) { archiveExtra++; continue; }
      score *= 0.65;
    }
    scored.push({ c, score });
  }
  scored.sort((a, b) => b.score - a.score || a.c.file.localeCompare(b.c.file));

  const results = [];
  const base = { ok: true, query: q, root: meta.root, mode: meta.mode, tookMs: 0, returned: 0, totalMatchedChunks: scored.length, archiveOnlyMatches: includeArchive ? 0 : archiveExtra, results };
  for (const item of scored.slice(0, limit)) {
    const snip = makeSnippet(item.c.text, qTokens, snippetChars);
    results.push({
      file: item.c.file,
      lines: item.c.startLine + '-' + item.c.endLine,
      heading: item.c.heading,
      tier: item.c.tier,
      score: +item.score.toFixed(2),
      snippet: snip
    });
  }
  base.tookMs = Date.now() - t0;
  base.returned = results.length;
  base.hint = '以上仅为命中片段。确认相关后用 Read 按 file + offset/limit 只读对应行区间；' +
    (includeArchive ? '' : (archiveExtra > 0 ? '另有 ' + archiveExtra + ' 个历史调研/草案块也相关，需要时加 --all 查归档层；' : '')) +
    '不要直接整篇 Read 长文或对宽泛词做全文 Grep。';

  while (Buffer.byteLength(JSON.stringify(base), 'utf8') > maxBytes && results.length > 0) {
    const last = results[results.length - 1];
    if (results.length > 1) {
      results.pop();
    } else {
      const over = Buffer.byteLength(JSON.stringify(base), 'utf8') - maxBytes;
      const cutChars = Math.ceil(over / 2) + 30;
      last.snippet = last.snippet.slice(0, Math.max(80, last.snippet.length - cutChars)) + '…';
      if (last.snippet.length <= 85) { base.truncatedToFit = true; break; }
    }
    base.truncatedToFit = true;
  }
  base.returned = results.length;
  base.totalBytes = Buffer.byteLength(JSON.stringify(base), 'utf8');
  return base;
}
