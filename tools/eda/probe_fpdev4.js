const sysLib = '0819f05c4eef4c71ace90d822a990e87';
const out = {};
for (const q of ['1X08PIN', '1X06PIN', '1X10PIN', '排母']) {
  try {
    const r = await eda.lib_Device.search(q, sysLib, undefined, undefined, 200, 1);
    const arr = r || [];
    out[q] = { n: arr.length, matched: arr.filter((d) => /P2\.54/.test(d.footprintName || '') || /排母/.test(d.name)).slice(0, 20).map((d) => ({ name: d.name, lcsc: d.supplierId, fp: d.footprintName, uuid: d.uuid })), first5: arr.slice(0, 5).map((d) => ({ name: d.name, fp: d.footprintName })) };
  } catch (e) { out[q] = String(e.message); }
}
return out;
