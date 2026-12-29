const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
const sys = '0819f05c4eef4c71ace90d822a990e87';
const out = {};
const dkeys = ['22P', '1x22P', '22P 2.54', 'HDR-F-2.54-1x22P', '\u6392\u6bcd 22P', '22P \u6392\u6bcd', 'F-22P'];
for (const k of dkeys) {
	try {
		const r = await eda.lib_Device.search(k, sys, undefined, undefined, 15, 1);
		out['dev:' + k] = (r || []).map((i) => ({ name: i.name, uuid: i.uuid, lcsc: i.supplierId, fp: i.footprintName || null }));
	} catch (e) { out['dev:' + k] = 'ERR:' + e.message; }
}
try {
	const r = await eda.lib_3DModel.search('22P', sys, undefined, 15, 1);
	out.model22 = (r || []).map((i) => ({ name: i.name, uuid: i.uuid }));
} catch (e) { out.model22 = 'ERR:' + e.message; }

await eda.pcb_PrimitiveComponent.delete(['47f693fc33284ecd']);
await new Promise((r) => setTimeout(r, 2000));
const rows = [];
const specs = [[3200, -2300, 0, 'J5'], [3200, -3100, 180, 'J9']];
for (const [x, y, rot, des] of specs) {
	const c = await eda.pcb_PrimitiveComponent.create({ libraryUuid: sys, uuid: 'd8e1efa089ce4f3eb522fbce2fd0fd9a' }, 1, x, y, rot, false);
	const id = c.getState_PrimitiveId();
	await eda.pcb_PrimitiveComponent.modify(id, { designator: des });
	await new Promise((r) => setTimeout(r, 2500));
	const ps = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id);
	const xs = ps.map((p) => p.getState_X());
	const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
	await eda.pcb_PrimitiveComponent.modify(id, { x: c.getState_X() + (x - mid) });
	await new Promise((r) => setTimeout(r, 1500));
	const ps2 = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id);
	const xs2 = ps2.map((p) => p.getState_X()).sort((a, b) => a - b);
	const gaps = [];
	for (let i = 0; i < xs2.length - 1; i++) gaps.push(Math.round(xs2[i + 1] - xs2[i]));
	rows.push({ des, id, pins: ps2.length, pitch: gaps[0], minX: xs2[0], maxX: xs2[xs2.length - 1], model3D: c.getState_Model3D() });
}
await eda.pcb_PrimitiveString.delete(['2af1181dcc316e1a']);
await new Promise((r) => setTimeout(r, 1000));
const lb = await eda.pcb_PrimitiveString.create(3, 3200, -2000, 'BTS7960', 'default', 80, 8, 5, 0, false, 0, false, false);
out.btsLabel = lb.getState_PrimitiveId();
await new Promise((r) => setTimeout(r, 1500));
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
out.rows = rows;
out.size = blob.size;
out.b64 = btoa(bin);
return out;