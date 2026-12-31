// 本地自检脚本（不启动嘉立创EDA、不联网、不改参考目录）：
// 1. 纯逻辑规则测试（大电流拦截、一脚多网拦截、未核实默认拦截与放行、别名与简写等）
// 2. 模拟官方 api.js 的 Nu/Ou/Ia 沙箱机制执行 dist/index.js，验证菜单 registerFn 能调到 openPanel
// 3. 用有状态的模拟 eda 跑通完整 runBuild（原理图放置连线→importChanges重试→PCB摆放→板框丝印→布线→逐焊盘核对）
// 4. 内联进 iframe/index.html 的所有 <script> 语法检查与零外部资源检查

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packsDataCode = fs.readFileSync(path.join(ROOT, 'src', 'packs-data.js'), 'utf8');
const logicCode = fs.readFileSync(path.join(ROOT, 'src', 'logic.js'), 'utf8');

const ctx = vm.createContext({ console, structuredClone, setTimeout, clearTimeout });
vm.runInContext(packsDataCode, ctx, { filename: 'packs-data.js' });
vm.runInContext(logicCode, ctx, { filename: 'logic.js' });
const packs = ctx.CARRIER_PACKS;
const L = ctx.CarrierLogic;

let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log('  PASS ' + name);
}
async function okAsync(name, fn) {
  await fn();
  passed++;
  console.log('  PASS ' + name);
}

console.log('== 1. 纯逻辑规则测试 ==');

ok('内置包与 carrier-mcp/packs 有效包动态一致，id 与文件名一致', () => {
  const ids = Object.keys(packs).sort();
  const packsDir = process.env.CARRIER_PACKS_SRC || 'D:/扩展板/carrier-mcp/packs';
  let validCount = 0;
  for (const f of fs.readdirSync(packsDir).filter((f) => f.endsWith('.json'))) {
    const p = JSON.parse(fs.readFileSync(path.join(packsDir, f), 'utf8'));
    if (!p || typeof p.id !== 'string' || !Array.isArray(p.instances) || !p.instances.length) continue;
    validCount++;
    assert.ok(ids.includes(f.replace(/\.json$/, '')), '缺少包 ' + f);
  }
  assert.ok(validCount > 0);
  assert.equal(ids.length, validCount);
});

ok('默认示例在不勾选未核实放行时通过校验与 prepareBuild', () => {
  const v = L.validateWiringTable(L.DEFAULT_EXAMPLE, packs, { allowUnverifiedPinout: false });
  assert.equal(v.ok, true, v.errors.join('; '));
  const prep = L.prepareBuild(L.DEFAULT_EXAMPLE, packs, { mode: 'new', allowUnverifiedPinout: false }, {});
  assert.equal(prep.ok, true);
  assert.equal(prep.components.length, 2); // ESP32 两个 22P 排母
  assert.ok(prep.expectedNets.length >= 4);
});

ok('大电流 B+/B-/M+/M- 全部拦截（含全角与小写与空格变形、wiring 简写）', () => {
  for (const net of ['B+', 'B-', 'M+', 'M-', 'b+', 'm-', 'B＋', 'Ｍ+', 'B -']) {
    const plan = {
      projectName: '测试大电流',
      slots: [{ id: '电机', pack: 'bts7960-ctrl-2x4' }],
      options: { allowUnverifiedPinout: true },
      nets: [{ name: net, pins: ['电机.RPWM', '电机.VCC'] }]
    };
    const v = L.validateWiringTable(plan, packs, { allowUnverifiedPinout: true });
    assert.equal(v.ok, false, net + ' 未被拦截');
    assert.ok(v.errors.some((e) => e.includes('大电流')), net + ' 未报大电流错误: ' + v.errors.join(','));
  }
  const viaWiring = L.validateWiringTable({
    projectName: '测试', slots: [{ id: '电机', pack: 'bts7960-ctrl-2x4' }],
    nets: [], ...{ }
  }, packs, { allowUnverifiedPinout: true });
  assert.equal(viaWiring.ok, true);
  const viaWiring2 = L.validateWiringTable({
    projectName: '测试',
    slots: [{ id: '电机', pack: 'bts7960-ctrl-2x4', wiring: { RPWM: 'M+' } }]
  }, packs, { allowUnverifiedPinout: true });
  assert.equal(viaWiring2.ok, false);
});

ok('同一个物理脚分配到两个不同网络时拒绝（含别名交叉）', () => {
  const plan = {
    projectName: '一脚两网',
    slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }],
    nets: [
      { name: 'NET_A', pins: ['主控.IO15'] },
      { name: 'NET_B', pins: ['主控.A.15'] }
    ]
  };
  const v = L.validateWiringTable(plan, packs);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes('同一个物理脚')));
});

