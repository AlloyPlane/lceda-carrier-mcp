#!/usr/bin/env node
// 多客户端一键安装/卸载 lceda-carrier（MCP 服务 + Skill）。
// 支持 dsh(DeepSeek Harness)、qoder-cn、qoder、claude-code、claude-desktop、cursor，或 auto 自动识别本机已装的客户端。
// 纯 Node.js 内置模块零依赖；改动前自动备份；绝不覆盖其它已有 MCP 服务配置；不启动嘉立创EDA。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SELF_FILE = fileURLToPath(import.meta.url);
const SELF_DIR = path.resolve(path.dirname(SELF_FILE));

const DSH_BLOCK_START = '# >>> lceda-carrier-mcp (managed by installer) >>>';
const DSH_BLOCK_END = '# <<< lceda-carrier-mcp (managed by installer) <<<';
const ALL_CLIENTS = ['qoder-cn', 'qoder', 'dsh', 'claude-code', 'cursor', 'claude-desktop']; // @内部

export function parseInstallArgs(argv) { // @接口
  const opts = { clients: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error('参数缺少取值: ' + a);
      return v;
    };
    if (a === '--client' || a === '-c') opts.clients.push(...next().split(',').map((s) => s.trim()).filter(Boolean));
    else if (a === '--install-to' || a === '--dir') opts.installTo = next();
    else if (a === '--home') opts.home = next();
    else if (a === '--dsh-home') opts.dshHome = next();
    else if (a === '--config-dir') opts.configDir = next();
    else if (a === '--config-file') opts.configFile = next();
    else if (a === '--lceda-exe') opts.lcedaExe = next();
    else if (a === '--node-exe') opts.nodeExe = next();
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--uninstall') opts.uninstall = true;
    else if (a === '--skip-check') opts.skipCheck = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error('未知参数: ' + a + '（--help 查看用法）');
  }
  return opts;
}

