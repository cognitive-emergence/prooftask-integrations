"""From dify/prooftask run PYTHONPATH=. python ../smoke.py with its requirements."""

import json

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
