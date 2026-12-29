function protoNames(o) {
  const s = new Set();
  while (o && o !== Object.prototype) {
    for (const n of Object.getOwnPropertyNames(o)) if (n !== 'constructor') s.add(n);
    o = Object.getPrototypeOf(o);
  }
  return [...s];
}
const out = {};
for (const ns of ['dmt_Project', 'dmt_Board', 'dmt_Pcb', 'dmt_Schematic', 'lib_Cbb', 'dmt_Team', 'lib_LibrariesList']) {
  out[ns] = protoNames(eda[ns]);
}
out.cbbCreateSrc = eda.lib_Cbb.create.toString().slice(0, 500);
out.cbbSearchSrc = eda.lib_Cbb.search.toString().slice(0, 400);
return out;
