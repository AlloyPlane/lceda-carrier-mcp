const sysLib = '0819f05c4eef4c71ace90d822a990e87';
const pageUuid = '9d3a1d3a39eeffa1';
const out = {};
let dev = null;
try { const r = await eda.lib_Device.getByLcscIds(['C56435446'], sysLib); out.lcsc = Array.isArray(r) ? r.length : JSON.stringify(r).slice(0, 300); if (Array.isArray(r) && r.length) dev = r[0]; } catch (e) { out.lcscErr = e.message; }
if (!dev) {
  try { const r = await eda.lib_Device.get('bf11668af1944ff2a5dc0d239580fe12', sysLib); out.get = r ? 'obj' : null; dev = r; } catch (e) { out.getErr = e.message; }
}
if (dev && dev[0]) dev = dev[0];
out.devKeys = dev ? Object.keys(dev).slice(0, 30) : null;
out.devName = dev ? dev.name : null;
const ref = dev && dev.libraryUuid ? dev : { libraryUuid: sysLib, uuid: 'bf11668af1944ff2a5dc0d239580fe12' };
const tabId = await eda.dmt_EditorControl.openDocument(pageUuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 20000);
await eda.dmt_EditorControl.activateDocument(tabId);
await new Promise((r) => setTimeout(r, 1200));
const a = await eda.sch_PrimitiveComponent.create(ref, 2000, 1600, undefined, 0, false, true, true);
await new Promise((r) => setTimeout(r, 600));
const b = await eda.sch_PrimitiveComponent.create(ref, 3600, 1600, undefined, 0, false, true, true);
await new Promise((r) => setTimeout(r, 600));
out.aOk = !!a; out.bOk = !!b;
const comps = await eda.sch_PrimitiveComponent.getAll();
out.comps = comps.map((c) => ({ id: c.getState_PrimitiveId(), des: typeof c.getState_Designator === 'function' ? c.getState_Designator() : null, x: c.getState_X(), y: c.getState_Y(), addPcb: typeof c.getState_AddIntoPcb === 'function' ? c.getState_AddIntoPcb() : null }));
for (const [tag, comp] of [['a', a], ['b', b]]) {
  if (!comp) continue;
  const id = comp.getState_PrimitiveId();
  const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id);
  out[tag + 'pinCount'] = pins ? pins.length : null;
  if (pins && pins.length) {
    if (!out.pinMethods) {
      const ms = []; let o = pins[0];
      while (o && o !== Object.prototype) { ms.push(...Object.getOwnPropertyNames(o)); o = Object.getPrototypeOf(o); }
      out.pinMethods = [...new Set(ms)].filter((k) => k.startsWith('getState'));
    }
    out[tag + 'pins'] = pins.map((p) => ({ x: p.getState_X(), y: p.getState_Y(), num: typeof p.getState_PinNumber === 'function' ? p.getState_PinNumber() : undefined }));
  }
}
await eda.sch_Document.save();
return out;
