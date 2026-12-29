import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PKG_ROOT } from './bridge.mjs';
import { VERIFIED_LEVELS } from './packs.mjs';

const PORT_TYPES = ['power', 'signal', 'i2c', 'spi', 'uart', 'gpio', 'analog', 'pwm', 'other'];
const PORT_DIRECTIONS = ['in', 'out', 'bidirectional'];
const TESTED_LEVELS = new Set(['L2-board-tested', 'L3-pilot-batch']);
const DESIGNATOR_LETTERS = new Set(['R', 'C', 'U', 'L', 'D', 'Q', 'Y', 'J']); // @内部
const MAX_SILK_NOTE_CHARS = 12;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isVec2 = (v) => Array.isArray(v) && v.length === 2 && v.every(isFiniteNumber);

function shortHash(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 8);
}

function uniq(arr) {
  return [...new Set(arr)];
}

// Parse a pin string like "U.3" inside a block definition. Returns { ref, pin } or null.
function parsePartPin(text) {
  if (typeof text !== 'string') return null;
  const m = text.match(/^([^.]+)\.(\d+)$/);
  if (!m) return null;
  return { ref: m[1], pin: m[2] };
}

function checkPinInBlock(pinText, partByRef, at, errs) {
  const parsed = parsePartPin(pinText);
  if (!parsed) {
    errs.push(at + ' 引脚 "' + pinText + '" 格式错误，应为 "零件ref.脚号"（如 U.3）');
    return null;
  }
  const part = partByRef.get(parsed.ref);
  if (!part) {
    errs.push(at + ' 引脚 "' + pinText + '" 引用了不存在的零件 ref "' + parsed.ref + '"');
    return null;
  }
  const num = Number(parsed.pin);
  if (num < 1 || num > part.pinCount) {
    errs.push(at + ' 引脚 "' + pinText + '" 脚号超出范围（' + parsed.ref + ' 只有 1..' + part.pinCount + ' 脚）');
    return null;
  }
  return parsed.ref + '.' + num;
}

