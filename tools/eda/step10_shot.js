const tabId = '45b4ad5bc6afc47c@419e20a7275789b1a837109057761b6bda34883981c086b0035fe650f7efeb80';
await eda.dmt_EditorControl.activateDocument(tabId);
await new Promise((r) => setTimeout(r, 1000));
const bounds = await eda.dmt_EditorControl.zoomToAllPrimitives(tabId);
await new Promise((r) => setTimeout(r, 3000));
const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(tabId);
if (!blob) return { error: 'no image blob', bounds };
const buf = await blob.arrayBuffer();
const bytes = new Uint8Array(buf);
let bin = ''; const chunk = 0x8000;
for (let i = 0; i < bytes.length; i += chunk) { bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)); }
const b64 = btoa(bin);
return { size: blob.size, type: blob.type, bounds, b64 };