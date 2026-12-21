"""Exercise the temporary compose project created by CI only."""
import json
import os
import sys
from urllib.request import Request, urlopen

token = json.loads(os.environ["TIMEISLE_DEVICES"])["test"][0]
url = "http://127.0.0.1:8765/api/v1/workspace"
data = dict(items=[], logs=[], timer=None, dirs=["钢琴"], pools=[], dark=False)
snapshot = dict(space="test", revision=0, data=data)
headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
body = json.dumps(snapshot).encode() if sys.argv[1] == "write" else None
request = Request(url, method="PUT" if body else "GET", data=body, headers=headers)
with urlopen(request, timeout=5) as response:
    result = json.load(response)
if result != {**snapshot, "revision": 1}:
    raise RuntimeError("Unexpected workspace after deployment")
