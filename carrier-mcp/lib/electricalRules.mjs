// Electrical cross-check for wiring tables: turns the "plain-language warnings" in block design guides
// (voltage mismatch, current budget, input window, LDO heating) into automatically computed reminders.
// Iron rule: results only go to warnings / electricalChecks and NEVER affect ok / errors.

const MAX_PER_CODE = 5; // @内部 每个 code 最多报 5 条，避免刷屏

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

// Round to 2 decimals for message text (avoid 0.8500000000000001 style noise).
function round2(v) { // @内部
  return Math.round(v * 100) / 100;
}

function fmtV(v) { // @内部
  const r = round2(Number(v));
  return Number.isInteger(r) ? String(r) : r.toFixed(2).replace(/0$/, '');
}

// Parse a voltage from a net name. Returns a number (volts) or null.
// Rules: GND/地/0V -> 0; "3V3"/"5V0" short form (\d)V(\d); "12V", "3.3V", "9V" etc via (\d+(.d+)?)V (case-insensitive, not preceded by a digit).
export function voltageFromNetName(name) { // @接口
  const s = String(name || '').trim();
  if (!s) return null;
  const up = s.toUpperCase();
  if (up === 'GND' || /地/.test(s) || /^0V$/i.test(up) || /^V?0$/.test(up)) return 0;
  // Short form like 3V3 / 5V0 / 12V0 (digit, V, single digit)
  const mShort = s.match(/(?:^|[^0-9.])(\d+)V(\d)(?![0-9])/i);
  if (mShort) return Number(mShort[1] + '.' + mShort[2]);
  const m = s.match(/(?:^|[^0-9.])(\d+(?:\.\d+)?)\s*V(?![A-Za-z0-9])/i);
  if (m) return Number(m[1]);
  return null;
}

function isValidRange(vr) { // @内部
  return Array.isArray(vr) && vr.length === 2 && vr.every(isFiniteNumber) && vr[0] < vr[1];
}

// Resolve the port object behind a resolved pin. Returns { port, slotId } or null.
// Ordinary slot packs carry no voltage declarations -> skipped (only net-name hints apply).
function resolvePinPort(slotEntry, rp) { // @内部
  const pack = slotEntry && slotEntry.pack;
  if (!pack || !Array.isArray(pack.blockPorts)) return null;
  const inst = Array.isArray(pack.instances) ? pack.instances.find((x) => x && x.subKey === rp.subKey) : null;
  const pinMap = inst && inst.pinMap && typeof inst.pinMap === 'object' ? inst.pinMap : null;
  const portName = pinMap ? pinMap[String(rp.pinNumber)] : null;
  if (portName === null || portName === undefined || portName === '') return null;
  const port = pack.blockPorts.find((p) => isPlainObject(p) && p.name === portName);
  if (!port) return null;
  return { port, slotId: slotEntry.plan.id };
}

function buildPortIndex(slotResolved, resolvedNets) { // @内部
  // For each net: [{ name, ports: [{ slotId, port }], rawPins }]
  const nets = [];
  for (const net of resolvedNets) {
    const name = net && net.name;
    const pins = Array.isArray(net && net.pins) ? net.pins : [];
    const seen = new Set();
    const ports = [];
    for (const rp of pins) {
      if (!isPlainObject(rp) || !rp.slotId) continue;
      const entry = slotResolved.find((x) => x.plan && x.plan.id === rp.slotId);
      if (!entry) continue;
      const found = resolvePinPort(entry, rp);
      if (!found) continue;
      const key = found.slotId + '|' + found.port.name;
      if (seen.has(key)) continue;
      seen.add(key);
      ports.push({ slotId: found.slotId, port: found.port });
    }
    nets.push({ name: String(name || ''), ports });
  }
  return nets;
}

function isPowerPort(p) { // @内部
  return isPlainObject(p) && typeof p.type === 'string' && p.type.toLowerCase() === 'power';
}

function hasVoltage(p) { // @内部
  return isPowerPort(p) && isFiniteNumber(p.voltage);
}

function sameVolts(a, b) { // @内部
  return Math.abs(a - b) < 1e-6;
}

