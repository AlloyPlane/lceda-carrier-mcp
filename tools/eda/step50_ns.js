const out = {};
for (const k of Object.keys(eda)) {
  if (/lib|module|reuse|block|save/i.test(k)) out[k] = Object.getOwnPropertyNames(Object.getPrototypeOf(eda[k]) || {}).filter((n) => n !== 'constructor').slice(0, 40);
}
return { topKeys: Object.keys(eda), matched: out };
