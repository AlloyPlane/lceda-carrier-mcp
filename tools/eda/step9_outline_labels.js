const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
await new Promise((r) => setTimeout(r, 1500));

await eda.pcb_PrimitiveComponent.modify('7c409d186052e3ea', { x: 1800 });
await eda.pcb_PrimitiveComponent.modify('c556af9afb2611ef', { x: 1800 });
await new Promise((r) => setTimeout(r, 2500));

const poly = eda.pcb_MathPolygon.createPolygon([-250, -200, 'L', 4250, -200, 4250, -4400, -250, -4400, -250, -200]);
const outline = await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false);
await new Promise((r) => setTimeout(r, 1500));

const labels = [
	[1800, -380, 'ESP32-S3 DevKitC-1', 80],
	[600, -2480, 'MPU6050', 80],
	[1800, -2480, 'PCA9685', 80],
	[3200, -2480, 'BTS7960', 80],
	[600, -3780, 'AUDIO-A', 80],
	[2000, -3780, 'AUDIO-B', 80],
	[3400, -3780, 'AUDIO-AEC', 80],
	[3550, -420, '\u6269\u5c55\u677f\u5168\u5bb6\u798f', 110],
	[3550, -640, 'PILOT v0.1 \u673a\u68b0\u5e03\u5c40', 60],
	[3550, -800, '\u8fde\u7ebf\u5f85\u5b9a wiring TBD', 55],
	[2000, -4250, '\u97f3\u9891\u5361\u69fd 1x10 \u5f85\u5b9e\u7269\u6838\u5b9e', 55]
];
const labelIds = [];
for (const [x, y, text, fs] of labels) {
	const t = await eda.pcb_PrimitiveString.create(3, x, y, text, 'default', fs, 8, 5, 0, false, 0, false, false);
	labelIds.push({ text, id: t.getState_PrimitiveId() });
}
await new Promise((r) => setTimeout(r, 2000));
await eda.pcb_Document.save();
await new Promise((r) => setTimeout(r, 2000));
return { tabId, outlineId: outline.getState_PrimitiveId(), labelCount: labelIds.length, labelIds };