ok('未核实针序/孔数默认拦截，且 JSON 里偷写 options.allowUnverifiedPinout=true 不能绕过面板未勾选', () => {
  const plan = {
    projectName: '未核测试',
    options: { allowUnverifiedPinout: true },
    slots: [
      { id: '驱动', pack: 'bts7960-ctrl-2x4' },
      { id: '音频', pack: 'audio-es8311-ns4150b-10p' }
    ],
    nets: []
  };
  // 模拟面板未勾选：prepareBuild 强制覆盖 false
  const prepOff = L.prepareBuild(plan, packs, { mode: 'new', allowUnverifiedPinout: false }, {});
  assert.equal(prepOff.ok, false);
  assert.ok(prepOff.errors.some((e) => e.includes('针序未核实')));
  assert.ok(prepOff.errors.some((e) => e.includes('机械孔数')));

  // 勾选放行后生成待核丝印字（BTS=针序待核，音频=孔数待核）
  const prepOn = L.prepareBuild(plan, packs, { mode: 'new', allowUnverifiedPinout: true }, {});
  assert.equal(prepOn.ok, true, (prepOn.errors || []).join(';'));
  const btsFirst = prepOn.placements.find((p) => p.slotId === '驱动' && p.isSlotFirstInstance);
  const audFirst = prepOn.placements.find((p) => p.slotId === '音频' && p.isSlotFirstInstance);
  assert.equal(btsFirst.unverifiedNote, '针序待核');
  assert.equal(audFirst.unverifiedNote, '孔数待核');
});

ok('nets 对象简写、connect/endpoints 字段、槽位 wiring 简写均可用，非法格式报错清晰', () => {
  const objShorthand = L.validateWiringTable({
    projectName: '简写测试',
    slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }],
    nets: { SIG_X: ['主控.IO15', '主控.A.16'] }
  }, packs);
  assert.equal(objShorthand.ok, true, objShorthand.errors.join(';'));

  const badShorthand = L.validateWiringTable({
    projectName: '坏简写',
    slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }],
    nets: { SIG_X: '主控.IO15' }
  }, packs);
  assert.equal(badShorthand.ok, false);

  const ep = L.validateWiringTable({
    projectName: 'endpoints',
    slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }],
    nets: [{ name: 'E1', endpoints: ['主控.IO14', '主控.IO13'] }]
  }, packs);
  assert.equal(ep.ok, true);

  const dotSlot = L.validateWiringTable({
    projectName: '坏槽位', slots: [{ id: 'a.b', pack: 'mpu6050-gy521-8p' }]
  }, packs, { allowUnverifiedPinout: true });
  assert.equal(dotSlot.ok, false);
});

ok('选择器解析：GPIO 前缀、别名 3.3V/EN、多实例纯脚号提示子件前缀', () => {
  const pack = packs['esp32-s3-devkitc-1-44p'];
  const slot = { id: '主控' };
  const io4 = L.resolveSelector(slot, pack, 'GPIO4');
  assert.equal(io4.length, 1);
  assert.equal(io4[0].pinNumber, '19');
  const p33 = L.resolveSelector(slot, pack, '3.3V');
  assert.equal(p33.length, 2); // 21 和 22 都是 3V3
  const rst = L.resolveSelector(slot, pack, 'EN');
  assert.equal(rst.length, 1);
  assert.equal(rst[0].pinNumber, '20');
  const bare = L.resolveSelector(slot, pack, '19');
  assert.ok(bare.error && bare.error.includes('子件key'));
});

// ---------------- 模拟官方沙箱执行入口 ----------------
console.log('== 2. 模拟官方 Nu/Ou/Ia 沙箱入口分发 ==');

function runOfficialStyle(entrySource, registerFn, edaMock) {
  // 复刻 api.js 中 Nu 的部分沙箱键、Ou 的 Proxy 与 Ia 的末尾拼接代码
  const sandbox = {
    window: undefined, document: undefined, localStorage: undefined, indexedDB: undefined,
    navigator: undefined, structuredClone: undefined, eval: undefined, Function: undefined,
    fetch: () => Promise.reject(new Error('扩展内 fetch 已禁用')),
    eda: edaMock,
    setTimeout: (fn, ms, ...rest) => setTimeout(fn, ms, ...rest)
  };
  const H9 = new Set(['globalThis', 'parent', 'top', 'self', 'eval', 'Function']);
  let code = entrySource + `\nif (typeof ${registerFn} === 'function') {${registerFn}();} else if (edaEsbuildExportName && typeof edaEsbuildExportName.${registerFn} === 'function') {edaEsbuildExportName.${registerFn}();}`;
  code = `with (sandbox) {\n${code}\n}`;
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const fn = new AsyncFunction('sandbox', code);
  const proxy = new Proxy(sandbox, {
    has(s, a) { return a in s; },
    get(s, a, o) {
      if (a === Symbol.unscopables || (typeof a === 'string' && a.startsWith('_')) || H9.has(a)) return undefined;
      const v = Reflect.get(s, a, o);
      return typeof v === 'function' ? v.bind(s) : v;
    },
    set(s, a, o) {
      if (typeof a === 'string' && a.startsWith('_')) return false;
      s[a] = o; return true;
    }
  });
  return fn(proxy);
}

