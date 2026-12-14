import urllib.request
import ssl
import json

token = "REDACTED_SET_AXTEROID_TOKEN_ENV"
base_url = "https://services.axteroid.com"
acc_id = "acc_yZvUK1Aw6y5TAVLD3Y"

ctx = ssl.create_default_context()
url = f"{base_url}/tokens"
headers = {
    "User-Agent": "Axteroid-Client/1.0",
    "Authorization": f"Bearer {token}",
    "x-ax-workspace": acc_id,
    "Accept": "application/json"
}

req = urllib.request.Request(url, headers=headers)
try:
    with urllib.request.urlopen(req, context=ctx, timeout=8) as resp:
        print("[SUCCESS] GET /tokens ->", resp.status)
        print(resp.read().decode('utf-8'))
except urllib.error.HTTPError as e:
    print(f"[HTTP {e.code}] /tokens ->", e.read().decode('utf-8', errors='ignore'))
except Exception as e:
    print("Error:", e)
