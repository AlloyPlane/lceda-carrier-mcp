const sysLib = '0819f05c4eef4c71ace90d822a990e87';
const out = {};
for (const q of ['8P', '6P', '10P', '22P']) {
  try {
    const r = await eda.lib_Device.search(q, sysLib, undefined, undefined, 200, 1);
    out[q] = { total: r ? r.length : 0, female: (r || []).filter((d) => /HDR-TH.*P-P2\.54.*F/.test(d.footprintName || '') && !/R-A|H-A|90/.test(d.footprintName)).slice(0, 8).map((d) => ({ name: d.name, lcsc: d.supplierId, fp: d.footprintName, uuid: d.uuid })) };
  } catch (e) { out[q] = String(e.message); }
}
return out;
