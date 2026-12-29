const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
const sys = '0819f05c4eef4c71ace90d822a990e87';
const all = await eda.pcb_PrimitiveComponent.getAll();
const info = all.map((c) => ({ id: c.getState_PrimitiveId(), des: c.getState_Designator(), x: c.getState_X(), y: c.getState_Y(), fp: (c.getState_Footprint() || {}).name }));
const vtc = info.filter((i) => i.fp && i.fp.indexOf('KF2EDGVTC') >= 0);
let kvch = info.filter((i) => i.fp && i.fp.indexOf('KVCH') >= 0);
const deleted = [];
if (vtc.length) {
	await eda.pcb_PrimitiveComponent.delete(vtc.map((i) => i.id));
	deleted.push(...vtc.map((i) => i.id));
	await new Promise((r) => setTimeout(r, 2000));
}
if (kvch.length > 1) {
	const extra = kvch.slice(1).map((i) => i.id);
	await eda.pcb_PrimitiveComponent.delete(extra);
	deleted.push(...extra);
	kvch = kvch.slice(0, 1);
	await new Promise((r) => setTimeout(r, 2000));
}
let created = null;
if (kvch.length === 0) {
	const c = await eda.pcb_PrimitiveComponent.create({ libraryUuid: sys, uuid: '85f86fbacaa049d8a00be619cccdafcb' }, 1, 3200, -2550, 0, false);
	const id = c.getState_PrimitiveId();
	await eda.pcb_PrimitiveComponent.modify(id, { designator: 'J5' });
	await new Promise((r) => setTimeout(r, 2500));
	const ps = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id);
	const xs = ps.map((p) => p.getState_X());
	const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
	await eda.pcb_PrimitiveComponent.modify(id, { x: c.getState_X() + (3200 - mid) });
	created = id;
	await new Promise((r) => setTimeout(r, 1500));
}
const all2 = await eda.pcb_PrimitiveComponent.getAll();
const info2 = all2.map((c) => ({ id: c.getState_PrimitiveId(), des: c.getState_Designator(), x: c.getState_X(), y: c.getState_Y(), fp: (c.getState_Footprint() || {}).name }));
await eda.pcb_Document.save();
await new Promise((r) => setTimeout(r, 1500));
await eda.dmt_EditorControl.activateDocument(tabId);
await eda.dmt_EditorControl.zoomToAllPrimitives(tabId);
await new Promise((r) => setTimeout(r, 2500));
const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(tabId);
const buf = await blob.arrayBuffer();
const bytes = new Uint8Array(buf);
let bin = ''; const chunk = 0x8000;
for (let i = 0; i < bytes.length; i += chunk) { bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)); }
return { before: info, deleted, created, after: info2, size: blob.size, b64: btoa(bin) };