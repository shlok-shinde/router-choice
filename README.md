# Spotter RouteChoice

> **Weather-aware truck routing, built for load safety.**  
> A full-stack **React + TypeScript + MapLibre GL** and **Django 5 + DRF** dispatch routing module engineered for the Spotter Full Stack Developer assessment.

[![Stack](https://img.shields.io/badge/Stack-React%20%2B%20TypeScript%20%2B%20Django%205-043D4C)](#architecture)
[![Map](https://img.shields.io/badge/Map-MapLibre%20GL%20%2B%20OpenFreeMap-0D9488)](#architecture)
[![Weather](https://img.shields.io/badge/Weather-Open--Meteo%20(CC--BY%204.0)-D97706)](#apis--resilience)

---

## Highlights

- **Guaranteed 3-Route Analysis** — Compares 3 distinct highway alternatives per trip with truck-aware routing fallback (`TomTom Truck → Stadia Valhalla → Public OSRM → Labeled Sample Snapshot`), diversity queries, perpendicular via-waypoints, and `<80%` overlap deduplication.
- **Zero-Drift Deterministic Risk Engine** — Shared `Decimal`/exact half-open intervals matching the assessment spec verbatim (`wind ≥55` inclusive vs `rain >1.00` and `snow >3.0` strict), Voronoi/midpoint mile weighting telescoping identically to `route.total_miles`, DST-safe UTC ETA interpolation, and a lexicographic 7-tuple ranker preventing the `No Travel` ranking inversion.
- **Instant `<1 ms` Load & Interval Re-Scoring** — Changing **Load Weight (`0–80,000 lb`)** or **Sampling Interval (`10 / 25 / 50 mi`)** re-scores checkpoints, severity ribbons, rankings, recommendations, and the heatmap risk layer locally with **0 API calls**. Parity with Django is locked via shared `fixtures/risk-rule-vectors.json`.
- **0–48h Corridor Weather Heatmap** — Continuous corridor-masked IDW heatmap (WebGL2 `CustomLayerInterface` with `u_timeMix` uniform scrub + automatic `CanvasSource` fallback) alongside ETA-locked route risk polylines, Truck Position Ghost Markers, embedded scrubber sparkline, and `Positron` (light) / `Fiord` (dark) modes.
- **Dispatch-Grade Transparency** — Plain-English `"Why Recommended"` deltas, click-to-pin checkpoint rule traces (`Prev/Next`), earliest-safe-departure shift scan (`Apply +Xh`) when all 3 routes hit `No Travel`, and JSON/CSV Trip Brief export.

---

## Architecture

```mermaid
flowchart LR
    subgraph Client["React + Vite + TS (Vercel Hobby — $0)"]
        UI["Trip Controls · Route Cards\n0–48h Forecast Timeline Scrubber"]
        Local["Instant <1 ms Risk Engine\n(shared risk-rule-vectors.json parity)"]
        Map["MapLibre GL + Corridor IDW Heatmap\n(OpenFreeMap Positron / Fiord)"]
    end

    subgraph Backend["Django 5 + DRF (Render Free — $0)"]
        API["REST API\n/health · /presets · /geocode/autocomplete · /trips/analyze"]
        R3["3-Route Guarantee Pipeline\n(alts → diversity → ±perp via → dedup <80%)"]
        WX["Sampler + Step-ETA Interp + Transects"]
        ENG["Authoritative Risk Engine\n(Decimal half-open + 7-tuple ranker)"]
        CACHE["Upstash Redis / LocMemCache\n(geo 24h · route 6h · wx 30m)"]
    end

    subgraph Ext["External APIs ($0 Free Tiers)"]
        GEO["Top-80 US Hubs → Geoapify → Photon"]
        TT["TomTom Truck → Stadia Valhalla → OSRM"]
        OM["Open-Meteo (forecast_days=7,\n≤60 coords/GET, parallel)"]
    end

    UI -->|"debounced ≥3 chars"| API
    API <--> CACHE
    API --> GEO
    UI -->|"POST /api/trips/analyze"| API
    API --> R3 --> TT
    R3 --> WX --> OM
    WX --> ENG -->|"3 routes + 10-mi base checkpoints\n+ 49-hr corridor matrix"| Local
    Local --> Map
    UI -->|"Weight / Interval / 0–48h scrub\n(0 API calls)"| Local
```

---

## Risk Thresholds & Load Rules

Input values are **never rounded** prior to classification.

| Factor | Low (`0`) | Moderate (`1`) | High (`2`) | Severe (`3`) | No Travel (`4`) | Source Variable |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **Wind (sustained)** | `[0, 25)` | `[25, 35)` | `[35, 45)` | `[45, 55)` | **`[55, +∞)`** | `wind_speed_10m` (mph) — `≥55` inclusive |
| **Rain (liquid)** | `[0, 0.10)` | `[0.10, 0.25)` | `[0.25, 0.50)` | **`[0.50, 1.00]`** | **`(1.00, +∞)`** | `rain + showers` (in/hr) — `>1.00` strict |
| **Snow (new rate)** | `[0, 0.5)` | `[0.5, 1.0)` | `[1.0, 2.0)` | **`[2.0, 3.0]`** | **`(3.0, +∞)`** | `snowfall` (in/hr depth) — `>3.0` strict |

### Load Escalation Rules (`load_weight_lb` applied directly)
- `wind >= 55 mph` → **No Travel (`4`)** for any load (`escalated_by_load = false`).
- `45 <= wind < 55 mph` **and** `load_weight_lb > 30,000` → **No Travel (`4`)** (`30,000 lb` stays Severe; `30,001 lb` escalates).
- `35 <= wind < 45 mph` **and** `load_weight_lb > 40,000` → **Severe (`3`)** (`40,000 lb` stays High; `40,001 lb` escalates).

### Weather & Data Hygiene
- **No double counting:** Never maps Open-Meteo `precipitation` to rain (uses `rain + showers`).
- **No silent clears:** Missing/null forecast values stay `None` with `weather_missing: true` (never coerced to `0.0`).
- **Sustained vs. gusts:** Classifies on `wind_speed_10m` and surfaces `wind_gusts_10m >= 45 mph` as a non-mutating advisory chip.
- **Temporal lookup:** Linear interpolation for sustained wind; ceiling-hour bucket for preceding-hour precip and gusts.
- **Strict ETA vs. Slider separation:** Route polylines, checkpoints, ribbons, and recommendations are **ETA-locked** (`departure + travel_time(d)`). The corridor heatmap tracks the **0–48h forecast snapshot** anchored at `departure_time` floored to the hour.

### Recommendation Ranking Tuple (Lowest Wins)
```text
rank_key = (
  round(no_travel_miles, 1),   # Safety gate — prevents No Travel ranking inversion
  round(severe_miles, 1),      # 1. Fewest Severe miles
  round(high_miles, 1),        # 2. Fewest High miles
  round(weighted_avg_risk, 3), # 3. Voronoi distance-weighted average risk [0..4]
  round(duration_min, 1),      # 4. Shortest travel time
  round(distance_miles, 1),    # 5. Shortest distance tie-break
  route.id                     # 6. Deterministic tie-break
)
```

---

## Local Setup (2 Commands)

All third-party API keys are **optional** — the app runs out-of-the-box locally using bundled US hubs, Open-Meteo (no key), public OSRM / labeled sample fallback, and `LocMemCache`.

### 1. Start the Django Backend (`:8000`)
```bash
cd backend
uv sync
uv run python manage.py runserver 127.0.0.1:8000
```

### 2. Start the React Frontend (`:5173`)
```bash
cd frontend
bun install
bun run dev
```

Open `http://127.0.0.1:5173` — the flagship **Denver, CO → Salt Lake City, UT** corridor loads automatically.

### Optional Docker Compose (Backend)
```bash
cp .env.example .env
docker compose up --build backend
# Add `--profile redis` to spin up a local Redis cache container
```

---

## Verification & Test Commands

```bash
# Backend unit, golden-vector (T01–T30), DST, Voronoi, and API contract tests
cd backend && uv run --no-sync pytest
# Verified: 70 passed in 0.23s (Python 3.14.10, Django 6.1.4, DRF 3.18.3)

# Frontend typecheck + production bundle + Vitest parity tests
cd frontend && bun run build && bunx vitest run
# Verified: tsc --noEmit && vite build in 2.97s (0 errors, 0 secrets in dist/)
# Verified: 16/16 Vitest parity tests passed in 20ms (shared T01–T30 golden vectors)
```

### Verified End-to-End QA Checks
- **Shared Fixtures Parity:** `fixtures/risk-rule-vectors.json` (30 golden cases `T01–T30`) and `fixtures/sample-corridor-den-slc.json` verified byte-for-byte identical with `frontend/src/data/`.
- **API Smoke Checks:** `GET /api/health` (`200`), `GET /api/presets` (`200`, 4 corridors), `GET /api/geocode/autocomplete?q=den` (`200`), `POST /api/trips/analyze` (`200` live OSRM + Open-Meteo, 3 distinct routes incl. `via_waypoint`, 131 corridor stations × 49h; clean `sample_fallback` when offline).
- **Visual QA (Headless Chromium `/usr/bin/chromium`):** Inspected at `1440×900` (live light `Positron`, sample fallback `45k lb` weight flip, dark `Fiord`, `Wind` layer `+14h` scrub) and `390×844` mobile — verified WebGL2 `IDW · GPU` heatmap, cumulative-mile risk segmentation (zero zig-zags), hatched `No Travel` ribbon & sparkline, loaded Google Fonts (`Plus Jakarta Sans`, `Inter`, `JetBrains Mono`), `#043D4C` header, coral dot strictly inside logo SVG, visible OpenFreeMap/Open-Meteo attributions, and zero horizontal overflow.
- **Bundle Security:** Verified zero secret API keys (`TOMTOM_API_KEY`, `STADIA_API_KEY`, `GEOAPIFY_API_KEY`, `REDIS_URL`, `DJANGO_SECRET_KEY`) and zero CARTO URLs appear in `frontend/dist/`.

---

## Deployment Guide ($0/mo Stack)

### Backend — Render Free + Upstash Redis
1. Push this repo to GitHub and create a **Blueprint** on Render pointing to [`render.yaml`](./render.yaml) (uses `backend/Dockerfile`, Gunicorn, health check `/api/health`).
2. Set optional environment variables in Render (`TOMTOM_API_KEY`, `STADIA_API_KEY`, `GEOAPIFY_API_KEY`, `REDIS_URL` from Upstash Redis Free TLS, and `CORS_ALLOWED_ORIGINS` set to your Vercel production URL).
3. Configure a free 10-minute monitor on **UptimeRobot** or **cron-job.org** hitting `https://<your-api>.onrender.com/api/health` to prevent Render Free spin-down.

### Frontend — Vercel Hobby
1. Import the repo in Vercel and set **Root Directory** to `frontend`.
2. Set public environment variables (zero secrets in bundle!):
   - `VITE_API_BASE_URL=https://<your-api>.onrender.com`
   - `VITE_MAP_STYLE_URL=https://tiles.openfreemap.org/styles/positron`
   - `VITE_MAP_STYLE_DARK_URL=https://tiles.openfreemap.org/styles/fiord`
3. Deploy — `frontend/vercel.json` handles SPA routing.

---

## Key Assumptions & Trade-Offs

- **Weight semantics:** User-entered `load_weight_lb` is applied **directly** to the PDF's `>30,000 lb` and `>40,000 lb` risk rules. Only external truck routing APIs (`TomTom`/`Valhalla`) add a `32,000 lb` tractor+trailer tare (capped at `80,000 lb` legal GVW) for bridge/weight-restricted roads.
- **Advisory notices never alter tiers:** Gust chips (`≥45 mph`), empty-trailer blowover advisories (`49 CFR § 392.14` when `load_weight_lb ≤ 25,000`), and HOS notices (`>11 h` drive time) provide trucking realism while keeping risk tiers 100% faithful to the assessment rubric.
- **Fallback transparency:** When external routing or weather APIs are unreachable, the app falls back to realistic corridor data labeled explicitly as `SAMPLE DATA` with a one-click `Retry Live` control.

---

## API Endpoints

| Endpoint | Description |
| :--- | :--- |
| `GET /api/health` | Health / keep-alive ping endpoint |
| `GET /api/presets` | Returns the 4 showcase US freight corridors (`den-slc`, `chi-buf`, `atl-chi`, `dal-den`) |
| `GET /api/geocode/autocomplete?q=...&country=us` | Bundled top-80 US hubs + Geoapify/Photon fallback (24h cached) |
| `POST /api/trips/analyze` | Returns 3 routes, 10-mi base checkpoints with hourly weather & risk traces, recommendation + `earliest_safe_departure`, and 49-hr corridor heatmap matrix |

---

## Attributions & Docs

- Map tiles: **© OpenStreetMap contributors · OpenFreeMap**
- Weather forecasts: **Open-Meteo.com (CC-BY 4.0)**
- Walkthrough script: [`docs/LOOM_SCRIPT.md`](./docs/LOOM_SCRIPT.md)
- Architecture & research blueprints: [`docs/research/00-final-blueprint.md`](./docs/research/00-final-blueprint.md)
