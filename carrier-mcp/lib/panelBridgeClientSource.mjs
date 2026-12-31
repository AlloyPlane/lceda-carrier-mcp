// 跑在嘉立创 .eext 面板 iframe（普通网页环境）里的 AI 直连客户端。
// 这里不依赖任何 Node 模块，函数可独立序列化内联进 iframe HTML：
// 面板通过原生 fetch 主动长轮询本机桥接服务取任务，直接调注入的 window.eda 在眼前的画布上干活。

function panelBridgeClientFactory(opts) {
  opts = opts || {};
  const url = String(opts.url || ('http://127.0.0.1:' + String(opts.port || 19327))).replace(/\/+$/, '');
  const token = String(opts.token || '');
  const clientId = String(opts.clientId || ('panel-' + Math.random().toString(36).slice(2, 10)));
  const title = String(opts.title || '插排与电路区块生成器');
  const pollWaitMs = Number(opts.pollWaitMs) || 20000;
  const onStatus = typeof opts.onStatus === 'function' ? opts.onStatus : function () {};
  const fetchImpl = opts.fetch || ((...args) => globalThis.fetch(...args));
  const AbortCtor = opts.AbortController || globalThis.AbortController;
  const setTO = opts.setTimeout || function (fn, ms) { return setTimeout(fn, ms); };
  const clearTO = opts.clearTimeout || function (id) { clearTimeout(id); };
  const setIV = opts.setInterval || function (fn, ms) { return setInterval(fn, ms); };
  const clearIV = opts.clearInterval || function (id) { clearInterval(id); };
  const AsyncFn = opts.AsyncFunction || Object.getPrototypeOf(async function () {}).constructor;

  const state = { running: false, phase: 'idle', currentJobId: null, lastError: null, backoffMs: 2000, jobsDone: 0 };
  let currentController = null;
  let sleepWake = null;

  function emit(msg) {
    state.lastMessage = String(msg || '');
    try { onStatus(state.lastMessage, { ...state }); } catch (e) {}
  }

  function sleep(ms) {
    return new Promise((resolve) => {
      const t = setTO(() => { if (sleepWake === w) sleepWake = null; resolve(); }, ms);
      const w = function () { clearTO(t); resolve(); };
      sleepWake = w;
    });
  }

  async function requestJson(path, init, timeoutMs) {
    const ctrl = new AbortCtor();
    currentController = ctrl;
    const t = setTO(() => { try { ctrl.abort(); } catch (e) {} }, timeoutMs || 30000);
    try {
      const r = await fetchImpl(url + path, {
        method: (init && init.method) || 'GET',
        headers: Object.assign({ 'X-Panel-Token': token }, (init && init.headers) || {}),
        body: init && init.body,
        signal: ctrl.signal
      });
      const text = await r.text();
      if (!r.ok) {
        let parsedErr = null;
        try { parsedErr = JSON.parse(text); } catch (e) {}
        const err = new Error((parsedErr && parsedErr.error) || ('HTTP ' + r.status));
        err.status = r.status;
        err.code = (parsedErr && parsedErr.code) || '';
        throw err;
      }
      return text ? JSON.parse(text) : {};
    } finally {
      clearTO(t);
      if (currentController === ctrl) currentController = null;
    }
  }

  function postProgress(jobId, message, heartbeat) {
    return requestJson('/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId: jobId, message: message || '', heartbeat: heartbeat === true })
    }, 15000).catch(function () {});
  }

  function bytesToBase64(bytes) {
    const table = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
      const n = (a << 16) | (b << 8) | c;
      out += table[(n >>> 18) & 63] + table[(n >>> 12) & 63] + (i + 1 < bytes.length ? table[(n >>> 6) & 63] : '=') + (i + 2 < bytes.length ? table[n & 63] : '=');
    }
    return out;
  }

  async function buildScreenshotDataUrl(blob) {
    if (!blob || typeof blob.arrayBuffer !== 'function') return null;
    try {
      const buf = new Uint8Array(await blob.arrayBuffer());
      if (!buf.length) return null;
      const mime = blob.type || 'image/png';
      return 'data:' + mime + ';base64,' + bytesToBase64(buf);
    } catch (e) {
      return null;
    }
  }

  async function execJob(job) { // @内部 在面板内直接执行一类任务（ping / runJs / build）
    const edaObj = opts.eda || (typeof window !== 'undefined' ? window.eda : null);
    const jobPayload = job.payload || {};
    if (job.kind === 'ping') {
      let projectInfo = null, projectErr = null, boards = null;
      try { if (edaObj && edaObj.dmt_Project) projectInfo = await edaObj.dmt_Project.getCurrentProjectInfo(); } catch (e) { projectErr = String(e && e.message || e); }
      try { if (edaObj && edaObj.dmt_Board) boards = await edaObj.dmt_Board.getAllBoardsInfo(); } catch (e) {}
      return { ok: true, value: { pong: true, hasEda: Boolean(edaObj), projectInfo: projectInfo || null, projectErr: projectErr, boards: boards || null, ts: Date.now() } };
    }
    if (job.kind === 'runJs') {
      if (!edaObj) return { ok: false, code: 'EDA_NOT_READY', error: '面板尚未拿到 window.eda，请通过扩展菜单重新打开面板' };
      const code = String(jobPayload.code || '');
      if (!code.trim()) return { ok: false, code: 'EMPTY_CODE', error: 'runJs 任务缺少 code' };
      const fn = new AsyncFn('eda', '__CLI__', code);
      const value = await fn(edaObj, { args: jobPayload.args || {} });
      return { ok: true, value: value === undefined ? null : value };
    }
    if (job.kind === 'build') {
      const logicObj = opts.logic || (typeof CarrierLogic !== 'undefined' ? CarrierLogic : null);
      const basePacks = opts.packs || (typeof CARRIER_PACKS !== 'undefined' ? CARRIER_PACKS : {});
      if (!edaObj) return { ok: false, code: 'EDA_NOT_READY', error: '面板尚未拿到 window.eda' };
      if (!logicObj || typeof logicObj.runBuild !== 'function') return { ok: false, code: 'LOGIC_MISSING', error: '面板内缺少 CarrierLogic.runBuild' };
      if (!jobPayload.plan || typeof jobPayload.plan !== 'object') return { ok: false, code: 'BAD_PLAN', error: 'build 任务缺少 plan 对象' };
      const mergedPacks = Object.assign({}, basePacks, jobPayload.packs || {});
      const runOpts = Object.assign({}, jobPayload.options || {}, {
        // 安全红线：默认强制新建工程，绝不在用户当前已打开的工程里追加器件（除非本客户端显式开启 allowCurrentProject）
        mode: (opts.allowCurrentProject === true && jobPayload.options && jobPayload.options.mode === 'current') ? 'current' : 'new',
        onProgress: function (t) { emit(String(t || '')); postProgress(job.id, String(t || ''), false); }
      });
      const res = await logicObj.runBuild(edaObj, jobPayload.plan, mergedPacks, runOpts);
      const out = res && typeof res === 'object' ? Object.assign({}, res) : { ok: false, error: 'runBuild 未返回对象' };
      if (out._screenshotBlob) {
        const dataUrl = await buildScreenshotDataUrl(out._screenshotBlob);
        if (dataUrl) out.screenshotDataUrl = dataUrl;
        delete out._screenshotBlob;
      }
      return out;
    }
    return { ok: false, code: 'UNKNOWN_PANEL_JOB', error: '不支持的任务类型: ' + job.kind };
  }

  async function runOneJob(job) {
    state.phase = 'busy';
    state.currentJobId = job.id;
    emit('收到 AI 指令（' + job.kind + '），正在当前嘉立创窗口内执行…');
    const hbTimer = setIV(function () { postProgress(job.id, '', true); }, 10000);
    let result = null;
    try {
      result = await execJob(job);
    } catch (err) {
      result = { ok: false, code: 'JOB_EXCEPTION', error: String(err && err.stack || err && err.message || err) };
    } finally {
      clearIV(hbTimer);
    }
    let bodyStr = '';
    try {
      bodyStr = JSON.stringify({ jobId: job.id, result: result === undefined ? null : result });
    } catch (serErr) {
      bodyStr = JSON.stringify({ jobId: job.id, result: { ok: false, code: 'RESULT_NOT_SERIALIZABLE', error: String(serErr && serErr.message || serErr) } });
    }
    try {
      await requestJson('/result', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: bodyStr }, 60000);
    } catch (postErr) {
      emit('结果回传桥接服务失败（若超时未完成，AI 侧可能已判超时，请勿盲目重复派单）：' + String(postErr && postErr.message || postErr));
    }
    state.jobsDone += 1;
    state.currentJobId = null;
    state.phase = 'polling';
  }

  async function loop() {
    while (state.running) {
      try {
        state.phase = 'polling';
        emit('已连接 AI 大脑，正在监听指令（窗口请保持打开）…');
        const body = await requestJson(
          '/poll?clientId=' + encodeURIComponent(clientId) + '&title=' + encodeURIComponent(title) + '&waitMs=' + encodeURIComponent(String(pollWaitMs)),
          { method: 'GET' },
          pollWaitMs + 10000
        );
        state.backoffMs = 2000;
        const job = body && body.job;
        if (job && job.id) await runOneJob(job);
      } catch (err) {
        if (!state.running) return;
        if (err && (err.status === 401 || err.code === 'BAD_TOKEN')) {
          state.phase = 'bad-token';
          emit('配对令牌不正确，已停止连接。请核对令牌后重新点「连接 AI 大脑」。');
          stop();
          return;
        }
        state.phase = 'reconnecting';
        state.lastError = String(err && err.message || err);
        emit('暂时连不上本机桥接服务（' + state.lastError + '），' + Math.round(state.backoffMs / 1000) + ' 秒后重试…');
        await sleep(state.backoffMs);
        state.backoffMs = Math.min(Math.round(state.backoffMs * 1.5), 15000);
      }
    }
  }

  function start() {
    if (state.running) return controller;
    state.running = true;
    state.lastError = null;
    state.backoffMs = 2000;
    setTO(function () { loop(); }, 0);
    return controller;
  }

  function stop() {
    state.running = false;
    if (currentController) { try { currentController.abort(); } catch (e) {} currentController = null; }
    if (sleepWake) { const w = sleepWake; sleepWake = null; w(); }
    state.phase = 'stopped';
    state.currentJobId = null;
    emit('AI 直连已断开');
    return controller;
  }

  const controller = { start: start, stop: stop, getState: function () { return Object.assign({}, state); }, clientId: clientId };
  return controller;
}

export { panelBridgeClientFactory }; // @接口 面板客户端工厂（可直接调用，也可序列化进面板 HTML）

export const PANEL_BRIDGE_CLIENT_SOURCE = // @接口 注入到 .eext 面板 HTML 的纯 JS 源码字符串（挂载 window.CarrierPanelBridge.createClient）
  '(function(){ window.CarrierPanelBridge = { createClient: ' + panelBridgeClientFactory.toString() + ' }; })();\n';
