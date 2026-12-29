const sysLib = '0819f05c4eef4c71ace90d822a990e87';
const out = {};
for (const q of ['8P', '6P', '10P']) {
  try {
    const r = await eda.lib_Device.search(q, sysLib, undefined, 200, 1);
    out[q] = (r || []).filter((d) => /HDR-TH_.*P-P2\.54-V-F/.test(d.footprintName || '')).slice(0, 12).map((d) => ({ name: d.name, lcsc: d.supplierId, fp: d.footprintName, uuid: d.uuid }));
  } catch (e) { out[q] = String(e.message); }
}
return out;