// Strict shape check for a circuit-block pack JSON. Returns { ok, errors }.
export function validateBlockPackShape(bp, file = '<block>') {
  const errs = [];
  if (!isPlainObject(bp)) return { ok: false, errors: ['区块包必须是 JSON 对象'] };

  if (bp.kind !== 'circuit-block') errs.push('kind 必须为 "circuit-block"');
  if (!bp.id || typeof bp.id !== 'string') errs.push('缺少字符串 id');
  if (bp.name !== undefined && typeof bp.name !== 'string') errs.push('name 必须是字符串');
  if (bp.silkTitle !== undefined && typeof bp.silkTitle !== 'string') errs.push('silkTitle 必须是字符串');
  if (bp.verifiedLevel !== undefined && !VERIFIED_LEVELS.includes(bp.verifiedLevel)) {
    errs.push('verifiedLevel 不在枚举内: ' + bp.verifiedLevel);
  }
  if (['L2-board-tested', 'L3-pilot-batch'].includes(bp.verifiedLevel) && !isPlainObject(bp.testEvidence)) {
    errs.push('verifiedLevel 为 ' + bp.verifiedLevel + ' 时必须提供 testEvidence 对象（实测证据）');
  }
  if (bp.lcscVerified !== undefined && typeof bp.lcscVerified !== 'boolean') errs.push('lcscVerified 必须是布尔值');
  if (bp.unverifiedNote !== undefined && typeof bp.unverifiedNote !== 'string') errs.push('unverifiedNote 必须是字符串');
  if (bp.sizeMm !== undefined && !isVec2(bp.sizeMm)) errs.push('sizeMm 必须是 [宽, 高] 两个数字');

  if (!Array.isArray(bp.parts) || !bp.parts.length) {
    errs.push('parts 必须是非空数组');
    return { ok: false, errors: errs };
  }

  const partByRef = new Map();
  for (const [i, part] of bp.parts.entries()) {
    const at = 'parts[' + i + ']';
    if (!isPlainObject(part)) { errs.push(at + ' 必须是对象'); continue; }
    if (!part.ref || typeof part.ref !== 'string') { errs.push(at + ' 缺少字符串 ref'); continue; }
    if (part.ref.includes('.') || /\s/.test(part.ref)) errs.push(at + ' ref 不能包含点号或空格: ' + part.ref);
    if (partByRef.has(part.ref)) errs.push('parts 的 ref 重复: ' + part.ref);
    partByRef.set(part.ref, part);

    if (!part.lcsc && !part.deviceUuid) errs.push(at + '(' + part.ref + ') 缺少 lcsc 或 deviceUuid');
    if (!Number.isInteger(part.pinCount) || part.pinCount <= 0) errs.push(at + '(' + part.ref + ') pinCount 必须是正整数');
    if (part.offsetMm !== undefined && !isVec2(part.offsetMm)) errs.push(at + '(' + part.ref + ') offsetMm 必须是 [x, y] 两个数字');
    if (part.sizeMm !== undefined && !isVec2(part.sizeMm)) errs.push(at + '(' + part.ref + ') sizeMm 必须是 [宽, 高] 两个数字');
    if (part.rotation !== undefined && !isFiniteNumber(part.rotation)) errs.push(at + '(' + part.ref + ') rotation 必须是数字');
    if (part.labelSide !== undefined && part.labelSide !== 'top' && part.labelSide !== 'bottom') errs.push(at + '(' + part.ref + ') labelSide 只能是 top 或 bottom');
  }

  // Validate internal nets and reject a pin appearing in two different internal nets.
  const netNames = new Set();
  const netPinOwner = new Map(); // canonical pin -> internalNet name
  if (bp.internalNets !== undefined && !Array.isArray(bp.internalNets)) {
    errs.push('internalNets 必须是数组');
  }
  for (const [i, net] of (bp.internalNets || []).entries()) {
    const at = 'internalNets[' + i + ']';
    if (!isPlainObject(net)) { errs.push(at + ' 必须是对象'); continue; }
    if (!net.name || typeof net.name !== 'string') { errs.push(at + ' 缺少字符串 name'); continue; }
    if (netNames.has(net.name)) errs.push('internalNets 网络名重复: ' + net.name);
    netNames.add(net.name);
    if (!Array.isArray(net.pins) || !net.pins.length) { errs.push(at + '(' + net.name + ') pins 必须是非空数组'); continue; }
    for (const p of net.pins) {
      const canon = checkPinInBlock(p, partByRef, at + '(' + net.name + ')', errs);
      if (!canon) continue;
      if (netPinOwner.has(canon) && netPinOwner.get(canon) !== net.name) {
        errs.push('引脚 ' + canon + ' 同时出现在两个内部网络 "' + netPinOwner.get(canon) + '" 和 "' + net.name + '"（同一脚只能属于一个内部网络）');
      }
      netPinOwner.set(canon, net.name);
    }
  }

  // Validate ports.
  const portNames = new Set();
  if (!Array.isArray(bp.ports) || !bp.ports.length) {
    errs.push('ports 必须是非空数组');
  } else {
    for (const [i, port] of bp.ports.entries()) {
      const at = 'ports[' + i + ']';
      if (!isPlainObject(port)) { errs.push(at + ' 必须是对象'); continue; }
      if (!port.name || typeof port.name !== 'string') { errs.push(at + ' 缺少字符串 name'); continue; }
      if (port.name.includes('.') || /\s/.test(port.name)) errs.push(at + ' 端口名不能包含点号或空格: ' + port.name);
      if (portNames.has(port.name)) errs.push('ports 端口名重复: ' + port.name);
      portNames.add(port.name);
      if (port.type !== undefined && !PORT_TYPES.includes(port.type)) errs.push(at + '(' + port.name + ') type 不在枚举内: ' + port.type);
      if (port.direction !== undefined && !PORT_DIRECTIONS.includes(port.direction)) errs.push(at + '(' + port.name + ') direction 不在枚举内: ' + port.direction);
      if (typeof port.type === 'string' && port.type.toLowerCase() === 'power') {
        if (port.voltage === undefined || port.voltage === null) errs.push(at + '(' + port.name + ') 为 power 类型，必须填 voltage（伏特）');
        if (port.maxCurrentA === undefined || !isFiniteNumber(port.maxCurrentA) || port.maxCurrentA <= 0) errs.push(at + '(' + port.name + ') 为 power 类型，必须填正数 maxCurrentA（安培）');
      }
      const hasPins = port.pins !== undefined;
      const hasNet = port.net !== undefined;
      if (!hasPins && !hasNet) errs.push(at + '(' + port.name + ') 必须填 pins 或 net 之一（或两者，取并集）');
      if (hasNet) {
        if (typeof port.net !== 'string' || !netNames.has(port.net)) errs.push(at + '(' + port.name + ') net 引用的内部网络不存在: ' + port.net);
      }
      if (hasPins) {
        if (!Array.isArray(port.pins) || !port.pins.length) errs.push(at + '(' + port.name + ') pins 必须是非空数组');
        else for (const p of port.pins) checkPinInBlock(p, partByRef, at + '(' + port.name + ')', errs);
      }
    }
  }

  return { ok: errs.length === 0, errors: errs };
}