await okAsync('openPanel 在无已开窗口时调用 openIFrame（路径与 id 合规）', async () => {
  const calls = [];
  const fakeEda = {
    sys_IFrame: {
      showIFrame: async (id) => { calls.push(['show', id]); return false; },
      openIFrame: async (p, w, h, id, props) => { calls.push(['open', p, w, h, id, props]); return true; }
    },
    sys_Dialog: { showInformationMessage: async () => {} }
  };
  const entrySrc = fs.readFileSync(path.join(ROOT, 'dist', 'index.js'), 'utf8');
  await runOfficialStyle(entrySrc, 'openPanel', fakeEda);
  const openCall = calls.find((c) => c[0] === 'open');
  assert.ok(openCall, 'openIFrame 未被调用');
  assert.equal(openCall[1], '/iframe/index.html');
  assert.equal(openCall[4], 'carrier-block-panel');
  for (const bad of ['.', ' ', '|', '/', '\\', '#', '@']) assert.ok(!openCall[4].includes(bad));
});

await okAsync('openPanel 在窗口已存在时走 showIFrame 复用而不重复开窗', async () => {
  const calls = [];
  const fakeEda = {
    sys_IFrame: {
      showIFrame: async (id) => { calls.push(['show', id]); return true; },
      openIFrame: async () => { calls.push(['open']); return true; }
    },
    sys_Dialog: { showInformationMessage: async () => {} }
  };
  const entrySrc = fs.readFileSync(path.join(ROOT, 'dist', 'index.js'), 'utf8');
  await runOfficialStyle(entrySrc, 'openPanel', fakeEda);
  assert.ok(calls.some((c) => c[0] === 'show'));
  assert.ok(!calls.some((c) => c[0] === 'open'));
});

await okAsync('about 与 activate 在沙箱中正常执行，headerMenus 的 registerFn 均存在', async () => {
  const entrySrc = fs.readFileSync(path.join(ROOT, 'dist', 'index.js'), 'utf8');
  const fakeEda = {
    sys_IFrame: { showIFrame: async () => false, openIFrame: async () => true },
    sys_Dialog: { showInformationMessage: async () => true }
  };
  await runOfficialStyle(entrySrc, 'about', fakeEda);
  await runOfficialStyle(entrySrc, 'activate', fakeEda);
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension.json'), 'utf8'));
  for (const env of Object.values(manifest.headerMenus)) {
    for (const group of env) {
      for (const item of group.menuItems || []) {
        assert.ok(['openPanel', 'about', 'activate'].includes(item.registerFn), '未知 registerFn: ' + item.registerFn);
      }
    }
  }
});

