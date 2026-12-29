const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
const sys = '0819f05c4eef4c71ace90d822a990e87';
await eda.pcb_PrimitiveComponent.delete(['acf1666c95c79835', '31c183d044c1792a']);
await new Promise((r) => setTimeout(r, 2000));
const rows = [];
const specs = [[3200, -2300, 'J5'], [3200, -3100, 'J9']];
for (const [x, y, des] of specs) {
	const c = await eda.pcb_PrimitiveComponent.create({ libraryUuid: sys, uuid: '086e0a471b35476e8e0c5636832a7ddd' }, 1, x, y, 0, false);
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
	rows.push({ des, id, pins: ps2.length, pitch: gaps[0], minX: xs2[0], maxX: xs2[xs2.length - 1], model3D: c.getState_Model3D(), fp: c.getState_Footprint() });
}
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
return { rows, size: blob.size, b64: btoa(bin) };