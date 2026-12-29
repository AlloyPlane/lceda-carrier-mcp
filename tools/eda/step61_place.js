const sysLib = '0819f05c4eef4c71ace90d822a990e87';
const pageUuid = '9d3a1d3a39eeffa1';
const out = {};
let tabId = await eda.dmt_EditorControl.openDocument(pageUuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 20000);
await eda.dmt_EditorControl.activateDocument(tabId);
await new Promise((r) => setTimeout(r, 1500));
out.tabId = tabId;
// try device search by supplierId to get a real device object
let dev = null;
try {
  const s = await eda.lib_Device.searchByProperties({ supplierId: 'C56435446' });
  out.searchCount = s ? s.length : null;
  if (s && s.length) dev = s[0];
} catch (e) { out.searchErr = e.message; }
out.devInfo = dev ? { uuid: dev.uuid, libraryUuid: dev.libraryUuid, name: dev.name, footprintName: dev.footprintName, symbolName: dev.symbolName } : null;
const ref = dev ? { libraryUuid: dev.libraryUuid, uuid: dev.uuid } : { libraryUuid: sysLib, uuid: 'bf11668af1944ff2a5dc0d239580fe12' };
const a = await eda.sch_PrimitiveComponent.create(ref, 1500, 1200, undefined, 0, false, true, true);
await new Promise((r) => setTimeout(r, 1500));
const b = await eda.sch_PrimitiveComponent.create(ref, 3200, 1200, undefined, 0, false, true, true);
await new Promise((r) => setTimeout(r, 1500));
out.aOk = !!a; out.bOk = !!b;
const comps = await eda.sch_PrimitiveComponent.getAll();
out.compCount = comps.length;
out.comps = comps.map((c) => {
  const p = c;
  return { id: p.getState_PrimitiveId(), des: p.getState_Designator ? p.getState_Designator() : null, x: p.getState_X(), y: p.getState_Y(), rot: p.getState_Rotation ? p.getState_Rotation() : null, mirror: p.getState_Mirror ? p.getState_Mirror() : null };
});
const firstId = out.comps[0].id;
const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(firstId);
const protoProps = [];
let o = pins[0];
while (o && o !== Object.prototype) { protoProps.push(...Object.getOwnPropertyNames(o)); o = Object.getPrototypeOf(o); }
out.pinMethods = [...new Set(protoProps)].filter((k) => k.startsWith('getState'));
const pinNumGetter = ['getState_PinNumber', 'getState_Number', 'getState_PinName', 'getState_Name'].find((k) => typeof pins[0][k] === 'function');
out.pinNumGetter = pinNumGetter;
out.pinsA = pins.map((p) => ({ num: pinNumGetter ? p[pinNumGetter]() : null, x: p.getState_X(), y: p.getState_Y(), net: typeof p.getState_Net === 'function' ? p.getState_Net() : null, len: typeof p.getState_PinLength === 'function' ? p.getState_PinLength() : undefined }));
const pinsB = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(out.comps[1].id);
out.pinsB = pinsB.map((p) => ({ num: pinNumGetter ? p[pinNumGetter]() : null, x: p.getState_X(), y: p.getState_Y() }));
await eda.sch_Document.save();
return out;
