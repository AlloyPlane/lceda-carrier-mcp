// 连线意图核对（离线纯函数）：给模块引脚推断功能角色，审查「该连的线有没有漏、配对有没有接反」。
// 与 electricalRules 的区别：电气核算只看电压/电流数字；这里看信号角色（TX/RX、SDA/SCL、电源、地）的拓扑关系，
// 专门抓「连线表本身写错」这类原理图/PCB/连线表三方同源、四重核对看不出的错误。
import { voltageFromNetName } from './electricalRules.mjs';

export const PIN_ROLES = ['gnd', 'power', 'uart_tx', 'uart_rx', 'i2c_sda', 'i2c_scl', 'spi_sck', 'spi_miso', 'spi_mosi', 'spi_cs', 'enable', 'reset', 'gpio', 'analog', 'pwm', 'signal', 'nc']; // @接口
const SIGNAL_ROLES = new Set(['uart_tx', 'uart_rx', 'i2c_sda', 'i2c_scl', 'spi_sck', 'spi_miso', 'spi_mosi', 'spi_cs', 'enable', 'reset', 'gpio', 'analog', 'pwm', 'signal']); // @内部
const REVIEW_ROLES = new Set(['uart_tx', 'uart_rx', 'i2c_sda', 'i2c_scl', 'enable', 'reset']); // @内部 这些角色的脚空着且未声明 nc 时值得复查
const MAX_LIST = 12; // @内部 单条提示最多列多少个引脚

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const squash = (s) => String(s ?? '').toUpperCase().replace(/[\s\-_]/g, '');

// 按信号名规律推断角色；显式 pinRoles 与区块端口声明优先级更高。
export function inferRoleFromName(name) { // @接口
  const up = squash(name);
  if (!up) return null;
  if (/^(GND|DGND|AGND|PGND|GNDD|GNDA)$/.test(up) || up === '地' || /^GND\d+$/.test(up)) return 'gnd';
  if (/^\d+(\.\d+)?V\d?$/.test(up) || /^(VCC|VDD|VIN|VBUS|VM|V\+|VCCIN|5VIN|3V3IN|P5V|P3V3|VIN\d+|VCC\d+)$/.test(up)) return 'power';
  if (/^(UART)?TX(D|\d)?$/.test(up)) return 'uart_tx';
  if (/^(UART)?RX(D|\d)?$/.test(up)) return 'uart_rx';
  if (/^(I2C)?SDA\d?$/.test(up)) return 'i2c_sda';
  if (/^(I2C)?SCL\d?$/.test(up)) return 'i2c_scl';
  if (/^(SPI)?(SCK|SCLK)$/.test(up)) return 'spi_sck';
  if (/^(SPI)?MISO$/.test(up)) return 'spi_miso';
  if (/^(SPI)?MOSI$/.test(up)) return 'spi_mosi';
  if (/^(SPI)?(CS|CSN|NSS)\d?$/.test(up)) return 'spi_cs';
  if (/^([LR])?EN\d?$/.test(up) || up === 'ENABLE') return 'enable';
  if (/^(N?RST|RESET|NRST)$/.test(up)) return 'reset';
  if (/^(IO|GPIO|GP)\d+$/.test(up) || /^P\d+$/.test(up) || /^D\d+$/.test(up)) return 'gpio';
  if (/^A\d+$/.test(up)) return 'analog';
  if (/PWM\d*$/.test(up)) return 'pwm';
  return 'signal';
}

function roleFromPort(port) { // @内部 区块端口按声明 type 映射角色
  const t = String(port.type || '').toLowerCase();
  const n = squash(port.name);
  if (t === 'power') return (Number(port.voltage) === 0 || /GND/.test(n)) ? 'gnd' : 'power';
  if (t === 'i2c') return /SDA/.test(n) ? 'i2c_sda' : /SCL/.test(n) ? 'i2c_scl' : 'signal';
  if (t === 'uart') return /TX/.test(n) ? 'uart_tx' : /RX/.test(n) ? 'uart_rx' : 'signal';
  if (t === 'spi') return /MISO/.test(n) ? 'spi_miso' : /MOSI/.test(n) ? 'spi_mosi' : /SCK|CLK/.test(n) ? 'spi_sck' : /CS|NSS/.test(n) ? 'spi_cs' : 'signal';
  if (PIN_ROLES.includes(t)) return t;
  return inferRoleFromName(port.name);
}

