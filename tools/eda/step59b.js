const out = {};
let o = eda.sys_ExternalApi, names = new Set();
while (o && o !== Object.prototype) { Object.getOwnPropertyNames(o).forEach((n) => names.add(n)); o = Object.getPrototypeOf(o); }
out.names = [...names];
for (const n of out.names) {
  if (typeof eda.sys_ExternalApi[n] === 'function') out[n] = eda.sys_ExternalApi[n].toString().slice(0, 200);
}
return out;
