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
const MAX_PART_SHIFT_MM = 20; // @内部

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

// Validate optional electrical hints on a block port: voltageRangeV = suggested working voltage window [min, max].
function validatePortVoltageRange(port, at, errs) { // @内部
  if (port.voltageRangeV === undefined) return;
  const vr = port.voltageRangeV;
  if (!Array.isArray(vr) || vr.length !== 2 || !vr.every(isFiniteNumber)) {
    errs.push(at + '(' + port.name + ') voltageRangeV 必须是 [min, max] 两个有限数字（该端口建议工作电压窗口，单位伏特）');
    return;
  }
  if (!(vr[0] < vr[1])) errs.push(at + '(' + port.name + ') voltageRangeV 必须 min < max（建议窗口下限要小于上限），收到 [' + vr[0] + ', ' + vr[1] + ']');
}

// Validate optional top-level thermalModel: linear (LDO heat) or switching (efficiency info only).
function validateThermalModel(tm, errs) { // @内部
  if (!isPlainObject(tm)) {
    errs.push('thermalModel 若存在必须是普通对象 { "kind": "linear", "maxDissipationW": 正数 } 或 { "kind": "switching", "efficiency": 0~1 }');
    return;
  }
  if (tm.kind !== 'linear' && tm.kind !== 'switching') {
    errs.push('thermalModel.kind 只能是 "linear"（线性稳压器 LDO）或 "switching"（开关电源），收到: ' + JSON.stringify(tm.kind));
    return;
  }
  if (tm.kind === 'linear') {
    if (!isFiniteNumber(tm.maxDissipationW) || tm.maxDissipationW <= 0) {
      errs.push('thermalModel.kind 为 "linear" 时必须填正数 maxDissipationW（该封装普通铺铜下能稳妥散掉的最大瓦数）');
    }
  } else if (!isFiniteNumber(tm.efficiency) || tm.efficiency <= 0 || tm.efficiency > 1) {
    errs.push('thermalModel.kind 为 "switching" 时必须填 efficiency（开关电源效率，大于 0 且不超过 1 的数，如 0.8）');
  }
}

// Validate optional designGuide metadata (plain-language design rationale for AI consumers).
function validateDesignGuide(dg, partRefs, errs) { // @内部
  if (!isPlainObject(dg)) {
    errs.push('designGuide 若存在必须是普通对象（原理与变通说明书）');
    return;
  }
  for (const field of ['summary', 'principle', 'layoutLogic', 'mixNotes']) {
    if (dg[field] !== undefined && typeof dg[field] !== 'string') errs.push('designGuide.' + field + ' 若存在必须是字符串');
  }
  if (dg.partsWhy !== undefined) {
    if (!isPlainObject(dg.partsWhy)) {
      errs.push('designGuide.partsWhy 若存在必须是普通对象（key 为零件 ref，value 为字符串说明）');
    } else {
      for (const [ref, text] of Object.entries(dg.partsWhy)) {
        if (!partRefs.has(ref)) errs.push('designGuide.partsWhy 的 key "' + ref + '" 不是 parts 里存在的零件 ref');
        if (typeof text !== 'string') errs.push('designGuide.partsWhy.' + ref + ' 必须是字符串');
      }
    }
  }
  for (const field of ['nonNegotiable', 'flexibleNotes']) {
    if (dg[field] !== undefined && (!Array.isArray(dg[field]) || !dg[field].every((x) => typeof x === 'string'))) {
      errs.push('designGuide.' + field + ' 若存在必须是字符串数组');
    }
  }
  if (dg.adaptScenarios !== undefined) {
    if (!Array.isArray(dg.adaptScenarios)) {
      errs.push('designGuide.adaptScenarios 若存在必须是数组');
    } else {
      for (const [i, item] of dg.adaptScenarios.entries()) {
        if (!isPlainObject(item) || typeof item.scenario !== 'string' || typeof item.approach !== 'string') {
          errs.push('designGuide.adaptScenarios[' + i + '] 必须是含字符串 scenario 和 approach 的普通对象');
        }
      }
    }
  }
}

