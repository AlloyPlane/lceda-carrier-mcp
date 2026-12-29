function protoNames(o) {
  const s = new Set();
  while (o && o !== Object.prototype) {
    for (const n of Object.getOwnPropertyNames(o)) if (n !== 'constructor') s.add(n);
    o = Object.getPrototypeOf(o);
  }
  return [...s];
}
const out = {};
for (const ns of ['pcb_Document', 'sch_PrimitiveText', 'sch_PrimitiveObject', 'sch_Net', 'sch_Netlist', 'lib_Device', 'dmt_SelectControl']) {
  out[ns] = protoNames(eda[ns]);
}
const sysLib = '0819f05c4eef4c71ace90d822a990e87';
let devs = [];
try {
  const r = await eda.lib_Device.search('1X08P', sysLib, undefined, 20, 1);
  devs = (r || []).slice(0, 10).map((d) => ({ uuid: d.uuid, name: d.name, fp: d.footprintName, sym: d.symbolName }));
} catch (e) { devs = ['ERR ' + e.message]; }
out.devs1X08 = devs;
try {
  const r2 = await eda.lib_Device.search('2.54', sysLib, undefined, 30, 1);
  out.devs254 = (r2 || []).filter((d) => /1X0[468]P|1x0[468]p/i.test(d.name || '')).slice(0, 12).map((d) => ({ uuid: d.uuid, name: d.name, fp: d.footprintName }));
} catch (e) { out.devs254 = 'ERR ' + e.message; }
return out;
