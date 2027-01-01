"""URL routes for Spotter RouteChoice REST API."""
from django.urls import path

from routing.views import (
    GeocodeAutocompleteView,
    HealthView,
    PresetsView,
    TripAnalyzeView,
)

urlpatterns = [
    path("health", HealthView.as_view(), name="api-health"),
    path("presets", PresetsView.as_view(), name="api-presets"),
    path("geocode/autocomplete", GeocodeAutocompleteView.as_view(), name="api-geocode"),
    path("trips/analyze", TripAnalyzeView.as_view(), name="api-trips-analyze"),
]