export function listBlockPackDirs(extraDirs = []) {
  const dirs = [path.join(PKG_ROOT, 'block-packs')];
  if (process.env.LCEDA_BLOCK_PACKS_DIR) {
    for (const d of process.env.LCEDA_BLOCK_PACKS_DIR.split(';')) { if (d && d.trim()) dirs.push(d.trim()); }
  }
  if (Array.isArray(extraDirs)) for (const d of extraDirs) if (d) dirs.push(d);
  return dirs;
}

// Synchronously load top-level *.json block packs (subdirectories such as _draft/ are never scanned).
export function loadBlockPacks(extraDirs = []) {
  const byId = new Map();
  const invalidFiles = [];
  for (const dir of listBlockPackDirs(extraDirs)) {
    if (!fs.existsSync(dir)) continue;
    let stat;
    try { stat = fs.statSync(dir); } catch { continue; }
    if (!stat.isDirectory()) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      const full = path.join(dir, f);
      let bp;
      try { bp = JSON.parse(fs.readFileSync(full, 'utf8')); } catch (e) {
        invalidFiles.push({ file: full, errors: ['JSON 解析失败: ' + e.message] });
        continue;
      }
      const r = validateBlockPackShape(bp, full);
      if (!r.ok) { invalidFiles.push({ file: full, errors: r.errors }); continue; }
      byId.set(bp.id, { ...bp, __file: full });
    }
  }
  return { list: [...byId.values()], byId, invalidFiles };
}

function normalizeExternalNets(rawNets, errors) {
  const out = [];
  if (rawNets === undefined || rawNets === null) return out;
  const seenNames = new Set();
  const pushNet = (name, pins) => {
    if (seenNames.has(name)) { errors.push('外部网络名重复: ' + name); return; }
    seenNames.add(name);
    out.push({ name, pins: pins.map(String) });
  };
  if (Array.isArray(rawNets)) {
    for (const [i, n] of rawNets.entries()) {
      if (!isPlainObject(n) || !n.name || typeof n.name !== 'string') { errors.push('nets[' + i + '] 缺少字符串 name'); continue; }
      if (!Array.isArray(n.pins)) { errors.push('网络 "' + n.name + '" 的 pins 必须是数组'); continue; }
      pushNet(n.name, n.pins);
    }
    return out;
  }
  if (isPlainObject(rawNets)) {
    for (const [name, pins] of Object.entries(rawNets)) {
      if (!Array.isArray(pins)) { errors.push('简写网络 "' + name + '" 的引脚列表必须是数组'); continue; }
      pushNet(name, pins);
    }
    return out;
  }
  errors.push('nets 必须是数组（[{name, pins}]）或对象简写（{ "网络名": [引脚...] }）');
  return out;
}

