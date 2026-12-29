const hits = [];
for (const k of Object.getOwnPropertyNames(eda)) {
  if (/doc|api|help/i.test(k)) hits.push(k + ':' + typeof eda[k]);
}
let protoExtra = [];
let o = Object.getPrototypeOf(eda);
while (o && o !== Object.prototype) { protoExtra.push(...Object.getOwnPropertyNames(o)); o = Object.getPrototypeOf(o); }
const sysHelp = eda.sys_Help ? Object.getOwnPropertyNames(Object.getPrototypeOf(eda.sys_Help) || {}) : [];
const r = { hits, protoExtra: protoExtra.filter((n) => /doc|api/i.test(n)), sysHelp };
if (eda.sys_Help) {
  for (const m of sysHelp) {
    if (typeof eda.sys_Help[m] === 'function' && /doc|api|search/i.test(m)) {
      try { r['call_' + m] = JSON.stringify(await eda.sys_Help[m]('PCB_Document.autoRouting')).slice(0, 800); } catch (e) { r['call_' + m] = 'ERR ' + e.message; }
    }
  }
}
return r;