// ---------------- 有状态模拟 eda 集成测试 ----------------
function createMockEda() {
  const state = {
    projects: new Map(),
    currentUuid: null,
    boardUuidCounter: 1,
    schComps: [],
    wires: [],
    pcbComps: new Map(), // designator -> {id, x, y, rot, pads:[{num, x, y, net}]}
    strings: [],
    polylines: [],
    deletedPolyIds: [],
    calls: { importChanges: [], autoRouting: 0, openDocument: [], createProject: [] },
    importFailTimes: 0,
    netOverride: null, // {designator, pinNumber, wrongNet}
    existingPcbX: 0
  };
  let idSeq = 1;
  const nextId = () => 'prim_' + (idSeq++);

  function activeBoard() {
    const p = state.projects.get(state.currentUuid);
    return p && p.boards[0];
  }

  function makeComp(dInfo, x, y) {
    const instInfo = dInfo.__inst;
    const count = instInfo.pinCount || Object.keys(instInfo.pinMap).length;
    const id = nextId();
    const pins = [];
    for (let n = 1; n <= count; n++) {
      const left = n <= Math.ceil(count / 2);
      pins.push({
        pinNumber: String(n),
        x: x + (left ? -100 : 100),
        y: y + (n - Math.ceil(count / 2)) * 30,
        rot: left ? 180 : 0,
        net: null
      });
    }
    return { id, designator: 'U?', x, y, rotation: 0, pins, pinCountExpected: count };
  }

  function wrapComp(c) {
    return {
      getState_PrimitiveId: () => c.id,
      getState_Designator: () => c.designator,
      getState_X: () => c.x,
      getState_Y: () => c.y
    };
  }

  function wrapPad(c, pad) {
    return {
      getState_PadNumber: () => pad.num,
      getState_X: () => c.x + pad.ox,
      getState_Y: () => c.y + pad.oy,
      getState_Net: () => pad.net
    };
  }

  const eda = {
    dmt_Project: {
      createProject: async (friendly, internal, team, folder, desc, mode, fmt) => {
        state.calls.createProject.push({ friendly, internal, team, folder, desc, mode, fmt });
        const uuid = 'proj_' + (state.boardUuidCounter++);
        const boardUuid = 'b' + uuid;
        state.projects.set(uuid, {
          uuid,
          friendlyName: friendly,
          boards: [{
            uuid: boardUuid,
            name: 'Board1',
            schematic: { uuid: 'sch_' + uuid, name: 'SCH1', page: [{ uuid: 'page_' + uuid }] },
            pcb: { uuid: 'pcb_' + uuid, name: 'PCB1' }
          }]
        });
        return uuid;
      },
      openProject: async (uuid) => {
        if (!state.projects.has(uuid)) return false;
        state.currentUuid = uuid;
        return true;
      },
      getCurrentProjectInfo: async () => {
        const p = state.projects.get(state.currentUuid);
        return p ? { uuid: p.uuid, name: p.friendlyName, data: p.boards } : null;
      }
    },
    dmt_Board: {
      getAllBoardsInfo: async () => {
        const p = state.projects.get(state.currentUuid);
        return p ? p.boards : [];
      }
    },
    dmt_EditorControl: {
      openDocument: async (docUuid) => { state.calls.openDocument.push(docUuid); return 'tab_' + docUuid; },
      waitForDocumentReady: async () => true,
      activateDocument: async () => true,
      zoomToAllPrimitives: async () => true,
      getCurrentRenderedAreaImage: async () => ({ __fakeBlob: true })
    },
    lib_Device: {
      getByLcscIds: async (codes, libUuid) => {
        // 从内置包 pinMap 反查器件脚定义
        for (const pid of Object.keys(packs)) {
          for (const inst of packs[pid].instances) {
            if (inst.lcsc && codes.includes(inst.lcsc)) {
              return [{ uuid: inst.deviceUuid || inst.lcsc, __inst: inst, libraryUuid: libUuid }];
            }
          }
        }
        return [];
      },
      get: async (deviceUuid, libUuid) => {
        for (const pid of Object.keys(packs)) {
          for (const inst of packs[pid].instances) {
            if (inst.deviceUuid === deviceUuid) return { uuid: deviceUuid, __inst: inst, libraryUuid: libUuid };
          }
        }
        return null;
      }
    },
    sch_PrimitiveComponent: {
      create: async (dInfo, x, y, _sub, rot) => {
        const c = makeComp(dInfo, x, y);
        c.rotation = rot || 0;
        state.schComps.push(c);
        return wrapComp(c);
      },
      modify: async (id, props) => {
        const c = state.schComps.find((x) => x.id === id);
        if (props.designator) c.designator = props.designator;
        return true;
      },
      getAllPinsByPrimitiveId: async (id) => {
        const c = state.schComps.find((x) => x.id === id);
        return c.pins.map((p) => ({
          getState_PinNumber: () => p.pinNumber,
          getState_X: () => p.x,
          getState_Y: () => p.y,
          getState_Rotation: () => p.rot
        }));
      },
      getAll: async () => state.schComps.map(wrapComp)
    },
    sch_PrimitiveWire: {
      create: async (lines, net) => {
        state.wires.push({ lines, net });
        const seg = lines[0];
        const sx = seg[0], sy = seg[1];
        // 找到距离起点最近的引脚并绑定网络
        let best = null, bestD = Infinity;
        for (const c of state.schComps) {
          for (const p of c.pins) {
            const d = Math.abs(p.x - sx) + Math.abs(p.y - sy);
            if (d < bestD) { bestD = d; best = p; }
          }
        }
        if (best && bestD < 10) best.net = net;
        return { id: nextId(), net };
      }
    },
    sch_Document: { save: async () => true },
    pcb_PrimitiveComponent: {
      getAll: async () => Array.from(state.pcbComps.values()).map((c) => ({
        getState_PrimitiveId: () => c.id,
        getState_Designator: () => c.designator,
        getState_X: () => c.x,
        getState_Y: () => c.y,
        __c: c
      })),
      modify: async (id, props) => {
        const c = Array.from(state.pcbComps.values()).find((x) => x.id === id);
        if (props.x !== undefined) c.x = props.x;
        if (props.y !== undefined) c.y = props.y;
        if (props.rotation !== undefined) c.rotation = props.rotation;
        return true;
      },
      getAllPinsByPrimitiveId: async (id) => {
        const c = Array.from(state.pcbComps.values()).find((x) => x.id === id);
        return c.pads.map((pad) => wrapPad(c, pad));
      }
    },
    pcb_Document: {
      importChanges: async (schUuid, force) => {
        state.calls.importChanges.push({ schUuid, force, arg2: force });
        if (state.importFailTimes > 0) {
          state.importFailTimes--;
          return false;
        }
        for (const sc of state.schComps) {
          if (state.pcbComps.has(sc.designator)) continue;
          const inst = sc.pins;
          const pads = inst.map((p, idx) => ({
            num: p.pinNumber,
            ox: (idx % 10) * 100,
            oy: -Math.floor(idx / 10) * 100,
            net: state.netOverride && state.netOverride.designator === sc.designator && state.netOverride.pinNumber === String(p.pinNumber)
              ? state.netOverride.wrongNet
              : (p.net || '')
          }));
          state.pcbComps.set(sc.designator, {
            id: nextId(),
            designator: sc.designator,
            x: state.existingPcbX + sc.designator.charCodeAt(1) * 500,
            y: -1000,
            rotation: 0,
            pads
          });
        }
        return true;
      },
      autoRouting: async () => {
        state.calls.autoRouting++;
        const nets = new Set();
        state.pcbComps.forEach((c) => c.pads.forEach((p) => { if (p.net) nets.add(p.net); }));
        return { success: true, routedNets: nets.size, totalNets: nets.size };
      },
      save: async () => true
    },
    pcb_MathPolygon: { createPolygon: (pts) => ({ pts }) },
    pcb_PrimitivePolyline: {
      getAll: async () => state.polylines.map((pl) => ({
        getState_PrimitiveId: () => pl.id,
        getState_Layer: () => pl.layer
      })),
      delete: async (id) => { state.deletedPolyIds.push(id); state.polylines = state.polylines.filter((x) => x.id !== id); return true; },
      create: async (net, layer, poly, width) => {
        const id = nextId();
        state.polylines.push({ id, layer, poly, width });
        return { id };
      }
    },
    pcb_PrimitiveString: {
      getAll: async () => state.strings.map((s) => ({
        getState_X: () => s.x, getState_Y: () => s.y, getState_Text: () => s.text
      })),
      create: async (layer, x, y, text, font, fs, lw, align, rot) => {
        const id = nextId();
        state.strings.push({ id, layer, x, y, text, font, fs, lw, align, rot });
        return { id };
      }
    }
  };
  return { eda, state };
}

