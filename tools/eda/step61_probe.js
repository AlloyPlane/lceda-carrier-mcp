const t0 = Date.now();
const out = {};
try { out.doc = await eda.dmt_EditorControl.getCurrentDocumentInfo ? await eda.dmt_EditorControl.getCurrentDocumentInfo() : 'no method'; } catch (e) { out.docErr = e.message; }
try {
  const comps = await eda.sch_PrimitiveComponent.getAll();
  out.compCount = comps ? comps.length : null;
  if (comps && comps.length) {
    out.comps = comps.slice(0, 5).map((c) => ({ id: c.getState_PrimitiveId(), des: c.getState_Designator ? c.getState_Designator() : null, x: c.getState_X(), y: c.getState_Y() }));
    const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(comps[0].getState_PrimitiveId());
    out.pinCount = pins ? pins.length : null;
    if (pins && pins.length) {
      const ms = [];
      let o = pins[0];
      while (o && o !== Object.prototype) { ms.push(...Object.getOwnPropertyNames(o)); o = Object.getPrototypeOf(o); }
      out.pinMethods = [...new Set(ms)].filter((k) => k.startsWith('getState'));
      out.p0 = { x: pins[0].getState_X(), y: pins[0].getState_Y() };
    }
  }
} catch (e) { out.compErr = e.message; }
out.ms = Date.now() - t0;
return out;
