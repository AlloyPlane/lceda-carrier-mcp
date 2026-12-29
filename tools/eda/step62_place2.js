const sysLib = '0819f05c4eef4c71ace90d822a990e87';
const pageUuid = '9d3a1d3a39eeffa1';
const out = {};
const timeout = (p, ms, tag) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout:' + tag)), ms))]);
let sr = null;
try {
  sr = await timeout(eda.lib_Device.search('1X22PIN', sysLib, undefined, 20, 1), 15000, 'search');
  out.searchN = sr ? sr.length : null;
} catch (e) { out.searchErr = e.message; }
if (!sr || !sr.length) {
  try { sr = await timeout(eda.lib_Device.search('22P', sysLib, undefined, 30, 1), 15000, 'search2'); out.search2N = sr ? sr.length : null; } catch (e) { out.search2Err = e.message; }
}
const dev = sr ? sr.find((d) => d.uuid === 'bf11668af1944ff2a5dc0d239580fe12') || sr[0] : { uuid: 'bf11668af1944ff2a5dc0d239580fe12', libraryUuid: sysLib };
out.chosen = { uuid: dev.uuid, name: dev.name, libraryUuid: dev.libraryUuid };
const ref = { libraryUuid: dev.libraryUuid || sysLib, uuid: dev.uuid };
const tabId = await eda.dmt_EditorControl.openDocument(pageUuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 20000);
await eda.dmt_EditorControl.activateDocument(tabId);
await new Promise((r) => setTimeout(r, 1200));
const a = await timeout(eda.sch_PrimitiveComponent.create(ref, 2000, 1500, undefined, 0, false, true, true), 20000, 'createA');
await new Promise((r) => setTimeout(r, 800));
const b = await timeout(eda.sch_PrimitiveComponent.create(ref, 3600, 1500, undefined, 0, false, true, true), 20000, 'createB');
await new Promise((r) => setTimeout(r, 800));
out.aId = a && a.getState_PrimitiveId(); out.bId = b && b.getState_PrimitiveId();
const comps = await eda.sch_PrimitiveComponent.getAll();
out.comps = comps.map((c) => ({ id: c.getState_PrimitiveId(), des: typeof c.getState_Designator === 'function' ? c.getState_Designator() : null, x: c.getState_X(), y: c.getState_Y() }));
for (const key of ['aId', 'bId']) {
  const id = out[key];
  if (!id) continue;
  const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id);
  out[key + 'pinCount'] = pins ? pins.length : null;
  if (pins && pins.length) {
    if (!out.pinMethods) {
      const ms = []; let o = pins[0];
      while (o && o !== Object.prototype) { ms.push(...Object.getOwnPropertyNames(o)); o = Object.getPrototypeOf(o); }
      out.pinMethods = [...new Set(ms)].filter((k) => k.startsWith('getState'));
    }
    out[key + 'pins'] = pins.map((p) => {
      const o = { x: p.getState_X(), y: p.getState_Y() };
      if (typeof p.getState_PinNumber === 'function') o.num = p.getState_PinNumber();
      if (typeof p.getState_Number === 'function') o.num2 = p.getState_Number();
      if (typeof p.getState_PinName === 'function') o.name = p.getState_PinName();
      if (typeof p.getState_Net === 'function') o.net = p.getState_Net();
      return o;
    });
  }
}
await eda.sch_Document.save();
out.msSaved = true;
return out;
