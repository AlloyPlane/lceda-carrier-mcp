import sys
from collections import Counter

path = sys.argv[1]
with open(path, "r", encoding="utf-8", errors="replace") as f:
    lines = [l.strip() for l in f]

ents = []
cur = None
i = 0
while i + 1 < len(lines):
    code, val = lines[i], lines[i + 1]
    i += 2
    if code == "0":
        if val == "VERTEX":
            if cur is not None and cur["type"] == "POLYLINE":
                cur["verts"].append([None, None])
            continue
        if val == "SEQEND":
            if cur is not None:
                ents.append(cur)
            cur = None
            continue
        if cur is not None:
            ents.append(cur)
        cur = {"type": val, "layer": None, "verts": [], "closed": False}
    elif cur is not None:
        if code == "8":
            cur["layer"] = val
        elif code == "70" and cur["type"] == "POLYLINE" and not cur["verts"]:
            cur["closed"] = bool(int(val) & 1)
        elif code == "10" and cur["verts"]:
            cur["verts"][-1][0] = float(val)
        elif code == "20" and cur["verts"]:
            cur["verts"][-1][1] = float(val)
if cur is not None:
    ents.append(cur)

polys = [e for e in ents if e["type"] == "POLYLINE" and e["verts"] and e["verts"][0][0] is not None]
print("polylines:", len(polys), "layers:", Counter(e["layer"] for e in polys))

for layer in ("PADLAYER_TOP", "Layer_125", "LAYNR8", "Top"):
    grp = [e for e in polys if e["layer"] == layer]
    sizes = []
    for e in grp:
        xs = [v[0] for v in e["verts"]]
        ys = [v[1] for v in e["verts"]]
        sizes.append((round(max(xs) - min(xs), 2), round(max(ys) - min(ys), 2), len(e["verts"])))
    print(layer, "n=", len(grp), "size histogram:", Counter(sizes).most_common(8))