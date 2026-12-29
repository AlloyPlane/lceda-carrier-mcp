const sysLib = '0819f05c4eef4c71ace90d822a990e87';
const out = {};
for (const q of ['8P', '排母8', '1X8', '1x8', 'PM2.54-1X08', '6P']) {
  try {
    const r = await eda.lib_Device.search(q, sysLib, undefined, 40, 1);
    out[q] = { n: r ? r.length : null, sample: (r || []).slice(0, 15).map((d) => ({ name: d.name, lcsc: d.supplierId, fp: d.footprintName })) };
  } catch (e) { out[q] = String(e.message); }
}
// also try lib_Footprint search to see API for finding devices by footprint
try {
  const ms = []; let o = eda.lib_Footprint;
  while (o && o !== Object.prototype) { ms.push(...Object.getOwnPropertyNames(o)); o = Object.getPrototypeOf(o); }
  out.libFpMethods = [...new Set(ms)].filter((k) => typeof eda.lib_Footprint[k] === 'function');
} catch (e) {}
return out;
