import urllib.request
import json

token = "REDACTED_SET_AXTEROID_TOKEN_ENV"
ws = "acc_yZvUK1Aw6y5TAVLD3Y"

# Muestrear facturas para listar proveedores
url = "https://services.axteroid.com/rec-docs?date__gte=2026-09-01&page_size=100"
req = urllib.request.Request(url, headers={"Authorization": "Bearer " + token, "x-ax-workspace": ws, "Accept": "application/json"})
with urllib.request.urlopen(req) as r:
    data = json.loads(r.read().decode())
    sups = {}
    for doc in data.get("results", []):
        sups[doc.get("tax_id")] = doc.get("supplier_name")
    for rut, name in sorted(sups.items(), key=lambda x: str(x[1])):
        print(f"RUT: {rut} | {name}")
