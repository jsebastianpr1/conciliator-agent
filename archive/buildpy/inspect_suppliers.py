import urllib.request
import ssl
import json

token = "REDACTED_SET_AXTEROID_TOKEN_ENV"
base_url = "https://services.axteroid.com"
acc_id = "acc_yZvUK1Aw6y5TAVLD3Y"

ctx = ssl.create_default_context()
url = f"{base_url}/suppliers"
headers = {
    "User-Agent": "Axteroid-Client/1.0",
    "Authorization": f"Bearer {token}",
    "x-ax-workspace": acc_id,
    "Accept": "application/json"
}
req = urllib.request.Request(url, headers=headers)
with urllib.request.urlopen(req, context=ctx, timeout=10) as resp:
    data = json.loads(resp.read().decode('utf-8'))
    print("Suppliers count:", len(data))
    if data:
        print("First supplier:", json.dumps(data[0], indent=2, ensure_ascii=False))
