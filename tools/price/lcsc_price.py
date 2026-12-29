import json, re, subprocess, sys, urllib.parse

keys = sys.argv[1:]
for k in keys:
    url = 'https://so.szlcsc.com/global.html?k=' + urllib.parse.quote(k, safe='')
    out = subprocess.run(['curl.exe', '-s', '--ssl-no-revoke', '--max-time', '40', url], capture_output=True, text=True, encoding='utf-8', errors='replace').stdout
    m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', out, re.S)
    print('===', k)
    if not m:
        print('no NEXT_DATA len', len(out))
        continue
    d = json.loads(m.group(1))
    sr = (d['props']['pageProps'].get('soData') or {}).get('searchResult') or {}
    lst = sr.get('productRecordList') or []
    print('count', sr.get('totalCount'), 'shown', len(lst))
    for rec in lst[:8]:
        v = rec.get('productVO') or {}
        prices = [(p['startPurchasedNumber'], p['productPrice']) for p in (v.get('productPriceList') or [])]
        print(json.dumps({
            'code': v.get('productCode'), 'model': v.get('productModel'),
            'brand': v.get('productGradePlateName'), 'struct': (rec.get('paramLinkedMap') or {}),
            'stock': v.get('stockNumber'), 'minBuy': v.get('minBuyNumber'),
            'sales': v.get('recentlySalesCount'), 'smt': v.get('smtLabel'),
            'prices': prices, 'id': v.get('productId')
        }, ensure_ascii=True))
