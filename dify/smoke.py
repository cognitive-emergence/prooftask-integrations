"""From dify/prooftask run PYTHONPATH=. python ../smoke.py with its requirements."""

import json
from unittest.mock import patch

import httpx
from main import plugin
from tools.delivery_verification import DeliveryVerificationTool

assert plugin is not None
tool = DeliveryVerificationTool.from_credentials({})


def invoke(evidence):
    result = list(tool.invoke({"scenario": "chatbot", "evidence": evidence}))
    print(result[-1].message)
    return result[0].message.json_object


r = invoke("{}")
assert r["status"] == "HOLD" and "handoff" in r["missing"]
assert (
    invoke(json.dumps({k: "report-" + k for k in r["required"]}))["status"]
    == "READY_FOR_REVIEW"
)
for example in ["bad", "[]", '{"invented":"a"}']:
    try:
        invoke(example)
    except ValueError:
        continue
    raise AssertionError(example)

# Keep the real version and both digest fields but change the evidence instruction.
response = httpx.get(r["source"], timeout=15.0, follow_redirects=False)
response.raise_for_status()
data = response.json()
data["template"]["criteria"][0]["evidenceRequired"] += " (changed)"
with patch(
    "httpx.get", return_value=httpx.Response(200, json=data, request=response.request)
):
    try:
        invoke("{}")
    except ValueError as exc:
        assert "Pause review" in str(exc)
    else:
        raise AssertionError("Accepted changed content with copied digest fields")
