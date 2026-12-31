const MIL = 39.37007874015748; // @内部

export function distPtSeg(px, py, x1, y1, x2, y2) { // @接口
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function cross(ax, ay, bx, by) { return ax * by - ay * bx; }

export function distSegSeg(ax1, ay1, ax2, ay2, bx1, by1, bx2, by2) { // @接口
  const o1 = cross(ax2 - ax1, ay2 - ay1, bx1 - ax1, by1 - ay1);
  const o2 = cross(ax2 - ax1, ay2 - ay1, bx2 - ax1, by2 - ay1);
  const o3 = cross(bx2 - bx1, by2 - by1, ax1 - bx1, ay1 - by1);
  const o4 = cross(bx2 - bx1, by2 - by1, ax2 - bx1, ay2 - by1);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return 0;
  if (distPtSeg(ax1, ay1, bx1, by1, bx2, by2) < 1e-9 || distPtSeg(ax2, ay2, bx1, by1, bx2, by2) < 1e-9 ||
      distPtSeg(bx1, by1, ax1, ay1, ax2, ay2) < 1e-9 || distPtSeg(bx2, by2, ax1, ay1, ax2, ay2) < 1e-9) return 0;
  return Math.min(
    distPtSeg(ax1, ay1, bx1, by1, bx2, by2), distPtSeg(ax2, ay2, bx1, by1, bx2, by2),
    distPtSeg(bx1, by1, ax1, ay1, ax2, ay2), distPtSeg(bx2, by2, ax1, ay1, ax2, ay2)
  );
}

export function padShape(p = {}) { // @接口
  const pr = typeof p.padRaw === 'string' ? JSON.parse(p.padRaw) : (p.padRaw || p.pad);
  if (Array.isArray(pr)) {
    if (pr[0] === 'RECT') return { kind: 'rect', w: pr[1] / MIL, h: pr[2] / MIL };
    if (pr[0] === 'ELLIPSE') {
      const w = pr[1] < 20 ? pr[1] : pr[1] / MIL;
      const h = pr[2] < 20 ? pr[2] : pr[2] / MIL;
      if (Math.abs(w - h) < 0.05) return { kind: 'circle', r: w / 2 };
      return { kind: 'rect', w, h };
    }
  }
  if (p.w || p.h) {
    const w = p.w || p.h, h = p.h || p.w;
    if (Math.abs(w - h) < 0.05) return { kind: 'circle', r: w / 2 };
    return { kind: 'rect', w, h };
  }
  return { kind: 'circle', r: 0.83 };
}

function segRectDist(x1, y1, x2, y2, cx, cy, w, h) { // @内部
  const rx0 = cx - w / 2, rx1 = cx + w / 2, ry0 = cy - h / 2, ry1 = cy + h / 2;
  const inside = (x, y) => x >= rx0 && x <= rx1 && y >= ry0 && y <= ry1;
  if (inside(x1, y1) || inside(x2, y2)) return 0;
  const edges = [[rx0, ry0, rx1, ry0], [rx1, ry0, rx1, ry1], [rx1, ry1, rx0, ry1], [rx0, ry1, rx0, ry0]];
  let best = Infinity;
  for (const [ax1, ay1, ax2, ay2] of edges) {
    const d = distSegSeg(x1, y1, x2, y2, ax1, ay1, ax2, ay2);
    if (d < best) best = d;
  }
  return best;
}

export function padClearDist(p, x1, y1, x2, y2, sh) { // @接口
  const s = sh || padShape(p);
  if (s.kind === 'circle') return Math.max(0, distPtSeg(p.x, p.y, x1, y1, x2, y2) - s.r);
  return segRectDist(x1, y1, x2, y2, p.x, p.y, s.w, s.h);
}

class MinHeap { // @内部
  constructor() { this.k = []; this.v = []; }
  push(key, val) {
    const k = this.k, v = this.v;
    let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= k[i]) break; const tk = k[p]; k[p] = k[i]; k[i] = tk; const tv = v[p]; v[p] = v[i]; v[i] = tv; i = p; }
  }
  pop() {
    const k = this.k, v = this.v, top = v[0], n = k.length - 1;
    k[0] = k[n]; v[0] = v[n]; k.pop(); v.pop();
    let i = 0;
    while (true) {
      const l = 2 * i + 1, r = l + 1; let s = i;
      if (l < k.length && k[l] < k[s]) s = l;
      if (r < k.length && k[r] < k[s]) s = r;
      if (s === i) break;
      const tk = k[s]; k[s] = k[i]; k[i] = tk; const tv = v[s]; v[s] = v[i]; v[i] = tv; i = s;
    }
    return top;
  }
  get size() { return this.k.length; }
}

