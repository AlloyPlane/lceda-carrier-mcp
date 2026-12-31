import fs from 'node:fs';
import path from 'node:path';
import { PKG_ROOT } from './bridge.mjs';

export const VERIFIED_LEVELS = ['L0-reference', 'L1-simulated', 'L2-board-tested', 'L3-pilot-batch'];
export const LEVEL_RANK = { 'L0-reference': 0, 'L1-simulated': 1, 'L2-board-tested': 2, 'L3-pilot-batch': 3 };
export const MIN_LEVEL_REQUIRING_EVIDENCE = 'L2-board-tested';
const PORT_TYPES = ['power', 'signal', 'i2c', 'spi', 'uart', 'gpio', 'analog', 'pwm', 'other'];
const PORT_DIRECTIONS = ['in', 'out', 'bidirectional'];

export function listPackDirs(extraDirs) {
  const dirs = [path.join(PKG_ROOT, 'packs')];
  if (process.env.LCEDA_PACKS_DIR) {
    for (const d of process.env.LCEDA_PACKS_DIR.split(';')) { if (d && d.trim()) dirs.push(d.trim()); }
  }
  if (Array.isArray(extraDirs)) for (const d of extraDirs) if (d) dirs.push(d);
  return dirs;
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

function validatePorts(ports, errs) {
  const names = new Set();
  for (const [i, port] of ports.entries()) {
    const at = 'ports[' + i + ']';
    if (!isPlainObject(port)) { errs.push(at + ' 必须是对象'); continue; }
    if (!port.name || typeof port.name !== 'string') { errs.push(at + ' 缺少字符串 name'); continue; }
    if (names.has(port.name)) errs.push('ports 端口名重复: ' + port.name);
    names.add(port.name);
    if (port.type !== undefined && !PORT_TYPES.includes(port.type)) errs.push(at + '(' + port.name + ') type 不在枚举内: ' + port.type + '（可选: ' + PORT_TYPES.join('/') + '）');
    if (port.direction !== undefined && !PORT_DIRECTIONS.includes(port.direction)) errs.push(at + '(' + port.name + ') direction 不在枚举内: ' + port.direction + '（可选: ' + PORT_DIRECTIONS.join('/') + '）');
    if (port.pullup !== undefined && typeof port.pullup !== 'boolean') errs.push(at + '(' + port.name + ') pullup 必须是布尔值');
    if (port.notes !== undefined && typeof port.notes !== 'string') errs.push(at + '(' + port.name + ') notes 必须是字符串');
    const typeLower = typeof port.type === 'string' ? port.type.toLowerCase() : '';
    if (typeLower === 'power') {
      if (port.voltage === undefined || port.voltage === null) errs.push(at + '(' + port.name + ') 为 POWER 类型，必须填 voltage（如 "3.3V" 或 3.3）');
      if (port.maxCurrentA === undefined || !isFiniteNumber(port.maxCurrentA) || port.maxCurrentA <= 0) errs.push(at + '(' + port.name + ') 为 POWER 类型，必须填正数 maxCurrentA（安培）');
    }
  }
}

function validateTestEvidence(te, errs, at) {
  if (!isPlainObject(te)) { errs.push(at + ' 必须是对象'); return; }
  if (te.boardRev !== undefined && typeof te.boardRev !== 'string' && typeof te.boardRev !== 'number') errs.push(at + '.boardRev 应为字符串或数字');
  if (te.testedAt !== undefined && (typeof te.testedAt !== 'string' || Number.isNaN(Date.parse(te.testedAt)))) errs.push(at + '.testedAt 应为可解析的日期字符串（如 "2026-12-29"）');
  if (te.reportPath !== undefined && typeof te.reportPath !== 'string') errs.push(at + '.reportPath 应为字符串（测试报告相对路径）');
  if (te.items !== undefined && !Array.isArray(te.items)) errs.push(at + '.items 必须是数组');
}

// Validate the new optional community fields. Strict on type: wrong type => invalid, never silently coerced.
function validateNewFields(p, errs) {
  if (p.packVersion !== undefined && typeof p.packVersion !== 'string') errs.push('packVersion 必须是字符串（如 "1.0.0"）');
  if (p.applicableModule !== undefined && typeof p.applicableModule !== 'string') errs.push('applicableModule 必须是字符串（一句话说明适用什么实物模块）');
  if (p.datasheetUrl !== undefined && (typeof p.datasheetUrl !== 'string' || !/^https?:\/\//i.test(p.datasheetUrl))) errs.push('datasheetUrl 必须是 http(s) 链接字符串');
  if (p.license !== undefined) {
    if (!isPlainObject(p.license)) errs.push('license 必须是对象 { hardware, docs }');
    else {
      if (p.license.hardware !== undefined && typeof p.license.hardware !== 'string') errs.push('license.hardware 必须是字符串（推荐 CERN-OHL-W）');
      if (p.license.docs !== undefined && typeof p.license.docs !== 'string') errs.push('license.docs 必须是字符串（推荐 CC BY-SA）');
    }
  }
  if (p.verifiedLevel !== undefined) {
    if (!VERIFIED_LEVELS.includes(p.verifiedLevel)) errs.push('verifiedLevel 不在枚举内: ' + p.verifiedLevel + '（可选: ' + VERIFIED_LEVELS.join(' / ') + '）');
    else if (LEVEL_RANK[p.verifiedLevel] >= LEVEL_RANK[MIN_LEVEL_REQUIRING_EVIDENCE] && p.testEvidence === undefined) {
      errs.push('verifiedLevel 为 ' + p.verifiedLevel + '（≥ ' + MIN_LEVEL_REQUIRING_EVIDENCE + '）时必须同时提供 testEvidence（boardRev / testedAt / reportPath / items）');
    }
  }
  if (p.testEvidence !== undefined) validateTestEvidence(p.testEvidence, errs, 'testEvidence');
  if (p.rotationOffset !== undefined) {
    const v = p.rotationOffset;
    if (isFiniteNumber(v)) { /* single number applies to all footprints */ }
    else if (isPlainObject(v)) {
      for (const [k, val] of Object.entries(v)) {
        if (isFiniteNumber(val)) continue;
        if (isPlainObject(val)) {
          if (val.fixOffsetDeg !== undefined && !isFiniteNumber(val.fixOffsetDeg)) errs.push('rotationOffset.' + k + '.fixOffsetDeg 必须是数字');
          if (val.positionOffsetMm !== undefined && !(Array.isArray(val.positionOffsetMm) && val.positionOffsetMm.length === 2 && val.positionOffsetMm.every(isFiniteNumber))) errs.push('rotationOffset.' + k + '.positionOffsetMm 必须是 [x, y] 两个数字');
        } else errs.push('rotationOffset.' + k + ' 必须是数字或 { fixOffsetDeg, positionOffsetMm } 对象');
      }
    } else errs.push('rotationOffset 必须是数字（统一修正角度）或对象（按封装族: { SOT-23: 90, ... }）');
  }
  if (p.ports !== undefined) {
    if (!Array.isArray(p.ports)) errs.push('ports 必须是数组');
    else validatePorts(p.ports, errs);
  }
  if (p.logicVoltageV !== undefined && !(isFiniteNumber(p.logicVoltageV) && p.logicVoltageV > 0)) errs.push('logicVoltageV 必须是正数（模块 IO 逻辑电平，如 3.3）');
  if (p.pinRoles !== undefined && !isPlainObject(p.pinRoles)) errs.push('pinRoles 必须是对象 { 信号名: 角色 }（角色如 gnd/power/uart_tx/uart_rx/i2c_sda/i2c_scl/gpio）');
  if (p.datasheetPins !== undefined && !isPlainObject(p.datasheetPins)) errs.push('datasheetPins 必须是对象 { 脚号: 官方信号名 } 或 { 子件: { 脚号: 官方信号名 } }');
  if (p.fiveVoltTolerant !== undefined && !(Array.isArray(p.fiveVoltTolerant) && p.fiveVoltTolerant.every((x) => typeof x === 'string'))) errs.push('fiveVoltTolerant 必须是字符串数组（允许直连 5V 的信号名）');
}

export function validatePackShape(p, file) {
  const errs = [];
  if (!p || typeof p !== 'object') return ['模块包不是 JSON 对象'];
  if (!p.id || typeof p.id !== 'string') errs.push('缺少字符串 id');
  if (p.name !== undefined && typeof p.name !== 'string') errs.push('name 必须是字符串');
  if (!Array.isArray(p.instances) || !p.instances.length) errs.push('instances 必须是非空数组');
  if (p.pinoutVerified !== undefined && typeof p.pinoutVerified !== 'boolean') errs.push('pinoutVerified 必须是布尔值');
  if (p.mechanicsVerified !== undefined && typeof p.mechanicsVerified !== 'boolean') errs.push('mechanicsVerified 必须是布尔值');
  if (p.pinAliases !== undefined && !isPlainObject(p.pinAliases)) errs.push('pinAliases 必须是对象（别名 → 真实信号名）');
  if (p.forbiddenSignals !== undefined && !(Array.isArray(p.forbiddenSignals) && p.forbiddenSignals.every((x) => typeof x === 'string'))) errs.push('forbiddenSignals 必须是字符串数组');
  const subKeys = new Set();
  for (const inst of p.instances || []) {
    if (!inst || typeof inst !== 'object') { errs.push('某个 instance 不是对象'); continue; }
    if (!inst.subKey) errs.push('某个 instance 缺少 subKey');
    if (subKeys.has(inst.subKey)) errs.push('subKey 重复: ' + inst.subKey);
    subKeys.add(inst.subKey);
    if (!inst.lcsc && !inst.deviceUuid) errs.push('instance ' + inst.subKey + ' 缺少 lcsc 或 deviceUuid');
    if (!inst.pinMap || typeof inst.pinMap !== 'object') errs.push('instance ' + inst.subKey + ' 缺少 pinMap（脚号→信号名）');
    if (inst.pinCount !== undefined && inst.pinMap && Number.isInteger(inst.pinCount) && inst.pinCount !== Object.keys(inst.pinMap).length) {
      errs.push('instance ' + inst.subKey + ' 的 pinCount(' + inst.pinCount + ') 不等于 pinMap 键数(' + Object.keys(inst.pinMap).length + ')');
    }
  }
  validateNewFields(p, errs);
  return errs.map((e) => file + ': ' + e);
}

// Pure function: declared verifiedLevel wins; otherwise derive from legacy boolean fields.
// Derived values are NOT measurements, only a rule-layer mapping of the old fields.
export function deriveVerifiedLevel(pack) {
  if (!pack || typeof pack !== 'object') return { level: 'L0-reference', source: 'derived' };
  if (VERIFIED_LEVELS.includes(pack.verifiedLevel)) return { level: pack.verifiedLevel, source: 'declared' };
  return {
    level: 'L0-reference',
    source: 'derived',
    legacyPinoutVerified: pack.pinoutVerified === true,
    legacyMechanicsVerified: pack.mechanicsVerified === true
  };
}

export function loadPacks(extraDirs) {
  const byId = new Map();
  const invalidFiles = [];
  for (const dir of listPackDirs(extraDirs)) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      const full = path.join(dir, f);
      let p;
      try { p = JSON.parse(fs.readFileSync(full, 'utf8')); } catch (e) { invalidFiles.push({ file: full, errors: ['JSON 解析失败: ' + e.message] }); continue; }
      const errs = validatePackShape(p, full);
      if (errs.length) { invalidFiles.push({ file: full, errors: errs }); continue; }
      byId.set(p.id, { ...p, __file: full, _verified: deriveVerifiedLevel(p) });
    }
  }
  return { byId, list: [...byId.values()], invalidFiles };
}

export function pinCountOfInstance(inst) {
  if (Number.isInteger(inst.pinCount) && inst.pinCount > 0) return inst.pinCount;
  return Object.keys(inst.pinMap || {}).length;
}

export function signalsOfPack(pack) {
  const s = new Set();
  for (const inst of pack.instances) {
    for (const v of Object.values(inst.pinMap || {})) if (v !== null && v !== undefined && String(v).trim() !== '') s.add(String(v));
  }
  return [...s].sort();
}
