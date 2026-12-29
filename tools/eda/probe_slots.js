const out = {};
const sysLib = '0819f05c4eef4c71ace90d822a990e87';
// open main board pcb read-only info
const projUuid = '419e20a7275789b1a837109057761b6bda34883981c086b0035fe650f7efeb80';
await eda.dmt_Project.openProject(projUuid);
await new Promise((r) => setTimeout(r, 3000));
const t = await eda.dmt_EditorControl.openDocument('45b4ad5bc6afc47c');
await eda.dmt_EditorControl.waitForDocumentReady(t, 20000);
await eda.dmt_EditorControl.activateDocument(t);
await new Promise((r) => setTimeout(r, 1000));
const comps = await eda.pcb_PrimitiveComponent.getAll();
out.mainComps = comps.map((c) => ({ des: c.getState_Designator(), fp: c.getState_Footprint(), x: c.getState_X(), y: c.getState_Y(), rot: c.getState_Rotation() }));
// search devices by footprint name for 8P and 6P female headers 2.54
out.fpSearches = {};
for (const q of ['HDR-TH_8P', 'HDR-TH_6P', 'HDR-TH_1X8P', '1x8P']) {
  try {
    const r = await eda.lib_Device.search(q, sysLib, undefined, 50, 1);
    out.fpSearches[q] = (r || []).map((d) => ({ name: d.name, uuid: d.uuid, fp: d.footprintName, lcsc: d.supplierId, sym: d.symbolUuid })).filter((x) => /F$|-F|F_/.test(x.fp || '') || /PM|PH|排母/.test(x.name)).slice(0, 10);
  } catch (e) { out.fpSearches[q] = String(e.message); }
}
// check KVCH 2x4 symbol pins via lib_Device.get
try {
  const kv = await eda.lib_Device.get('85f86fbacaa049d8a00be619cccdafcb', sysLib);
  out.kvch = kv ? { name: kv.name, symbolUuid: kv.symbolUuid, footprintUuid: kv.footprintUuid, symbolKeys: kv.symbol ? Object.keys(kv.symbol).slice(0, 30) : null } : null;
} catch (e) { out.kvErr = e.message; }
try {
  const esp = await eda.lib_Device.get('bf11668af1944ff2a5dc0d239580fe12', sysLib);
  out.espDev = esp ? { name: esp.name, symbolUuid: esp.symbolUuid, footprintUuid: esp.footprintUuid, symbolSample: JSON.stringify(esp.symbol).slice(0, 600) } : null;
} catch (e) { out.espErr = e.message; }
return out;
