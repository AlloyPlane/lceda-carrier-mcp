import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SYS_LIB_DEFAULT = '0819f05c4eef4c71ace90d822a990e87';

let tmpCounter = 0;

function readJsonSafe(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

export function findExePath(explicit) {
  if (explicit) return explicit;
  if (process.env.LCEDA_PRO_EXE) return process.env.LCEDA_PRO_EXE;
  const localCfg = readJsonSafe(path.join(PKG_ROOT, 'config.local.json'));
  if (localCfg && localCfg.exePath) return localCfg.exePath;
  const candidates = [
    'D:\\LCEDA-Pro-4.1.148\\lceda-pro.exe',
    'D:\\lceda-pro\\lceda-pro.exe',
    'D:\\LCEDA-Pro\\lceda-pro.exe',
    'C:\\Program Files\\LCEDA-Pro\\lceda-pro.exe',
    'C:\\Program Files (x86)\\LCEDA-Pro\\lceda-pro.exe',
    'D:\\Program Files\\LCEDA-Pro\\lceda-pro.exe',
    'C:\\LCEDA-Pro\\lceda-pro.exe'
  ];
  for (const c of candidates) { if (fs.existsSync(c)) return c; }
  return 'lceda-pro.exe';
}

function findConfigJson() {
  const cands = [];
  if (process.env.LCEDA_CONFIG_JSON) cands.push(process.env.LCEDA_CONFIG_JSON);
  cands.push(path.join(os.homedir(), 'Documents', 'LCEDA-Pro', 'config.json'));
  cands.push('D:\\Documents\\LCEDA-Pro\\config.json');
  for (const drive of ['C', 'D', 'E']) {
    const usersRoot = drive + ':\\Users';
    if (!fs.existsSync(usersRoot)) continue;
    for (const u of safeReaddir(usersRoot)) {
      cands.push(path.join(usersRoot, u, 'Documents', 'LCEDA-Pro', 'config.json'));
    }
  }
  for (const c of cands) { if (fs.existsSync(c)) return c; }
  return null;
}

function safeReaddir(p) {
  try { return fs.readdirSync(p); } catch { return []; }
}

export function findProjectsDir(explicit) {
  const direct = explicit || process.env.LCEDA_PROJECTS_DIR;
  if (direct) return direct;
  const cfgPath = findConfigJson();
  if (cfgPath) {
    const sibling = path.join(path.dirname(cfgPath), 'projects');
    if (fs.existsSync(sibling)) return sibling;
    const cfg = readJsonSafe(cfgPath);
    const found = [];
    (function walk(o) {
      if (!o || typeof o !== 'object') return;
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === 'string' && /projects?$/i.test(v) && /LCEDA-Pro/i.test(v)) found.push(v);
        else walk(v);
      }
    })(cfg);
    for (const f of found) { if (fs.existsSync(f)) return f; }
  }
  return path.join(os.homedir(), 'Documents', 'LCEDA-Pro', 'projects');
}

export function getDefaultSysLib() {
  const localCfg = readJsonSafe(path.join(PKG_ROOT, 'config.local.json'));
  return process.env.LCEDA_SYS_LIB || (localCfg && localCfg.sysLib) || SYS_LIB_DEFAULT;
}

function isUserWindowSession(s) {
  if (!s) return true;
  if (s.origin) return s.origin === 'user';
  return s.headless === false;
}

function parseCliOutput(stdout, stderr) {
  const text = (stdout || '').trim();
  if (text) {
    try { return JSON.parse(text); } catch {}
    const a = text.indexOf('{');
    const b = text.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try { return JSON.parse(text.slice(a, b + 1)); } catch {}
    }
  }
  throw new Error('无法解析嘉立创 CLI 输出: ' + text.slice(0, 500) + ' stderr=' + String(stderr || '').slice(0, 300));
}

export class EdaBridge {
  constructor(opts = {}) {
    this.exePath = findExePath(opts.exePath);
    this.defaultTimeoutMs = opts.timeoutMs || 180000;
  }