function isInsideDir(child, parent) { // @内部
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function looksLikeTempDir(p) { // @内部
  const tmp = os.tmpdir();
  const norm = (s) => s.replace(/\\/g, '/').toLowerCase();
  return isInsideDir(p, tmp) || /\/(temp|tmp)(\/|$)/.test(norm(p));
}

function clientDefaults(client, opts) { // @内部
  const home = path.resolve(opts.home || os.homedir());
  const oneConfigDir = opts.configDir || null;
  switch (client) {
    case 'qoder-cn': {
      const root = oneConfigDir || path.join(home, '.qoder-cn');
      return { client, kind: 'json', existsProbe: path.join(home, '.qoder-cn'), mcpFile: path.join(root, 'mcp.json'), skillDir: path.join(root, 'skills', 'lceda-carrier'), stableBase: path.join(root, 'tools', 'lceda-carrier-mcp'), rootHint: root };
    }
    case 'qoder': {
      const root = oneConfigDir || path.join(home, '.qoder');
      return { client, kind: 'json', existsProbe: path.join(home, '.qoder'), mcpFile: path.join(root, 'mcp.json'), skillDir: path.join(root, 'skills', 'lceda-carrier'), stableBase: path.join(root, 'tools', 'lceda-carrier-mcp'), rootHint: root };
    }
    case 'dsh': {
      const dshHome = opts.dshHome || process.env.DSH_HOME || path.join(home, '.dsh');
      const root = oneConfigDir || dshHome;
      return { client, kind: 'dsh', existsProbe: dshHome, patchFile: path.join(root, 'cordis.patch.yml'), fallbackPatchFile: path.join(root, 'cordis.patch.lceda-carrier.yml'), skillDir: path.join(root, 'skills', 'lceda-carrier'), stableBase: path.join(root, 'tools', 'lceda-carrier-mcp'), rootHint: root };
    }
    case 'claude-code': {
      const mcpFile = opts.configFile || (oneConfigDir ? path.join(oneConfigDir, 'mcp.json') : path.join(home, '.claude.json'));
      return { client, kind: 'json', existsProbe: path.join(home, '.claude'), mcpFile, skillDir: path.join(home, '.claude', 'skills', 'lceda-carrier'), stableBase: path.join(home, '.claude', 'tools', 'lceda-carrier-mcp'), rootHint: home };
    }
    case 'claude-desktop': {
      const base = opts.configFile || (oneConfigDir
        ? path.join(oneConfigDir, 'claude_desktop_config.json')
        : process.platform === 'darwin'
          ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
          : path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json'));
      const probe = path.dirname(base);
      return { client, kind: 'json', existsProbe: probe, mcpFile: base, skillDir: null, stableBase: path.join(home, '.lceda-carrier-mcp'), rootHint: probe };
    }
    case 'cursor': {
      const root = oneConfigDir || path.join(home, '.cursor');
      return { client, kind: 'json', existsProbe: path.join(home, '.cursor'), mcpFile: path.join(root, 'mcp.json'), skillDir: path.join(root, 'skills', 'lceda-carrier'), stableBase: path.join(root, 'tools', 'lceda-carrier-mcp'), rootHint: root };
    }
    default:
      throw new Error('不支持的 --client: ' + client + '，可选: auto, all, ' + ALL_CLIENTS.join(', '));
  }
}

export function planTargets(opts = {}) { // @接口
  const raw = (opts.clients && opts.clients.length ? opts.clients : ['auto']);
  let names = [];
  if (raw.includes('all')) names = [...ALL_CLIENTS];
  else if (raw.includes('auto')) {
    for (const name of ALL_CLIENTS) {
      const d = clientDefaults(name, opts);
      if (fs.existsSync(d.existsProbe) || fs.existsSync(d.kind === 'json' ? d.mcpFile : d.patchFile)) names.push(name);
    }
    if (!names.length) throw new Error('没在本机自动识别到已知客户端配置目录（~/.qoder-cn、~/.dsh、~/.claude、~/.cursor 等），请显式指定 --client dsh 或 --client qoder-cn 等。');
  } else {
    for (const n of raw) {
      if (n === 'auto') { names.push(...planTargets({ ...opts, clients: ['auto'] }).map((t) => t.client)); continue; }
      if (!ALL_CLIENTS.includes(n)) throw new Error('不支持的 --client: ' + n);
      names.push(n);
    }
  }
  names = [...new Set(names)];
  let targets = names.map((n) => {
    const d = clientDefaults(n, opts);
    if (opts.configFile && names.length === 1 && d.kind === 'json') d.mcpFile = path.resolve(opts.configFile);
    if (opts.configFile && names.length === 1 && d.kind === 'dsh') d.patchFile = path.resolve(opts.configFile);
    return d;
  });
  return targets;
}

function copyFile(src, dst) { // @内部
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

function copyTreeFiltered(srcDir, dstDir, filter) { // @内部
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, ent.name);
    const d = path.join(dstDir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'work' || ent.name === '_draft' || ent.name === 'node_modules') continue;
      copyTreeFiltered(s, d, filter);
    } else if (ent.isFile() && filter(ent.name, s)) {
      copyFile(s, d);
    }
  }
}

