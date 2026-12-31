// 本机回环面板桥接服务：让住在嘉立创EDA界面里的 .eext 面板（iframe 普通网页环境）
// 通过原生 fetch 长轮询主动来取任务、直接调 window.eda 在用户眼前的可见窗口里执行。
// 全程只绑 127.0.0.1、校验随机配对令牌，不绑局域网；不依赖 lceda-pro CLI 逐条 invoke。

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PKG_ROOT } from './bridge.mjs';

export const DEFAULT_PANEL_BRIDGE_PORT = 19327; // @接口 默认本机桥接端口（被占用时自动退回系统分配空闲端口）
const MAX_IDLE_MS = 90000; // 面板超过 90 秒没有任何轮询/心跳/进度回报才算离线（长任务每 10 秒发一次心跳）
const MAX_BODY_BYTES = 16 * 1024 * 1024; // 结果里可能带 base64 PNG 截图，上限放宽到 16MB

function jsonWrite(res, status, obj) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}

function readJsonBody(req, limitBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limitBytes) {
        reject(new Error('请求体过大'));
        try { req.destroy(); } catch {}
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(e); }
    });
    req.on('error', (e) => reject(e));
  });
}

function tokenEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length || !ba.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export class PanelBridge { // @接口 本机面板桥接服务实例（MCP 侧任务队列与 HTTP 长轮询服务端）
  constructor(opts = {}) {
    this.host = '127.0.0.1'; // @处理 安全红线写死回环地址，绝不开放给局域网其它机器
    this.preferredPort = Number.isInteger(opts.port) ? opts.port : DEFAULT_PANEL_BRIDGE_PORT;
    this.token = opts.token || crypto.randomBytes(24).toString('hex');
    this.stateFile = opts.stateFile || path.join(PKG_ROOT, 'work', 'panel-bridge.json');
    this.server = null;
    this.listening = false;
    this.port = null;
    this.startError = null;
    this._startPromise = null;
    this.clients = new Map();
    this.jobs = new Map();
    this.queue = [];
    this.activeJobId = null;
    this.waiters = new Set();
  }

  async ensureStarted(opts = {}) { // @接口 幂等启动；已在监听则直接返回当前状态
    if (this.listening && this.server) return this.getStatus();
    if (this._startPromise) return this._startPromise;
    if (Number.isInteger(opts.port)) this.preferredPort = opts.port;
    this._startPromise = this._listen().finally(() => { this._startPromise = null; });
    return this._startPromise;
  }

  _listenOnce(port) {
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => { this._handleRequest(req, res).catch((e) => jsonWrite(res, 500, { ok: false, code: 'INTERNAL_ERROR', error: String(e && e.message || e) })); });
      srv.keepAliveTimeout = 1000;
      const onErr = (err) => { srv.removeListener('listening', onListen); reject(err); };
      const onListen = () => { srv.removeListener('error', onErr); resolve(srv); };
      srv.once('error', onErr);
      srv.once('listening', onListen);
      srv.listen(port, this.host);
    });
  }

  async _listen() {
    try {
      try {
        this.server = await this._listenOnce(this.preferredPort);
      } catch (e) {
        if (e && e.code === 'EADDRINUSE') {
          // 同一台机器可能开了两个客户端各自的 MCP 进程：端口被占时自动换空闲端口，互不抢端口
          this.server = await this._listenOnce(0);
        } else {
          throw e;
        }
      }
      this.port = this.server.address().port;
      this.listening = true;
      this.startError = null;
      // 不阻止 Node 进程退出：MCP stdio 管道关闭时进程应能立即干净退出
      this.server.unref();
      try {
        fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
        fs.writeFileSync(this.stateFile, JSON.stringify({ url: this.getStatus().url, port: this.port, token: this.token, pid: process.pid, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
      } catch (e) {
        this.startError = '状态文件写入失败（不影响桥接本身）：' + String(e && e.message || e);
      }
      return this.getStatus();
    } catch (e) {
      this.startError = String(e && e.message || e);
      this.listening = false;
      this.server = null;
      throw e;
    }
  }

  getStatus() { // @接口 返回不含令牌的安全状态（可放进 MCP 工具返回值）
    const now = Date.now();
    const alive = [];
    for (const c of this.clients.values()) {
      if (now - c.lastSeenAt <= MAX_IDLE_MS) alive.push({ clientId: c.clientId, title: c.title, idleMs: now - c.lastSeenAt });
    }
    return {
      running: Boolean(this.listening && this.server),
      host: this.host,
      port: this.port,
      url: this.port ? ('http://' + this.host + ':' + this.port) : null,
      stateFile: this.stateFile,
      alivePanels: alive,
      activeJobId: this.activeJobId,
      queuedCount: this.queue.filter((id) => this.jobs.has(id)).length,
      startError: this.startError || undefined
    };
  }

  getAuthInfo() { // @接口 显式开启桥接时返回配对信息（供用户复制进面板，不随意外传）
    return { url: this.getStatus().url, port: this.port, token: this.token };
  }

  _corsHeaders(res) {
    res.setHeader('Access-Control-Allow-Origin', '*'); // blob: 面板来源为不透明源，跨域头必须放开；真正鉴权靠令牌
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-Panel-Token');
    res.setHeader('Access-Control-Allow-Private-Network', 'true'); // 兼容 Chromium 私网访问预检（PNA）
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Connection', 'close');
  }

  _touchClient(clientId, title) {
    const id = String(clientId || '').slice(0, 80);
    if (!id) return null;
    const prev = this.clients.get(id);
    const rec = { clientId: id, title: title !== undefined ? String(title).slice(0, 120) : (prev ? prev.title : ''), lastSeenAt: Date.now() };
    this.clients.set(id, rec);
    return rec;
  }

  _touchJobClient(jobId) {
    const job = this.jobs.get(String(jobId || ''));
    if (job && job.dispatchedTo && this.clients.has(job.dispatchedTo)) {
      this.clients.get(job.dispatchedTo).lastSeenAt = Date.now();
    }
    return job || null;
  }

  _takeNextJobFor(clientId) {
    if (this.activeJobId) return null; // 单飞纪律：同一时刻只往嘉立创画布派一个活，避免两批器件叠画
    while (this.queue.length) {
      const id = this.queue.shift();
      const job = this.jobs.get(id);
      if (!job || job.done) continue;
      job.dispatchedAt = Date.now();
      job.dispatchedTo = clientId || null;
      this.activeJobId = job.id;
      return { id: job.id, kind: job.kind, payload: job.payload };
    }
    return null;
  }

  _pump() {
    if (this.activeJobId) return;
    if (!this.waiters.size) return;
    for (const w of Array.from(this.waiters)) {
      if (this.activeJobId) break;
      const job = this._takeNextJobFor(w.clientId);
      if (!job) break;
      this._finishWaiter(w, { ok: true, job });
    }
  }

  _finishWaiter(w, body) {
    if (w.done) return;
    w.done = true;
    this.waiters.delete(w);
    if (w.timer) clearTimeout(w.timer);
    if (w.req) w.req.removeAllListeners('close');
    try { w.res.socket && w.res.socket.ref && w.res.socket.ref(); } catch {}
    jsonWrite(w.res, 200, body);
    if (w.doneResolve) w.doneResolve();
  }

  async _handleRequest(req, res) {
    this._corsHeaders(res);
    if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }
    const u = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.method === 'GET' && u.pathname === '/health') {
      jsonWrite(res, 200, { ok: true, service: 'lceda-carrier-panel-bridge' });
      return;
    }

    const hdrToken = req.headers['x-panel-token'];
    const givenToken = Array.isArray(hdrToken) ? hdrToken[0] : (hdrToken || u.searchParams.get('token'));
    if (!tokenEqual(givenToken, this.token)) {
      jsonWrite(res, 401, { ok: false, code: 'BAD_TOKEN', error: '配对令牌不正确或缺失' });
      return;
    }

    if (req.method === 'GET' && u.pathname === '/status') {
      jsonWrite(res, 200, { ok: true, ...this.getStatus() });
      return;
    }

    if (req.method === 'GET' && u.pathname === '/poll') {
      const clientId = u.searchParams.get('clientId') || '';
      if (!clientId.trim()) { jsonWrite(res, 400, { ok: false, code: 'BAD_CLIENT_ID', error: '缺少 clientId' }); return; }
      this._touchClient(clientId, u.searchParams.get('title') || '');
      const job = this._takeNextJobFor(clientId);
      if (job) { jsonWrite(res, 200, { ok: true, job }); return; }
      const rawWait = Number(u.searchParams.get('waitMs'));
      const waitMs = Number.isFinite(rawWait) ? Math.max(0, Math.min(25000, rawWait)) : 20000;
      if (waitMs <= 0) { jsonWrite(res, 200, { ok: true, job: null }); return; }

      await new Promise((resolve) => {
        const w = { clientId, res, req, done: false, timer: null, doneResolve: resolve };
        w.timer = setTimeout(() => this._finishWaiter(w, { ok: true, job: null }), waitMs);
        w.timer.unref();
        req.once('close', () => this._finishWaiter(w, { ok: true, job: null }));
        this.waiters.add(w);
        // 若任务入队或其它任务完成，_pump 会调用 _finishWaiter 唤醒本 waiter
      });
      return;
    }

    if (req.method === 'POST' && u.pathname === '/progress') {
      const body = await readJsonBody(req, 1024 * 1024);
      const job = this._touchJobClient(body.jobId);
      if (job && body.message && body.heartbeat !== true) {
        job.progress.push({ t: Date.now(), message: String(body.message).slice(0, 300) });
        if (job.progress.length > 40) job.progress.splice(0, job.progress.length - 40);
      }
      jsonWrite(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && u.pathname === '/result') {
      const body = await readJsonBody(req);
      const job = this._touchJobClient(body.jobId);
      if (job && !job.done) {
        job.done = true;
        if (job.timer) clearTimeout(job.timer);
        if (this.activeJobId === job.id) this.activeJobId = null;
        this.jobs.delete(job.id);
        const idx = this.queue.indexOf(job.id);
        if (idx >= 0) this.queue.splice(idx, 1);
        jsonWrite(res, 200, { ok: true });
        job.resolve(body.result !== undefined ? body.result : { ok: body.ok !== false });
        setImmediate(() => this._pump());
        return;
      }
      jsonWrite(res, 200, { ok: true, ignored: true }); // 迟到或重复的结果直接幂等忽略
      return;
    }

    jsonWrite(res, 404, { ok: false, code: 'NOT_FOUND', error: '未知桥接路径: ' + u.pathname });
  }

  async submitJob(kind, payload, opts = {}) { // @接口 投递任务给面板并等待结果；面板不在线/超时返回带 code/hint 的结构化失败
    await this.ensureStarted(opts.port !== undefined ? { port: opts.port } : {});
    const connectWaitMs = opts.connectWaitMs !== undefined ? opts.connectWaitMs : 6000;
    const hasAlivePanel = () => {
      const now = Date.now();
      for (const c of this.clients.values()) if (now - c.lastSeenAt <= MAX_IDLE_MS) return true;
      return false;
    };

    if (!hasAlivePanel() && connectWaitMs > 0) {
      const start = Date.now();
      while (Date.now() - start < connectWaitMs && !hasAlivePanel()) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    if (!hasAlivePanel()) {
      return {
        ok: false,
        code: 'PANEL_NOT_CONNECTED',
        error: '当前没有已连接的本机扩展面板（嘉立创界面里的面板还没开启 AI 直连，或连接已断开）',
        hint: '请先在嘉立创EDA里点菜单「插排生成 → 插排与电路区块生成器...」，在面板的「AI 直连（本机桥接）」处填好本机地址和令牌并点「连接 AI 大脑」。地址与令牌在 ' + this.stateFile + '（也可调 check_environment 传 startPanelBridge:true 直接拿到）。若只是想新开一个看得见的窗口让它自动画，可改用 build_carrier_pcb 传 headless:false, keepSessionOpen:true。'
      };
    }

    const timeoutMs = opts.timeoutMs || 240000;
    return new Promise((resolve) => {
      const id = crypto.randomBytes(8).toString('hex');
      const job = {
        id,
        kind: String(kind || 'runJs'),
        payload: payload || {},
        enqueuedAt: Date.now(),
        dispatchedTo: null,
        done: false,
        progress: [],
        resolve: null,
        timer: null
      };
      job.timer = setTimeout(() => {
        if (job.done) return;
        job.done = true;
        this.jobs.delete(job.id);
        const idx = this.queue.indexOf(job.id);
        if (idx >= 0) this.queue.splice(idx, 1);
        if (this.activeJobId === job.id) this.activeJobId = null;
        this._pump();
        resolve({
          ok: false,
          code: 'PANEL_JOB_TIMEOUT',
          error: '面板任务超过 ' + Math.round(timeoutMs / 1000) + ' 秒未返回结果（超时后该任务已从队列作废，不会迟到补执行）',
          hint: '先到嘉立创窗口看一眼面板当前阶段与报错；若面板仍在跑自动布线，等它跑完即可，不要盲目把同一批器件再派一遍（防叠件叠线）。最近进度：' + job.progress.slice(-3).map((p) => p.message).join('；')
        });
      }, timeoutMs);
      job.resolve = resolve;
      this.jobs.set(id, job);
      this.queue.push(id);
      this._pump();
    });
  }

  async stop() { // @接口 关闭桥接服务并清掉所有挂起任务（主要用于测试收尾）
    for (const w of Array.from(this.waiters)) this._finishWaiter(w, { ok: true, job: null });
    this.waiters.clear();
    for (const job of Array.from(this.jobs.values())) {
      if (job.timer) clearTimeout(job.timer);
      if (!job.done) {
        job.done = true;
        job.resolve({ ok: false, code: 'BRIDGE_STOPPED', error: '桥接服务已关闭' });
      }
    }
    this.jobs.clear();
    this.queue = [];
    this.activeJobId = null;
    if (this.server) {
      const srv = this.server;
      this.server = null;
      this.listening = false;
      await new Promise((r) => srv.close(() => r()));
    }
  }
}

let sharedBridge = null;
export function getSharedPanelBridge() { // @接口 获取 MCP 进程内共享的面板桥接实例（懒加载，未用 viaPanel 不占端口）
  if (!sharedBridge) sharedBridge = new PanelBridge();
  return sharedBridge;
}