function normalizeOb(ob = {}) { // @内部
  return {
    ...ob,
    outline: ob.outline || { x0: -100, y0: -100, x1: 100, y1: 100 },
    tracks: ob.tracks || [],
    vias: ob.vias || [],
    pads: ob.pads || [],
    m3: ob.m3 || []
  };
}

export function makeExactClear(net, widthMm, obIn, opts = {}) { // @接口
  const ob = normalizeOb(obIn);
  const CLR = opts.rasterClr ?? 0.26;
  const CLR_VIA = opts.viaClr ?? 0.24;
  const wR = widthMm / 2;
  const B = ob.outline;
  const edgeM = wR + 1.2;
  const othT = { 1: ob.tracks.filter((t) => t.net !== net && t.layer === 1), 2: ob.tracks.filter((t) => t.net !== net && t.layer === 2) };
  const othV = ob.vias.filter((v) => v.net !== net);
  const othP = ob.pads.filter((p) => p.net !== net).map((p) => ({ p, s: padShape(p) }));
  const m3 = ob.m3;

  function segClear(x1, y1, x2, y2, L, extra = 0) { // @内部
    const need = CLR + extra;
    if (x1 < B.x0 + edgeM || x2 < B.x0 + edgeM || x1 > B.x1 - edgeM || x2 > B.x1 - edgeM || y1 < B.y0 + edgeM || y2 < B.y0 + edgeM || y1 > B.y1 - edgeM || y2 > B.y1 - edgeM) return false;
    for (const t of othT[L]) {
      if (Math.max(x1, x2) < Math.min(t.x1, t.x2) - wR - t.w - need || Math.min(x1, x2) > Math.max(t.x1, t.x2) + wR + t.w + need) continue;
      if (Math.max(y1, y2) < Math.min(t.y1, t.y2) - wR - t.w - need || Math.min(y1, y2) > Math.max(t.y1, t.y2) + wR + t.w + need) continue;
      if (distSegSeg(x1, y1, x2, y2, t.x1, t.y1, t.x2, t.y2) < wR + t.w / 2 + need) return false;
    }
    for (const v of othV) {
      if (distPtSeg(v.x, v.y, x1, y1, x2, y2) < wR + v.d / 2 + need) return false;
    }
    for (const { p, s } of othP) {
      if (p.x < Math.min(x1, x2) - wR - 1.5 - need || p.x > Math.max(x1, x2) + wR + 1.5 + need) continue;
      if (p.y < Math.min(y1, y2) - wR - 1.5 - need || p.y > Math.max(y1, y2) + wR + 1.5 + need) continue;
      if (padClearDist(p, x1, y1, x2, y2, s) < wR + need) return false;
    }
    for (const h of m3) {
      if (distPtSeg(h.x, h.y, x1, y1, x2, y2) < 4.0 + wR + extra) return false;
    }
    return true;
  }

  function viaClear(x, y) { // @内部
    const rV = 0.305;
    if (x < B.x0 + 2.2 || x > B.x1 - 2.2 || y < B.y0 + 2.2 || y > B.y1 - 2.2) return false;
    for (const L of [1, 2]) {
      for (const t of othT[L]) {
        if (distPtSeg(x, y, t.x1, t.y1, t.x2, t.y2) < rV + t.w / 2 + CLR_VIA) return false;
      }
    }
    for (const v of ob.vias) {
      if (Math.hypot(x - v.x, y - v.y) < rV + v.d / 2 + CLR_VIA + (v.net === net ? 0.45 : 0)) return false;
    }
    for (const p of ob.pads) {
      if (p.net === net) { if (Math.hypot(x - p.x, y - p.y) < 1.45) return false; } else {
        const s = padShape(p);
        if (padClearDist(p, x, y, x, y, s) < rV + CLR_VIA) return false;
      }
    }
    for (const h of m3) if (Math.hypot(x - h.x, y - h.y) < 4.0 + rV) return false;
    return true;
  }

  return { segClear, viaClear, wR };
}

