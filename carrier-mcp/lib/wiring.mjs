import { pinCountOfInstance, signalsOfPack } from './packs.mjs';
import { computeLayoutChecks } from './layoutRules.mjs';
import { computeElectricalChecks } from './electricalRules.mjs';
import { computeWiringChecks } from './wiringIntent.mjs';

export const MIL_PER_MM = 39.37007874015748;
export const MM_PER_MIL = 1 / MIL_PER_MM;
export const HIGH_CURRENT_NETS = ['B+', 'B-', 'M+', 'M-'];

function isHighCurrentNet(name) {
  const t = String(name || '').trim().toUpperCase().replace(/\s+/g, '');
  return HIGH_CURRENT_NETS.includes(t);
}

function uniq(arr) {
  return [...new Set(arr)];
}

export function resolveSelector(slotPlan, pack, selectorRaw) {
  const selector = String(selectorRaw);
  const out = [];
  const instances = pack.instances;

  const pushPin = (inst, instIndex, num) => {
    const name = inst.pinMap[String(num)];
    out.push({
      slotId: slotPlan.id,
      instIndex,
      subKey: inst.subKey,
      pinNumber: String(num),
      signalName: name === undefined ? null : name,
      key: slotPlan.id + '#' + inst.subKey + '#' + String(num)
    });
  };

  const bySubAndNum = (subKey, num) => {
    const idx = instances.findIndex((x) => x.subKey === subKey);
    if (idx < 0) return false;
    const mp = instances[idx].pinMap || {};
    if (!(String(num) in mp)) return false;
    pushPin(instances[idx], idx, String(num));
    return true;
  };

  let m;
  if ((m = selector.match(/^([^.]+)\.(\d+)$/)) || (m = selector.match(/^([^.]+):(\d+)$/))) {
    if (bySubAndNum(m[1], m[2])) return out;
    return { error: '槽位 ' + slotPlan.id + ' 的子件 ' + m[1] + ' 没有脚号 ' + m[2] };
  }
  if (/^\d+$/.test(selector)) {
    if (instances.length > 1) {
      return { error: '模块包 ' + pack.id + ' 有多个排母/器件（' + instances.map((x) => x.subKey).join(',') + '），按脚号指定时请写 子件key.脚号，例如 ' + slotPlan.id + '.' + instances[0].subKey + '.' + selector };
    }
    if (bySubAndNum(instances[0].subKey, selector)) return out;
    return { error: '槽位 ' + slotPlan.id + ' 没有脚号 ' + selector + '（可用脚号: ' + Object.keys(instances[0].pinMap).join(',') + '）' };
  }

  // signal name lookup (with pinAliases and GPIO prefix convenience)
  let wanted = selector;
  if (pack.pinAliases && pack.pinAliases[wanted]) wanted = pack.pinAliases[wanted];
  for (const [instIdx, inst] of instances.entries()) {
    for (const [num, sig] of Object.entries(inst.pinMap || {})) {
      if (sig === null || sig === undefined || sig === '') continue;
      const s = String(sig);
      if (s === wanted || s.toLowerCase() === wanted.toLowerCase()) pushPin(inst, instIdx, num);
      else if (s === 'IO' + wanted.replace(/^GPIO/i, '') && /^GPIO/i.test(wanted)) pushPin(inst, instIdx, num);
    }
  }
  if (out.length) return out;
  return { error: '槽位 ' + slotPlan.id + ' 找不到信号或引脚 "' + selector + '"。可选信号名: ' + signalsOfPack(pack).join(', ') + '；也可按脚号写 "' + slotPlan.id + (instances.length > 1 ? '.' + instances[0].subKey : '') + '.<脚号>"' };
}