function ensurePersistentAppDir(targets, opts) { // @内部
  const explicitTo = opts.installTo ? path.resolve(opts.installTo) : null;
  const needRelocate = explicitTo || looksLikeTempDir(SELF_DIR);
  if (!needRelocate) {
    const serverMjs = fs.existsSync(path.join(SELF_DIR, 'carrier-mcp', 'server.mjs'))
      ? path.join(SELF_DIR, 'carrier-mcp', 'server.mjs')
      : path.join(SELF_DIR, 'server.mjs');
    if (!fs.existsSync(serverMjs)) throw new Error('在 ' + SELF_DIR + ' 找不到 carrier-mcp/server.mjs，请用 --install-to 指定安装目录');
    return { appDir: SELF_DIR, serverMjs, relocated: false };
  }

  const appDir = explicitTo || targets[0].stableBase;
  const sameDir = path.resolve(appDir) === path.resolve(SELF_DIR);
  if (sameDir) {
    return { appDir, serverMjs: path.join(appDir, 'carrier-mcp', 'server.mjs'), relocated: false };
  }
  const srcCarrier = fs.existsSync(path.join(SELF_DIR, 'carrier-mcp', 'server.mjs')) ? path.join(SELF_DIR, 'carrier-mcp') : SELF_DIR;
  const dstCarrier = path.join(appDir, 'carrier-mcp');
  fs.mkdirSync(dstCarrier, { recursive: true });
  for (const f of ['server.mjs', 'cli.mjs', 'package.json', 'config.local.example.json', 'README.md', 'AGENT-PROMPT.md', 'DESIGN-RULES.md', 'COMPONENT-GUIDE.md']) {
    if (fs.existsSync(path.join(srcCarrier, f))) copyFile(path.join(srcCarrier, f), path.join(dstCarrier, f));
  }
  copyTreeFiltered(path.join(srcCarrier, 'lib'), path.join(dstCarrier, 'lib'), (n) => n.endsWith('.mjs'));
  for (const dir of ['packs', 'block-packs', 'examples']) {
    const sd = path.join(srcCarrier, dir);
    if (!fs.existsSync(sd)) continue;
    fs.mkdirSync(path.join(dstCarrier, dir), { recursive: true });
    for (const f of fs.readdirSync(sd)) {
      const full = path.join(sd, f);
      if (fs.statSync(full).isFile() && (f.endsWith('.json') || f === 'SCHEMA.md')) copyFile(full, path.join(dstCarrier, dir, f));
    }
  }
  const skillSrc = path.join(SELF_DIR, 'skills', 'lceda-carrier');
  if (fs.existsSync(skillSrc)) copyTreeFiltered(skillSrc, path.join(appDir, 'skills', 'lceda-carrier'), () => true);
  return { appDir, serverMjs: path.join(dstCarrier, 'server.mjs'), relocated: true };
}