// Validate optional removableGroups declarations, including the static port non-empty red line.
function validateRemovableGroups(rg, partByRef, internalNets, ports, errs) { // @内部
  if (!isPlainObject(rg)) {
    errs.push('removableGroups 若存在必须是普通对象（形如 { "组名": { parts: [...], why: "..." } }）');
    return;
  }
  const inetList = Array.isArray(internalNets) ? internalNets : [];
  const portList = Array.isArray(ports) ? ports : [];
  for (const [key, group] of Object.entries(rg)) {
    if (!key || /\s/.test(key) || key.includes('.')) {
      errs.push('removableGroups 的组名 "' + key + '" 不合法：key 必须是非空字符串且不含空格或点号');
    }
    if (!isPlainObject(group)) {
      errs.push('removableGroups.' + key + ' 的值必须是普通对象');
      continue;
    }
    if (group.why !== undefined && typeof group.why !== 'string') {
      errs.push('removableGroups.' + key + '.why 若存在必须是字符串');
    }
    if (!Array.isArray(group.parts) || !group.parts.length || !group.parts.every((x) => typeof x === 'string')) {
      errs.push('removableGroups.' + key + '.parts 必须是非空字符串数组（零件 ref 列表）');
      continue;
    }
    const seenRefs = new Set();
    for (const ref of group.parts) {
      if (!partByRef.has(ref)) errs.push('removableGroups.' + key + '.parts 引用了不存在的零件 ref "' + ref + '"');
      if (seenRefs.has(ref)) errs.push('removableGroups.' + key + '.parts 内零件 ref 重复: ' + ref);
      seenRefs.add(ref);
    }
    const omitRefs = new Set(group.parts.filter((ref) => partByRef.has(ref)));
    for (const port of portList) {
      if (!isPlainObject(port) || typeof port.name !== 'string') continue;
      const portPinSet = new Set();
      if (Array.isArray(port.pins)) for (const p of port.pins) portPinSet.add(String(p));
      if (typeof port.net === 'string') {
        const inet = inetList.find((n) => isPlainObject(n) && n.name === port.net);
        if (inet && Array.isArray(inet.pins)) for (const p of inet.pins) portPinSet.add(String(p));
      }
      if (!portPinSet.size) continue;
      let remain = 0;
      for (const pinStr of portPinSet) {
        const parsed = parsePartPin(pinStr);
        if (!parsed || !omitRefs.has(parsed.ref)) remain++;
      }
      if (remain < 1) {
        errs.push('removableGroups.' + key + ' 不安全：该可裁剪组会把端口 ' + port.name + ' 的引脚删空，不允许声明');
      }
    }
  }
}