// 稀疏八方向直线布线：车道坐标仅来自锚点、障碍偏移线与节距网格（按 minSep 去重），不铺稠密网格。
export function routeOcto(net, srcItems = [], dstItems = [], widthMm, obIn, opts = {}) { // @接口
  if (!srcItems.length || !dstItems.length || !(widthMm > 0)) return null;
  const ob = normalizeOb(obIn);
  const allowVias = opts.allowVias ?? true;
  const clr = makeExactClear(net, widthMm, ob, opts);
  const { segClear, viaClear } = clr;
  const VIA_COST = opts.viaCost ?? 30;
  const TURN45 = opts.turn45 ?? 3.5;
  const TURN90 = opts.turn90 ?? 8;
  const PITCH = opts.pitch ?? 2.54;
  const B = ob.outline;

  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  const anchors = [];
  const collect = (items, isDst) => {
    for (const it of items) {
      if (it.kind === 'pad' || it.kind === 'via') {
        anchors.push({ x: +it.x.toFixed(3), y: +it.y.toFixed(3), layers: it.layers || [1, 2], isDst });
        minX = Math.min(minX, it.x); maxX = Math.max(maxX, it.x); minY = Math.min(minY, it.y); maxY = Math.max(maxY, it.y);
      } else if (it.kind === 'track') {
        const len = Math.hypot(it.x2 - it.x1, it.y2 - it.y1);
        const n = Math.max(1, Math.ceil(len / (opts.trackSampleStep ?? 2.5)));
        for (let i = 0; i <= n; i++) {
          const x = +(it.x1 + (it.x2 - it.x1) * i / n).toFixed(3), y = +(it.y1 + (it.y2 - it.y1) * i / n).toFixed(3);
          anchors.push({ x, y, layers: it.layers || [it.layer || 1], isDst, trk: it });
          minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        }
      }
    }
  };
  collect(srcItems, false);
  collect(dstItems, true);
  if (!anchors.length) return null;

  const margin = opts.padBox ?? 28;
  const x0 = Math.max(B.x0 + widthMm / 2 + 1.5, minX - margin), x1 = Math.min(B.x1 - widthMm / 2 - 1.5, maxX + margin);
  const y0 = Math.max(B.y0 + widthMm / 2 + 1.5, minY - margin), y1 = Math.min(B.y1 - widthMm / 2 - 1.5, maxY + margin);

  const wR = widthMm / 2, CLR = opts.rasterClr ?? 0.26;
  const xCand = [], yCand = [];
  const pushPair = (arr, v, prio) => { if (v >= x0 - 0.01 && v <= x1 + 0.01 || arr === yCand) { const mn = arr === yCand ? y0 : x0, mx = arr === yCand ? y1 : x1; if (v >= mn - 0.01 && v <= mx + 0.01) arr.push({ v: +v.toFixed(3), prio }); } };
  for (const a of anchors) { pushPair(xCand, a.x, 0); pushPair(yCand, a.y, 0); }
  for (const p of ob.pads) {
    const off = wR + 0.86 + CLR + 0.08;
    for (const dx of [0, -off, off, -(off + 0.6), off + 0.6]) { pushPair(xCand, p.x + dx, 1); pushPair(yCand, p.y + dx, 1); }
  }
  for (const t of ob.tracks) {
    const off = wR + t.w / 2 + CLR + 0.08;
    for (const xx of [t.x1, t.x2]) for (const dx of [0, -off, off]) pushPair(xCand, xx + dx, 2);
    for (const yy of [t.y1, t.y2]) for (const dy of [0, -off, off]) pushPair(yCand, yy + dy, 2);
  }
  for (const v of ob.vias) { const off = wR + 0.31 + CLR + 0.08; for (const d of [0, -off, off]) { pushPair(xCand, v.x + d, 2); pushPair(yCand, v.y + d, 2); } }
  for (let x = Math.ceil(x0 / PITCH) * PITCH; x <= x1 + 1e-6; x += PITCH) pushPair(xCand, x, 3);
  for (let y = Math.ceil(y0 / PITCH) * PITCH; y <= y1 + 1e-6; y += PITCH) pushPair(yCand, y, 3);
  const dedupePrio = (arr, minSep) => { // @内部
    arr.sort((a, b) => a.prio - b.prio);
    const chosen = [];
    for (const c of arr) {
      if (!chosen.some((o) => Math.abs(o.v - c.v) < minSep - 1e-4)) chosen.push(c);
    }
    return chosen.map((c) => c.v).sort((a, b) => a - b);
  };
  const minSep = opts.minSep ?? 0.5;
  const xs = dedupePrio(xCand, minSep), ys = dedupePrio(yCand, minSep);

  const vx = [], vy = [];
  const keyIdx = new Map();
  const vid = (ix, iy) => ix * 100000 + iy;
  for (let ix = 0; ix < xs.length; ix++) {
    for (let iy = 0; iy < ys.length; iy++) {
      const x = xs[ix], y = ys[iy];
      if (segClear(x, y, x, y, 1) || segClear(x, y, x, y, 2)) {
        keyIdx.set(vid(ix, iy), vx.length);
        vx.push(x); vy.push(y);
      }
    }
  }
  const V = vx.length;
  if (!V) return null;
  const viaOk = new Uint8Array(V);
  if (allowVias) for (let i = 0; i < V; i++) if (viaClear(vx[i], vy[i])) viaOk[i] = 1;

  const adj = Array.from({ length: V }, () => []);
  const groups = new Map();
  for (let i = 0; i < V; i++) {
    const keys = ['r' + vy[i], 'c' + vx[i], 'd' + (vx[i] - vy[i]).toFixed(3), 's' + (vx[i] + vy[i]).toFixed(3)];
    for (const k of keys) { let arr = groups.get(k); if (!arr) groups.set(k, arr = []); arr.push(i); }
  }
  const edgeCache = new Map();
  const getEdge = (a, b) => { // @内部
    const k = a < b ? a * V + b : b * V + a;
    let e = edgeCache.get(k);
    if (e !== undefined) return e;
    const dx = vx[b] - vx[a], dy = vy[b] - vy[a], len = Math.hypot(dx, dy);
    let dir = -1;
    if (Math.abs(dy) < 1e-3) dir = dx > 0 ? 0 : 4;
    else if (Math.abs(dx) < 1e-3) dir = dy > 0 ? 2 : 6;
    else if (Math.abs(Math.abs(dx) - Math.abs(dy)) < 0.01) {
      if (dx > 0 && dy > 0) dir = 1; else if (dx < 0 && dy < 0) dir = 5; else if (dx > 0) dir = 7; else dir = 3;
    }
    if (dir < 0 || len < 0.05) { edgeCache.set(k, null); return null; }
    let mask = 0;
    if (segClear(vx[a], vy[a], vx[b], vy[b], 1)) mask |= 1;
    if (segClear(vx[a], vy[a], vx[b], vy[b], 2)) mask |= 2;
    e = mask ? { a, b, dir, len, mask } : null;
    edgeCache.set(k, e);
    return e;
  };

  for (const arr of groups.values()) {
    arr.sort((a, b) => (vx[a] - vx[b]) || (vy[a] - vy[b]));
    for (let ii = 0; ii < arr.length; ii++) {
      const a = arr[ii];
      for (let jj = ii + 1; jj < Math.min(arr.length, ii + 45); jj++) {
        const b = arr[jj];
        const e = getEdge(a, b);
        if (!e) continue;
        adj[a].push(e);
        adj[b].push({ a: b, b: a, dir: (e.dir + 4) % 8, len: e.len, mask: e.mask });
      }
    }
  }

  const S = V * 2 * 9;
  const gScore = new Float64Array(S).fill(Infinity);
  const closed = new Uint8Array(S);
  const cameFrom = new Int32Array(S).fill(-1);
  const viaAt = new Uint8Array(S);
  const heap = new MinHeap();

  const nearestCoord = (arr, v) => { // @内部
    let lo = 0, hi = arr.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m] === v) return m; if (arr[m] < v) lo = m + 1; else hi = m - 1; }
    const c = lo < arr.length ? lo : arr.length - 1, d = lo > 0 ? lo - 1 : 0;
    return Math.abs(arr[c] - v) < Math.abs(arr[d] - v) ? c : d;
  };
  const anchorV = (a) => { // @内部
    const ix = nearestCoord(xs, a.x), iy = nearestCoord(ys, a.y);
    if (Math.abs(xs[ix] - a.x) > 0.01 || Math.abs(ys[iy] - a.y) > 0.01) return undefined;
    return keyIdx.get(vid(ix, iy));
  };
  const isGoal = (vi, li) => { // @内部
    for (const L of [1, 2]) if ((li + 1) === L) {
      for (const a of anchors) if (a.isDst && a.layers.includes(L) && Math.abs(a.x - vx[vi]) < 0.02 && Math.abs(a.y - vy[vi]) < 0.02) return true;
    }
    return false;
  };

  for (const a of anchors) {
    if (a.isDst) continue;
    const vi = anchorV(a);
    if (vi === undefined) continue;
    for (const L of a.layers) {
      const li = L - 1;
      const s = (vi * 2 + li) * 9 + 8;
      if (gScore[s] > 0) { gScore[s] = 0; heap.push(0, s); }
    }
  }

  const turnPen = (pd, d) => { // @内部 禁转 >90°（135°/180° 一律拒绝），只允许直行、45°、90°
    if (pd === 8 || pd === d) return 0;
    let diff = Math.abs(d - pd); if (diff > 4) diff = 8 - diff;
    if (diff === 0) return 0;
    if (diff >= 3) return Infinity;
    return diff === 1 ? TURN45 : TURN90;
  };

  let goalState = -1;
  while (heap.size) {
    const s = heap.pop();
    if (closed[s]) continue;
    closed[s] = 1;
    const st = Math.floor(s / 9), pd = s - st * 9, li = st % 2, vi = Math.floor(st / 2);
    if (isGoal(vi, li)) { goalState = s; break; }
    const g = gScore[s];
    for (const e of adj[vi]) {
      if (!(e.mask & (1 << li))) continue;
      const tc = turnPen(pd, e.dir);
      if (!isFinite(tc)) continue;
      const ns = (e.b * 2 + li) * 9 + e.dir;
      if (closed[ns]) continue;
      const ng = g + e.len + tc;
      if (ng < gScore[ns]) { gScore[ns] = ng; cameFrom[ns] = s; heap.push(ng, ns); }
    }
    if (allowVias && viaOk[vi]) {
      const oli = 1 - li, os = (vi * 2 + oli) * 9 + pd;
      if (!closed[os]) {
        const ng = g + VIA_COST;
        if (ng < gScore[os]) { gScore[os] = ng; cameFrom[os] = s; viaAt[os] = 1; heap.push(ng, os); }
      }
    }
  }
  if (goalState < 0) return null;

  const rawPts = [];
  for (let s = goalState; s !== -1; s = cameFrom[s]) {
    const st = Math.floor(s / 9), li = st % 2, vi = Math.floor(st / 2);
    rawPts.push({ x: vx[vi], y: vy[vi], layer: li + 1, viaAfter: viaAt[s] === 1 });
  }
  rawPts.reverse();
  const chain = [];
  const viaList = [];
  let curLayer = rawPts[0].layer;
  for (const rp of rawPts) {
    if (rp.viaAfter) {
      curLayer = curLayer === 1 ? 2 : 1;
      viaList.push({ x: rp.x, y: rp.y });
    }
    if (!chain.length || Math.hypot(chain[chain.length - 1].x - rp.x, chain[chain.length - 1].y - rp.y) > 1e-4 || chain[chain.length - 1].layer !== curLayer) {
      chain.push({ x: rp.x, y: rp.y, layer: curLayer });
    }
  }

  const cleanCollinear = (pts) => { // @内部
    const out = [];
    for (const p of pts) {
      if (out.length && Math.hypot(p.x - out[out.length - 1].x, p.y - out[out.length - 1].y) < 0.01 && p.layer === out[out.length - 1].layer) continue;
      if (out.length >= 2) {
        const a = out[out.length - 2], b = out[out.length - 1];
        if (b.layer === p.layer && ((Math.abs(a.x - b.x) < 1e-3 && Math.abs(b.x - p.x) < 1e-3) || (Math.abs(a.y - b.y) < 1e-3 && Math.abs(b.y - p.y) < 1e-3) || (Math.abs(Math.abs(a.x - b.x) - Math.abs(a.y - b.y)) < 0.02 && Math.abs(Math.abs(b.x - p.x) - Math.abs(b.y - p.y)) < 0.02))) {
          const crossV = (b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x);
          const dot = (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y);
          if (Math.abs(crossV) < 0.05 && dot > 0) out.pop();
        }
      }
      out.push(p);
    }
    return out;
  };
  const pts = cleanCollinear(chain);

  for (let i = 0; i < viaList.length; i++) for (let j = i + 1; j < viaList.length; j++) {
    if (Math.hypot(viaList[i].x - viaList[j].x, viaList[i].y - viaList[j].y) < 1.4) return null;
  }

  const segs = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y;
    const okDir = Math.abs(dx) < 0.01 || Math.abs(dy) < 0.01 || Math.abs(Math.abs(dx) - Math.abs(dy)) < 0.02;
    if (Math.hypot(dx, dy) < 0.01) continue;
    if (!okDir) return null;
    if (!segClear(a.x, a.y, b.x, b.y, a.layer)) return null;
    segs.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, layer: a.layer });
  }
  const lengthMm = +segs.reduce((s, t) => s + Math.hypot(t.x2 - t.x1, t.y2 - t.y1), 0).toFixed(2);
  return { net, widthMm, widthMil: Math.round(widthMm / 0.0254), segs, vias: viaList, lengthMm };
}

