const projUuid = '419e20a7275789b1a837109057761b6bda34883981c086b0035fe650f7efeb80';
const pcbUuid = '45b4ad5bc6afc47c';
let opened = null, err = null;
try { opened = await eda.dmt_Project.openProject(projUuid); } catch (e) { err = e.message; }
await new Promise((r) => setTimeout(r, 4000));
const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 20000);
await eda.dmt_EditorControl.activateDocument(tabId);
await new Promise((r) => setTimeout(r, 1000));
await eda.dmt_EditorControl.zoomToAllPrimitives(tabId);
return { opened, err, tabId };