// Normalize a wiring plan into a fresh deep copy without mutating the input.
// Expands object shorthand nets: { "GND": ["主控.GND", ...] } into [{ name, pins: [...] }].
export function normalizeWiringPlan(rawPlan) {
  let p;
  try {
    p = typeof structuredClone === 'function' ? structuredClone(rawPlan) : JSON.parse(JSON.stringify(rawPlan));
  } catch {
    p = rawPlan && typeof rawPlan === 'object' ? { ...rawPlan } : rawPlan;
  }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return p;

  const rawNets = p.nets;
  if (rawNets === undefined || rawNets === null) {
    p.nets = [];
  } else if (Array.isArray(rawNets)) {
    p.nets = rawNets.map((n) => {
      if (!n || typeof n !== 'object' || Array.isArray(n)) return n;
      const out = { ...n };
      const list = n.pins || n.connect || n.endpoints;
      out.pins = list;
      return out;
    });
  } else if (typeof rawNets === 'object') {
    p.nets = Object.entries(rawNets).map(([name, val]) => {
      const item = { name, pins: val };
      if (!Array.isArray(val)) {
        Object.defineProperty(item, '__badPinsType', { value: true, enumerable: false });
      }
      return item;
    });
  }
  // Non-object, non-array nets (string/number/boolean) are left as-is so validateWiringTable reports a clean error.
  return p;
}

function toPackMap(packMap) {
  let m = packMap && packMap.byId !== undefined ? packMap.byId : packMap;
  if (m instanceof Map) return m;
  if (m && typeof m === 'object') return new Map(Object.entries(m));
  return new Map();
}