console.log('== 3. runBuild 模拟全链路集成测试 ==');

await okAsync('新工程生成：importChanges 第 3 次成功（验证带 true 参数重试），mismatches=0，板框/丝印/自动布线齐全', async () => {
  const { eda, state } = createMockEda();
  state.importFailTimes = 2; // 前两次返回 false，验证重试到第 3 次成功
  const plan = {
    projectName: '集成测试_混合包',
    slots: [
      { id: '主控', pack: 'esp32-s3-devkitc-1-44p' },
      { id: '电机', pack: 'bts7960-ctrl-2x4' }
    ],
    nets: [
      { name: 'GND', pins: ['主控.GND', '电机.GND'] },
      { name: 'RPWM', pins: ['主控.IO4', '电机.RPWM'] }
    ]
  };
  const progress = [];
  const res = await L.runBuild(eda, plan, packs, {
    mode: 'new', allowUnverifiedPinout: true, autoRoute: true,
    onProgress: (t) => progress.push(t)
  });
  assert.equal(res.ok, true, JSON.stringify({ errors: res.errors, mismatches: res.mismatches }));
  assert.equal(res.mismatches.length, 0);
  assert.equal(res.netPassed, res.netChecked);
  const prepExpect = L.prepareBuild(plan, packs, { mode: 'new', allowUnverifiedPinout: true }, {});
  assert.equal(res.netChecked, prepExpect.expectedNets.length);
  assert.equal(state.calls.importChanges.length, 3);
  for (const ic of state.calls.importChanges) assert.equal(ic.arg2, true, 'importChanges 第二参数必须为 true');
  assert.equal(state.calls.autoRouting, 1);
  assert.ok(res.silkStringsCreated > 0);
  assert.ok(res.stringsNone !== true);
  assert.ok(state.strings.some((s) => s.text === '针序待核' && s.layer === 3), '丝印层缺少 针序待核');
  assert.ok(state.strings.every((s) => s.text !== 'G'), '丝印出现了单字母 G');
  assert.ok(state.strings.some((s) => s.text === 'GND' && s.layer === 3));
  assert.equal(state.polylines.filter((p) => p.layer === 11).length, 1);
  assert.equal(state.calls.createProject[0].team, undefined);
  assert.equal(state.calls.createProject[0].folder, undefined);
  assert.ok(progress.length > 5);
});