function mergeJsonServer(mcpFile, entry, dryRun) { // @内部
  const existed = fs.existsSync(mcpFile);
  const raw = existed ? fs.readFileSync(mcpFile, 'utf8') : '';
  let doc = {};
  if (raw.trim()) {
    try { doc = JSON.parse(raw); } catch (e) { throw new Error('配置文件不是合法 JSON，未改动它：' + mcpFile + '（' + e.message + '）'); }
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('配置文件根节点不是对象，未改动：' + mcpFile);
  const next = { ...doc, mcpServers: { ...(doc.mcpServers && typeof doc.mcpServers === 'object' ? doc.mcpServers : {}) } };
  if (entry === null) delete next.mcpServers['lceda-carrier'];
  else next.mcpServers['lceda-carrier'] = entry;
  const nextRaw = JSON.stringify(next, null, 2) + '\n';
  const changed = nextRaw !== raw;
  let backupPath = null;
  if (changed && !dryRun) {
    fs.mkdirSync(path.dirname(mcpFile), { recursive: true });
    if (existed) {
      const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      backupPath = mcpFile + '.bak-lceda-' + ts;
      fs.copyFileSync(mcpFile, backupPath);
    }
    fs.writeFileSync(mcpFile, nextRaw, 'utf8');
  }
  return { file: mcpFile, changed, backupPath };
}

function buildDshBlock(serverMjs, nodeExe, lcedaExe) { // @内部
  const fwd = (s) => String(s).replace(/\\/g, '/');
  const q = (s) => JSON.stringify(fwd(s));
  const lines = [
    DSH_BLOCK_START,
    '- insert:',
    '    - id: lceda-carrier-mcp',
    "      name: '@deepseek-ai/dsh-mcp-client'",
    '      config:',
    '        serverName: lceda_carrier',
    '        transport: stdio',
    '        command: ' + q(nodeExe),
    '        args:',
    '          - ' + q(serverMjs),
    '        cwd: ' + q(path.dirname(serverMjs))
  ];
  if (lcedaExe) {
    lines.push('        env:', '          LCEDA_PRO_EXE: ' + q(lcedaExe));
  }
  lines.push(DSH_BLOCK_END);
  return lines.join('\n');
}

function spliceDshBlock(raw, blockOrNull) { // @内部
  const sIdx = raw.indexOf(DSH_BLOCK_START);
  const eIdx = raw.indexOf(DSH_BLOCK_END);
  if (sIdx < 0 || eIdx <= sIdx) {
    if (blockOrNull === null) return { text: raw, found: false };
    const trimmedEnd = raw.replace(/\s+$/, '');
    return { text: (trimmedEnd ? trimmedEnd + '\n\n' : '') + blockOrNull + '\n', found: false };
  }
  const beforeRaw = raw.slice(0, sIdx);
  const afterRaw = raw.slice(eIdx + DSH_BLOCK_END.length).replace(/^(?:\r?\n)+/, '');
  const bTrim = beforeRaw.replace(/\s+$/, '');
  if (blockOrNull === null) {
    const bPart = bTrim ? bTrim + '\n' : '';
    const text = bPart && afterRaw ? bPart + '\n' + afterRaw : bPart + afterRaw;
    return { text, found: true };
  }
  const bPart = bTrim ? bTrim + '\n\n' : '';
  return { text: bPart + blockOrNull + (afterRaw ? '\n\n' + afterRaw : '\n'), found: true };
}

function mergeDshPatch(target, serverMjs, nodeExe, lcedaExe, dryRun, uninstall) { // @内部
  const patchFile = target.patchFile;
  const existed = fs.existsSync(patchFile);
  const raw = existed ? fs.readFileSync(patchFile, 'utf8') : '';

  if (uninstall) {
    const s = spliceDshBlock(raw, null);
    let removedFallback = false;
    const fb = target.fallbackPatchFile;
    if (fs.existsSync(fb) && fs.readFileSync(fb, 'utf8').includes(DSH_BLOCK_START) && !dryRun) {
      fs.rmSync(fb, { force: true });
      removedFallback = true;
    }
    if (!dryRun && s.changed !== false && s.text !== raw) {
      const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      fs.copyFileSync(patchFile, patchFile + '.bak-lceda-' + ts);
      const hasForeignComment = raw.split(/\r?\n/).some((l) => l.trim().startsWith('#') && !l.includes('lceda-carrier-mcp'));
      if (s.text.trim() === '' && !hasForeignComment) fs.rmSync(patchFile, { force: true });
      else fs.writeFileSync(patchFile, s.text, 'utf8');
    }
    return { patchFile, mode: 'uninstall', changed: s.text !== raw || removedFallback, removedFallback };
  }

  const block = buildDshBlock(serverMjs, nodeExe, lcedaExe);
  const nonCommentLines = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const sIdx = raw.indexOf(DSH_BLOCK_START);
  if (sIdx < 0 && nonCommentLines.length && !nonCommentLines[0].startsWith('-')) {
    if (!dryRun) {
      fs.mkdirSync(path.dirname(target.fallbackPatchFile), { recursive: true });
      fs.writeFileSync(target.fallbackPatchFile, block + '\n', 'utf8');
    }
    return { patchFile: target.fallbackPatchFile, mode: 'separate-patch', changed: true, note: '现有 cordis.patch.yml 不是顶层数组，未改动它；已另存补丁文件，启动 dsh 时加 --patch "' + target.fallbackPatchFile + '" 或手动合并这段 insert。' };
  }

  const nextRaw = spliceDshBlock(raw, block).text;
  const changed = nextRaw !== raw;
  let backupPath = null;
  if (changed && !dryRun) {
    fs.mkdirSync(path.dirname(patchFile), { recursive: true });
    if (existed) {
      const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      backupPath = patchFile + '.bak-lceda-' + ts;
      fs.copyFileSync(patchFile, backupPath);
    }
    fs.writeFileSync(patchFile, nextRaw, 'utf8');
  }
  return { patchFile, mode: 'cordis-patch', changed, backupPath };
}

export function selfCheckMcp(serverMjs, timeoutMs = 30000) { // @接口
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [serverMjs], {
      cwd: os.tmpdir(),
      env: { ...process.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    let buf = '';
    let stderr = '';
    let idSeq = 0;
    const pending = new Map();
    let done = false;
    const finish = (res) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { if (!child.killed) child.kill(); } catch {}
      resolve(res);
    };
    const timer = setTimeout(() => finish({ ok: false, error: '自检超时（' + timeoutMs + 'ms）', stderr: stderr.slice(-800) }), timeoutMs);
    const rpc = (method, params) => new Promise((res, rej) => {
      const id = ++idSeq;
      pending.set(id, { res, rej });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', (e) => finish({ ok: false, error: String(e.message || e), stderr }));
    child.on('exit', (code) => { if (!done) finish({ ok: false, error: 'MCP 子进程提前退出 code=' + code, stderr: stderr.slice(-800) }); });
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) p.rej(new Error(JSON.stringify(msg.error)));
          else p.res(msg.result);
        }
      }
    });

    (async () => {
      try {
        const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'install-self-check', version: '1.0' } });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
        const tl = await rpc('tools/list', {});
        const pl = await rpc('prompts/list', {});
        const rl = await rpc('resources/list', {});
        const vr = await rpc('tools/call', { name: 'validate_wiring_table', arguments: { plan: { projectName: 'SELF_CHECK_INSTALL', slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }], nets: { GND: ['主控.GND'] } } } });
        let vData = {};
        try { vData = JSON.parse(vr.content[0].text); } catch {}
        const out = {
          ok: Boolean(init.serverInfo && init.serverInfo.name === 'lceda-carrier-mcp')
            && (tl.tools || []).length === 7
            && (pl.prompts || []).length === 3
            && (rl.resources || []).length >= 10
            && vData.ok === true,
          toolsCount: (tl.tools || []).length,
          promptsCount: (pl.prompts || []).length,
          resourcesCount: (rl.resources || []).length,
          validateOk: vData.ok === true
        };
        finish(out);
      } catch (e) {
        finish({ ok: false, error: String(e.message || e), stderr: stderr.slice(-800) });
      }
    })();
  });
}

