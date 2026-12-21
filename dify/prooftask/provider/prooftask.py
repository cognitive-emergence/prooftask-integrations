from dify_plugin import ToolProvider


class ProofTaskProvider(ToolProvider):
    def _validate_credentials(self, credentials: dict) -> None:
        """The read-only public template endpoint needs no credentials."""