export function validateWiringTable(rawPlan, rawPackMap) { // @接口
  const packMap = toPackMap(rawPackMap);
  const p = normalizeWiringPlan(rawPlan);
  const errors = [];
  const warnings = [];
  const issues = []; // structured, machine-fixable hints (additive; errors/warnings unchanged)
  const resolvedNets = new Map(); // netName -> array of pin objs
  const pinOwner = new Map(); // pinKey -> netName

  if (!p || typeof p !== 'object' || Array.isArray(p)) {
    return { ok: false, errors: ['连线表必须是 JSON 对象'], warnings: [], layoutChecks: [], electricalChecks: [], wiringChecks: [], issues: [], summary: {}, normalizedPlan: p };
  }
  if (!p.projectName || typeof p.projectName !== 'string') {
    const msg = '缺少必填字段 projectName（工程名，字符串）';
    errors.push(msg);
    issues.push({ path: 'projectName', code: 'MISSING_PROJECT_NAME', message: msg });
  }
  if (!Array.isArray(p.slots) || !p.slots.length) {
    const msg = 'slots 必须是非空数组（至少放一个卡槽）';
    errors.push(msg);
    issues.push({ path: 'slots', code: 'EMPTY_SLOTS', message: msg });
    return { ok: false, errors, warnings, layoutChecks: [], electricalChecks: [], wiringChecks: [], issues, summary: {}, normalizedPlan: p };
  }

  const opts = {
    allowUnverifiedPinout: false,
    allowProvisionalMechanics: false,
    autoRoute: true,
    silk: true,
    isolatedSession: true,
    keepSessionOpen: false,
    headless: true,
    portCheck: true,
    electricalCheck: true,
    intentCheck: true,
    strictWiring: true,
    ...(p.options || {})
  };

  const slotMap = new Map();
  const slotResolved = [];
  for (const [i, s] of p.slots.entries()) {
    if (!s || !s.id || typeof s.id !== 'string') { errors.push('slots[' + i + '] 缺少字符串 id'); continue; }
    if (s.id.includes('.') || /\s/.test(s.id)) { errors.push('槽位 id 不能包含点号或空格: ' + s.id); continue; }
    if (slotMap.has(s.id)) { errors.push('槽位 id 重复: ' + s.id); continue; }
    slotMap.set(s.id, s);
    const pack = packMap.get(s.pack);
    if (!pack) { errors.push('槽位 ' + s.id + ' 引用了不存在的模块包 "' + s.pack + '"，可用包 id: ' + [...packMap.keys()].join(', ')); continue; }
    slotResolved.push({ plan: s, pack, index: i });
    if (pack.mechanicsVerified === false && !opts.allowProvisionalMechanics) {
      const msg = '模块包 ' + pack.id + '（槽位 ' + s.id + '）机械孔数/封装尚未核实（' + (pack.mechanicsNote || '孔数待定') + '）。确认实物规格后改包内 mechanicsVerified，或本次显式设置 options.allowProvisionalMechanics=true';
      errors.push(msg);
      issues.push({
        path: 'slots[' + i + ']',
        code: 'MECHANICS_UNVERIFIED',
        message: msg,
        hint: '确认实物孔数/封装后改包内 mechanicsVerified，或本次显式设置 options.allowProvisionalMechanics=true'
      });
    }
    if (pack.pinoutVerified === false && !opts.allowUnverifiedPinout) {
      const msg = '模块包 ' + pack.id + '（槽位 ' + s.id + '）针序未核实（' + (pack.pinoutNote || '无实物丝印照片核对') + '）。请拍丝印照片核对，或确认后设置 options.allowUnverifiedPinout=true（会出警告并在丝印标待核）';
      errors.push(msg);
      issues.push({
        path: 'slots[' + i + ']',
        code: 'PINOUT_UNVERIFIED',
        message: msg,
        hint: '拿实物丝印照片核实后改包，或显式设 allowUnverifiedPinout: true 并在板上印待核字'
      });
    }
    if (pack.pinoutVerified === false) {
      warnings.push('槽位 ' + s.id + '（' + pack.name + '）针序属于未核实/已显式放行状态，投产前务必按实物丝印照片复核');
    }
  }

  const addPinToNet = (netName, rp, refPath) => {
    const net = String(netName || '').trim();
    if (!net) { errors.push('存在空网络名'); return; }
    if (isHighCurrentNet(net)) {
      const msg = '安全铁律拦截：大电流网络 "' + net + '" 禁止接入任何插排卡槽（BTS7960 的 B+/B-/M+/M- 只留在模块端子上，插排只接控制信号）';
      errors.push(msg);
      issues.push({
        path: refPath || 'nets',
        code: 'HIGH_CURRENT_FORBIDDEN',
        message: msg,
        hint: '把 "' + net + '" 从插排网络中移除，B+/B-/M+/M- 只留在模块端子上'
      });
      return;
    }
    if (pinOwner.has(rp.key) && pinOwner.get(rp.key) !== net) {
      const prevNet = pinOwner.get(rp.key);
      const msg = '同一个物理脚被分配到两个不同网络：' + rp.slotId + '.' + rp.subKey + '.' + rp.pinNumber + ' 同时属于 "' + prevNet + '" 和 "' + net + '"';
      errors.push(msg);
      issues.push({
        path: refPath || 'nets',
        code: 'PIN_IN_MULTIPLE_NETS',
        message: msg,
        hint: '该脚原来属于网络 "' + prevNet + '"，现在被分到 "' + net + '"，请只保留其中一个网络'
      });
      return;
    }
    pinOwner.set(rp.key, net);
    if (!resolvedNets.has(net)) resolvedNets.set(net, []);
    const arr = resolvedNets.get(net);
    if (!arr.some((x) => x.key === rp.key)) arr.push(rp);
  };

  const handleRef = (netName, refRaw, refPath) => {
    const ref = String(refRaw || '');
    const dot = ref.indexOf('.');
    if (dot <= 0) {
      let msg = '引脚引用格式应为 "槽位id.信号名" 或 "槽位id.脚号"，收到: "' + ref + '"';
      let code = 'INVALID_PIN_REF';
      if (ref && !ref.includes('.') && slotMap.has(ref)) {
        msg = '引脚引用 "' + ref + '" 只写了槽位名，请写明具体信号或脚号（如 "' + ref + '.IO15" 或 "' + ref + '.GND"）';
        code = 'BARE_SLOT_REF';
      }
      errors.push(msg);
      issues.push({ path: refPath, code, message: msg });
      return;
    }
    const slotId = ref.slice(0, dot);
    const sel = ref.slice(dot + 1);
    const entry = slotResolved.find((x) => x.plan.id === slotId);
    if (!entry) {
      const msg = '引脚引用 "' + ref + '" 的槽位 "' + slotId + '" 不在 slots 列表中';
      errors.push(msg);
      issues.push({ path: refPath, code: 'UNKNOWN_SLOT', message: msg, options: [...slotMap.keys()] });
      return;
    }
    const r = resolveSelector(entry.plan, entry.pack, sel);
    if (r && r.error) {
      errors.push('网络 "' + netName + '" 引用 "' + ref + '" 出错：' + r.error);
      // Structured issue (additive only; error text above is unchanged).
      if (/找不到信号或引脚/.test(r.error)) {
        issues.push({
          path: refPath,
          code: 'UNKNOWN_SIGNAL',
          message: r.error,
          options: signalsOfPack(entry.pack)
        });
      } else {
        issues.push({ path: refPath, code: 'UNKNOWN_PIN', message: r.error });
      }
      return;
    }
    for (const rp of r) addPinToNet(netName, rp, refPath);
  };

  const netEntries = Array.isArray(p.nets) ? p.nets : [];
  if (p.nets !== undefined && p.nets !== null && !Array.isArray(p.nets)) {
    errors.push('nets 必须是数组（每项 { name, pins: [...] }）');
    issues.push({ path: 'nets', code: 'INVALID_NETS', message: 'nets 必须是数组或 { "网络名": ["槽位.引脚"] } 对象简写' });
  }
  for (const [ni, n] of netEntries.entries()) {
    if (!n || !n.name) { errors.push('nets[' + ni + '] 缺少 name（网络名）'); continue; }
    const list = n.pins || n.connect || n.endpoints;
    if (n.__badPinsType) {
      const msg = '网络 "' + n.name + '" 的引脚列表必须是数组';
      errors.push(msg);
      issues.push({ path: 'nets[' + ni + '].pins', code: 'INVALID_NET_PINS', message: msg });
      continue;
    }
    if (!Array.isArray(list) || !list.length) { errors.push('网络 "' + n.name + '" 的 pins（要连接哪些槽位引脚）必须是非空数组'); continue; }
    for (const [pi, ref] of list.entries()) handleRef(n.name, ref, 'nets[' + ni + '].pins[' + pi + ']');
  }

  // slot.wiring shorthand: { "<信号或脚号>": "<网络名>" }
  for (const entry of slotResolved) {
    const w = entry.plan.wiring;
    if (!w) continue;
    if (typeof w !== 'object' || Array.isArray(w)) { errors.push('槽位 ' + entry.plan.id + ' 的 wiring 应为对象 { "引脚或信号": "网络名" }'); continue; }
    for (const [pinOrSig, netName] of Object.entries(w)) {
      handleRef(netName, entry.plan.id + '.' + pinOrSig, 'slots[' + entry.index + '].wiring[' + JSON.stringify(pinOrSig) + ']');
    }
  }

  // nc（故意不接）声明：连线表顶层 nc: ["槽位.引脚", ...] 或槽位内 nc: ["引脚", ...]（相对本槽位）。声明的脚不再被当成漏接。
  const ncKeys = new Set();
  const addNcRef = (refRaw, refPath, entry) => {
    const ref = String(refRaw || '').trim();
    if (!ref) { errors.push(refPath + ' 含空的 nc 引用'); return; }
    let target = entry, sel = ref;
    if (!target) {
      const dot = ref.indexOf('.');
      const slotId = ref.slice(0, dot);
      sel = ref.slice(dot + 1);
      target = slotResolved.find((x) => x.plan.id === slotId);
      if (!target || dot <= 0 || !sel) {
        const msg = 'nc 引用 "' + ref + '" 无法解析（应写 "槽位id.信号名或脚号"，且槽位要在 slots 列表中）';
        errors.push(msg);
        issues.push({ path: refPath, code: 'UNKNOWN_NC_REF', message: msg, options: [...slotMap.keys()] });
        return;
      }
    }
    const r = resolveSelector(target.plan, target.pack, sel);
    if (!r || r.error) {
      const msg = 'nc 引用 "' + ref + '" 出错：' + (r && r.error ? r.error : '未知引用');
      errors.push(msg);
      issues.push({ path: refPath, code: 'UNKNOWN_NC_REF', message: msg, options: signalsOfPack(target.pack) });
      return;
    }
    for (const rp of r) ncKeys.add(rp.key);
  };
  if (p.nc !== undefined && p.nc !== null) {
    if (!Array.isArray(p.nc)) { errors.push('nc 必须是数组（故意不接的引脚引用列表，如 ["主控.RST"]）'); issues.push({ path: 'nc', code: 'INVALID_NC', message: 'nc 必须是数组' }); }
    else for (const [i, ref] of p.nc.entries()) addNcRef(ref, 'nc[' + i + ']', null);
  }
  for (const entry of slotResolved) {
    const w = entry.plan.nc;
    if (w === undefined || w === null) continue;
    if (!Array.isArray(w)) { errors.push('槽位 ' + entry.plan.id + ' 的 nc 应为字符串数组 ["RST", "A.EN"]'); issues.push({ path: 'slots[' + entry.index + '].nc', code: 'INVALID_NC', message: '槽位级 nc 必须是数组' }); continue; }
    for (const [i, ref] of w.entries()) addNcRef(ref, 'slots[' + entry.index + '].nc[' + i + ']', entry);
  }

  for (const [name, pins] of resolvedNets.entries()) {
    if (pins.length < 2) warnings.push('网络 "' + name + '" 只接了 ' + pins.length + ' 个焊盘（单点网络无需布线）');
  }

  const unconnectedCount = [];
  for (const entry of slotResolved) {
    let totalPins = 0, wiredKeys = new Set();
    for (const inst of entry.pack.instances) {
      const pc = pinCountOfInstance(inst);
      totalPins += pc;
      for (const k of pinOwner.keys()) if (k.startsWith(entry.plan.id + '#' + inst.subKey + '#')) wiredKeys.add(k);
    }
    unconnectedCount.push({ slotId: entry.plan.id, pack: entry.pack.id, totalPins, wiredPins: wiredKeys.size, ncDeclared: [...ncKeys].filter((k) => k.startsWith(entry.plan.id + '#')).length });
    if (wiredKeys.size === 0 && ![...ncKeys].some((k) => k.startsWith(entry.plan.id + '#'))) warnings.push('槽位 ' + entry.plan.id + ' 所有脚都没在连线表里指定网络（会作为纯机械卡槽摆放，属正常用法）');
  }

  const summary = {
    projectName: p.projectName,
    slotCount: slotResolved.length,
    physicalComponentCount: slotResolved.reduce((a, e) => a + e.pack.instances.length, 0),
    netsCount: resolvedNets.size,
    routableNetsCount: [...resolvedNets.values()].filter((a) => a.length >= 2).length,
    unconnected: unconnectedCount,
    ncDeclared: ncKeys.size,
    strictWiring: opts.strictWiring !== false
  };

  const resolved = {
    opts,
    slotResolved,
    resolvedNets: [...resolvedNets.entries()].map(([name, pins]) => ({ name, pins })),
    normalizedPlan: p
  };

  // 连线意图核对：引脚角色推断 + 漏接/NC 声明 + 串口与 I2C 配对。strictWiring（默认开）时确定性错误阻断 ok。
  let wiringChecks = [];
  if (slotResolved.length && opts.intentCheck !== false) {
    try {
      const ic = computeWiringChecks({ slotResolved, resolvedNets: resolved.resolvedNets, pinOwner, ncKeys, opts });
      wiringChecks = Array.isArray(ic.wiringChecks) ? ic.wiringChecks : [];
      if (Array.isArray(ic.warnings)) warnings.push(...ic.warnings);
      for (const bi of ic.blockingIssues || []) {
        errors.push(bi.message);
        issues.push({ path: bi.path, code: bi.code, message: bi.message, hint: bi.hint });
      }
    } catch {
      wiringChecks = [];
    }
  }

  let layoutChecks = [];
  if (slotResolved.length && opts.portCheck !== false) {
    try {
      const layout = computeLayout(p, slotResolved, opts);
      const lc = computeLayoutChecks(p, slotResolved, layout, { ...opts, resolvedNets: resolved.resolvedNets });
      layoutChecks = Array.isArray(lc.layoutChecks) ? lc.layoutChecks : [];
      if (Array.isArray(lc.warnings)) warnings.push(...lc.warnings);
    } catch {
      layoutChecks = [];
    }
  }
  // Electrical cross-check (voltage / current budget / input window / LDO heating). Reminders only; never touches ok/errors.
  let electricalChecks = [];
  if (slotResolved.length) {
    try {
      const ec = computeElectricalChecks(p, slotResolved, resolved.resolvedNets, opts);
      electricalChecks = Array.isArray(ec.electricalChecks) ? ec.electricalChecks : [];
      if (Array.isArray(ec.warnings)) warnings.push(...ec.warnings);
    } catch {
      electricalChecks = [];
    }
  }
  return { ok: errors.length === 0, errors, warnings, layoutChecks, electricalChecks, wiringChecks, issues, summary, resolved, normalizedPlan: p };
}

