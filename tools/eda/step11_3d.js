const f = await eda.pcb_ManufactureData.get3DFile('carrier_all_in_one_3d', 'step', ['Component Model', 'Silkscreen'], 'Outfit', true);
if (!f) return { error: 'no 3d file' };
const buf = await f.arrayBuffer();
const bytes = new Uint8Array(buf);
let bin = ''; const chunk = 0x8000;
for (let i = 0; i < bytes.length; i += chunk) { bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)); }
return { name: f.name, size: f.size, b64: btoa(bin) };