export async function runInstaller(rawOpts = {}) { // @接口
  const opts = { ...rawOpts };
  const targets = planTargets(opts);
  const uninstall = Boolean(opts.uninstall);
  const dryRun = Boolean(opts.dryRun);
  const results = [];

  let serverMjs = null;
  let appDir = SELF_DIR;
  let relocated = false;

  if (uninstall) {
    serverMjs = fs.existsSync(path.join(SELF_DIR, 'carrier-mcp', 'server.mjs'))
      ? path.join(SELF_DIR, 'carrier-mcp', 'server.mjs')
      : path.join(SELF_DIR, 'server.mjs');
  } else {
    const app = ensurePersistentAppDir(targets, opts);
    appDir = app.appDir;
    serverMjs = app.serverMjs;
    relocated = app.relocated;
    if (!fs.existsSync(serverMjs)) throw new Error('持久目录里找不到 MCP 入口：' + serverMjs);
  }

  const nodeExe = path.resolve(opts.nodeExe || process.execPath);
  const skillSrc = path.join(SELF_DIR, 'skills', 'lceda-carrier');
  const relocatedSkillSrc = path.join(appDir, 'skills', 'lceda-carrier');
  const effectiveSkillSrc = fs.existsSync(skillSrc) ? skillSrc : relocatedSkillSrc;

  for (const t of targets) {
    if (t.kind === 'json') {
      let entry = null;
      if (!uninstall) {
        const existedCfg = fs.existsSync(t.mcpFile) ? JSON.parse(fs.readFileSync(t.mcpFile, 'utf8') || '{}') : {};
        const oldEntry = (existedCfg.mcpServers && existedCfg.mcpServers['lceda-carrier']) || {};
        entry = { ...oldEntry, command: nodeExe, args: [serverMjs], cwd: path.dirname(serverMjs) };
        if (opts.lcedaExe) entry.env = { ...(oldEntry.env || {}), LCEDA_PRO_EXE: path.resolve(opts.lcedaExe) };
      }
      const r = mergeJsonServer(t.mcpFile, entry, dryRun);
      let skillAction = 'skipped（该客户端无技能目录）';
      if (t.skillDir) {
        if (uninstall) {
          if (path.basename(t.skillDir) !== 'lceda-carrier') throw new Error('技能目录路径异常，拒绝删除：' + t.skillDir);
          const had = fs.existsSync(t.skillDir);
          if (had && !dryRun) fs.rmSync(t.skillDir, { recursive: true, force: true });
          skillAction = had ? 'removed' : 'not-present';
        } else {
          if (!fs.existsSync(effectiveSkillSrc)) throw new Error('找不到技能源目录：' + effectiveSkillSrc);
          if (!dryRun) copyTreeFiltered(effectiveSkillSrc, t.skillDir, () => true);
          skillAction = 'installed: ' + t.skillDir;
        }
      }
      results.push({ client: t.client, mcp: r, skill: skillAction, serverEntry: entry });
    } else if (t.kind === 'dsh') {
      const r = mergeDshPatch(t, serverMjs, nodeExe, opts.lcedaExe ? path.resolve(opts.lcedaExe) : null, dryRun, uninstall);
      let skillAction = '';
      if (uninstall) {
        const had = fs.existsSync(t.skillDir);
        if (had && !dryRun) fs.rmSync(t.skillDir, { recursive: true, force: true });
        skillAction = had ? 'removed' : 'not-present';
      } else {
        if (!fs.existsSync(effectiveSkillSrc)) throw new Error('找不到技能源目录：' + effectiveSkillSrc);
        if (!dryRun) copyTreeFiltered(effectiveSkillSrc, t.skillDir, () => true);
        skillAction = 'installed: ' + t.skillDir;
      }
      results.push({ client: t.client, mcp: r, skill: skillAction, dshServerName: 'lceda_carrier', toolPrefix: 'mcp__lceda_carrier__' });
    }
  }

  let selfCheck = null;
  if (!uninstall && !dryRun && !opts.skipCheck) {
    selfCheck = await selfCheckMcp(serverMjs);
  }

  return {
    ok: !selfCheck || selfCheck.ok,
    dryRun,
    uninstall,
    appDir,
    relocated,
    serverMjs,
    restartNeeded: !dryRun && !uninstall ? '重启对应客户端（或新开会话），dsh 的 Skill 目录支持热加载，但 MCP 桥接配置需重启 dsh 生效' : null,
    targets: results,
    selfCheck
  };
}