await okAsync('importChanges 三次都失败时报错退出且不伪造通过结果', async () => {
  const { eda, state } = createMockEda();
  state.importFailTimes = 5;
  const res = await L.runBuild(eda, L.DEFAULT_EXAMPLE, packs, { mode: 'new', allowUnverifiedPinout: false, autoRoute: false });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('importChanges')));
  assert.equal(state.calls.autoRouting, 0);
});

await okAsync('某焊盘网络被改错时逐焊盘核对能抓到 mismatch 且 ok=false', async () => {
  const { eda, state } = createMockEda();
  // 默认示例第一个网络 SIG_A 包含主控 A 子件 15 脚；找主控第一只器件位号（默认 J1）
  state.netOverride = { designator: 'J1', pinNumber: '15', wrongNet: 'WRONG_NET' };
  const res = await L.runBuild(eda, L.DEFAULT_EXAMPLE, packs, { mode: 'new', allowUnverifiedPinout: false, autoRoute: true });
  assert.equal(res.ok, false);
  assert.ok(res.mismatches.length >= 1);
  assert.equal(res.mismatches[0].designator, 'J1');
  assert.equal(res.mismatches[0].expectedNet, 'SIG_A');
});

await okAsync('音频包勾选放行后板上印 孔数待核', async () => {
  const { eda, state } = createMockEda();
  const plan = {
    projectName: '音频孔数待核测试',
    slots: [{ id: '音频', pack: 'audio-es8311-ns4150b-10p' }],
    nets: [{ name: 'CLK', pins: ['音频.1', '音频.2'] }]
  };
  // pinMap 全 null 的包按脚号 1、2 连接
  const res = await L.runBuild(eda, plan, packs, { mode: 'new', allowUnverifiedPinout: true, autoRoute: false });
  assert.equal(res.ok, true, JSON.stringify(res.mismatches));
  assert.ok(state.strings.some((s) => s.text === '孔数待核'));
});

await okAsync('当前工程生成：避开已有 J1 位号、保留原有 11 层板框、不删原板框线', async () => {
  const { eda, state } = createMockEda();
  // 预先建立一个当前工程与已有 J1 器件、已有板框
  await eda.dmt_Project.createProject('用户原有工程', 'orig_proj');
  await eda.dmt_Project.openProject('proj_1');
  const bUuid = state.projects.get('proj_1').boards[0];
  // 放一个已有位号 J1 的原理图器件与 PCB 器件
  const dInfo = (await eda.lib_Device.getByLcscIds(['C56435446']))[0];
  const compObj = await eda.sch_PrimitiveComponent.create(dInfo, 5000, 1000, undefined, 0, false, true, true);
  const cid = compObj.getState_PrimitiveId();
  await eda.sch_PrimitiveComponent.modify(cid, { designator: 'J1' });
  state.pcbComps.set('J1', { id: 'old_pcb_j1', designator: 'J1', x: 2000, y: -1500, rotation: 0, pads: [{ num: '1', ox: 0, oy: 0, net: '' }] });
  state.polylines.push({ id: 'old_outline_1', layer: 11, poly: { pts: [] } });

  const plan = {
    projectName: '追加到当前工程',
    slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }],
    nets: [{ name: 'SIG1', pins: ['主控.IO15', '主控.IO7'] }]
  };
  const res = await L.runBuild(eda, plan, packs, { mode: 'current', allowUnverifiedPinout: false, autoRoute: false });
  assert.equal(res.ok, true, JSON.stringify({ e: res.errors, m: res.mismatches }));
  const newDes = res.designators.map((d) => d.designator);
  assert.ok(!newDes.includes('J1'), '新分配位号与已有 J1 冲突: ' + newDes.join(','));
  assert.ok(!state.deletedPolyIds.includes('old_outline_1'), '不应删除当前工程原有板框');
  assert.equal(state.polylines.filter((p) => p.layer === 11).length, 1, '已有板框时不应再画第二个矩形板框');
});

// ---------------- iframe 打包产物检查 ----------------
console.log('== 4. iframe/index.html 自包含与语法检查 ==');

