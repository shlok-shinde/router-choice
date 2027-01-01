"""REST API views matching blueprint §3.5 contract verbatim."""
from __future__ import annotations

from django.conf import settings
from rest_framework import status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from routing.data.presets import PRESETS
from routing.serializers import TripAnalyzeRequestSerializer
from routing.services.analyzer import analyze_trip
from routing.services.geocoding import autocomplete_locations


class HealthView(APIView):
    throttle_scope = "health"

    def get(self, request: Request) -> Response:
        return Response(
            {
                "status": "ok",
                "service": "spotter-routechoice-api",
                "cache": settings.CACHE_BACKEND_NAME,
                "providers": {
                    "tomtom": bool(settings.TOMTOM_API_KEY),
                    "stadia": bool(settings.STADIA_API_KEY),
                    "geoapify": bool(settings.GEOAPIFY_API_KEY),
                    "open_meteo": True,
                },
            }
        )


class PresetsView(APIView):
    throttle_scope = "health"

    def get(self, request: Request) -> Response:
        return Response({"presets": PRESETS})


class GeocodeAutocompleteView(APIView):
    throttle_scope = "geocode"

    def get(self, request: Request) -> Response:
        q = str(request.query_params.get("q", "")).strip()
        country = str(request.query_params.get("country", "us")).strip().lower()[:2]
        if len(q) > 120:
            return Response(
                {"error": {"code": 400, "message": "Query too long (max 120 chars)."}},
                status=status.HTTP_400_BAD_REQUEST,
            )
        payload = autocomplete_locations(q, country=country, limit=6)
        return Response(payload)


class TripAnalyzeView(APIView):
    throttle_scope = "analyze"

    def post(self, request: Request) -> Response:
        serializer = TripAnalyzeRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        result = analyze_trip(
            origin=data["origin"],
            destination=data["destination"],
            departure_time_iso=data["departure_time"],
            load_weight_lb=data["load_weight_lb"],
            interval_miles=int(data["interval_miles"]),
        )
        return Response(result, status=status.HTTP_200_OK)
