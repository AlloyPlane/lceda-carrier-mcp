function protoNames(o) {
  const s = new Set();
  while (o && o !== Object.prototype) {
    for (const n of Object.getOwnPropertyNames(o)) if (n !== 'constructor') s.add(n);
    o = Object.getPrototypeOf(o);
  }
  return [...s];
}
const out = {};
for (const ns of ['sys_HeaderMenu', 'sys_ShortcutKey', 'sys_FileManager', 'sch_Document', 'sch_PrimitiveComponent', 'sch_PrimitivePin', 'sch_PrimitiveWire']) {
  out[ns] = protoNames(eda[ns]);
}
for (const m of protoNames(eda.sys_HeaderMenu)) {
  try { out['src_' + m] = eda.sys_HeaderMenu[m].toString().slice(0, 220); } catch (e) {}
}
return out;
