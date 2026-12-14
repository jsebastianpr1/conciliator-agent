import urllib.request
import json

token = "REDACTED_SET_AXTEROID_TOKEN_ENV"
ws = "acc_yZvUK1Aw6y5TAVLD3Y"

terms = ["agrosuper", "ideal", "bredenmaster", "embrio", "embonor"]

for term in terms:
    url = f"https://services.axteroid.com/rec-docs?search={term}&page_size=5"
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + token, "x-ax-workspace": ws, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            data = json.loads(r.read().decode())
            cnt = data.get("count", 0)
            print(f"=== Termino '{term}': {cnt} facturas encontradas ===")
            seen_ruts = set()
            for doc in data.get("results", []):
                rut = doc.get("tax_id")
                supp = doc.get("supplier_name")
                if rut not in seen_ruts:
                    print(f"   -> Proveedor: {supp} | RUT: {rut}")
                    seen_ruts.add(rut)
    except Exception as e:
        print(f"Error {term}: {e}")