ok('iframe/index.html 内联脚本均能通过语法解析，无外链资源，且网络访问仅限 127.0.0.1 本机桥接', () => {
  const html = fs.readFileSync(path.join(ROOT, 'iframe', 'index.html'), 'utf8');
  const scripts = [];
  const re = /<script>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) scripts.push(m[1]);
  assert.equal(scripts.length, 3);
  scripts.forEach((code, i) => {
    assert.doesNotThrow(() => new vm.Script(code, { filename: 'iframe-inline-' + i + '.js' }), '第 ' + i + ' 段内联脚本语法错误');
    if (i < 2) {
      assert.ok(!/\bfetch\s*\(/.test(code), '包数据与逻辑脚本不应调用 fetch');
    } else {
      assert.ok(code.includes('window.CarrierPanelBridge'), '第 3 段脚本应内联 AI 直连客户端');
      const urls = code.match(/https?:\/\/[^\s'"`)]+/g) || [];
      for (const u of urls) {
        assert.ok(u.startsWith('http://127.0.0.1:'), '脚本中只允许出现本机回环地址字面量，发现: ' + u);
      }
    }
  });
  assert.ok(!/<script[^>]+src=/.test(html), '不应存在外链 script src');
  assert.ok(!/<link[^>]+href=/.test(html), '不应存在外链 link href');
  assert.ok(!/<img[^>]+src=["']http/.test(html), '不应存在远程图片');
});

// ---------------- 面板 UI 脚本运行时冒烟测试（轻量 DOM 桩） ----------------
await okAsync('面板内联 UI 脚本在模拟 DOM 中可完成初始化、校验、未核实勾选切换、文件读取与模式按钮联动', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'iframe', 'index.html'), 'utf8');
  const scripts = [];
  const re = /<script>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) scripts.push(m[1]);

  const elements = new Map();
  function makeEl(id) {
    const listeners = {};
    const el = {
      id: id || '',
      value: '',
      checked: false,
      disabled: false,
      textContent: '',
      innerHTML: '',
      style: {},
      className: '',
      files: null,
      classList: {
        _s: new Set(),
        add(c) { this._s.add(c); },
        remove(c) { this._s.delete(c); },
        toggle(c, on) { if (on === undefined) on = !this._s.has(c); if (on) this._s.add(c); else this._s.delete(c); },
        contains(c) { return this._s.has(c); }
      },
      addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
      async dispatch(ev, arg) {
        for (const fn of listeners[ev] || []) await fn(arg || { target: el });
      },
      closest() { return el; },
      click() { el.dispatch('click'); },
      scrollIntoView() {}
    };
    return el;
  }

  const ids = ['envBar', 'packCount', 'packList', 'btnTemplate', 'btnClearPacks', 'planText', 'btnPickFile',
    'fileInput', 'btnDefault', 'btnFormat', 'fileNameLabel', 'allowUnverified', 'optAutoRoute', 'modeHint',
    'btnRun', 'btnValidate', 'busyHint', 'progressLine', 'resultBody',
    'panelBridgeUrl', 'panelBridgeToken', 'btnPanelBridgeConnect', 'btnPanelBridgeDisconnect', 'panelBridgeStatus'];
  for (const id of ids) elements.set(id, makeEl(id));

  const radioNew = makeEl('rNew'); radioNew.value = 'new'; radioNew.checked = true;
  const radioCur = makeEl('rCur'); radioCur.value = 'current'; radioCur.checked = false;

  // querySelectorAll 处理 packList 渲染后的动态勾选框
  let renderedPacksChecked = ['esp32-s3-devkitc-1-44p'];
  const packListEl = elements.get('packList');
  Object.defineProperty(packListEl, 'innerHTML', {
    get() { return this._html || ''; },
    set(v) {
      this._html = v;
      const found = [...v.matchAll(/class="pk-check" value="([^"]+)"([^>]*)>/g)];
      renderedPacksChecked = found.filter((x) => x[2].includes('checked')).map((x) => x[1]);
    }
  });
  packListEl.querySelectorAll = (sel) => {
    if (sel === '.pk-check' || sel === '.pk-check:checked') {
      const list = renderedPacksChecked.map((id) => {
        const cb = makeEl('');
        cb.value = id; cb.checked = true;
        cb.closest = () => ({ classList: { toggle() {}, add() {}, remove() {} } });
        return cb;
      });
      return sel === '.pk-check:checked' ? list.filter((c) => c.checked) : list;
    }
    return [];
  };

  const documentMock = {
    getElementById: (id) => elements.get(id) || null,
    querySelector: (sel) => {
      if (sel === 'input[name="genMode"]:checked') return radioCur.checked ? radioCur : radioNew;
      return null;
    },
    querySelectorAll: (sel) => (sel === 'input[name="genMode"]' ? [radioNew, radioCur] : [])
  };

  let alerts = [];
  const win = { eda: { dmt_Project: {} } };
  const uiCtx = vm.createContext({
    console, document: documentMock, window: win,
    alert: (msg) => alerts.push(msg),
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval,
    Promise, JSON, Date, Math
  });
  scripts.forEach((code) => vm.runInContext(code, uiCtx));

  assert.equal(elements.get('packCount').textContent, String(Object.keys(packs).length));
  assert.ok(elements.get('packList').innerHTML.includes('esp32-s3-devkitc-1-44p'));
  assert.ok(elements.get('planText').value.includes('主控.IO15'));
  assert.equal(elements.get('btnRun').textContent, '新建工程生成');

  return (async () => {
    // 1) 默认已核示例校验通过
    await elements.get('btnValidate').dispatch('click');
    assert.ok(elements.get('resultBody').innerHTML.includes('校验通过'), elements.get('resultBody').innerHTML.slice(0, 300));

    // 2) 未核实卡槽默认校验失败，勾选后通过
    const unv = { projectName: 'UI测试未核', slots: [{ id: '电机', pack: 'bts7960-ctrl-2x4' }], nets: [{ name: 'N1', pins: ['电机.RPWM', '电机.LPWM'] }] };
    elements.get('planText').value = JSON.stringify(unv);
    await elements.get('btnValidate').dispatch('click');
    assert.ok(elements.get('resultBody').innerHTML.includes('校验未通过'));
    elements.get('allowUnverified').checked = true;
    await elements.get('btnValidate').dispatch('click');
    assert.ok(elements.get('resultBody').innerHTML.includes('校验通过'));
    elements.get('allowUnverified').checked = false;

    // 3) 选择文件读取合法 JSON 与坏 JSON
    elements.get('fileInput').files = [{ name: 'ok.json', size: 60, text: async () => JSON.stringify(unv) }];
    await elements.get('fileInput').dispatch('change');
    assert.ok(elements.get('fileNameLabel').textContent.includes('ok.json'));

    elements.get('fileInput').files = [{ name: 'bad.json', size: 10, text: async () => '{bad json' }];
    await elements.get('fileInput').dispatch('change');
    assert.ok(elements.get('resultBody').innerHTML.includes('解析失败'));

    // 4) 模式切换按钮文案联动
    radioNew.checked = false; radioCur.checked = true;
    await radioCur.dispatch('change');
    assert.equal(elements.get('btnRun').textContent, '在当前工程生成');
    radioNew.checked = true; radioCur.checked = false;
    await radioNew.dispatch('change');
    assert.equal(elements.get('btnRun').textContent, '新建工程生成');

    // 5) AI 直连连接/断开按钮联动（用 spy 替换 createClient，不发真实网络请求）
    assert.equal(elements.get('panelBridgeUrl').value, 'http://127.0.0.1:19327');
    await elements.get('btnPanelBridgeConnect').dispatch('click');
    assert.ok(elements.get('panelBridgeStatus').textContent.includes('配对令牌'));
    assert.equal(elements.get('btnPanelBridgeConnect').disabled, false);

    let spyOpts = null, started = 0, stopped = 0;
    const origBridge = win.CarrierPanelBridge;
    assert.ok(origBridge && typeof origBridge.createClient === 'function', '应暴露 window.CarrierPanelBridge.createClient');
    win.CarrierPanelBridge = {
      createClient(opts) {
        spyOpts = opts;
        return {
          start() { started++; },
          stop() { stopped++; },
          getState() { return { running: true }; },
          clientId: 'spy-client'
        };
      }
    };
    try {
      elements.get('panelBridgeToken').value = 'tok-secret';
      await elements.get('btnPanelBridgeConnect').dispatch('click');
      assert.ok(spyOpts && spyOpts.token === 'tok-secret' && spyOpts.url === 'http://127.0.0.1:19327');
      assert.equal(started, 1);
      assert.equal(elements.get('btnPanelBridgeConnect').disabled, true);
      assert.equal(elements.get('btnPanelBridgeDisconnect').disabled, false);
      spyOpts.onStatus('已连接 AI 大脑，正在监听指令…', { phase: 'polling' });
      assert.ok(elements.get('panelBridgeStatus').textContent.includes('监听指令'));

      await elements.get('btnPanelBridgeDisconnect').dispatch('click');
      assert.equal(stopped, 1);
      assert.equal(elements.get('btnPanelBridgeConnect').disabled, false);
      assert.equal(elements.get('btnPanelBridgeDisconnect').disabled, true);
      assert.ok(elements.get('panelBridgeStatus').textContent.includes('已断开'));
    } finally {
      win.CarrierPanelBridge = origBridge;
    }
  })();
});

console.log('\n全部自检通过，共 ' + passed + ' 项。');