const HELP_TEXT = [
  '用法: node install.mjs [选项]',
  '  --client <类型>       auto（默认，自动识别已装客户端）| all | dsh | qoder-cn | qoder | claude-code | claude-desktop | cursor（逗号分隔多个）',
  '  --install-to <目录>   把运行代码复制到指定持久目录后指向它（默认：已在非临时目录就原地使用；在临时目录解压时自动复制到客户端配置目录下的 tools/）',
  '  --lceda-exe <路径>    嘉立创EDA专业版 lceda-pro.exe 完整路径（写入 MCP env.LCEDA_PRO_EXE）',
  '  --config-file <路径>  单客户端时指定具体配置文件路径（测试或自定义路径用）',
  '  --home / --dsh-home   覆盖默认用户主目录或 dshHome（默认 os.homedir() / $DSH_HOME）',
  '  --dry-run            只打印将要执行的动作，不写文件',
  '  --uninstall          卸载（移除本工具 MCP 配置与 Skill 文件夹，保留其它服务）',
  '  --skip-check         跳过装完后的离线 MCP 自检（不会启动嘉立创EDA）'
].join('\n');

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(SELF_FILE)) {
  (async () => {
    try {
      const opts = parseInstallArgs(process.argv.slice(2));
      if (opts.help) {
        console.log(HELP_TEXT);
        return;
      }
      const report = await runInstaller(opts);
      console.log(JSON.stringify(report, null, 2));
      if (!report.ok) process.exitCode = 1;
    } catch (e) {
      console.error('INSTALL FAILED:', (e && e.message) || String(e));
      process.exit(1);
    }
  })();
}