// Materialize circuit-block instances into ordinary multi-instance slots + virtual packs.
// Pure function: never touches disk or EDA.
export function materializeBlockPlan(rawPlan, blockMap) {
  const errors = [];
  const warnings = [];
  if (!isPlainObject(rawPlan)) {
    return { ok: false, errors: ['连线表必须是 JSON 对象'], warnings, plan: null, virtualPacks: [], blockSummary: [] };
  }
  const getBlock = (id) => {
    if (blockMap instanceof Map) return blockMap.get(id);
    if (isPlainObject(blockMap)) return blockMap[id];
    return undefined;
  };

  const rawSlots = Array.isArray(rawPlan.slots) ? rawPlan.slots : [];
  const rawBlocks = Array.isArray(rawPlan.blocks) ? rawPlan.blocks : [];
  if (rawPlan.slots !== undefined && !Array.isArray(rawPlan.slots)) errors.push('slots 必须是数组');
  if (rawPlan.blocks !== undefined && !Array.isArray(rawPlan.blocks)) errors.push('blocks 必须是数组');
  if (!rawSlots.length && !rawBlocks.length) errors.push('slots 和 blocks 至少要有一个非空');

  const slotIds = new Set();
  for (const [i, s] of rawSlots.entries()) {
    if (!isPlainObject(s) || !s.id || typeof s.id !== 'string') { errors.push('slots[' + i + '] 缺少字符串 id'); continue; }
    if (s.id.includes('.') || /\s/.test(s.id)) errors.push('槽位 id 不能包含点号或空格: ' + s.id);
    if (slotIds.has(s.id)) errors.push('槽位 id 重复: ' + s.id);
    slotIds.add(s.id);
  }

  const blockIds = new Set();
  for (const [i, b] of rawBlocks.entries()) {
    if (!isPlainObject(b) || !b.id || typeof b.id !== 'string') { errors.push('blocks[' + i + '] 缺少字符串 id'); continue; }
    if (b.id.includes('.') || /\s/.test(b.id)) errors.push('区块实例 id 不能包含点号或空格: ' + b.id);
    if (slotIds.has(b.id) || blockIds.has(b.id)) errors.push('区块实例 id 与槽位或其他区块重名: ' + b.id);
    blockIds.add(b.id);
    if (!b.pack || typeof b.pack !== 'string') errors.push('区块实例 "' + b.id + '" 缺少区块包 id（pack 字段）');
    else if (!getBlock(b.pack)) errors.push('区块实例 "' + b.id + '" 引用的区块包不存在: "' + b.pack + '"');
    else {
      const shape = validateBlockPackShape(getBlock(b.pack), b.pack);
      if (!shape.ok) errors.push('区块包 "' + b.pack + '" 形状不合法: ' + shape.errors.join('；'));
    }
  }

  const extNetsIn = normalizeExternalNets(rawPlan.nets, errors);
  if (errors.length) {
    return { ok: false, errors, warnings, plan: null, virtualPacks: [], blockSummary: [] };
  }

  // Reserve designators used by ordinary slots: explicit designators plus default J1..J<slotCount>.
  const usedDes = new Set();
  rawSlots.forEach((s, i) => {
    usedDes.add('J' + (i + 1));
    if (isPlainObject(s.designators)) {
      for (const v of Object.values(s.designators)) usedDes.add(String(v));
    }
  });
  const desCounters = new Map();
  const allocDesignator = (ref) => {
    const first = String(ref).charAt(0).toUpperCase();
    const prefix = DESIGNATOR_LETTERS.has(first) ? first : 'U';
    let n = desCounters.get(prefix) || 1;
    while (usedDes.has(prefix + n)) n++;
    desCounters.set(prefix, n + 1);
    const des = prefix + n;
    usedDes.add(des);
    return des;
  };

  const virtualPacks = [];
  const virtualSlots = [];
  const blockSummary = [];
  const blockCtx = new Map(); // block instance id -> context for net expansion

  rawBlocks.forEach((inst, idx) => {
    const bp = getBlock(inst.pack);
    const vId = 'vblk_' + idx + '_' + shortHash(inst.pack + '@' + inst.id);
    const verifiedLevel = bp.verifiedLevel || 'L0-reference';
    const isTested = TESTED_LEVELS.has(verifiedLevel) && bp.lcscVerified !== false;
    const pinoutVerified = isTested === true;

    let silkUnverifiedNote = null;
    if (!pinoutVerified) {
      const rawNote = String(bp.unverifiedNote || '参考图未实测');
      const chars = Array.from(rawNote);
      silkUnverifiedNote = chars.length > MAX_SILK_NOTE_CHARS ? chars.slice(0, MAX_SILK_NOTE_CHARS).join('') : rawNote;
      if (chars.length > MAX_SILK_NOTE_CHARS) {
        warnings.push('区块 "' + inst.id + '" 的 unverifiedNote 超过 ' + MAX_SILK_NOTE_CHARS + ' 字，丝印提醒字已截断为 "' + silkUnverifiedNote + '"');
      }
      if (bp.lcscVerified === false && TESTED_LEVELS.has(verifiedLevel)) {
        warnings.push('区块 "' + inst.id + '" 虽然 verifiedLevel 为 ' + verifiedLevel + '，但 lcscVerified === false（立创编号未核实），按未实测处理');
      }
    }

    // Resolve ports to canonical internal pin strings "partRef.pinNum", and group pins.
    const partByRef = new Map(bp.parts.map((p) => [p.ref, p]));
    const groups = []; // [{ key, pins: Set<string of "partRef.pin"> }]
    const pinGroupIdx = new Map(); // "partRef.pin" -> group index
    const addToGroup = (key, pins, reuseExisting) => {
      let gi = reuseExisting && pins.length ? pinGroupIdx.get(pins[0]) : undefined;
      if (gi === undefined) {
        gi = groups.length;
        groups.push({ key, pins: new Set() });
      }
      for (const p of pins) {
        if (pinGroupIdx.has(p)) continue;
        pinGroupIdx.set(p, gi);
        groups[gi].pins.add(p);
      }
      return gi;
    };

    for (const net of bp.internalNets || []) {
      addToGroup('net:' + net.name, net.pins.map(String), false);
    }

    const portPinsMap = new Map(); // port name -> Set of "partRef.pin"
    for (const port of bp.ports) {
      const set = new Set();
      if (Array.isArray(port.pins)) for (const p of port.pins) set.add(String(p));
      if (port.net) {
        const inet = (bp.internalNets || []).find((n) => n.name === port.net);
        if (inet) for (const p of inet.pins) set.add(String(p));
      }
      portPinsMap.set(port.name, set);
      // Pins belonging to this port but not to any internalNet form a group per port.
      addToGroup('port:' + port.name, [...set], true);
    }

    // Assign each physical pin a single primary port name for pinMap; aliases map extra port names.
    const pinPrimaryPort = new Map(); // "partRef.pin" -> first port name
    const portNameList = [];
    for (const port of bp.ports) {
      portNameList.push(port.name);
      for (const p of portPinsMap.get(port.name)) {
        if (!pinPrimaryPort.has(p)) pinPrimaryPort.set(p, port.name);
      }
    }

    const pinAliases = {};
    for (const port of bp.ports) {
      const pins = [...portPinsMap.get(port.name)];
      if (!pins.length) continue;
      const primaries = new Set(pins.map((p) => pinPrimaryPort.get(p)));
      if (!primaries.has(port.name)) {
        if (primaries.size === 1) {
          const mainName = [...primaries][0];
          pinAliases[port.name] = mainName;
        } else {
          errors.push('区块 "' + inst.id + '" 的端口 "' + port.name + '" 的引脚被多个其他端口（' + [...primaries].join(', ') + '）占用，无法做唯一别名，请合并端口或改用精确脚引用');
        }
      }
    }

    const instances = bp.parts.map((part, i) => {
      const pinMap = {};
      for (let k = 1; k <= part.pinCount; k++) {
        const key = part.ref + '.' + k;
        pinMap[String(k)] = pinPrimaryPort.get(key) || null;
      }
      const instObj = {
        subKey: part.ref,
        lcsc: part.lcsc || undefined,
        deviceUuid: part.deviceUuid || undefined,
        libraryUuid: part.libraryUuid || undefined,
        pinCount: part.pinCount,
        sizeMm: part.sizeMm || [Math.max(4, part.pinCount * 1.2), 4],
        relCenterMm: part.offsetMm || [(i % 3) * 8 - 8, Math.floor(i / 3) * 8],
        rotation: part.rotation || 0,
        labelSide: part.labelSide || 'bottom',
        labelOffsetMm: part.labelOffsetMm !== undefined ? part.labelOffsetMm : 4.5,
        pinMap
      };
      if (!instObj.lcsc) delete instObj.lcsc;
      if (!instObj.deviceUuid) delete instObj.deviceUuid;
      if (!instObj.libraryUuid) delete instObj.libraryUuid;
      return instObj;
    });

    const vp = {
      id: vId,
      name: (bp.name || bp.id) + '（区块 ' + inst.id + '）',
      kind: 'circuit-block-virtual-slot',
      silkTitle: bp.silkTitle || inst.id,
      verifiedLevel,
      pinoutVerified,
      mechanicsVerified: true,
      instances,
      ...(Object.keys(pinAliases).length ? { pinAliases } : {}),
      isVirtualBlock: true,
      sourceBlockId: bp.id
    };
    if (isPlainObject(bp.testEvidence)) vp.testEvidence = bp.testEvidence;
    if (silkUnverifiedNote !== null) {
      vp.silkUnverifiedNote = silkUnverifiedNote;
      vp.pinoutNote = '电路区块 "' + bp.id + '" 属于参考电路（等级 ' + verifiedLevel + '），丝印标“' + silkUnverifiedNote + '”而非针序照片核对';
    }
    virtualPacks.push(vp);

    const designators = {};
    for (const part of bp.parts) designators[part.ref] = allocDesignator(part.ref);

    const slotPlan = { id: inst.id, pack: vId, designators };
    if (Array.isArray(inst.originMm)) slotPlan.originMm = inst.originMm;
    if (inst.rotation !== undefined) slotPlan.rotation = inst.rotation;
    virtualSlots.push(slotPlan);

    blockSummary.push({
      blockId: inst.id,
      pack: bp.id,
      virtualPackId: vId,
      partsCount: bp.parts.length,
      ports: portNameList,
      verifiedLevel,
      designators
    });

    blockCtx.set(inst.id, {
      instId: inst.id,
      bp,
      groups,
      pinGroupIdx,
      portPinsMap,
      pinAliases,
      partByRef
    });
  });

  if (errors.length) {
    return { ok: false, errors, warnings, plan: null, virtualPacks: [], blockSummary: [] };
  }

  // Expand external nets, pulling whole internal groups along and detecting short circuits.
  const pinToExternalNet = new Map(); // physical 3-part ref -> external net name
  const groupOwnerNet = new Map(); // blockInstId -> Map(groupIdx -> netName)
  for (const bId of blockIds) groupOwnerNet.set(bId, new Map());
  const mergedNets = extNetsIn.map((n) => ({ name: n.name, pins: [], _seen: new Set() }));

  const pushPinRef = (netObj, pinRef) => {
    if (netObj._seen.has(pinRef)) return;
    netObj._seen.add(pinRef);
    netObj.pins.push(pinRef);
  };

  for (const [ni, netObj] of mergedNets.entries()) {
    for (const refRaw of extNetsIn[ni].pins) {
      const ref = String(refRaw);
      const dot = ref.indexOf('.');
      if (dot <= 0) {
        errors.push('网络 "' + netObj.name + '" 的引脚引用 "' + ref + '" 格式错误，应为 "槽位或区块id.信号/端口" 或 "区块id.零件ref.脚号"');
        continue;
      }
      const first = ref.slice(0, dot);
      const rest = ref.slice(dot + 1);
      if (!blockCtx.has(first)) {
        pushPinRef(netObj, ref);
        continue;
      }
      const ctx = blockCtx.get(first);
      const physList = [];
      const mPin = rest.match(/^([^.]+)\.(\d+)$/);
      if (mPin) {
        const part = ctx.partByRef.get(mPin[1]);
        if (!part || Number(mPin[2]) < 1 || Number(mPin[2]) > part.pinCount) {
          errors.push('网络 "' + netObj.name + '" 引用的区块引脚不存在: "' + ref + '"');
          continue;
        }
        physList.push(mPin[1] + '.' + Number(mPin[2]));
      } else if (!rest.includes('.')) {
        let portName = rest;
        if (!ctx.portPinsMap.has(portName) && ctx.pinAliases[portName]) portName = ctx.pinAliases[portName];
        if (!ctx.portPinsMap.has(portName)) {
          errors.push('网络 "' + netObj.name + '" 引用的端口在区块 "' + first + '" 中不存在: "' + rest + '"（可用端口: ' + [...ctx.portPinsMap.keys()].join(', ') + '）');
          continue;
        }
        physList.push(...ctx.portPinsMap.get(portName));
      } else {
        errors.push('网络 "' + netObj.name + '" 的区块引用格式无法识别: "' + ref + '"（应为 区块id.端口名 或 区块id.零件ref.脚号）');
        continue;
      }

      // Pull in the entire internal group for every resolved pin.
      const groupIdxs = new Set();
      for (const p of physList) {
        const gi = ctx.pinGroupIdx.get(p);
        if (gi !== undefined) groupIdxs.add(gi);
      }
      const toAdd = new Set(physList);
      for (const gi of groupIdxs) {
        for (const gp of ctx.groups[gi].pins) toAdd.add(gp);
      }
      for (const gp of toAdd) {
        const gi = ctx.pinGroupIdx.get(gp);
        const gKey = gi !== undefined ? gi : 'single:' + gp;
        const ownerMap = groupOwnerNet.get(first);
        if (ownerMap.has(gKey) && ownerMap.get(gKey) !== netObj.name) {
          errors.push('外部网络 "' + ownerMap.get(gKey) + '" 和 "' + netObj.name + '" 在区块 "' + first + '" 内被短接到同一个电气节点，禁止合并');
        }
        ownerMap.set(gKey, netObj.name);
        const physRef = first + '.' + gp;
        pinToExternalNet.set(physRef, netObj.name);
        pushPinRef(netObj, physRef);
      }
    }
  }

  // Emit auto internal nets for groups (>= 2 pins) not referenced by any external net.
  let nintSeq = 0;
  for (const [blockInstId, ctx] of blockCtx.entries()) {
    const ownerMap = groupOwnerNet.get(blockInstId);
    for (const [gi, group] of ctx.groups.entries()) {
      if (ownerMap.has(gi)) continue;
      const pins = [...group.pins].map((p) => blockInstId + '.' + p);
      if (pins.length < 2) continue;
      const netName = 'NINT_' + shortHash(blockInstId + '@' + group.key).toUpperCase() + '_' + (nintSeq++);
      mergedNets.push({ name: netName, pins, _seen: new Set(pins) });
    }
  }

  const plan = {
    ...rawPlan,
    slots: [...rawSlots.map((s) => ({ ...s })), ...virtualSlots],
    nets: mergedNets.map((n) => ({ name: n.name, pins: n.pins })),
    options: { ...(rawPlan.options || {}) }
  };
  delete plan.blocks;

  const anyUnverified = virtualPacks.some((vp) => vp.pinoutVerified === false);
  if (anyUnverified && plan.options.allowUnverifiedPinout !== true) {
    for (const s of blockSummary) {
      const vp = virtualPacks.find((p) => p.id === s.virtualPackId);
      if (vp && vp.pinoutVerified === false) {
        warnings.push('区块 ' + s.blockId + ' 为参考图纸未实测（等级 ' + s.verifiedLevel + '），若确认试做需设置 options.allowUnverifiedPinout: true 放行，板上会印 \'' + (vp.silkUnverifiedNote || '参考图未实测') + '\'');
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors: uniq(errors),
    warnings: uniq(warnings),
    plan: errors.length ? null : plan,
    virtualPacks: errors.length ? [] : virtualPacks,
    blockSummary
  };
}
