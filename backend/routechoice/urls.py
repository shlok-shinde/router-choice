"""URL configuration for Spotter RouteChoice API."""
from django.urls import include, path

urlpatterns = [
    path("api/", include("routing.urls")),
]