// Apply instance omitGroups and partShiftMm to produce an effective block pack view (bpEff).
function buildEffectiveBlockPack(rawBp, inst, errors) { // @内部
  const at = '区块 "' + inst.id + '" ';
  const removableGroups = isPlainObject(rawBp.removableGroups) ? rawBp.removableGroups : {};
  const rawParts = Array.isArray(rawBp.parts) ? rawBp.parts : [];
  const validRefs = new Set(rawParts.map((p) => p.ref));
  const baseOffsetByRef = new Map();
  rawParts.forEach((p, i) => baseOffsetByRef.set(p.ref, p.offsetMm || [(i % 3) * 8 - 8, Math.floor(i / 3) * 8]));

  const appliedOmitGroups = [];
  const omitSet = new Set();
  if (inst.omitGroups !== undefined) {
    if (!Array.isArray(inst.omitGroups) || !inst.omitGroups.every((g) => typeof g === 'string')) {
      errors.push(at + '的 omitGroups 必须是字符串数组（要整组省掉的功能组名列表）');
    } else {
      const availableText = Object.entries(removableGroups)
        .map(([k, g]) => k + '（' + (isPlainObject(g) && typeof g.why === 'string' && g.why ? g.why : '可独立省去的支路') + '）')
        .join('、');
      for (const g of inst.omitGroups) {
        if (!Object.prototype.hasOwnProperty.call(removableGroups, g)) {
          errors.push(at + '的 omitGroups 包含未知或不可裁剪的组名 "' + g + '"。可用组名：' +
            (availableText || '（本区块未声明任何可裁剪组）') +
            '。白话说明：功率回路主件（芯片、电感、续流二极管、输入电容等）不允许裁剪；要改主电路请按 designGuide 原理派生新电路');
          continue;
        }
        if (!appliedOmitGroups.includes(g)) appliedOmitGroups.push(g);
        const gp = removableGroups[g];
        if (isPlainObject(gp) && Array.isArray(gp.parts)) {
          for (const ref of gp.parts) if (typeof ref === 'string') omitSet.add(ref);
        }
      }
    }
  }

  const appliedPartShiftMm = {};
  if (inst.partShiftMm !== undefined) {
    if (!isPlainObject(inst.partShiftMm)) {
      errors.push(at + '的 partShiftMm 必须是普通对象 { "零件ref": [dx, dy] }（单位 mm，单轴绝对值不超过 20）');
    } else {
      for (const [ref, delta] of Object.entries(inst.partShiftMm)) {
        if (!validRefs.has(ref)) {
          errors.push(at + '的 partShiftMm 引用了不存在的零件 ref "' + ref + '"，可用零件 ref：' + [...validRefs].join(', '));
          continue;
        }
        if (omitSet.has(ref)) {
          errors.push(at + '的零件 "' + ref + '" 已被 omitGroups 省掉，已省掉的零件不能再位移（partShiftMm 与 omitGroups 矛盾）');
          continue;
        }
        if (!isVec2(delta) || Math.abs(delta[0]) > MAX_PART_SHIFT_MM || Math.abs(delta[1]) > MAX_PART_SHIFT_MM) {
          errors.push(at + '的 partShiftMm["' + ref + '"] 值不合法：必须是 [dx, dy] 两个有限数字，且 |dx|、|dy| 都不超过 ' + MAX_PART_SHIFT_MM + 'mm（防止零件乱移飞出板外）');
          continue;
        }
        appliedPartShiftMm[ref] = [delta[0], delta[1]];
      }
    }
  }

  const parts = [];
  rawParts.forEach((part) => {
    if (omitSet.has(part.ref)) return;
    if (Object.prototype.hasOwnProperty.call(appliedPartShiftMm, part.ref)) {
      const base = baseOffsetByRef.get(part.ref);
      const [dx, dy] = appliedPartShiftMm[part.ref];
      parts.push({ ...part, offsetMm: [base[0] + dx, base[1] + dy] });
    } else {
      parts.push(part);
    }
  });

  const keepPin = (p) => {
    const parsed = parsePartPin(p);
    return parsed ? !omitSet.has(parsed.ref) : true;
  };
  const internalNets = (Array.isArray(rawBp.internalNets) ? rawBp.internalNets : [])
    .map((net) => (isPlainObject(net) && Array.isArray(net.pins) ? { ...net, pins: net.pins.filter(keepPin) } : net))
    .filter((net) => !isPlainObject(net) || !Array.isArray(net.pins) || net.pins.length > 0);

  const ports = (Array.isArray(rawBp.ports) ? rawBp.ports : []).map((port) => {
    if (!isPlainObject(port) || !Array.isArray(port.pins)) return port;
    const pins = port.pins.filter(keepPin);
    if (!pins.length && !port.net) {
      errors.push(at + '应用 omitGroups 后端口 "' + port.name + '" 的引脚被删空，已阻止展开（防呆）');
    }
    return { ...port, pins };
  });

  const bpEff = { ...rawBp, parts, internalNets, ports };
  return { bpEff, baseOffsetByRef, appliedOmitGroups, appliedPartShiftMm };
}

