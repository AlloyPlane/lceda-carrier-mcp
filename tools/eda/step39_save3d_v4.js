const f = await eda.pcb_ManufactureData.get3DFile('carrier_3d_v4', 'step', ['Component Model'], 'Outfit', true);
if (!f) return { error: 'no file' };
const path = 'D:/lceda-data/projects/carrier_all_in_one_3d_v4.step';
let saved = null, err = null;
try { saved = await eda.sys_FileSystem.saveFileToFileSystem(path, f, undefined, true); } catch (e) { err = e.message; }
return { saved, err, size: f.size, path };