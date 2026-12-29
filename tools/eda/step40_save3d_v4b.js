const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
await eda.dmt_EditorControl.activateDocument(tabId);
await new Promise((r) => setTimeout(r, 3000));
const f = await eda.pcb_ManufactureData.get3DFile('carrier_3d_v4', 'step', ['Component Model'], 'Outfit', true);
if (!f) return { error: 'no file' };
const path = 'D:/lceda-data/projects/carrier_all_in_one_3d_v4.step';
let saved = null, err = null;
try { saved = await eda.sys_FileSystem.saveFileToFileSystem(path, f, undefined, true); } catch (e) { err = e.message; }
return { saved, err, size: f.size, path };
