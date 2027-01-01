"""DRF request serializers for Spotter RouteChoice."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from rest_framework import serializers


class LocationSerializer(serializers.Serializer):
    label = serializers.CharField(max_length=200, required=False, allow_blank=True, default="")
    lat = serializers.FloatField(min_value=15.0, max_value=72.0)
    lon = serializers.FloatField(min_value=-170.0, max_value=-50.0)


class TripAnalyzeRequestSerializer(serializers.Serializer):
    origin = LocationSerializer()
    destination = LocationSerializer()
    departure_time = serializers.CharField(max_length=64, required=False)
    load_weight_lb = serializers.FloatField(min_value=0.0, max_value=120000.0, default=35000.0)
    interval_miles = serializers.ChoiceField(choices=[10, 25, 50], default=25)

    def validate_departure_time(self, value: str) -> str:
        try:
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError as exc:
            raise serializers.ValidationError("departure_time must be a valid ISO-8601 timestamp.") from exc
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        dt_utc = dt.astimezone(timezone.utc)
        now = datetime.now(timezone.utc)
        if dt_utc < now - timedelta(hours=2):
            raise serializers.ValidationError(
                "departure_time cannot be more than 2 hours in the past."
            )
        if dt_utc > now + timedelta(days=6):
            raise serializers.ValidationError(
                "departure_time cannot be more than 6 days in the future."
            )
        return dt_utc.strftime("%Y-%m-%dT%H:%M:%SZ")

    def validate(self, attrs: dict) -> dict:
        if not attrs.get("departure_time"):
            now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
            attrs["departure_time"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
        orig = attrs["origin"]
        dest = attrs["destination"]
        if abs(orig["lat"] - dest["lat"]) < 0.005 and abs(orig["lon"] - dest["lon"]) < 0.005:
            raise serializers.ValidationError("Origin and destination must be distinct locations.")
        return attrs
