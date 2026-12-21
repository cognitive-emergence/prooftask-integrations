import json
from collections.abc import Generator
from typing import Any

from checks import check_delivery
from dify_plugin import Tool
from dify_plugin.entities.tool import ToolInvokeMessage


class DeliveryVerificationTool(Tool):
    def _invoke(
        self, tool_parameters: dict[str, Any]
    ) -> Generator[ToolInvokeMessage, None, None]:
        try:
            refs = json.loads(tool_parameters["evidence"])
            optional = json.loads(tool_parameters.get("optional") or "[]")
        except (KeyError, TypeError, json.JSONDecodeError) as exc:
            raise ValueError(
                "Enter a JSON evidence object and an optional JSON array of IDs."
            ) from exc
        result = check_delivery(tool_parameters["scenario"], refs, optional)
        yield self.create_json_message(result)
        yield self.create_text_message(result["status"])