export const routeVisOcto = routeOcto; // @接口

export function padOffsetAnchors(x, y, opts = {}) { // @接口
  const off = opts.offsetMm !== undefined ? Number(opts.offsetMm) : 0.7;
  const layers = opts.layers || [1, 2];
  const out = [];
  if (opts.includeCenter !== false) out.push({ kind: 'pad', layers, x, y });
  const d = +(off * Math.SQRT1_2).toFixed(3);
  const deltas = [[0, off], [0, -off], [off, 0], [-off, 0], [d, d], [-d, d], [d, -d], [-d, -d]];
  for (const [dx, dy] of deltas) {
    out.push({ kind: 'pad', layers, x: +(x + dx).toFixed(3), y: +(y + dy).toFixed(3) });
  }
  return out;
}

function padLayersOf(p) { // @内部
  if (Array.isArray(p.layers) && p.layers.length) return p.layers;
  if (p.throughHole === true || p.plated === true || p.met === true || Number(p.layer) === 12) return [1, 2];
  return [Number(p.layer) === 2 ? 2 : 1];
}

function toRouteItem(it) { // @内部
  if (it.kind === 'track') return { kind: 'track', layers: [it.layer || (it.layers && it.layers[0]) || 1], layer: it.layer || 1, x1: it.x1, y1: it.y1, x2: it.x2, y2: it.y2, w: it.w || 0.5 };
  return { kind: it.kind || 'pad', layers: it.layers || [1, 2], x: it.x, y: it.y };
}

