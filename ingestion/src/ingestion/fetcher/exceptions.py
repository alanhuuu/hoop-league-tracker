"""Expected source exceptions and workflow failures shared by the fetchers."""

import httpx


# ValueError includes JSON decoding and Pydantic validation errors. The JSON
# parsers also raise KeyError/TypeError for missing keys or invalid containers.
EXPECTED_INGESTION_ERRORS = (httpx.HTTPError, ValueError, KeyError, TypeError)


class IngestionWorkflowError(RuntimeError):
    """Raised when a prerequisite failure prevents ingestion from starting.

    Provides a common exception type for handling retrieval, parsing,
    and validation failures at the workflow level.

    The underlying exception is preserved in __cause__ through
    explicit exception chaining (raise ... from exc).
    """
