const out = {};
try {
  const ms = [];
  let o = eda.dmt_EditorControl;
  while (o && o !== Object.prototype) { ms.push(...Object.getOwnPropertyNames(o)); o = Object.getPrototypeOf(o); }
  out.editorMethods = [...new Set(ms)].filter((k) => typeof eda.dmt_EditorControl[k] === 'function');
} catch (e) { out.e1 = e.message; }
try { out.tabs = await eda.dmt_EditorControl.getAllTabsInfo(); } catch (e) { out.tabsErr = e.message; }
try {
  const comps = await eda.sch_PrimitiveComponent.getAll(undefined, true);
  out.allComp = (comps || []).map((c) => ({ id: c.getState_PrimitiveId(), des: typeof c.getState_Designator === 'function' ? c.getState_Designator() : null, x: c.getState_X(), y: c.getState_Y(), uuid: typeof c.getState_ComponentUuid === 'function' ? c.getState_ComponentUuid() : null, fp: typeof c.getState_Footprint === 'function' ? c.getState_Footprint() : null }));
} catch (e) { out.cErr = e.message; }
try {
  const d = await eda.lib_Device.getByUuid('bf11668af1944ff2a5dc0d239580fe12', '0819f05c4eef4c71ace90d822a990e87');
  out.dev = d ? { uuid: d.uuid, name: d.name, libraryUuid: d.libraryUuid, symbol: d.symbol, footprint: d.footprint } : d;
} catch (e) { out.dErr = e.message; }
return out;
