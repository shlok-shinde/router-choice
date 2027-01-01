"""Django settings for Spotter RouteChoice backend."""
from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BASE_DIR.parent
FIXTURES_DIR = REPO_ROOT / "fixtures"

load_dotenv(BASE_DIR / ".env")

SECRET_KEY = os.getenv(
    "DJANGO_SECRET_KEY",
    "dev-insecure-spotter-routechoice-change-me-in-production-00000",
)
DEBUG = os.getenv("DJANGO_DEBUG", "True").lower() in ("1", "true", "yes")

ALLOWED_HOSTS = [
    h.strip()
    for h in os.getenv("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,testserver").split(",")
    if h.strip()
]
# Render sets RENDER_EXTERNAL_HOSTNAME automatically
render_host = os.getenv("RENDER_EXTERNAL_HOSTNAME", "").strip()
if render_host and render_host not in ALLOWED_HOSTS:
    ALLOWED_HOSTS.append(render_host)

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.staticfiles",
    "corsheaders",
    "rest_framework",
    "routing",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "routechoice.urls"
WSGI_APPLICATION = "routechoice.wsgi.application"

# Stateless routing API — no persistent DB required
DATABASES: dict = {}

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = False
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "staticfiles": {
        "BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage",
    }
}

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# CORS — env-driven + local Vite/preview origins + Vercel preview regex
_default_cors = (
    "http://localhost:5173,"
    "http://127.0.0.1:5173,"
    "http://localhost:4173,"
    "http://127.0.0.1:4173,"
    "http://localhost:3000,"
    "http://127.0.0.1:3000"
)
CORS_ALLOWED_ORIGINS = [
    o.strip()
    for o in os.getenv("CORS_ALLOWED_ORIGINS", _default_cors).split(",")
    if o.strip()
]
_vercel_regex = os.getenv("CORS_VERCEL_REGEX", r"^https://[a-z0-9-]+\.vercel\.app$").strip()
CORS_ALLOWED_ORIGIN_REGEXES = [_vercel_regex] if _vercel_regex else []
CORS_ALLOW_CREDENTIALS = False

# Cache — Upstash Redis (TLS rediss://) when REDIS_URL set, else LocMemCache
REDIS_URL = os.getenv("REDIS_URL", "").strip()
if REDIS_URL:
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.redis.RedisCache",
            "LOCATION": REDIS_URL,
            "KEY_PREFIX": "rc",
            "OPTIONS": {
                "socket_connect_timeout": 3,
                "socket_timeout": 3,
            },
        }
    }
    CACHE_BACKEND_NAME = "redis"
else:
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
            "LOCATION": "routechoice-locmem",
            "OPTIONS": {"MAX_ENTRIES": 5000},
        }
    }
    CACHE_BACKEND_NAME = "locmem"

# DRF configuration — stateless JSON API with scoped rate throttling
REST_FRAMEWORK = {
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "DEFAULT_AUTHENTICATION_CLASSES": [],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.AllowAny"],
    "UNAUTHENTICATED_USER": None,
    "EXCEPTION_HANDLER": "routing.exceptions.structured_exception_handler",
    "DEFAULT_THROTTLE_CLASSES": [
        "rest_framework.throttling.ScopedRateThrottle",
    ],
    "DEFAULT_THROTTLE_RATES": {
        "analyze": os.getenv("THROTTLE_ANALYZE", "60/min"),
        "geocode": os.getenv("THROTTLE_GEOCODE", "120/min"),
        "health": "600/min",
    },
}

# External API configuration (all optional except Open-Meteo which is keyless)
TOMTOM_API_KEY = os.getenv("TOMTOM_API_KEY", "").strip()
STADIA_API_KEY = os.getenv("STADIA_API_KEY", "").strip()
GEOAPIFY_API_KEY = os.getenv("GEOAPIFY_API_KEY", "").strip()
OPEN_METEO_BASE_URL = os.getenv(
    "OPEN_METEO_BASE_URL", "https://api.open-meteo.com/v1/forecast"
).strip()

HTTP_CONNECT_TIMEOUT = float(os.getenv("HTTP_CONNECT_TIMEOUT", "4.0"))
HTTP_READ_TIMEOUT = float(os.getenv("HTTP_READ_TIMEOUT", "12.0"))

# Cache TTLs (seconds)
CACHE_TTL_GEOCODE = 60 * 60 * 24  # 24 hours
CACHE_TTL_ROUTE = 60 * 60 * 6     # 6 hours
CACHE_TTL_WEATHER = 60 * 30       # 30 minutes
