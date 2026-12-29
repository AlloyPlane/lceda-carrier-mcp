// Intermediate Representation (IR) builder for carrier boards.
// Pure function module: no fs access, no EDA bridge calls, no side effects.
import { validateWiringTable, computeLayout, HIGH_CURRENT_NETS } from './wiring.mjs';

function toPackMap(packMap) {
  let m = packMap && packMap.byId !== undefined ? packMap.byId : packMap;
  if (m instanceof Map) return m;
  if (m && typeof m === 'object') return new Map(Object.entries(m));
  return new Map();
}

export function buildIR(plan, packMap) {
  const byId = toPackMap(packMap);
  const v = validateWiringTable(plan, byId);
  if (!v.ok) {
    return {
      ok: false,
      irVersion: '1.0',
      errors: v.errors,
      issues: v.issues || [],
      warnings: v.warnings || []
    };
  }

  const p = v.normalizedPlan || v.resolved.normalizedPlan || plan;
  const { opts, slotResolved } = v.resolved;
  const layout = computeLayout(p, slotResolved, opts);

  // Assign designators and schematic positions (same rule as lib/build.mjs)
  try {
    const usedDes = new Set();
    for (const [i, pl] of layout.placementsOut.entries()) {
      const sp = slotResolved.find((x) => x.index === pl.slotIndex).plan;
      const des = sp.designators && sp.designators[pl.subKey] ? sp.designators[pl.subKey] : 'J' + (i + 1);
      if (usedDes.has(des)) throw new Error('位号重复: ' + des);
      usedDes.add(des);
      pl.designator = des;
      pl.schX = 1800 + (i % 5) * 1800;
      pl.schY = 1200 + Math.floor(i / 5) * 900;
    }
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    return {
      ok: false,
      irVersion: '1.0',
      errors: [msg],
      issues: [{ path: 'slots', code: 'DUPLICATE_DESIGNATOR', message: msg }],
      warnings: v.warnings
    };
  }

  const placements = layout.placementsOut;
  const desMap = new Map(placements.map((pl) => [pl.slotId + '#' + pl.subKey, pl.designator]));
  const desOf = (slotId, subKey) => desMap.get(slotId + '#' + subKey);

  const components = placements.map((pl) => ({
    refKey: pl.slotId + '#' + pl.subKey,
    slotId: pl.slotId,
    subKey: pl.subKey,
    designator: pl.designator,
    lcsc: pl.lcsc,
    deviceUuid: pl.deviceUuid,
    libraryUuid: pl.libraryUuid,
    pinCount: pl.pinCount,
    rotation: pl.rotation || 0,
    schX: pl.schX,
    schY: pl.schY
  }));

  const nets = [];
  const expectedNets = [];
  for (const n of v.resolved.resolvedNets) {
    const pins = [];
    const refs = [];
    for (const rp of n.pins) {
      const designator = desOf(rp.slotId, rp.subKey);
      pins.push({ designator, pinNumber: rp.pinNumber });
      refs.push(designator + '.' + rp.pinNumber);
      expectedNets.push({ designator, pinNumber: rp.pinNumber, net: n.name });
    }
    nets.push({ name: n.name, pins, refs });
  }

  const unverifiedSlots = slotResolved
    .filter((e) => e.pack.pinoutVerified === false || e.pack.mechanicsVerified === false)
    .map((e) => ({
      slotId: e.plan.id,
      pack: e.pack.id,
      pinoutVerified: e.pack.pinoutVerified !== false,
      mechanicsVerified: e.pack.mechanicsVerified !== false
    }));

  return {
    ok: true,
    irVersion: '1.0',
    sourceFormat: 'wiring-table-v1',
    project: {
      name: p.projectName,
      description: p.description || '',
      boardOutlineMm: p.boardOutlineMm || null,
      marginMm: layout.marginMm,
      suggestedBoardMm: layout.suggestedBoardMm,
      options: opts
    },
    components,
    placements,
    nets,
    expectedNets,
    safety: {
      highCurrentNets: [...HIGH_CURRENT_NETS],
      unverifiedSlots,
      allowUnverifiedPinout: Boolean(opts.allowUnverifiedPinout),
      allowProvisionalMechanics: Boolean(opts.allowProvisionalMechanics)
    },
    meta: {
      generatedAt: new Date().toISOString(),
      generator: 'lceda-carrier-mcp'
    }
  };
}
