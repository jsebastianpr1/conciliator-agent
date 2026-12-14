import urllib.request
import json

token = "REDACTED_SET_AXTEROID_TOKEN_ENV"
ws = "acc_yZvUK1Aw6y5TAVLD3Y"

suppliers_found = {}
for p in range(30, 60):
    url = f"https://services.axteroid.com/rec-docs?page={p}&page_size=100"
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + token, "x-ax-workspace": ws, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req) as resp:
            data = json.loads(resp.read().decode())
            for d in data.get("results", []):
                suppliers_found[d.get("tax_id")] = d.get("supplier_name", "")
    except Exception as e:
        break

for rut, name in suppliers_found.items():
    if "procter" in name.lower() or "gamble" in name.lower():
        print(f"ENCONTRADO: {name} -> RUT: {rut}")