  runCli(cliArgs, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
      execFile(this.exePath, cliArgs, {
        timeout: timeoutMs,
        maxBuffer: 128 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8'
      }, (err, stdout, stderr) => {
        let parsed = null;
        try { parsed = parseCliOutput(stdout, stderr); } catch (pe) { parsed = null; }
        this.lastCallMeta = parsed && typeof parsed === 'object'
          ? { ok: parsed.ok, durationMs: parsed.durationMs ?? null, logs: parsed.logs ?? null }
          : null;
        if (err && !parsed) {
          reject(new Error('嘉立创 CLI 执行失败: ' + (err.message || '') + ' ' + String(stderr || '').slice(0, 400)));
          return;
        }
        if (parsed && parsed.ok === false) {
          const e = parsed.error || {};
          reject(new Error('嘉立创 CLI 报错 [' + (e.code || '') + ']: ' + (e.message || JSON.stringify(parsed))));
          return;
        }
        if (!parsed) {
          reject(new Error('嘉立创 CLI 未返回有效 JSON: ' + String(stdout || '').slice(0, 300)));
          return;
        }
        resolve(parsed.value !== undefined ? parsed.value : parsed);
      });
    });
  }

  async listSessions() {
    const v = await this.runCli(['session', 'list'], 30000);
    return Array.isArray(v) ? v : (v && Array.isArray(v.sessions) ? v.sessions : []);
  }

  async openSession({ headless = true } = {}) {
    const v = await this.runCli(['open', '--headless', headless ? 'true' : 'false'], 90000);
    const sid = v && (v.sessionId || (v.session && v.session.sessionId));
    if (!sid) throw new Error('open 会话未返回 sessionId: ' + JSON.stringify(v));
    return sid;
  }

  async closeSession(sessionId, destroy = true) {
    if (!sessionId) return { closed: false, reason: 'missing sessionId' };
    this.lastCloseError = null;
    try {
      const list = await this.listSessions();
      const target = list.find((s) => s && String(s.sessionId) === String(sessionId) && s.status === 'alive');
      if (!target) return { closed: false, alreadyClosed: true };
      if (isUserWindowSession(target)) {
        return { closed: false, refused: true, reason: '安全红线：拒绝关闭用户窗口会话（origin=user）sessionId=' + sessionId };
      }
      await this.runCli(['session', 'close', '--session', sessionId, '--destroy', destroy ? 'true' : 'false'], 30000);
      return { closed: true };
    } catch (e) {
      this.lastCloseError = String(e && e.message || e);
      return { closed: false, error: this.lastCloseError };
    }
  }

  async resolveSession({ sessionId, preferTitle } = {}) {
    const wanted = sessionId || process.env.LCEDA_SESSION;
    const list = await this.listSessions();
    const alive = list.filter((s) => s && s.status === 'alive');
    const brief = (arr) => arr.map((s) => String(s.sessionId) + '(' + (s.origin || (s.headless === false ? 'visible' : 'cli')) + ':' + String(s.title || '').slice(0, 30) + ')').join(', ');
    if (wanted) {
      const hit = alive.find((s) => String(s.sessionId) === String(wanted));
      if (hit) return hit.sessionId;
      throw new Error('指定的 sessionId=' + wanted + ' 当前不在线（会话列表在线的有 ' + alive.length + ' 个）');
    }
    if (!alive.length) throw new Error('当前没有在线的嘉立创EDA会话。请先打开嘉立创EDA专业版，或在连线表 options.isolatedSession=true 使用独立会话模式');
    // 安全红线：未显式指定 sessionId 时绝不回退到 alive[0]，绝不自动操作用户窗口（origin=user）
    const candidates = alive.filter((s) => !isUserWindowSession(s));
    if (preferTitle) {
      const byTitle = candidates.find((s) => String(s.title || '').includes(preferTitle));
      if (byTitle) return byTitle.sessionId;
      throw new Error('未找到标题含 "' + preferTitle + '" 的 CLI 独立会话，拒绝回退到其它会话或用户窗口。请显式传 sessionId 或改用 isolatedSession:true。当前在线会话: ' + brief(alive));
    }
    if (candidates.length === 1) return candidates[0].sessionId;
    if (candidates.length > 1) {
      throw new Error('当前有 ' + candidates.length + ' 个非用户会话在线，无法确定目标，请显式传 sessionId（可用 check_environment 查看）：' + brief(candidates));
    }
    throw new Error('当前在线会话均为用户窗口（origin=user），安全红线禁止在未显式传 sessionId 时自动操作用户窗口。请显式传 sessionId（须已获用户同意），或用 lceda-pro.exe open --headless true 开独立隐藏会话。当前在线会话: ' + brief(alive));
  }

  async invoke({ sessionId, scriptBody, args = {}, timeoutMs, extUuid = 'eda' }) {
    const budget = timeoutMs || this.defaultTimeoutMs;
    const workDir = process.env.LCEDA_MCP_WORKDIR || path.join(PKG_ROOT, 'work');
    fs.mkdirSync(workDir, { recursive: true });
    tmpCounter += 1;
    const codeFile = path.join(workDir, 'invoke-' + process.pid + '-' + Date.now() + '-' + tmpCounter + '.js');
    fs.writeFileSync(codeFile, scriptBody, 'utf8');
    const cliArgs = ['invoke', '--session', String(sessionId), '--code-file', codeFile, '--args', JSON.stringify(args || {}), '--timeout', String(budget)];
    if (extUuid) cliArgs.push('--ext-uuid', extUuid);
    try {
      const v = await this.runCli(cliArgs, budget + 45000);
      return v;
    } finally {
      try { fs.unlinkSync(codeFile); } catch {}
    }
  }
}

export { PKG_ROOT };
