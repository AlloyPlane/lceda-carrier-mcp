const out = {};
try {
  const ms = [];
  let o = eda.lib_Device;
  while (o && o !== Object.prototype) { ms.push(...Object.getOwnPropertyNames(o)); o = Object.getPrototypeOf(o); }
  out.libDeviceMethods = [...new Set(ms)].filter((k) => typeof eda.lib_Device[k] === 'function');
} catch (e) {}
const pcbId = '45b4ad5bc6afc47c';
const t = await eda.dmt_EditorControl.openDocument(pcbId);
await eda.dmt_EditorControl.waitForDocumentReady(t, 20000);
await eda.dmt_EditorControl.activateDocument(t);
await new Promise((r) => setTimeout(r, 1000));
const comps = await eda.pcb_PrimitiveComponent.getAll();
out.n = comps.length;
const c0 = comps.find((c) => c.getState_Designator() === 'J1') || comps[0];
const ms = [];
let o = c0;
while (o && o !== Object.prototype) { ms.push(...Object.getOwnPropertyNames(o)); o = Object.getPrototypeOf(o); }
out.compMethods = [...new Set(ms)].filter((k) => k.startsWith('getState'));
out.sample = {};
for (const k of out.compMethods) {
  if (/Name|Uuid|Footprint|Device|Designator|Model/.test(k)) {
    try { out.sample[k] = c0[k](); } catch (e) { out.sample[k] = 'err:' + e.message; }
  }
}
// where did schematic open? check tabs by splitting
try { out.tree = JSON.stringify(await eda.dmt_EditorControl.getSplitScreenTree()); } catch (e) { out.treeErr = e.message; }
return out;
