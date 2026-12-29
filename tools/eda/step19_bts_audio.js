const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
const sys = '0819f05c4eef4c71ace90d822a990e87';

await eda.pcb_PrimitiveComponent.delete(['7560abe2afc9ad3b']);
await new Promise((r) => setTimeout(r, 2000));
const term = await eda.pcb_PrimitiveComponent.create({ libraryUuid: sys, uuid: '3b8f324d97a84166af6603730ec651a4' }, 1, 3200, -2700, 0, false);
const tid = term.getState_PrimitiveId();
await eda.pcb_PrimitiveComponent.modify(tid, { designator: 'J5' });
await new Promise((r) => setTimeout(r, 3000));
const tp = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(tid);
const txs = tp.map((p) => p.getState_X());
const c = (Math.min(...txs) + Math.max(...txs)) / 2;
const cur = term.getState_X();
await eda.pcb_PrimitiveComponent.modify(tid, { x: cur + (3200 - c) });
await new Promise((r) => setTimeout(r, 2000));

await eda.pcb_PrimitiveString.delete(['4d20bf0e61bbbb2f', '5eeb6ee0ee796707', '77f808157665b45f']);
await new Promise((r) => setTimeout(r, 1500));
const labels = [
	[600, -3780, 'ICS43434+MAX98357', 60],
	[2000, -3780, 'ES8311+NS4150B', 60],
	[3400, -3780, 'ES7210+ES8311+NS4150B', 55]
];
const lids = [];
for (const [x, y, text, fs] of labels) {
	const t = await eda.pcb_PrimitiveString.create(3, x, y, text, 'default', fs, 8, 5, 0, false, 0, false, false);
	lids.push({ text, id: t.getState_PrimitiveId() });
}
await new Promise((r) => setTimeout(r, 2000));
await eda.pcb_Document.save();
await new Promise((r) => setTimeout(r, 1500));
const tp2 = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(tid);
const xs2 = tp2.map((p) => p.getState_X());
return { tabId, J5id: tid, J5pins: tp2.length, J5bbox: { minX: Math.min(...xs2), maxX: Math.max(...xs2) }, labels: lids };