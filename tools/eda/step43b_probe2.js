const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
const strs = await eda.pcb_PrimitiveString.getAll();
const s0 = strs[0];
const protoS = Object.getOwnPropertyNames(Object.getPrototypeOf(s0)).filter((n) => n.startsWith('get'));
const st = {};
for (const name of protoS) { try { const v = s0[name](); if (typeof v !== 'object' || v === null) st[name] = v; } catch (e) {} }
const strList = [];
for (const s of strs) {
  const row = { id: s.getState_PrimitiveId(), x: s.getState_X(), y: s.getState_Y() };
  for (const name of protoS) { try { const v = s[name](); if (typeof v === 'string' || typeof v === 'number') row[name.replace('getState_', '')] = v; } catch (e) {} }
  strList.push(row);
}
const ps = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId('76165e213020ed5f');
const p0 = ps[0];
const protoP = Object.getOwnPropertyNames(Object.getPrototypeOf(p0)).filter((n) => n.startsWith('get'));
const pList = ps.map((p) => { const r = {}; for (const n of protoP) { try { const v = p[n](); if (typeof v !== 'object' || v === null) r[n.replace('getState_', '')] = v; } catch (e) {} } return r; });
return { protoS, st, strList, protoP, pList, createApi: eda.pcb_PrimitiveString.create.toString().slice(0, 300) };
