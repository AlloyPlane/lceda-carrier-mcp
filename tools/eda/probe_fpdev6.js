const sysLib = '0819f05c4eef4c71ace90d822a990e87';
const qs = ['1x8p排母', '8P排母', '8p排母', '6P排母', '1x6排母', '排母1X8'];
const results = await Promise.all(qs.map((q) => eda.lib_Device.search(q, sysLib, undefined, undefined, 60, 1).then((r) => ({ q, r: r || [] })).catch((e) => ({ q, err: e.message }))));
const found = { 8: [], 6: [] };
for (const item of results) {
  for (const d of item.r || []) {
    const fp = d.footprintName || '', lcsc = d.supplierId || '';
    if (/^C99/.test(lcsc)) continue;
    if (/^HDR-TH_8P-P2\.54-V-F(-R1-C8.*)?$/.test(fp) && !found[8].some((x) => x.lcsc === lcsc) && found[8].length < 8) found[8].push({ name: d.name, lcsc, fp });
    if (/^HDR-TH_6P-P2\.54-V-F(-R1-C6.*)?$/.test(fp) && !found[6].some((x) => x.lcsc === lcsc) && found[6].length < 8) found[6].push({ name: d.name, lcsc, fp });
  }
}
return { found, counts: results.map((x) => [x.q, x.r ? x.r.length : x.err]) };