export function resolvePinRole(pack, inst, pinNumber) { // @接口 解析单脚角色：显式 pinRoles > 区块端口声明 > 信号名推断；无信号的脚返回 null
  const sig = inst && inst.pinMap ? inst.pinMap[String(pinNumber)] : null;
  if (sig === null || sig === undefined || String(sig).trim() === '') return null;
  const explicit = pack && isPlainObject(pack.pinRoles) ? pack.pinRoles[String(sig)] : null;
  if (typeof explicit === 'string' && PIN_ROLES.includes(explicit)) return explicit;
  if (pack && Array.isArray(pack.blockPorts)) {
    const port = pack.blockPorts.find((p) => isPlainObject(p) && p.name === sig);
    if (port) return roleFromPort(port);
  }
  return inferRoleFromName(sig);
}

function pinLabel(entry, inst, num) { // @内部
  const sig = inst.pinMap ? inst.pinMap[String(num)] : null;
  const base = entry.plan.id + (entry.pack.instances.length > 1 ? '.' + inst.subKey : '') + '.' + num;
  return sig ? base + '(' + sig + ')' : base;
}

export function computeWiringChecks({ slotResolved, resolvedNets, pinOwner, ncKeys, opts }) { // @接口
  const empty = { wiringChecks: [], blockingIssues: [], warnings: [] };
  try {
    if (!opts || opts.intentCheck === false) return empty;
    const slots = Array.isArray(slotResolved) ? slotResolved : [];
    if (!slots.length) return empty;
    const owner = pinOwner instanceof Map ? pinOwner : new Map(pinOwner || []);
    const nc = ncKeys instanceof Set ? ncKeys : new Set(ncKeys || []);
    const strict = opts.strictWiring !== false;
    const checks = [];
    const warnings = [];
    const add = (code, severity, message, hint, extra) => { // @内部
      const item = { code, severity, blocking: strict && severity === 'error', message, hint, ...(extra || {}) };
      checks.push(item);
      warnings.push(message + '（建议：' + hint + '）');
      return item;
    };
    const roleOf = new Map(); // pinKey -> role
    const labelOf = new Map(); // pinKey -> 人读标签
    const sigOf = new Map(); // pinKey -> 原始信号名
    for (const entry of slots) {
      for (const inst of entry.pack.instances) {
        for (const num of Object.keys(inst.pinMap || {})) {
          const key = entry.plan.id + '#' + inst.subKey + '#' + num;
          roleOf.set(key, resolvePinRole(entry.pack, inst, num));
          labelOf.set(key, pinLabel(entry, inst, num));
          sigOf.set(key, String(inst.pinMap[num]));
        }
      }
    }

    // --- 网络拓扑：TX 对 TX、SDA/SCL 同网、MISO/MOSI 同网 ---
    for (const net of Array.isArray(resolvedNets) ? resolvedNets : []) {
      const pins = Array.isArray(net && net.pins) ? net.pins : [];
      const roles = pins.map((rp) => roleOf.get(rp.key)).filter(Boolean);
      const count = (r) => roles.filter((x) => x === r).length;
      const labels = (r) => pins.filter((rp) => roleOf.get(rp.key) === r).map((rp) => labelOf.get(rp.key) || rp.key);
      if (count('uart_tx') >= 2) {
        add('UART_TX_TX_CONNECTED', 'error',
          '串口发送脚对发送脚：网络 "' + net.name + '" 上同时接了 ' + labels('uart_tx').slice(0, MAX_LIST).join('、') + '，两个发送端会互相顶电平，数据会乱。串口必须一端 TX 接另一端 RX。',
          '把其中一端改接到对方的 RX 脚（交叉连接），并确认两端共地', { net: net.name });
      }
      if (count('i2c_sda') && count('i2c_scl')) {
        add('I2C_SDA_SCL_SHORTED', 'error',
          'I2C 数据线与时钟线被接到同一个网络 "' + net.name + '"：' + labels('i2c_sda').concat(labels('i2c_scl')).slice(0, MAX_LIST).join('、') + '，SDA 和 SCL 短接后总线无法通信。',
          '把 SDA 与 SCL 分到两个网络，各自上拉到对应逻辑电平', { net: net.name });
      }
      if (count('spi_miso') && count('spi_mosi')) {
        add('SPI_MISO_MOSI_SHORTED', 'error',
          'SPI 主入从出与主出从入被接到同一个网络 "' + net.name + '"：' + labels('spi_miso').concat(labels('spi_mosi')).slice(0, MAX_LIST).join('、') + '，MISO 与 MOSI 短接后数据对冲。',
          '把 MISO 与 MOSI 分到两个网络', { net: net.name });
      }
    }

    // --- 声明 nc 的脚却又接了线 ---
    for (const key of nc) {
      if (!owner.has(key)) continue;
      add('NC_PIN_CONNECTED', 'error',
        '引脚 ' + (labelOf.get(key) || key) + ' 在 nc 列表里声明了“故意不接”，却又出现在网络 "' + owner.get(key) + '" 里，两处说法矛盾。',
        '二选一：要接就从 nc 里删掉它，不接就从网络 pins 里删掉它', { path: 'nc' });
    }

    // --- 逐槽位：电源/地必接、I2C 成对、漏接复查、逻辑电平 ---
    for (const entry of slots) {
      const slotId = entry.plan.id;
      const keysOf = (inst) => Object.keys(inst.pinMap || {}).map((num) => slotId + '#' + inst.subKey + '#' + num);
      const slotKeys = entry.pack.instances.flatMap(keysOf);
      if (!slotKeys.some((k) => owner.has(k))) continue; // 纯机械卡槽（一个脚都没接）按原规则只提示，不做意图核对
      const pack = entry.pack;
      const hasRole = (r) => slotKeys.some((k) => roleOf.get(k) === r);
      const wiredRole = (r) => slotKeys.some((k) => roleOf.get(k) === r && owner.has(k));
      const ncRole = (r) => slotKeys.some((k) => roleOf.get(k) === r && nc.has(k));
      if (hasRole('power') && !wiredRole('power') && !ncRole('power')) {
        add('POWER_NOT_CONNECTED', 'error',
          '槽位 ' + slotId + '（' + pack.name + '）接了信号线，但电源脚一个都没接（' + slotKeys.filter((k) => roleOf.get(k) === 'power').map((k) => labelOf.get(k)).slice(0, MAX_LIST).join('、') + '）。模块没电不会工作，常见原因是漏写电源网络。',
          '把电源脚接到对应电压网络（如 5V / 3V3）；若模块由自身 USB 或外部独立供电，就在连线表 nc 里显式写出这些电源脚表示已确认', { slotId });
      }
      if (hasRole('gnd') && !wiredRole('gnd') && !ncRole('gnd')) {
        add('GND_NOT_CONNECTED', 'error',
          '槽位 ' + slotId + '（' + pack.name + '）接了信号线，但地线脚一个都没接。没有共地，信号电平没有参考点，通信和供电都会异常。',
          '至少把一个 GND 脚接到 GND 网络（多路 5V 正极不互并、只共 GND）', { slotId });
      }
      for (const inst of entry.pack.instances) {
        const iKeys = keysOf(inst);
        const iHas = (r) => iKeys.some((k) => roleOf.get(k) === r);
        const iWired = (r) => iKeys.some((k) => roleOf.get(k) === r && owner.has(k));
        const iNc = (r) => iKeys.some((k) => roleOf.get(k) === r && nc.has(k));
        const iLabel = inst.subKey;
        if ((iHas('i2c_sda') && iHas('i2c_scl')) && (iWired('i2c_sda') !== iWired('i2c_scl'))) {
          const missing = iWired('i2c_sda') ? 'SCL' : 'SDA';
          if (!(iWired('i2c_sda') ? iNc('i2c_scl') : iNc('i2c_sda'))) {
            add('I2C_BUS_INCOMPLETE', 'warn',
              '槽位 ' + slotId + (iLabel ? '.' + iLabel : '') + ' 的 I2C 只接了 ' + (iWired('i2c_sda') ? 'SDA' : 'SCL') + '，' + missing + ' 没接。I2C 必须数据线与时钟线成对才能通信。',
              '补接 ' + missing + '，或确认该模块不用 I2C 时在 nc 里声明', { slotId });
          }
        }
        const review = iKeys.filter((k) => REVIEW_ROLES.has(roleOf.get(k)) && !owner.has(k) && !nc.has(k)).map((k) => labelOf.get(k));
        if (review.length) {
          add('PIN_UNDECLARED_UNCONNECTED', 'warn',
            '槽位 ' + slotId + (iLabel ? '.' + iLabel : '') + ' 有 ' + review.length + ' 个功能脚空着且未声明 nc：' + review.slice(0, MAX_LIST).join('、') + (review.length > MAX_LIST ? ' 等' : '') + '。请确认是真的不用，还是漏接。',
            '确实不用的脚写进连线表 nc 列表（如 "nc": ["' + slotId + '.RST"]' + '），漏接的补到对应网络', { slotId });
        }
      }
      const logicV = Number(pack.logicVoltageV);
      if (Number.isFinite(logicV) && logicV > 0) {
        const tolerant = Array.isArray(pack.fiveVoltTolerant) ? pack.fiveVoltTolerant.map(squash) : [];
        const seen = new Set();
        for (const k of slotKeys) {
          const role = roleOf.get(k);
          if (!role || !SIGNAL_ROLES.has(role) || !owner.has(k)) continue;
          if (tolerant.includes(squash(sigOf.get(k)))) continue;
          const netName = owner.get(k);
          const netV = voltageFromNetName(netName);
          if (netV === null || netV <= logicV + 0.25) continue;
          if (seen.has(netName)) continue;
          seen.add(netName);
          add('LOGIC_OVERVOLTAGE', 'error',
            '逻辑电平超压：槽位 ' + slotId + '（' + pack.name + '，逻辑电平 ' + logicV + 'V）的信号脚接到了 ' + netV + 'V 网络 "' + netName + '"（如 ' + labelOf.get(k) + '），非耐压引脚接高电平会烧脚。',
            '改接 3V3 等与逻辑电平一致的网络，或加电平转换；确认该脚耐压时在包里把它列进 fiveVoltTolerant', { slotId, net: netName });
        }
      }
      if (isPlainObject(pack.datasheetPins)) {
        // 单排母包写平铺 { "1": "GND" }；多排母包按子件分组 { "A": { "1": "GND" }, "B": {...} }
        const grouped = Object.values(pack.datasheetPins).every(isPlainObject);
        const diffs = [];
        for (const inst of entry.pack.instances) {
          const table = grouped ? pack.datasheetPins[inst.subKey] : pack.datasheetPins;
          if (!isPlainObject(table)) continue;
          for (const [num, ref] of Object.entries(table)) {
            const mine = inst.pinMap ? inst.pinMap[num] : undefined;
            if (mine === undefined) continue;
            if (squash(mine) !== squash(ref)) diffs.push(inst.subKey + '.' + num + ':' + mine + '≠官方 ' + ref);
          }
        }
        if (diffs.length) {
          add('PACK_PINMAP_DATASHEET_MISMATCH', 'error',
            '模块包 ' + pack.id + ' 的引脚表与包内记录的官方引脚表不一致（' + diffs.slice(0, MAX_LIST).join('，') + '）' + (pack.datasheetRef ? '，官方来源：' + pack.datasheetRef : '') + '。',
            '对照官方原理图/规格书修正模块包 pinMap 或 datasheetPins，再核实丝印照片', { slotId });
        }
      }
    }

    const blockingIssues = checks.filter((c) => c.blocking).map((c) => ({
      path: c.slotId ? 'slots[' + slots.findIndex((s) => s.plan.id === c.slotId) + ']' : (c.net ? 'nets' : (c.path || 'nc')),
      code: c.code,
      message: c.message,
      hint: c.hint
    }));
    return { wiringChecks: checks, blockingIssues, warnings };
  } catch {
    return empty;
  }
}
