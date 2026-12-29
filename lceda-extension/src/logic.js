/* 插排与电路区块生成器 - 核心纯 JS 逻辑 + 编辑器内生成流程
 * 本文件在面板 iframe（普通浏览器环境，window.eda 由编辑器注入）中直接运行，
 * 不依赖任何 Node API。也可在 Node 中 require 做纯逻辑单元测试。
 */
var CarrierLogic = (function () {
  var MIL_PER_MM = 39.37007874015748;
  var MM_PER_MIL = 1 / MIL_PER_MM;
  var HIGH_CURRENT_NETS = ['B+', 'B-', 'M+', 'M-'];
  var SYS_LIB_DEFAULT = '0819f05c4eef4c71ace90d822a990e87';
  var BOARD_LAYER = 11;
  var SILK_LAYER = 3;

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function deepClone(v) {
    try {
      if (typeof structuredClone === 'function') return structuredClone(v);
    } catch (e) {}
    return JSON.parse(JSON.stringify(v));
  }

  function readField(obj, getterName, propName) {
    if (!obj) return undefined;
    try {
      if (typeof obj[getterName] === 'function') return obj[getterName]();
    } catch (e) {}
    try {
      if (propName && obj[propName] !== undefined) return obj[propName];
    } catch (e2) {}
    return undefined;
  }

  function isHighCurrentNet(name) {
    var raw = String(name || '');
    var half = '';
    for (var i = 0; i < raw.length; i++) {
      var code = raw.charCodeAt(i);
      if (code >= 0xFF01 && code <= 0xFF5E) half += String.fromCharCode(code - 0xFEE0);
      else half += raw[i];
    }
    var t = half.replace(/[－—–]/g, '-').toUpperCase().replace(/\s+/g, '');
    return HIGH_CURRENT_NETS.indexOf(t) >= 0;
  }

  function pinCountOfInstance(inst) {
    if (Number.isInteger(inst.pinCount) && inst.pinCount > 0) return inst.pinCount;
    return Object.keys(inst.pinMap || {}).length;
  }

  function signalsOfPack(pack) {
    var s = {};
    var out = [];
    (pack.instances || []).forEach(function (inst) {
      Object.keys(inst.pinMap || {}).forEach(function (k) {
        var v = inst.pinMap[k];
        if (v !== null && v !== undefined && String(v).trim() !== '') {
          var str = String(v);
          if (!s[str]) { s[str] = true; out.push(str); }
        }
      });
    });
    return out.sort();
  }

  function toPackMap(rawPackMap) {
    if (rawPackMap instanceof Map) return rawPackMap;
    if (rawPackMap && rawPackMap.byId) return toPackMap(rawPackMap.byId);
    if (rawPackMap && typeof rawPackMap === 'object') return new Map(Object.entries(rawPackMap));
    return new Map();
  }

  function round2(v) { return Math.round(v * 100) / 100; }

  function entryTitle(entry) {
    return entry.pack.silkTitle || entry.pack.id.replace(/[^A-Za-z0-9+-]/g, '').slice(0, 24) || 'SLOT';
  }

  function resolveSelector(slotPlan, pack, selectorRaw) {
    var selector = String(selectorRaw);
    var out = [];
    var instances = pack.instances || [];

    var pushPin = function (inst, instIndex, num) {
      var name = inst.pinMap[String(num)];
      out.push({
        slotId: slotPlan.id,
        instIndex: instIndex,
        subKey: inst.subKey,
        pinNumber: String(num),
        signalName: name === undefined ? null : name,
        key: slotPlan.id + '#' + inst.subKey + '#' + String(num)
      });
    };

    var bySubAndNum = function (subKey, num) {
      var idx = instances.findIndex(function (x) { return x.subKey === subKey; });
      if (idx < 0) return false;
      var mp = instances[idx].pinMap || {};
      if (!(String(num) in mp)) return false;
      pushPin(instances[idx], idx, String(num));
      return true;
    };

    var m = selector.match(/^([^.]+)\.(\d+)$/) || selector.match(/^([^.]+):(\d+)$/);
    if (m) {
      if (bySubAndNum(m[1], m[2])) return out;
      return { error: '槽位 ' + slotPlan.id + ' 的子件 ' + m[1] + ' 没有脚号 ' + m[2] };
    }
    if (/^\d+$/.test(selector)) {
      if (instances.length > 1) {
        return {
          error: '模块包 ' + pack.id + ' 有多个排母/器件（' + instances.map(function (x) { return x.subKey; }).join(',') +
            '），按脚号指定时请写 子件key.脚号，例如 ' + slotPlan.id + '.' + instances[0].subKey + '.' + selector
        };
      }
      if (bySubAndNum(instances[0].subKey, selector)) return out;
      return { error: '槽位 ' + slotPlan.id + ' 没有脚号 ' + selector + '（可用脚号: ' + Object.keys(instances[0].pinMap || {}).join(',') + '）' };
    }

    var wanted = selector;
    if (pack.pinAliases && pack.pinAliases[wanted]) wanted = pack.pinAliases[wanted];
    for (var instIdx = 0; instIdx < instances.length; instIdx++) {
      var inst = instances[instIdx];
      var entries = Object.entries(inst.pinMap || {});
      for (var j = 0; j < entries.length; j++) {
        var num = entries[j][0], sig = entries[j][1];
        if (sig === null || sig === undefined || sig === '') continue;
        var s = String(sig);
        if (s === wanted || s.toLowerCase() === wanted.toLowerCase()) pushPin(inst, instIdx, num);
        else if (s === 'IO' + wanted.replace(/^GPIO/i, '') && /^GPIO/i.test(wanted)) pushPin(inst, instIdx, num);
      }
    }
    if (out.length) return out;
    return {
      error: '槽位 ' + slotPlan.id + ' 找不到信号或引脚 "' + selector + '"。可选信号名: ' + signalsOfPack(pack).join(', ') +
        '；也可按脚号写 "' + slotPlan.id + (instances.length > 1 ? '.' + instances[0].subKey : '') + '.<脚号>"'
    };
  }

  // 规范化连线表副本：nets 支持数组 [{name, pins|connect|endpoints}] 和对象简写 {"GND": [...]}
  function normalizeWiringPlan(rawPlan) {
    var p;
    try { p = deepClone(rawPlan); } catch (e) { p = rawPlan; }
    if (!p || typeof p !== 'object' || Array.isArray(p)) return p;

    var rawNets = p.nets;
    if (rawNets === undefined || rawNets === null) {
      p.nets = [];
    } else if (Array.isArray(rawNets)) {
      p.nets = rawNets.map(function (n) {
        if (!n || typeof n !== 'object' || Array.isArray(n)) return n;
        var out = {};
        Object.keys(n).forEach(function (k) { out[k] = n[k]; });
        out.pins = n.pins || n.connect || n.endpoints;
        return out;
      });
    } else if (typeof rawNets === 'object') {
      p.nets = Object.keys(rawNets).map(function (name) {
        var val = rawNets[name];
        var item = { name: name, pins: val };
        if (!Array.isArray(val)) {
          Object.defineProperty(item, '__badPinsType', { value: true, enumerable: false });
        }
        return item;
      });
    }
    return p;
  }

  function validateWiringTable(rawPlan, rawPackMap, uiOverrides) {
    var packMap = toPackMap(rawPackMap);
    var p = normalizeWiringPlan(rawPlan);
    var errors = [];
    var warnings = [];
    var issues = [];
    var resolvedNets = new Map();
    var pinOwner = new Map();

    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      return { ok: false, errors: ['连线表必须是 JSON 对象'], warnings: [], issues: [], summary: {}, normalizedPlan: p };
    }
    if (!p.projectName || typeof p.projectName !== 'string' || !p.projectName.trim()) {
      var msgPn = '缺少必填字段 projectName（工程名，非空字符串）';
      errors.push(msgPn);
      issues.push({ path: 'projectName', code: 'MISSING_PROJECT_NAME', message: msgPn });
    } else {
      p.projectName = p.projectName.trim();
    }
    if (!Array.isArray(p.slots) || !p.slots.length) {
      var msgSl = 'slots 必须是非空数组（至少放一个卡槽）';
      errors.push(msgSl);
      issues.push({ path: 'slots', code: 'EMPTY_SLOTS', message: msgSl });
      return { ok: false, errors: errors, warnings: warnings, issues: issues, summary: {}, normalizedPlan: p };
    }

    var opts = {
      allowUnverifiedPinout: false,
      allowProvisionalMechanics: false,
      autoRoute: true,
      silk: true,
      boardMarginMm: 10,
      maxBoardWidthMm: 150
    };
    if (p.options && typeof p.options === 'object') {
      Object.keys(p.options).forEach(function (k) { opts[k] = p.options[k]; });
    }
    if (uiOverrides && typeof uiOverrides === 'object') {
      Object.keys(uiOverrides).forEach(function (k) {
        if (uiOverrides[k] !== undefined) opts[k] = uiOverrides[k];
      });
    }

    var slotMap = new Map();
    var slotResolved = [];
    for (var i = 0; i < p.slots.length; i++) {
      var s = p.slots[i];
      if (!s || !s.id || typeof s.id !== 'string') { errors.push('slots[' + i + '] 缺少字符串 id'); continue; }
      if (s.id.indexOf('.') >= 0 || /\s/.test(s.id)) { errors.push('槽位 id 不能包含点号或空格: ' + s.id); continue; }
      if (slotMap.has(s.id)) { errors.push('槽位 id 重复: ' + s.id); continue; }
      slotMap.set(s.id, s);
      var pack = packMap.get(s.pack);
      if (!pack) {
        errors.push('槽位 ' + s.id + ' 引用了不存在的模块包 "' + s.pack + '"，可用包 id: ' + Array.from(packMap.keys()).join(', '));
        continue;
      }
      slotResolved.push({ plan: s, pack: pack, index: i });
      if (pack.mechanicsVerified === false && !opts.allowProvisionalMechanics) {
        var msgM = '模块包 ' + pack.id + '（槽位 ' + s.id + '）机械孔数/封装尚未核实（' + (pack.mechanicsNote || '孔数待定') +
          '）。默认禁止生成；如确认要按暂定孔数试做，请勾选面板上的「允许按未核实针序试做（板上印待核字）」。';
        errors.push(msgM);
        issues.push({ path: 'slots[' + i + ']', code: 'MECHANICS_UNVERIFIED', message: msgM });
      }
      if (pack.pinoutVerified === false && !opts.allowUnverifiedPinout) {
        var msgU = '模块包 ' + pack.id + '（槽位 ' + s.id + '）针序未核实（' + (pack.pinoutNote || '无实物丝印照片核对') +
          '）。默认禁止生成；如已自行核对并愿意试做，请勾选「允许按未核实针序试做（板上印待核字）」。';
        errors.push(msgU);
        issues.push({ path: 'slots[' + i + ']', code: 'PINOUT_UNVERIFIED', message: msgU });
      }
      if (pack.pinoutVerified === false) {
        warnings.push('槽位 ' + s.id + '（' + (pack.name || pack.id) + '）针序未核实，板上将印待核提醒；投产前务必按实物丝印照片复核');
      }
      if (pack.mechanicsVerified === false) {
        warnings.push('槽位 ' + s.id + '（' + (pack.name || pack.id) + '）机械孔数未核实（封装可能需调整），投产前请核对封装焊盘');
      }
    }

    var addPinToNet = function (netName, rp, refPath, forbiddenSignals) {
      var net = String(netName || '').trim();
      if (!net) { errors.push('存在空网络名'); return; }
      var isPackForbidden = Array.isArray(forbiddenSignals) && forbiddenSignals.some(function (x) {
        return String(x).trim().toUpperCase() === net.toUpperCase();
      });
      if (isHighCurrentNet(net) || isPackForbidden) {
        var msgH = '安全铁律拦截：大电流网络 "' + net + '" 禁止接入任何插排卡槽（B+/B-/M+/M- 只留在模块端子上，插排只接控制信号）';
        errors.push(msgH);
        issues.push({ path: refPath || 'nets', code: 'HIGH_CURRENT_FORBIDDEN', message: msgH });
        return;
      }
      if (pinOwner.has(rp.key) && pinOwner.get(rp.key) !== net) {
        var prevNet = pinOwner.get(rp.key);
        var msgD = '同一个物理脚被分配到两个不同网络：' + rp.slotId + '.' + rp.subKey + '.' + rp.pinNumber +
          ' 同时属于 "' + prevNet + '" 和 "' + net + '"';
        errors.push(msgD);
        issues.push({ path: refPath || 'nets', code: 'PIN_IN_MULTIPLE_NETS', message: msgD });
        return;
      }
      pinOwner.set(rp.key, net);
      if (!resolvedNets.has(net)) resolvedNets.set(net, []);
      var arr = resolvedNets.get(net);
      if (!arr.some(function (x) { return x.key === rp.key; })) arr.push(rp);
    };

    var handleRef = function (netName, refRaw, refPath) {
      var ref = String(refRaw || '');
      var dot = ref.indexOf('.');
      if (dot <= 0) {
        var msg = '引脚引用格式应为 "槽位id.信号名" 或 "槽位id.脚号"，收到: "' + ref + '"';
        var code = 'INVALID_PIN_REF';
        if (ref && ref.indexOf('.') < 0 && slotMap.has(ref)) {
          msg = '引脚引用 "' + ref + '" 只写了槽位名，请写明具体信号或脚号（如 "' + ref + '.IO15" 或 "' + ref + '.GND"）';
          code = 'BARE_SLOT_REF';
        }
        errors.push(msg);
        issues.push({ path: refPath, code: code, message: msg });
        return;
      }
      var slotId = ref.slice(0, dot);
      var sel = ref.slice(dot + 1);
      var entry = slotResolved.find(function (x) { return x.plan.id === slotId; });
      if (!entry) {
        var msg2 = '引脚引用 "' + ref + '" 的槽位 "' + slotId + '" 不在有效 slots 列表中';
        errors.push(msg2);
        issues.push({ path: refPath, code: 'UNKNOWN_SLOT', message: msg2 });
        return;
      }
      var r = resolveSelector(entry.plan, entry.pack, sel);
      if (r && r.error) {
        errors.push('网络 "' + netName + '" 引用 "' + ref + '" 出错：' + r.error);
        issues.push({ path: refPath, code: 'UNKNOWN_PIN', message: r.error });
        return;
      }
      for (var k = 0; k < r.length; k++) {
        addPinToNet(netName, r[k], refPath, entry.pack.forbiddenSignals);
      }
    };

    var netEntries = Array.isArray(p.nets) ? p.nets : [];
    if (p.nets !== undefined && p.nets !== null && !Array.isArray(p.nets)) {
      errors.push('nets 格式不正确，应为数组 [{name, pins:[...]}] 或对象简写 {"网络名": ["槽位.引脚"]}');
      issues.push({ path: 'nets', code: 'INVALID_NETS', message: 'nets 格式不正确' });
    }
    for (var ni = 0; ni < netEntries.length; ni++) {
      var n = netEntries[ni];
      if (!n || !n.name || typeof n.name !== 'string') { errors.push('nets[' + ni + '] 缺少字符串 name（网络名）'); continue; }
      if (n.__badPinsType) { errors.push('网络 "' + n.name + '" 的引脚列表必须是数组'); continue; }
      var list = n.pins || n.connect || n.endpoints;
      if (!Array.isArray(list) || !list.length) { errors.push('网络 "' + n.name + '" 的 pins（要连接哪些槽位引脚）必须是非空数组'); continue; }
      for (var pi = 0; pi < list.length; pi++) handleRef(n.name, list[pi], 'nets[' + ni + '].pins[' + pi + ']');
    }

    // 兼容槽位简写 slot.wiring: { "信号或脚号": "网络名" }
    for (var si = 0; si < slotResolved.length; si++) {
      var entry = slotResolved[si];
      var w = entry.plan.wiring;
      if (!w) continue;
      if (typeof w !== 'object' || Array.isArray(w)) { errors.push('槽位 ' + entry.plan.id + ' 的 wiring 应为对象 { "引脚或信号": "网络名" }'); continue; }
      Object.keys(w).forEach(function (pinOrSig) {
        handleRef(w[pinOrSig], entry.plan.id + '.' + pinOrSig, 'slots[' + entry.index + '].wiring');
      });
    }

    resolvedNets.forEach(function (pins, name) {
      if (pins.length < 2) warnings.push('网络 "' + name + '" 只接了 ' + pins.length + ' 个焊盘（单点网络不会形成跨器件连线）');
    });

    var unconnectedCount = [];
    slotResolved.forEach(function (entry) {
      var totalPins = 0;
      var wiredKeys = new Set();
      entry.pack.instances.forEach(function (inst) {
        totalPins += pinCountOfInstance(inst);
        pinOwner.forEach(function (netVal, key) {
          if (key.indexOf(entry.plan.id + '#' + inst.subKey + '#') === 0) wiredKeys.add(key);
        });
      });
      unconnectedCount.push({ slotId: entry.plan.id, pack: entry.pack.id, totalPins: totalPins, wiredPins: wiredKeys.size });
      if (wiredKeys.size === 0) warnings.push('槽位 ' + entry.plan.id + ' 所有脚都没在连线表里指定网络（会作为纯机械卡槽摆放）');
    });

    var summary = {
      projectName: p.projectName,
      slotCount: slotResolved.length,
      physicalComponentCount: slotResolved.reduce(function (a, e) { return a + e.pack.instances.length; }, 0),
      netsCount: resolvedNets.size,
      routableNetsCount: Array.from(resolvedNets.values()).filter(function (a) { return a.length >= 2; }).length,
      unconnected: unconnectedCount
    };

    return {
      ok: errors.length === 0,
      errors: errors,
      warnings: warnings,
      issues: issues,
      summary: summary,
      resolved: {
        opts: opts,
        slotResolved: slotResolved,
        resolvedNets: Array.from(resolvedNets.entries()).map(function (kv) { return { name: kv[0], pins: kv[1] }; }),
        normalizedPlan: p
      },
      normalizedPlan: p
    };
  }

  // 计算板内布局（mm，板内左上角为原点，y 向下；写入 PCB 时 targetYMil = -ty*MIL）
  function computeLayout(plan, slotResolved, opts) {
    var marginMm = Number(opts.boardMarginMm !== undefined ? opts.boardMarginMm : 10);
    var gapXMm = Number(opts.gapXMm !== undefined ? opts.gapXMm : 14);
    var gapYMm = Number(opts.gapYMm !== undefined ? opts.gapYMm : 16);
    var labelTopBottomMm = Number(opts.labelSpaceMm !== undefined ? opts.labelSpaceMm : 11);
    var maxRowWidthMm = Number(opts.maxBoardWidthMm !== undefined ? opts.maxBoardWidthMm : 150);

    var itemBoxes = slotResolved.map(function (entry) {
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      var insts = entry.pack.instances.map(function (inst) {
        var pc = pinCountOfInstance(inst);
        var size = inst.sizeMm || [(pc * (inst.pinPitchMm || 2.54)) + 4, 6];
        var rel = inst.relCenterMm || [0, 0];
        minX = Math.min(minX, rel[0] - size[0] / 2);
        minY = Math.min(minY, rel[1] - size[1] / 2);
        maxX = Math.max(maxX, rel[0] + size[0] / 2);
        maxY = Math.max(maxY, rel[1] + size[1] / 2);
        return { inst: inst, w: size[0], h: size[1], cx: rel[0], cy: rel[1] };
      });
      var slotW = maxX - minX, slotH = maxY - minY;
      return { entry: entry, insts: insts, minX: minX, minY: minY, slotW: slotW, slotH: slotH, packBoxW: slotW + 4, packBoxH: slotH + 2 * labelTopBottomMm };
    });

    var cx = marginMm, cy = marginMm, rowH = 0, maxBoardX = marginMm, maxBoardY = marginMm;
    var placementsOut = [];
    itemBoxes.forEach(function (it) {
      var sp = it.entry.plan;
      var boxX, boxY;
      if (Array.isArray(sp.originMm) && sp.originMm.length >= 2) {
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
      var slotPadBoxX0 = boxX + 2;
      var slotPadBoxY0 = boxY + labelTopBottomMm;
      var slotCenterX = slotPadBoxX0 + it.slotW / 2;
      var titleTopMm = slotPadBoxY0 - 2.2;
      var noteBottomMm = slotPadBoxY0 + it.slotH + 6.0;
      var pack = it.entry.pack;
      var needNote = pack.pinoutVerified === false || pack.mechanicsVerified === false;
      var noteText = pack.silkUnverifiedNote || (pack.pinoutVerified === false ? '针序待核' : '孔数待核');

      it.insts.forEach(function (ii) {
        var inst = ii.inst;
        var tx = slotPadBoxX0 + (ii.cx - it.minX);
        var ty = slotPadBoxY0 + (ii.cy - it.minY);
        placementsOut.push({
          slotIndex: it.entry.index,
          slotId: sp.id,
          subKey: inst.subKey,
          lcsc: inst.lcsc || null,
          deviceUuid: inst.deviceUuid || null,
          libraryUuid: inst.libraryUuid || null,
          pinCount: pinCountOfInstance(inst),
          rotation: Number(sp.rotation !== undefined ? sp.rotation : (inst.rotation || 0)),
          padNames: Object.fromEntries(Object.entries(inst.pinMap || {}).map(function (kv) { return [String(kv[0]), kv[1] === undefined ? null : kv[1]]; })),
          silkTitle: entryTitle(it.entry),
          isSlotFirstInstance: false,
          slotTitleXMil: slotCenterX * MIL_PER_MM,
          slotTitleYMil: -titleTopMm * MIL_PER_MM,
          unverifiedNoteXMil: slotCenterX * MIL_PER_MM,
          unverifiedNoteYMil: -noteBottomMm * MIL_PER_MM,
          unverifiedNote: needNote ? noteText : null,
          labelSide: inst.labelSide || 'top',
          targetXMil: tx * MIL_PER_MM,
          targetYMil: -ty * MIL_PER_MM,
          targetCenterMm: [round2(tx), round2(ty)],
          labelOffsetMm: Number(inst.labelOffsetMm || opts.pinLabelOffsetMm || 3.5),
          silkFontSize: Number(inst.silkFontSize || opts.silkFontSize || 44),
          silkLineWidth: Number(opts.silkLineWidth || 6),
          showPinLabels: opts.pinLabels !== false
        });
      });
    });

    var seenSlot = new Set();
    placementsOut.forEach(function (p) {
      if (!seenSlot.has(p.slotId)) { seenSlot.add(p.slotId); p.isSlotFirstInstance = true; }
    });

    var boardW = Math.max(maxBoardX + marginMm, Number(opts.minBoardWidthMm || 50));
    var boardH = Math.max(maxBoardY + marginMm, Number(opts.minBoardHeightMm || 40));
    return { placementsOut: placementsOut, marginMm: marginMm, suggestedBoardMm: [round2(boardW), round2(boardH)] };
  }

  function shiftPlacementsX(placements, dxMil) {
    placements.forEach(function (p) {
      p.targetXMil += dxMil;
      p.slotTitleXMil += dxMil;
      p.unverifiedNoteXMil += dxMil;
    });
  }

  // 纯函数：校验 + 布局 + 位号分配 + 网络/导线清单（不碰 eda）
  function prepareBuild(rawPlan, rawPackMap, uiOpts, existing) {
    uiOpts = uiOpts || {};
    existing = existing || {};
    var overrides = {
      allowUnverifiedPinout: Boolean(uiOpts.allowUnverifiedPinout),
      allowProvisionalMechanics: Boolean(uiOpts.allowUnverifiedPinout)
    };
    if (uiOpts.autoRoute !== undefined) overrides.autoRoute = Boolean(uiOpts.autoRoute);
    if (uiOpts.silk !== undefined) overrides.silk = Boolean(uiOpts.silk);

    var v = validateWiringTable(rawPlan, rawPackMap, overrides);
    if (!v.ok) {
      return { ok: false, stage: 'validate', errors: v.errors, warnings: v.warnings, summary: v.summary, issues: v.issues };
    }

    var opts = v.resolved.opts;
    var slotResolved = v.resolved.slotResolved;
    var layout = computeLayout(v.normalizedPlan, slotResolved, opts);
    var placements = layout.placementsOut;
    var warnings = v.warnings.slice();

    // 当前工程模式下，如已有 PCB 器件包围盒则整体右移避让
    if (uiOpts.mode === 'current' && existing.pcbMaxXMil !== undefined && existing.pcbMaxXMil !== null) {
      var newMinX = Math.min.apply(null, placements.map(function (p) { return p.targetXMil; }));
      var dxMil = (Number(existing.pcbMaxXMil) + 15 * MIL_PER_MM) - newMinX;
      if (dxMil > 0) {
        shiftPlacementsX(placements, dxMil);
        warnings.push('当前工程模式：新卡槽已整体向右偏移以避开原有 PCB 器件，请核对板框是否覆盖全部焊盘');
      }
    }

    var usedDes = new Set((existing.designators || []).map(function (x) { return String(x); }));
    var schOffsetX = Number(existing.schOffsetXMil || 0);
    var explicitConflicts = [];
    for (var i = 0; i < placements.length; i++) {
      var p = placements[i];
      var sp = slotResolved.find(function (x) { return x.index === p.slotIndex; }).plan;
      var explicit = sp.designators && sp.designators[p.subKey];
      var des;
      if (explicit) {
        des = String(explicit);
        if (usedDes.has(des)) {
          explicitConflicts.push(des);
          continue;
        }
      } else {
        var seq = 1;
        do { des = 'J' + seq; seq++; } while (usedDes.has(des));
      }
      usedDes.add(des);
      p.designator = des;
      p.schX = 1800 + (i % 5) * 1800 + schOffsetX;
      p.schY = 1200 + Math.floor(i / 5) * 900;
    }
    if (explicitConflicts.length) {
      return {
        ok: false,
        stage: 'designator',
        errors: ['指定位号与已有/其他器件位号重复: ' + Array.from(new Set(explicitConflicts)).join(', ') + '。请修改 slots[].designators 后重试'],
        warnings: warnings,
        summary: v.summary
      };
    }

    var desOf = function (slotId, subKey) {
      var found = placements.find(function (p) { return p.slotId === slotId && p.subKey === subKey; });
      return found ? found.designator : null;
    };
    var wires = [];
    var expectedNets = [];
    var netSummary = [];
    v.resolved.resolvedNets.forEach(function (n) {
      netSummary.push({ net: n.name, pinCount: n.pins.length });
      n.pins.forEach(function (rp) {
        var designator = desOf(rp.slotId, rp.subKey);
        wires.push({ designator: designator, pinNumber: rp.pinNumber, net: n.name });
        expectedNets.push({ designator: designator, pinNumber: rp.pinNumber, net: n.name });
      });
    });

    var components = placements.map(function (p) {
      return {
        refKey: p.slotId + '#' + p.subKey,
        slotId: p.slotId,
        subKey: p.subKey,
        designator: p.designator,
        lcsc: p.lcsc,
        deviceUuid: p.deviceUuid,
        libraryUuid: p.libraryUuid,
        pinCount: p.pinCount,
        rotation: p.rotation || 0,
        schX: p.schX,
        schY: p.schY
      };
    });

    var fixedBoard = null;
    var bo = v.normalizedPlan.boardOutlineMm;
    if (bo && Number(bo.widthMm) > 0 && Number(bo.heightMm) > 0) {
      fixedBoard = { widthMm: Number(bo.widthMm), heightMm: Number(bo.heightMm) };
    }

    return {
      ok: true,
      stage: 'planned',
      plan: v.normalizedPlan,
      opts: opts,
      mode: uiOpts.mode === 'current' ? 'current' : 'new',
      components: components,
      placements: placements,
      wires: wires,
      expectedNets: expectedNets,
      netSummary: netSummary,
      warnings: warnings,
      summary: v.summary,
      marginMm: layout.marginMm,
      suggestedBoardMm: layout.suggestedBoardMm,
      fixedBoardMm: fixedBoard,
      silk: opts.silk !== false,
      autoRoute: opts.autoRoute !== false,
      designators: placements.map(function (p) { return { slotId: p.slotId, subKey: p.subKey, designator: p.designator, targetCenterMm: p.targetCenterMm }; })
    };
  }

  function pickBoard(list) {
    if (!Array.isArray(list)) return null;
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      if (b && b.schematic && Array.isArray(b.schematic.page) && b.schematic.page.length && b.pcb) return b;
    }
    return null;
  }

  // 编辑器内完整生成流程：在 iframe 中直接调用 window.eda
  async function runBuild(edaApi, rawPlan, rawPackMap, uiOpts) {
    uiOpts = uiOpts || {};
    var mode = uiOpts.mode === 'current' ? 'current' : 'new';
    var progress = function (text) {
      try { if (typeof uiOpts.onProgress === 'function') uiOpts.onProgress(text); } catch (e) {}
    };
    var warningsExtra = [];
    var prep = null;
    var stage = 'prepare';

    try {
      if (!edaApi) throw new Error('未获取到编辑器 eda 对象，请确认本面板是由扩展菜单打开的（不要用独立脚本方式运行本页）');

      var projectUuid = null;
      var b = null;

      if (mode === 'current') {
        stage = 'inspect-current';
        progress('正在检查当前已打开工程与已有位号…');
        var cur = await edaApi.dmt_Project.getCurrentProjectInfo();
        if (!cur || !(cur.uuid || cur.projectUuid)) {
          return { ok: false, stage: stage, errors: ['当前没有已打开的工程，请先在嘉立创EDA中打开工程，或改用「新建工程生成」'], warnings: [] };
        }
        projectUuid = cur.uuid || cur.projectUuid;
        var bsCur = [];
        try { bsCur = await edaApi.dmt_Board.getAllBoardsInfo(); } catch (eB) {}
        b = pickBoard(bsCur) || pickBoard(cur.data);
        if (!b) {
          return { ok: false, stage: stage, errors: ['当前工程下没有找到同时具备原理图和 PCB 的 Board，请确认当前工程已包含原理图与 PCB 文档'], warnings: [] };
        }
      } else {
        stage = 'plan';
      }

      // 收集已有位号与原理图坐标偏移，防止「在当前工程生成」撞位号或叠放
      var existing = { designators: [], schOffsetXMil: 0, pcbMaxXMil: null };
      if (mode === 'current') {
        var usedSet = new Set();
        var maxSchX = -Infinity;
        try {
          var schComps = (await edaApi.sch_PrimitiveComponent.getAll(undefined, true)) || [];
          for (var sc = 0; sc < schComps.length; sc++) {
            var dStr = readField(schComps[sc], 'getState_Designator', 'designator');
            if (dStr !== undefined && dStr !== null && dStr !== '') usedSet.add(String(dStr));
          }
          var pageId0 = b.schematic.page[0].uuid;
          try {
            var tabTmp = await edaApi.dmt_EditorControl.openDocument(pageId0);
            await edaApi.dmt_EditorControl.waitForDocumentReady(tabTmp, 30000);
            await edaApi.dmt_EditorControl.activateDocument(tabTmp);
            await sleep(800);
            var pageComps = (await edaApi.sch_PrimitiveComponent.getAll()) || [];
            pageComps.forEach(function (c) {
              var x = readField(c, 'getState_X', 'x');
              if (typeof x === 'number' && x > maxSchX) maxSchX = x;
            });
          } catch (eSchPos) {}
        } catch (eGetAll) {}
        existing.designators = Array.from(usedSet);
        if (isFinite(maxSchX) && maxSchX > 0) existing.schOffsetXMil = maxSchX + 1200 - 1800;

        try {
          var pcbTabTmp = await edaApi.dmt_EditorControl.openDocument(b.pcb.uuid);
          await edaApi.dmt_EditorControl.waitForDocumentReady(pcbTabTmp, 30000);
          await edaApi.dmt_EditorControl.activateDocument(pcbTabTmp);
          await sleep(800);
          var pcbCompsPre = (await edaApi.pcb_PrimitiveComponent.getAll()) || [];
          var maxPcbX = -Infinity;
          for (var pcI = 0; pcI < pcbCompsPre.length; pcI++) {
            var padsPre = (await edaApi.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(readField(pcbCompsPre[pcI], 'getState_PrimitiveId', 'primitiveId'))) || [];
            padsPre.forEach(function (pad) {
              var px = readField(pad, 'getState_X', 'x');
              if (typeof px === 'number' && px > maxPcbX) maxPcbX = px;
            });
          }
          if (isFinite(maxPcbX)) existing.pcbMaxXMil = maxPcbX;
        } catch (ePcbPos) {}

        if (!Array.from(usedSet).length) warningsExtra.push('未能读到当前原理图已有位号（或原理图为空），新器件将从 J1 起编号，请人工确认无重号');
      }

      prep = prepareBuild(rawPlan, rawPackMap, {
        mode: mode,
        allowUnverifiedPinout: Boolean(uiOpts.allowUnverifiedPinout),
        autoRoute: uiOpts.autoRoute,
        silk: uiOpts.silk
      }, existing);

      if (!prep.ok) {
        return { ok: false, stage: prep.stage, errors: prep.errors, warnings: prep.warnings, summary: prep.summary, issues: prep.issues || [] };
      }
      var warnings = prep.warnings.concat(warningsExtra);
      var plan = prep.plan;
      var opts = prep.opts;
      var sysLib = uiOpts.sysLib || plan.sysLib || SYS_LIB_DEFAULT;

      if (mode === 'new') {
        stage = 'create-project';
        progress('正在新建工程「' + plan.projectName + '」…');
        var internalName = 'carrier_' + Date.now().toString(36);
        projectUuid = await edaApi.dmt_Project.createProject(
          plan.projectName,
          internalName,
          undefined,
          undefined,
          plan.description || '由插排与电路区块生成器扩展根据连线表自动生成',
          1,
          'eprj3'
        );
        if (!projectUuid) throw new Error('createProject 返回空（请确认嘉立创账号已登录且有新建工程权限）');
        await edaApi.dmt_Project.openProject(projectUuid);
        await sleep(3000);

        progress('正在等待新工程原理图与 PCB 初始化（最长约 40 秒）…');
        var lastDbg = 'openProject done';
        for (var bi = 0; bi < 20; bi++) {
          try {
            b = pickBoard(await edaApi.dmt_Board.getAllBoardsInfo());
            if (b) break;
          } catch (eB2) { lastDbg = 'getAllBoardsInfo err=' + (eB2 && eB2.message); }
          try {
            var pi = await edaApi.dmt_Project.getCurrentProjectInfo();
            b = pickBoard(pi && pi.data);
            if (b) break;
          } catch (eCur) {}
          await sleep(2000);
          if (bi === 4) { try { await edaApi.dmt_Project.openProject(projectUuid); } catch (eRe) {} }
        }
        if (!b) throw new Error('新工程 Board 初始化超时（40 秒）: ' + lastDbg);
      }

      var pageUuid = b.schematic.page[0].uuid;
      var schUuid = b.schematic.uuid;
      var pcbUuid = b.pcb.uuid;
      var boardName = b.name || 'Board';

      // 1. 原理图放置与连线
      stage = 'schematic';
      progress('正在打开原理图页并放置 ' + prep.components.length + ' 个卡槽器件…');
      var tabId = await edaApi.dmt_EditorControl.openDocument(pageUuid);
      await edaApi.dmt_EditorControl.waitForDocumentReady(tabId, 30000);
      await edaApi.dmt_EditorControl.activateDocument(tabId);
      await sleep(1500);

      var devCache = {};
      var getDev = async function (c) {
        var key = (c.lcsc || '') + '|' + (c.deviceUuid || '');
        if (devCache[key]) return devCache[key];
        var d = null;
        var libUuid = c.libraryUuid || sysLib;
        if (c.lcsc) {
          try {
            var arr = await edaApi.lib_Device.getByLcscIds([c.lcsc], libUuid);
            if (Array.isArray(arr) && arr.length) d = arr[0];
            else if (arr && typeof arr === 'object' && (arr.uuid || arr.deviceUuid || arr.libraryUuid)) d = arr;
          } catch (eLcsc) {}
        }
        if (!d && c.deviceUuid) {
          try { d = await edaApi.lib_Device.get(c.deviceUuid, libUuid); } catch (eUuid) {}
        }
        if (!d) throw new Error('库中找不到器件 lcsc=' + c.lcsc + ' deviceUuid=' + c.deviceUuid + '（请检查网络或修改模块包 lcsc/deviceUuid）');
        devCache[key] = d;
        return d;
      };

      var byDes = {};
      var placedInfo = [];
      for (var ci = 0; ci < prep.components.length; ci++) {
        var compSpec = prep.components[ci];
        progress('原理图放置器件 ' + (ci + 1) + '/' + prep.components.length + '：' + compSpec.designator + ' (' + (compSpec.lcsc || compSpec.deviceUuid) + ')');
        var dInfo = await getDev(compSpec);
        var compObj = await edaApi.sch_PrimitiveComponent.create(dInfo, compSpec.schX, compSpec.schY, undefined, compSpec.rotation || 0, false, true, true);
        if (!compObj) throw new Error('原理图器件放置失败 designator=' + compSpec.designator);
        var compId = readField(compObj, 'getState_PrimitiveId', 'primitiveId');
        await edaApi.sch_PrimitiveComponent.modify(compId, { designator: compSpec.designator });
        await sleep(300);
        var pins = (await edaApi.sch_PrimitiveComponent.getAllPinsByPrimitiveId(compId)) || [];
        if (!pins.length) throw new Error('器件 ' + compSpec.designator + ' 原理图引脚为 0，模块包器件可能选错');
        if (compSpec.pinCount && pins.length !== compSpec.pinCount) {
          throw new Error('器件 ' + compSpec.designator + ' 符号引脚数 ' + pins.length + ' 与模块包 pinCount=' + compSpec.pinCount + ' 不一致，请核对模块包 lcsc/封装');
        }
        var pinByNum = {};
        pins.forEach(function (p) {
          pinByNum[String(readField(p, 'getState_PinNumber', 'pinNumber'))] = {
            x: readField(p, 'getState_X', 'x'),
            y: readField(p, 'getState_Y', 'y'),
            rot: readField(p, 'getState_Rotation', 'rotation')
          };
        });
        byDes[compSpec.designator] = { id: compId, anchorX: readField(compObj, 'getState_X', 'x'), pinByNum: pinByNum };
        placedInfo.push({ designator: compSpec.designator, schPrimitiveId: compId, pinsFound: pins.length });
      }

      progress('正在原理图绘制 ' + prep.wires.length + ' 根带网络标签的引脚短导线…');
      var wireOk = 0;
      for (var wi = 0; wi < prep.wires.length; wi++) {
        var w = prep.wires[wi];
        var ent = byDes[w.designator];
        if (!ent) throw new Error('找不到位号 ' + w.designator);
        var pinPt = ent.pinByNum[String(w.pinNumber)];
        if (!pinPt) throw new Error('器件 ' + w.designator + ' 原理图符号上没有脚号 ' + w.pinNumber);
        var dx = 30;
        if (pinPt.rot === 0) dx = 30;
        else if (pinPt.rot === 180) dx = -30;
        else dx = (pinPt.x <= ent.anchorX ? -30 : 30);
        var wireObj = await edaApi.sch_PrimitiveWire.create([[pinPt.x, pinPt.y, pinPt.x + dx, pinPt.y]], w.net);
        if (!wireObj) throw new Error('创建导线失败 ' + w.designator + '.' + w.pinNumber + ' net=' + w.net + '（可能与其他已标网络冲突）');
        wireOk++;
      }
      await edaApi.sch_Document.save();
      await sleep(1500);

      // 2. PCB 导入变更（第二参数 true 必须传）
      stage = 'import-changes';
      progress('正在打开 PCB 并执行 importChanges…');
      var ptabId = await edaApi.dmt_EditorControl.openDocument(pcbUuid);
      await edaApi.dmt_EditorControl.waitForDocumentReady(ptabId, 30000);
      await edaApi.dmt_EditorControl.activateDocument(ptabId);
      await sleep(1500);

      var impOk = false;
      var impAttempts = 0;
      for (var att = 0; att < 3; att++) {
        impAttempts++;
        progress('正在执行 importChanges（第 ' + impAttempts + '/3 次）…');
        try { impOk = await edaApi.pcb_Document.importChanges(schUuid, true); } catch (eImp) { impOk = false; }
        if (impOk) break;
        await sleep(1500);
      }
      if (!impOk) throw new Error('importChanges 三次均返回 false，无法从原理图导入 PCB（请检查是否有弹窗未处理或 PCB 激活状态）');

      var wantDes = new Set(prep.components.map(function (c) { return c.designator; }));
      var comps = [];
      for (var pi2 = 0; pi2 < 15; pi2++) {
        await sleep(1000);
        comps = (await edaApi.pcb_PrimitiveComponent.getAll()) || [];
        var foundNow = {};
        comps.forEach(function (c) { foundNow[String(readField(c, 'getState_Designator', 'designator'))] = true; });
        var allPresent = Array.from(wantDes).every(function (d) { return foundNow[d]; });
        if (allPresent) break;
      }
      var compMap = {};
      comps.forEach(function (c) { compMap[String(readField(c, 'getState_Designator', 'designator'))] = c; });
      var importedCount = 0;
      prep.placements.forEach(function (p) {
        if (compMap[p.designator]) importedCount++;
      });
      if (importedCount !== prep.placements.length) {
        throw new Error('导入后 PCB 上缺失器件：期望新增 ' + prep.placements.length + ' 个，实际找到 ' + importedCount + ' 个');
      }

      // 3. 摆放：先旋转，再按焊盘中心平移到目标点
      stage = 'placement';
      progress('正在设置器件旋转角度…');
      for (var ri = 0; ri < prep.placements.length; ri++) {
        var pr = prep.placements[ri];
        var cr = compMap[pr.designator];
        if (pr.rotation) {
          await edaApi.pcb_PrimitiveComponent.modify(readField(cr, 'getState_PrimitiveId', 'primitiveId'), { rotation: pr.rotation });
          await sleep(600);
        }
      }
      await sleep(1000);
      progress('正在按目标坐标摆放全部卡槽器件…');
      for (var mi = 0; mi < prep.placements.length; mi++) {
        var pm = prep.placements[mi];
        var cm = compMap[pm.designator];
        var mid = readField(cm, 'getState_PrimitiveId', 'primitiveId');
        var mpads = (await edaApi.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(mid)) || [];
        if (!mpads.length) throw new Error('器件 ' + pm.designator + ' 无焊盘');
        var xs = mpads.map(function (q) { return readField(q, 'getState_X', 'x'); });
        var ys = mpads.map(function (q) { return readField(q, 'getState_Y', 'y'); });
        var cx = (Math.min.apply(null, xs) + Math.max.apply(null, xs)) / 2;
        var cy = (Math.min.apply(null, ys) + Math.max.apply(null, ys)) / 2;
        await edaApi.pcb_PrimitiveComponent.modify(mid, {
          x: readField(cm, 'getState_X', 'x') + (pm.targetXMil - cx),
          y: readField(cm, 'getState_Y', 'y') + (pm.targetYMil - cy)
        });
      }
      await sleep(1800);

      // 重新读取最新焊盘位置
      comps = (await edaApi.pcb_PrimitiveComponent.getAll()) || [];
      compMap = {};
      var padsByDes = {};
      for (var ci2 = 0; ci2 < comps.length; ci2++) {
        var d2 = String(readField(comps[ci2], 'getState_Designator', 'designator'));
        compMap[d2] = comps[ci2];
        padsByDes[d2] = (await edaApi.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(readField(comps[ci2], 'getState_PrimitiveId', 'primitiveId'))) || [];
      }

      // 4. 板框（第 11 层）与丝印（第 3 层）
      stage = 'outline-silk';
      progress('正在绘制板框与丝印标注…');
      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      prep.placements.forEach(function (p) {
        (padsByDes[p.designator] || []).forEach(function (pad) {
          var x = readField(pad, 'getState_X', 'x'), y = readField(pad, 'getState_Y', 'y');
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        });
      });
      var marginMil = (prep.marginMm || 10) * MIL_PER_MM;
      var x0, x1, yTop, yBot;
      if (prep.fixedBoardMm && prep.fixedBoardMm.widthMm && prep.fixedBoardMm.heightMm) {
        x0 = -marginMil; x1 = prep.fixedBoardMm.widthMm * MIL_PER_MM + marginMil;
        yTop = marginMil; yBot = -(prep.fixedBoardMm.heightMm * MIL_PER_MM + marginMil);
      } else {
        x0 = minX - marginMil; x1 = maxX + marginMil;
        yTop = maxY + marginMil; yBot = minY - marginMil;
      }

      var outOfBoard = [];
      prep.placements.forEach(function (p) {
        (padsByDes[p.designator] || []).forEach(function (pad) {
          var px = readField(pad, 'getState_X', 'x'), py = readField(pad, 'getState_Y', 'y');
          if (px < x0 || px > x1 || py < yBot || py > yTop) outOfBoard.push(p.designator + '.' + readField(pad, 'getState_PadNumber', 'padNumber'));
        });
      });

      var hasExistingOutline = false;
      try {
        var pls = (await edaApi.pcb_PrimitivePolyline.getAll()) || [];
        for (var plI = 0; plI < pls.length; plI++) {
          if (readField(pls[plI], 'getState_Layer', 'layer') === BOARD_LAYER) {
            hasExistingOutline = true;
            if (mode === 'new') {
              await edaApi.pcb_PrimitivePolyline.delete(readField(pls[plI], 'getState_PrimitiveId', 'primitiveId'));
            }
          }
        }
      } catch (ePl) {}

      var outlineDrawn = false;
      if (mode === 'current' && hasExistingOutline) {
        warnings.push('当前工程已存在第 11 层板框线，为避免破坏原板框未新建矩形板框；请手工调整板框以包含新增卡槽');
      } else {
        var poly = edaApi.pcb_MathPolygon.createPolygon([x0, yTop, 'L', x1, yTop, x1, yBot, x0, yBot, x0, yTop]);
        var outlineObj = await edaApi.pcb_PrimitivePolyline.create('', BOARD_LAYER, poly, 10, false);
        if (!outlineObj) throw new Error('绘制板框失败');
        outlineDrawn = true;
      }

      var silkCreated = 0;
      var existingSilk = {};
      try {
        var ss = (await edaApi.pcb_PrimitiveString.getAll()) || [];
        ss.forEach(function (s) {
          var sx = readField(s, 'getState_X', 'x'), sy = readField(s, 'getState_Y', 'y');
          if (sx !== undefined && sy !== undefined) {
            existingSilk[Math.round(sx) + '_' + Math.round(sy) + '_' + (readField(s, 'getState_Text', 'text') || '')] = true;
          }
        });
      } catch (eSs) {}

      var addSilk = async function (x, y, text, font, fs, lw, rot) {
        if (!text) return;
        var k = Math.round(x) + '_' + Math.round(y) + '_' + text;
        if (existingSilk[k]) return;
        existingSilk[k] = true;
        var r = await edaApi.pcb_PrimitiveString.create(SILK_LAYER, x, y, text, font, fs, lw, 5, rot, false, 0, false, false);
        if (r) silkCreated++;
      };

      if (prep.silk) {
        for (var si = 0; si < prep.placements.length; si++) {
          var sp2 = prep.placements[si];
          var spads = padsByDes[sp2.designator] || [];
          if (sp2.showPinLabels) {
            var rows = {};
            spads.forEach(function (pad) {
              var ky = String(Math.round(readField(pad, 'getState_Y', 'y') / 5) * 5);
              if (!rows[ky]) rows[ky] = [];
              rows[ky].push(pad);
            });
            var rowKeys = Object.keys(rows).map(Number).sort(function (a, b) { return b - a; });
            var avgRowY = rowKeys.reduce(function (a, v) { return a + v; }, 0) / (rowKeys.length || 1);
            for (var rkI = 0; rkI < rowKeys.length; rkI++) {
              var rk = rowKeys[rkI];
              var rowPads = rows[rk];
              var rowY = rowPads.reduce(function (a, q) { return a + readField(q, 'getState_Y', 'y'); }, 0) / rowPads.length;
              var side = rowKeys.length === 1 ? (sp2.labelSide || 'top') : (rowY >= avgRowY ? 'top' : 'bottom');
              var off = (sp2.labelOffsetMm || 3.5) * MIL_PER_MM;
              var labelY = side === 'top' ? rowY + off : rowY - off;
              for (var rpi = 0; rpi < rowPads.length; rpi++) {
                var padObj = rowPads[rpi];
                var pn = String(readField(padObj, 'getState_PadNumber', 'padNumber'));
                var name = sp2.padNames ? sp2.padNames[pn] : null;
                if (name) {
                  // GND 必须写全称，单字母 G 统一改写为 GND
                  var labelText = String(name).trim().toUpperCase() === 'G' ? 'GND' : String(name);
                  await addSilk(readField(padObj, 'getState_X', 'x'), labelY, labelText, 'default', sp2.silkFontSize || 44, sp2.silkLineWidth || 6, 90);
                }
              }
            }
          }
          if (sp2.isSlotFirstInstance) {
            if (sp2.silkTitle) await addSilk(sp2.slotTitleXMil, sp2.slotTitleYMil, sp2.silkTitle, 'default', 60, 8, 0);
            if (sp2.unverifiedNote) await addSilk(sp2.unverifiedNoteXMil, sp2.unverifiedNoteYMil, sp2.unverifiedNote, '宋体', 70, 4, 0);
          }
        }
      }

      await edaApi.pcb_Document.save();
      await sleep(1500);
      await edaApi.dmt_EditorControl.activateDocument(ptabId);

      // 5. 自动布线
      var ar = null, arErr = null;
      if (prep.autoRoute) {
        stage = 'auto-routing';
        progress('正在自动布线（autoRouting 可能需要数十秒到数分钟，请勿关闭本窗口）…');
        try { ar = await edaApi.pcb_Document.autoRouting(); } catch (eAr) { arErr = String(eAr && eAr.message ? eAr.message : eAr); }
        await sleep(1000);
        try { await edaApi.pcb_Document.save(); } catch (eSv) {}
        await sleep(1200);
        await edaApi.dmt_EditorControl.activateDocument(ptabId);
        if (arErr) warnings.push('自动布线接口报错：' + arErr);
        else if (ar && ar.success === false) warnings.push('自动布线返回 success=false（部分网络可能未布通），请人工检查 PCB 飞线');
      } else {
        warnings.push('本次按选项关闭了自动布线（autoRoute=false），网络核对在布线前进行');
      }

      // 6. 逐焊盘网络核对（重新回读最新焊盘，mismatches 必须为 0 才算通过）
      stage = 'net-check';
      progress('正在回读 PCB 焊盘，逐焊盘核对网络…');
      var freshComps = (await edaApi.pcb_PrimitiveComponent.getAll()) || [];
      var freshPadsByDes = {};
      for (var fc = 0; fc < freshComps.length; fc++) {
        var fDes = String(readField(freshComps[fc], 'getState_Designator', 'designator'));
        if (!wantDes.has(fDes)) continue;
        freshPadsByDes[fDes] = (await edaApi.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(readField(freshComps[fc], 'getState_PrimitiveId', 'primitiveId'))) || [];
      }

      var mismatches = [];
      var checkedNets = 0;
      for (var ei = 0; ei < prep.expectedNets.length; ei++) {
        var en = prep.expectedNets[ei];
        var epads = freshPadsByDes[en.designator] || [];
        var padFound = epads.find(function (q) { return String(readField(q, 'getState_PadNumber', 'padNumber')) === String(en.pinNumber); });
        checkedNets++;
        var gotNet = padFound ? readField(padFound, 'getState_Net', 'net') : null;
        if (!padFound || String(gotNet) !== String(en.net)) {
          mismatches.push({
            designator: en.designator,
            pinNumber: String(en.pinNumber),
            expectedNet: en.net,
            actualNet: gotNet === undefined ? null : gotNet
          });
        }
      }

      var netPassed = checkedNets - mismatches.length;
      var netOk = mismatches.length === 0 && checkedNets === prep.expectedNets.length;

      // 截图预览（尽力而为，失败不影响结果）
      var screenshotBlob = null;
      try {
        progress('正在截取 PCB 预览图…');
        await edaApi.dmt_EditorControl.activateDocument(ptabId);
        if (typeof edaApi.dmt_EditorControl.zoomToAllPrimitives === 'function') {
          try { await edaApi.dmt_EditorControl.zoomToAllPrimitives(ptabId); } catch (eZm) {}
        }
        await sleep(1800);
        screenshotBlob = await edaApi.dmt_EditorControl.getCurrentRenderedAreaImage(ptabId);
      } catch (eShot) { screenshotBlob = null; }
      if (!screenshotBlob) warnings.push('PCB 预览截图未生成（不影响原理图、PCB 与网络核对结果）');

      if (ar && ar.routedNets !== undefined && ar.totalNets !== undefined && ar.routedNets < ar.totalNets) {
        warnings.push('自动布线布通率：' + ar.routedNets + '/' + ar.totalNets + ' 网络已布通，剩余飞线请人工补布或检查');
      }

      progress(netOk ? '完成：逐焊盘网络核对全部通过！' : '完成但有异常：存在 ' + mismatches.length + ' 处焊盘网络不一致');

      return {
        ok: netOk,
        stage: 'done',
        netOk: netOk,
        projectName: mode === 'current' ? ((plan.projectName || '当前工程')) : plan.projectName,
        sourcePlanProjectName: plan.projectName,
        projectUuid: projectUuid,
        boardName: boardName,
        schematicUuid: schUuid,
        pcbUuid: pcbUuid,
        importedCount: importedCount,
        pcbTotalComponents: freshComps.length,
        componentsPlacedOnSch: prep.components.length,
        wiresDrawnOnSchematic: wireOk,
        netChecked: checkedNets,
        netPassed: netPassed,
        mismatches: mismatches,
        autoRouting: ar,
        autoRouteEnabled: prep.autoRoute,
        autoRouteError: arErr,
        silkStringsCreated: silkCreated,
        outlineDrawn: outlineDrawn,
        boardOutlineMil: { x0: x0, x1: x1, yTop: yTop, yBot: yBot },
        outOfBoard: outOfBoard,
        designators: prep.designators,
        warnings: warnings,
        errors: [],
        summary: prep.summary,
        note: '逐焊盘核对通过仅表示网络名一致，不代表布线全部完成或 DRC 合格；下单前请在嘉立创内运行 DRC 并复核待核丝印提醒。',
        _screenshotBlob: screenshotBlob
      };
    } catch (err) {
      return {
        ok: false,
        stage: stage,
        errors: [String(err && err.message ? err.message : err)],
        warnings: warningsExtra,
        mismatches: [],
        netChecked: 0,
        netPassed: 0
      };
    }
  }

  var DEFAULT_EXAMPLE = {
    projectName: '示例_纯ESP32插座板_针序已核',
    description: '默认示例：只使用针序与孔数均已核实的 ESP32-S3 DevKitC-1 排母包，不勾选未核实放行也能直接生成',
    options: {
      autoRoute: true,
      silk: true,
      maxBoardWidthMm: 120
    },
    slots: [
      { id: '主控', pack: 'esp32-s3-devkitc-1-44p' }
    ],
    nets: [
      { name: 'SIG_A', pins: ['主控.IO15', '主控.IO7'] },
      { name: 'SIG_B', pins: ['主控.GPIO4', '主控.A.18'] }
    ]
  };

  return {
    MIL_PER_MM: MIL_PER_MM,
    MM_PER_MIL: MM_PER_MIL,
    HIGH_CURRENT_NETS: HIGH_CURRENT_NETS,
    isHighCurrentNet: isHighCurrentNet,
    pinCountOfInstance: pinCountOfInstance,
    signalsOfPack: signalsOfPack,
    resolveSelector: resolveSelector,
    normalizeWiringPlan: normalizeWiringPlan,
    validateWiringTable: validateWiringTable,
    computeLayout: computeLayout,
    prepareBuild: prepareBuild,
    runBuild: runBuild,
    DEFAULT_EXAMPLE: DEFAULT_EXAMPLE
  };
})();

if (typeof module !== 'undefined' && module.exports) { module.exports = CarrierLogic; }