// Strict shape check for a circuit-block pack JSON. Returns { ok, errors }.
export function validateBlockPackShape(bp, file = '<block>') { // @接口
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
    if (part.connector !== undefined) {
      if (!isPlainObject(part.connector)) {
        errs.push(at + '(' + part.ref + ') connector 必须是普通对象 { kind, edge, plugClearanceMm, protrudeMm }');
      } else {
        if (!['top', 'bottom', 'left', 'right'].includes(part.connector.edge)) {
          errs.push(at + '(' + part.ref + ') connector.edge 必须是 top/bottom/left/right 之一，收到: ' + JSON.stringify(part.connector.edge));
        }
        if (part.connector.kind !== undefined && (typeof part.connector.kind !== 'string' || !part.connector.kind.trim())) {
          errs.push(at + '(' + part.ref + ') connector.kind 必须是非空字符串');
        }
        if (part.connector.plugClearanceMm !== undefined && (!isFiniteNumber(part.connector.plugClearanceMm) || part.connector.plugClearanceMm <= 0)) {
          errs.push(at + '(' + part.ref + ') connector.plugClearanceMm 必须是有限正数（mm）');
        }
        if (part.connector.protrudeMm !== undefined && (!isFiniteNumber(part.connector.protrudeMm) || part.connector.protrudeMm < 0)) {
          errs.push(at + '(' + part.ref + ') connector.protrudeMm 必须是有限非负数（mm）');
        }
      }
    }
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
      validatePortVoltageRange(port, at, errs);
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

  const partRefs = new Set(partByRef.keys());
  if (bp.designGuide !== undefined) validateDesignGuide(bp.designGuide, partRefs, errs);
  if (bp.removableGroups !== undefined) validateRemovableGroups(bp.removableGroups, partByRef, bp.internalNets, bp.ports, errs);
  if (bp.thermalModel !== undefined) validateThermalModel(bp.thermalModel, errs);
  if (bp.deriveChecklist !== undefined && (!Array.isArray(bp.deriveChecklist) || !bp.deriveChecklist.every((x) => typeof x === 'string'))) {
    errs.push('deriveChecklist 若存在必须是字符串数组（派生草稿的核对清单）');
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
export function materializeBlockPlan(rawPlan, blockMap) { // @接口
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
    const rawBp = getBlock(inst.pack);
    const { bpEff, baseOffsetByRef, appliedOmitGroups, appliedPartShiftMm } = buildEffectiveBlockPack(rawBp, inst, errors);
    const bp = bpEff;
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
        relCenterMm: part.offsetMm || baseOffsetByRef.get(part.ref) || [(i % 3) * 8 - 8, Math.floor(i / 3) * 8],
        rotation: part.rotation || 0,
        labelSide: part.labelSide || 'bottom',
        labelOffsetMm: part.labelOffsetMm !== undefined ? part.labelOffsetMm : 4.5,
        pinMap,
        partDesc: part.partDesc || undefined,
        connector: part.connector ? { ...part.connector } : undefined
      };
      if (!instObj.lcsc) delete instObj.lcsc;
      if (!instObj.deviceUuid) delete instObj.deviceUuid;
      if (!instObj.libraryUuid) delete instObj.libraryUuid;
      if (!instObj.partDesc) delete instObj.partDesc;
      if (!instObj.connector) delete instObj.connector;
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
      sourceBlockId: bp.id,
      // Electrical-check passthrough: effective ports (after omitGroups), thermal model and source pack id.
      blockPorts: JSON.parse(JSON.stringify(bp.ports)),
      blockThermal: isPlainObject(rawBp.thermalModel) ? JSON.parse(JSON.stringify(rawBp.thermalModel)) : null,
      blockSourceId: rawBp.id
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
      designators,
      designGuide: rawBp.designGuide || null,
      removableGroups: rawBp.removableGroups || null,
      thermalModel: rawBp.thermalModel || null,
      appliedOmitGroups,
      appliedPartShiftMm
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