// Compute board placement in mm (origin top-left of board interior, y grows downward)
export function computeLayout(plan, slotResolved, opts) {
  const marginMm = Number(opts.boardMarginMm ?? 10);
  const gapXMm = Number(opts.gapXMm ?? 14);
  const gapYMm = Number(opts.gapYMm ?? 16);
  const labelTopBottomMm = Number(opts.labelSpaceMm ?? 11);
  const maxRowWidthMm = Number(opts.maxBoardWidthMm ?? 150);

  const itemBoxes = slotResolved.map((entry) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const insts = entry.pack.instances.map((inst) => {
      const size = inst.sizeMm || [(pinCountOfInstance(inst) * (inst.pinPitchMm || 2.54)) + 4, 6];
      const rel = inst.relCenterMm || [0, 0];
      minX = Math.min(minX, rel[0] - size[0] / 2);
      minY = Math.min(minY, rel[1] - size[1] / 2);
      maxX = Math.max(maxX, rel[0] + size[0] / 2);
      maxY = Math.max(maxY, rel[1] + size[1] / 2);
      return { inst, w: size[0], h: size[1], cx: rel[0], cy: rel[1] };
    });
    const slotW = maxX - minX, slotH = maxY - minY;
    return { entry, insts, minX, minY, slotW, slotH, packBoxW: slotW + 4, packBoxH: slotH + 2 * labelTopBottomMm };
  });

  let cx = marginMm, cy = marginMm, rowH = 0, maxBoardX = marginMm, maxBoardY = marginMm;
  const placementsOut = [];
  for (const it of itemBoxes) {
    const sp = it.entry.plan;
    let boxX, boxY;
    if (Array.isArray(sp.originMm) && sp.originMm.length >= 2) {
      // originMm refers to pad-box top-left on board (mm, y downward)
      boxX = Number(sp.originMm[0]) - 2;
      boxY = Number(sp.originMm[1]) - labelTopBottomMm;
    } else {
      if (cx + it.packBoxW > marginMm + maxRowWidthMm && cx > marginMm) {
        cx = marginMm;
        cy += rowH + gapYMm;
        rowH = 0;
      }
      boxX = cx;
      boxY = cy;
      cx += it.packBoxW + gapXMm;
      rowH = Math.max(rowH, it.packBoxH);
      maxBoardX = Math.max(maxBoardX, cx - gapXMm);
      maxBoardY = Math.max(maxBoardY, cy + rowH);
    }
    const slotPadBoxX0 = boxX + 2;
    const slotPadBoxY0 = boxY + labelTopBottomMm;
    for (const ii of it.insts) {
      const tx = slotPadBoxX0 + (ii.cx - it.minX);
      const ty = slotPadBoxY0 + (ii.cy - it.minY);
      const pack = it.entry.pack;
      const slotCenterX = slotPadBoxX0 + it.slotW / 2;
      const titleTopMm = slotPadBoxY0 - 2.2; // above pin labels
      const noteBottomMm = slotPadBoxY0 + it.slotH + 6.0; // below bottom labels
      placementsOut.push({
        slotIndex: it.entry.index,
        slotId: sp.id,
        subKey: ii.inst.subKey,
        lcsc: ii.inst.lcsc || null,
        deviceUuid: ii.inst.deviceUuid || null,
        libraryUuid: ii.inst.libraryUuid || null,
        pinCount: pinCountOfInstance(ii.inst),
        rotation: Number(sp.rotation || ii.inst.rotation || 0),
        padNames: Object.fromEntries(Object.entries(ii.inst.pinMap || {}).map(([k, v]) => [String(k), v === undefined ? null : v])),
        silkTitle: entryTitle(it.entry),
        isSlotFirstInstance: false,
        slotTitleXMil: slotCenterX * MIL_PER_MM,
        slotTitleYMil: -(titleTopMm + Number(ii.inst.titleExtraGapMm || opts.titleExtraGapMm || 0)) * MIL_PER_MM,
        unverifiedNoteXMil: slotCenterX * MIL_PER_MM,
        unverifiedNoteYMil: -(noteBottomMm + Number(ii.inst.unverifiedNoteExtraOffsetMm || opts.unverifiedNoteExtraOffsetMm || 0)) * MIL_PER_MM,
        unverifiedNote: pack.pinoutVerified === false ? (pack.silkUnverifiedNote || '针序待核') : null,
        labelSide: ii.inst.labelSide || 'top',
        bodyOutlineMm: ii.inst.bodyOutlineMm || null,
        sizeMm: ii.inst.sizeMm || null,
        extraSilkTexts: ii.inst.extraSilkTexts || null,
        targetXMil: tx * MIL_PER_MM,
        targetYMil: -ty * MIL_PER_MM,
        targetCenterMm: [round2(tx), round2(ty)],
        labelOffsetMm: Number(ii.inst.labelOffsetMm || opts.pinLabelOffsetMm || 3.5),
        silkFontSize: Number(ii.inst.silkFontSize || opts.silkFontSize || 44),
        silkLineWidth: Number(opts.silkLineWidth || 6),
        showPinLabels: opts.pinLabels !== false
      });
    }
  }
  let seenSlot = new Set();
  for (const p of placementsOut) {
    if (!seenSlot.has(p.slotId)) { seenSlot.add(p.slotId); p.isSlotFirstInstance = true; }
  }

  const boardW = Math.max(maxBoardX + marginMm, Number(opts.minBoardWidthMm || 50));
  const boardH = Math.max(maxBoardY + marginMm, Number(opts.minBoardHeightMm || 40));
  return { placementsOut, marginMm, suggestedBoardMm: [round2(boardW), round2(boardH)] };
}

function entryTitle(entry) {
  return entry.pack.silkTitle || entry.pack.id.replace(/[^A-Za-z0-9+-]/g, '').slice(0, 24) || 'SLOT';
}

function round2(v) { return Math.round(v * 100) / 100; }