export function netCopperComponents(net, obIn) { // @接口
  const ob = normalizeOb(obIn);
  const items = [];
  for (const t of ob.tracks) if (t.net === net) items.push({ kind: 'track', layers: [t.layer], layer: t.layer, x1: t.x1, y1: t.y1, x2: t.x2, y2: t.y2, w: t.w || 0.3, ref: t });
  for (const v of ob.vias) if (v.net === net) items.push({ kind: 'via', layers: [1, 2], x: v.x, y: v.y, r: (v.d || 0.61) / 2, ref: v });
  for (const p of ob.pads) if (p.net === net && p.pad !== false) {
    const s = padShape(p);
    items.push({ kind: 'pad', layers: padLayersOf(p), x: p.x, y: p.y, r: s.kind === 'circle' ? s.r : Math.min(s.w, s.h) / 2, ref: p });
  }
  const n = items.length;
  const par = Array.from({ length: n }, (_, i) => i);
  const find = (i) => par[i] === i ? i : (par[i] = find(par[i]));
  const uni = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) par[rb] = ra; };
  const touch = (A, B) => { // @内部
    if (!A.layers.some((l) => B.layers.includes(l))) return false;
    if (A.kind === 'track' && B.kind === 'track') return distSegSeg(A.x1, A.y1, A.x2, A.y2, B.x1, B.y1, B.x2, B.y2) <= (A.w + B.w) / 2 + 0.01;
    if (A.kind === 'track' || B.kind === 'track') {
      const T = A.kind === 'track' ? A : B, O = A.kind === 'track' ? B : A;
      return distPtSeg(O.x, O.y, T.x1, T.y1, T.x2, T.y2) <= T.w / 2 + O.r + 0.01;
    }
    return Math.hypot(A.x - B.x, A.y - B.y) <= A.r + B.r + 0.01;
  };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (touch(items[i], items[j])) uni(i, j);
  const groups = new Map();
  for (let i = 0; i < n; i++) { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(items[i]); }
  return [...groups.values()];
}

