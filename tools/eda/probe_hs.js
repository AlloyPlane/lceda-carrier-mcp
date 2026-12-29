const out = {};
const sysLib = '0819f05c4eef4c71ace90d822a990e87';
try {
  const r = await eda.lib_Device.search('PM2.54', sysLib, undefined, 100, 1);
  out.pmDevices = (r || []).map((d) => ({ name: d.name, lcsc: d.supplierId, fp: d.footprintName, uuid: d.uuid }))
    .filter((d) => /HDR-TH.*V-F/.test(d.fp || '')).slice(0, 40);
} catch (e) { out.pmErr = e.message; }
// fallback: search female header by keyword '排母' won't work? try 'PM' filter
if (!out.pmDevices || out.pmDevices.length < 6) {
  try {
    const r = await eda.lib_Device.search('2.54-1X', sysLib, undefined, 100, 1);
    out.pm2 = (r || []).map((d) => ({ name: d.name, lcsc: d.supplierId, fp: d.footprintName, uuid: d.uuid })).slice(0, 40);
  } catch (e) { out.pm2Err = e.message; }
}
// create scratch project in headless session
const team = 'C:\\Users\\Public\\Documents\\LCEDA-Pro\\projects'; // @内部 临时核对工程目录，按需改成你自己电脑的 LCEDA-Pro projects 路径
const puuid = await eda.dmt_Project.createProject('TMP_模块脚号核对', 'TMP_PINCHECK_' + Date.now().toString().slice(-6), team, undefined, '临时核对', 1, 'eprj3');
await eda.dmt_Project.openProject(puuid);
await new Promise((r) => setTimeout(r, 2500));
const b = (await eda.dmt_Board.getAllBoardsInfo())[0];
const pageUuid = b.schematic.page[0].uuid;
const schUuid = b.schematic.uuid;
const pcbUuid = b.pcb.uuid;
let t = await eda.dmt_EditorControl.openDocument(pageUuid);
await eda.dmt_EditorControl.waitForDocumentReady(t, 20000);
await eda.dmt_EditorControl.activateDocument(t);
await new Promise((r) => setTimeout(r, 800));
const kvDev = await eda.lib_Device.getByLcscIds(['C2975001'], sysLib);
const kd = Array.isArray(kvDev) ? kvDev[0] : kvDev;
out.kvDev = kd ? { name: kd.name, symbolUuid: kd.symbolUuid } : null;
const c = await eda.sch_PrimitiveComponent.create(kd, 1500, 2000, undefined, 0, false, true, true);
await new Promise((r) => setTimeout(r, 800));
await eda.sch_PrimitiveComponent.modify(c.getState_PrimitiveId(), { designator: 'J5' });
const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId());
out.schPins = pins.map((p) => ({ num: p.getState_PinNumber(), name: p.getState_PinName(), x: p.getState_X(), y: p.getState_Y(), rot: p.getState_Rotation(), len: p.getState_PinLength() }));
for (const p of pins) {
  const dir = p.getState_Rotation() === 0 ? 1 : p.getState_Rotation() === 180 ? -1 : 0;
  const dx = dir !== 0 ? dir * 30 : 0;
  const dy = dx === 0 ? (p.getState_Rotation() === 90 ? 30 : -30) : 0;
  await eda.sch_PrimitiveWire.create([[p.getState_X(), p.getState_Y(), p.getState_X() + dx, p.getState_Y() + dy]], 'K' + p.getState_PinNumber());
}
await eda.sch_Document.save();
await new Promise((r) => setTimeout(r, 1200));
let tp = await eda.dmt_EditorControl.openDocument(pcbUuid);
await eda.dmt_EditorControl.waitForDocumentReady(tp, 20000);
await eda.dmt_EditorControl.activateDocument(tp);
await new Promise((r) => setTimeout(r, 800));
out.imp = await eda.pcb_Document.importChanges(schUuid, true);
await new Promise((r) => setTimeout(r, 1500));
const pc = (await eda.pcb_PrimitiveComponent.getAll())[0];
const pads = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(pc.getState_PrimitiveId());
out.pcbPads = pads.map((p) => ({ padNumber: p.getState_PadNumber(), net: p.getState_Net(), x: p.getState_X(), y: p.getState_Y(), rot: pc.getState_Rotation(), anchorX: pc.getState_X(), anchorY: pc.getState_Y() }));
return out;
