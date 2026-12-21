from unittest.mock import patch

import httpx
import pytest
from langchain_prooftask import ProofTaskDeliveryTool, check_delivery
from langchain_prooftask.checks import TEMPLATES
from langchain_tests.integration_tests.tools import ToolsIntegrationTests
from langchain_tests.unit_tests.tools import ToolsUnitTests


class TestTool(ToolsUnitTests):
    @property
    def tool_constructor(self):
        return ProofTaskDeliveryTool

    @property
    def tool_invoke_params_example(self):
        return {"scenario": "chatbot"}


class TestLiveTool(ToolsIntegrationTests):
    @property
    def tool_constructor(self):
        return ProofTaskDeliveryTool

    @property
    def tool_invoke_params_example(self):
        return {"scenario": "website"}


@pytest.fixture
def spec():
    slug, version, digest = TEMPLATES["chatbot"]
    return {
        "slug": slug,
        "version": version,
        "digest": digest,
        "template": {
            "version": version,
            "digest": digest,
            "criteria": [
                {"id": "handoff", "evidenceRequired": "Ticket references"},
                {"id": "voice", "optional": True, "evidenceRequired": "Call record"},
            ],
        },
    }


def test_coverage_and_privacy(spec):
    with patch("httpx.get") as get:
        get.return_value.json.return_value = spec
        refs = {"handoff": "private-run-id"}
        assert check_delivery("chatbot", {})["status"] == "HOLD"
        assert check_delivery("chatbot", {"handoff": " "})["missing"] == ["handoff"]
        result = check_delivery("chatbot", refs)
        assert result["status"] == "READY_FOR_REVIEW"
        assert check_delivery("chatbot", refs, ["voice"])["missing"] == ["voice"]
        assert "private-run-id" not in repr((get.call_args_list, result))
        assert get.call_args.kwargs["follow_redirects"] is False
        with pytest.raises(ValueError):
            check_delivery("chatbot", {"wrong": "ref"})
        with pytest.raises(ValueError):
            check_delivery("chatbot", {}, ["handoff"])


@pytest.mark.parametrize(
    "failure", ["timeout", "version", "digest", "empty", "duplicate", "missing"]
)
def test_failure_stops_review(spec, failure):
    with patch("httpx.get") as get:
        if failure == "timeout":
            get.side_effect = httpx.ReadTimeout("timeout")
        elif failure == "version":
            spec["version"] += 1
        elif failure == "digest":
            spec["template"]["digest"] = "wrong"
        elif failure == "empty":
            spec["template"]["criteria"] = []
        elif failure == "duplicate":
            spec["template"]["criteria"] *= 2
        else:
            del spec["template"]
        get.return_value.json.return_value = spec
        with pytest.raises(ValueError, match="Pause review"):
            check_delivery("chatbot", {"handoff": "ref"})


@pytest.mark.parametrize("scenario", TEMPLATES)
def test_live_pins(scenario):
    result = ProofTaskDeliveryTool().invoke({"scenario": scenario})
    assert result["status"] == "HOLD"
    assert result["missing"] == result["required"]