export function computeElectricalChecks(plan, slotResolved, resolvedNets, opts) { // @接口
  const empty = { warnings: [], electricalChecks: [] };
  try {
    if (!opts || opts.electricalCheck === false) return empty;
    const slots = Array.isArray(slotResolved) ? slotResolved : [];
    let netsIn = resolvedNets;
    if (resolvedNets instanceof Map) netsIn = [...resolvedNets.entries()].map(([name, pins]) => ({ name, pins }));
    if (!Array.isArray(netsIn)) return empty;
    const nets = buildPortIndex(slots, netsIn);

    const electricalChecks = [];
    const warnings = [];
    const counts = {};
    const add = (code, net, message, hint, slotId) => { // @内部
      counts[code] = (counts[code] || 0) + 1;
      if (counts[code] > MAX_PER_CODE) return;
      const item = { code, severity: 'warn', net, message, hint };
      if (slotId !== undefined && slotId !== null) item.slotId = slotId;
      electricalChecks.push(item);
      warnings.push(message + '（建议：' + hint + '）');
    };

    for (const net of nets) {
      const netV = voltageFromNetName(net.name);
      const powerPorts = net.ports.filter((x) => isPowerPort(x.port));

      // --- VOLTAGE_MISMATCH ---
      // (a) two declared power ports with different non-zero voltages on the same net
      const declared = powerPorts.filter((x) => hasVoltage(x.port) && x.port.voltage !== 0);
      for (let i = 0; i < declared.length; i++) {
        for (let j = i + 1; j < declared.length; j++) {
          const a = declared[i], b = declared[j];
          if (sameVolts(a.port.voltage, b.port.voltage)) continue;
          add('VOLTAGE_MISMATCH', net.name,
            '电压不匹配：网络 "' + net.name + '" 上，槽位 ' + a.slotId + ' 的电源端口 ' + a.port.name + ' 声明 ' + fmtV(a.port.voltage) + 'V，而槽位 ' + b.slotId + ' 的电源端口 ' + b.port.name + ' 声明 ' + fmtV(b.port.voltage) + 'V，两个电源口直接接在一起会互相顶牛（倒灌电流）。请确认没接错，或断开其中一路。',
            '只保留一路电源给这根线供电，另一路电源口断开或加防反灌二极管', a.slotId);
        }
      }
      // (b) net name says X, port declares Y (both non-zero and different)
      if (netV !== null && netV !== 0) {
        for (const x of declared) {
          if (sameVolts(x.port.voltage, netV)) continue;
          add('VOLTAGE_MISMATCH', net.name,
            '电压不匹配：网络名写着 ' + fmtV(netV) + 'V，但槽位 ' + x.slotId + ' 的电源端口 ' + x.port.name + ' 声明 ' + fmtV(x.port.voltage) + 'V，网络名和端口声明不一致，请确认没接错（网络名只是一个标签，不会改变真实电压）。',
            '核对这根线实际是什么电压，然后统一网络名和区块端口声明', x.slotId);
        }
      }
      // (c) net name is GND (0V) but a port declares non-zero voltage
      if (netV === 0) {
        for (const x of powerPorts) {
          if (!hasVoltage(x.port) || x.port.voltage === 0) continue;
          add('VOLTAGE_MISMATCH', net.name,
            '电压不匹配：网络 "' + net.name + '" 是地线网络（GND，0V），但槽位 ' + x.slotId + ' 的电源端口 ' + x.port.name + ' 声明 ' + fmtV(x.port.voltage) + 'V，等于把带电压的电源口直接接进了地线，上电就是短路。',
            '把这根线改名为实际电压（如 5V）或把这个端口改接到正确的电源网络上', x.slotId);
        }
      }

      // --- CURRENT_BUDGET_EXCEEDED ---
      // Exactly one "out" power port (declared maxCurrentA) acts as the source; sum all "in" power ports' maxCurrentA.
      const outPorts = powerPorts.filter((x) => x.port.direction === 'out' && isFiniteNumber(x.port.maxCurrentA));
      const inPorts = powerPorts.filter((x) => x.port.direction === 'in' && isFiniteNumber(x.port.maxCurrentA));
      if (outPorts.length === 1 && inPorts.length) {
        const src = outPorts[0];
        const sum = inPorts.reduce((a, x) => a + x.port.maxCurrentA, 0);
        if (sum > src.port.maxCurrentA + 1e-9) {
          add('CURRENT_BUDGET_EXCEEDED', net.name,
            '电流超预算：槽位 ' + src.slotId + ' 的电源输出端口 ' + src.port.name + ' 最多 ' + fmtV(src.port.maxCurrentA) + 'A，但这根线上的用电端口合计 ' + fmtV(sum) + 'A（' +
            inPorts.map((x) => x.slotId + '.' + x.port.name + ' ' + fmtV(x.port.maxCurrentA) + 'A').join(' + ') + '），超出了电源口的供电能力。',
            '减少这根线上的用电端口、换更大电流的电源区块，或把负载分到两路电源上', src.slotId);
        }
      }

      // --- INPUT_WINDOW_EXCEEDED ---
      // For "in" power ports with voltageRangeV, find the source voltage from an "out" port on the same net, else the net name.
      const outV = outPorts.length ? outPorts.map((x) => x.port.voltage).find((v) => isFiniteNumber(v)) : undefined;
      const netSrcV = isFiniteNumber(outV) ? outV : netV;
      for (const x of powerPorts) {
        if (x.port.direction !== 'in' || !isValidRange(x.port.voltageRangeV)) continue;
        if (!isFiniteNumber(netSrcV)) continue;
        const [min, max] = x.port.voltageRangeV;
        if (netSrcV < min - 1e-9 || netSrcV > max + 1e-9) {
          add('INPUT_WINDOW_EXCEEDED', net.name,
            '输入超出建议窗口：槽位 ' + x.slotId + ' 的输入端口 ' + x.port.name + ' 建议 ' + fmtV(min) + '~' + fmtV(max) + 'V，当前网络 "' + net.name + '" 电压为 ' + fmtV(netSrcV) + 'V，超出了该端口建议工作电压窗口。',
            '换一个电压落在 ' + fmtV(min) + '~' + fmtV(max) + 'V 内的电源，或换用耐压范围合适的区块', x.slotId);
        }
      }
    }

    // --- THERMAL_DISSIPATION ---
    // For linear-regulator blocks: P = (Vin - Vout) * Iout, compared against maxDissipationW.
    for (const entry of slots) {
      const pack = entry && entry.pack;
      const tm = pack && pack.blockThermal;
      if (!isPlainObject(tm) || tm.kind !== 'linear' || !isFiniteNumber(tm.maxDissipationW)) continue;
      const ports = Array.isArray(pack.blockPorts) ? pack.blockPorts : [];
      const inPort = ports.find((p) => isPowerPort(p) && p.direction === 'in' && isFiniteNumber(p.voltage));
      const outPort = ports.find((p) => isPowerPort(p) && p.direction === 'out' && isFiniteNumber(p.voltage) && isFiniteNumber(p.maxCurrentA));
      if (!inPort || !outPort) continue;
      // Vin: source voltage on the in-port's net (out port voltage), else the in port's own declared voltage.
      let vin = null;
      for (const net of nets) {
        const mine = net.ports.find((x) => x.slotId === entry.plan.id && x.port.name === inPort.name);
        if (!mine) continue;
        const src = net.ports.find((x) => isPowerPort(x.port) && x.port.direction === 'out' && isFiniteNumber(x.port.voltage));
        if (src) { vin = src.port.voltage; break; }
      }
      if (vin === null) vin = inPort.voltage;
      const vout = outPort.voltage;
      const i = outPort.maxCurrentA;
      if (!(vin > vout)) continue; // Vin <= Vout: no heat to warn about
      const p = (vin - vout) * i;
      if (p > tm.maxDissipationW + 1e-9) {
        const derated = tm.maxDissipationW / (vin - vout);
        const label = pack.blockSourceId || pack.id || entry.plan.id;
        add('THERMAL_DISSIPATION', null,
          label + ' 线性稳压发热提醒：输入 ' + fmtV(vin) + 'V 输出 ' + fmtV(vout) + 'V、满载 ' + fmtV(i) + 'A 时发热约 (' + fmtV(vin) + '−' + fmtV(vout) + ')×' + fmtV(i) + '=' + fmtV(p) + 'W，超过该封装约 ' + fmtV(tm.maxDissipationW) + 'W 的稳妥散热上限（估算口径：普通铺铜、自然散热，可按实际铺铜面积调整）。',
          '把输出电流降额到约 ' + derated.toFixed(2) + 'A 以内，或加强铺铜散热（加大散热焊盘/铜皮、开窗上锡），或改用开关降压（如 LM2596 区块）', entry.plan.id);
      }
    }

    return { warnings, electricalChecks };
  } catch {
    return empty;
  }
}
