"""Clean structured JSON exception handler for DRF."""
from __future__ import annotations

from rest_framework.response import Response
from rest_framework.views import exception_handler


def structured_exception_handler(exc: Exception, context: dict) -> Response:
    response = exception_handler(exc, context)
    if response is not None:
        return Response(
            {
                "error": {
                    "code": response.status_code,
                    "message": _extract_message(response.data),
                    "details": response.data,
                }
            },
            status=response.status_code,
            headers=dict(response.headers),
        )
    return Response(
        {
            "error": {
                "code": 500,
                "message": "An unexpected internal error occurred.",
                "details": str(exc),
            }
        },
        status=500,
    )


def _extract_message(data: object) -> str:
    if isinstance(data, dict):
        if "detail" in data:
            return str(data["detail"])
        first_key = next(iter(data.keys()), None)
        if first_key is not None:
            val = data[first_key]
            if isinstance(val, list) and val:
                return f"{first_key}: {val[0]}"
            return f"{first_key}: {val}"
    if isinstance(data, list) and data:
        return str(data[0])
    return "Request failed."
