const sysLib = '0819f05c4eef4c71ace90d822a990e87';
const qs = ['8P排母', '排母 8', '1*8P', '1*8', '6P排母', '1*6P', '单排母'];
const results = await Promise.all(qs.map((q) => eda.lib_Device.search(q, sysLib, undefined, undefined, 100, 1).then((r) => r || []).catch(() => [])));
const cands = { 8: [], 6: [] };
for (const arr of results) {
  for (const d of arr) {
    const fp = d.footprintName || '';
    if (/8P-P2\.54/.test(fp) && !/L\d|90/.test(fp) && !cands[8].some((x) => x.fp === fp)) cands[8].push({ name: d.name, lcsc: d.supplierId, fp, uuid: d.uuid });
    if (/6P-P2\.54/.test(fp) && !/R2|L\d|90/.test(fp) && !cands[6].some((x) => x.fp === fp)) cands[6].push({ name: d.name, lcsc: d.supplierId, fp, uuid: d.uuid });
  }
}
return { c8: cands[8].slice(0, 15), c6: cands[6].slice(0, 15) };
