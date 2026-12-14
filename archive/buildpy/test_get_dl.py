import urllib.request
import urllib.parse
import ssl
import json

token = 'REDACTED_SET_AXTEROID_TOKEN_ENV'
base_url = 'https://services.axteroid.com'
ws_id = 'acc_yZvUK1Aw6y5TAVLD3Y'
ctx = ssl.create_default_context()
doc_id = 'do_AAABoDhD3daH4zVe'

param_trials = [
    {"document_ids": doc_id, "xml": "true"},
    {"document_ids": doc_id, "xml": "false"},
    {"ids": doc_id, "xml": "true"},
    {"id": doc_id, "xml": "true"},
]

for p in param_trials:
    qs = urllib.parse.urlencode(p)
    url = f"{base_url}/rec-docs/download/?{qs}"
    headers = {
        'User-Agent': 'Axteroid-Client/1.0',
        'Authorization': f'Bearer {token}',
        'x-ax-workspace': ws_id,
        'Accept': '*/*'
    }
    req = urllib.request.Request(url, headers=headers, method='GET')
    try:
        with urllib.request.urlopen(req, context=ctx, timeout=10) as resp:
            data = resp.read()
            print(f"GET SUCCESS {p}: Status {resp.status}, Content-Type: {resp.headers.get('Content-Type')}, Size: {len(data)}")
    except urllib.error.HTTPError as e:
        print(f"GET HTTP {e.code} for {p}: {e.read().decode('utf-8', errors='ignore')[:150]}")
    except Exception as e:
        print(f"GET ERROR for {p}: {e}")