export function branchTargetsForOtherIslands(net, srcPoint, ob) { // @接口
  const comps = netCopperComponents(net, ob);
  const out = [];
  for (const c of comps) {
    const containsSrc = c.some((it) => it.kind !== 'track'
      ? Math.hypot(it.x - srcPoint.x, it.y - srcPoint.y) < 0.05
      : distPtSeg(srcPoint.x, srcPoint.y, it.x1, it.y1, it.x2, it.y2) < 0.05);
    if (!containsSrc) out.push(...c.map(toRouteItem));
  }
  return out;
}

export function expandSourceAnchors(items, opts = {}) { // @接口
  const out = [];
  for (const it of items) {
    if (it.kind === 'pad') out.push(...padOffsetAnchors(it.x, it.y, { layers: it.layers, offsetMm: opts.anchorOffsetMm || 0.7 }));
    else out.push(toRouteItem(it));
  }
  return out;
}

export function planNetRoutes(net, widthListMm = [0.5], obIn, opts = {}) { // @接口
  const ob = normalizeOb(obIn);
  const wob = { ...ob, tracks: ob.tracks.slice(), vias: ob.vias.slice() };
  const tracksNew = [], viasNew = [], routes = [];
  const tries = Array.isArray(opts.tries) && opts.tries.length ? opts.tries : [{}];
  const widths = (Array.isArray(widthListMm) && widthListMm.length ? widthListMm : [0.5]);
  const viaD = opts.viaDiameterMm || 0.61;

  for (let round = 0; round < (opts.maxRounds || 12); round++) {
    const comps = netCopperComponents(net, wob);
    if (comps.length <= 1) return { ok: true, net, tracksNew, viasNew, routes };
    comps.sort((a, b) => (b.filter((i) => i.kind === 'pad').length - a.filter((i) => i.kind === 'pad').length) || (b.length - a.length));
    const srcComp = comps[1];
    const dstItems = [];
    for (let ci = 0; ci < comps.length; ci++) if (ci !== 1) dstItems.push(...comps[ci].map(toRouteItem));
    if (!dstItems.length) break;
    const srcItems = expandSourceAnchors(srcComp, opts);

    let best = null, bestScore = Infinity;
    for (const wm of widths) {
      for (const cfg of tries) {
        const o = { viaCost: 40, turn45: 6, turn90: 14, pitch: 2.54, rasterClr: 0.25, viaClr: 0.25, minSep: 0.5, ...opts, ...cfg };
        delete o.tries;
        delete o.anchorOffsetMm;
        const r = routeOcto(net, srcItems, dstItems, wm, wob, o);
        if (r && r.segs.length) {
          const score = r.segs.length * 18 + r.vias.length * 22 + r.lengthMm;
          if (score < bestScore) { best = r; bestScore = score; }
        }
      }
      if (best) break;
    }
    if (!best) return { ok: false, net, tracksNew, viasNew, routes, failedRemainingIslands: comps.length };
    for (const s of best.segs) {
      const t = { net, layer: s.layer, x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, w: best.widthMm };
      tracksNew.push(t); wob.tracks.push(t);
    }
    for (const v of best.vias) {
      const nv = { net, x: v.x, y: v.y, d: viaD };
      viasNew.push(nv); wob.vias.push(nv);
    }
    routes.push(best);
  }
  return { ok: netCopperComponents(net, wob).length <= 1, net, tracksNew, viasNew, routes };
}
