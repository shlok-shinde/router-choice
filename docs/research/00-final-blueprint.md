# 00 — Spotter RouteChoice: Master Engineering & Design Blueprint

> **Status:** Verified & Reconciled Master Specification (`01`–`04` audited against [`docs/fs-assessment-spotter.pdf`](../fs-assessment-spotter.pdf))  
> **Mandated Stack:** React + Django | **Deliverables:** GitHub repo · Hosted app · 5–10 min Loom walkthrough  
> **Evaluation Weights:** **40%** Routes / Weather / Risk / Recommendation · **40%** UI / Map / Heatmap Smoothness & Performance · **15%** Code Quality · **5%** Documentation & Walkthrough  
> **Guiding Rule:** *"Prioritize correctness and clarity over extra features."*  
> **Supporting Deep-Dive Reports:** [01-spotter-vision-and-brand.md](./01-spotter-vision-and-brand.md) · [02-apis-and-deployment.md](./02-apis-and-deployment.md) · [03-risk-engine-and-math.md](./03-risk-engine-and-math.md) · [04-map-heatmap-and-ux.md](./04-map-heatmap-and-ux.md)

---

## 1. Executive Summary & Winning Product Thesis

**Spotter RouteChoice** (*"Weather-aware truck routing, built for load safety"*) is designed to feel like a **native decision module inside Spotter TMS** — sitting conceptually alongside *FuelSeek* (single-purpose dispatch optimizer) and *Sentinel* (transparent, auditable risk scoring). Rather than shipping a generic map dashboard or cramming in distracting SaaS bloat, every engineering hour goes straight into the **80% core evaluation score**: deterministic routing/weather/risk math + silky 60fps WebGL corridor visualization.

### Why This Blueprint Hits Top-4% Quality
1. **Zero-Drift Deterministic Math (40% Logic):** Continuous `Decimal` half-open intervals matching every PDF endpoint verbatim (`wind ≥55` inclusive vs `rain >1.00` / `snow >3.0` strict), `rain + showers` liquid calculation (never double-counting snow in `precipitation`), Voronoi/midpoint mile weighting proven to telescope identically to `route.total_miles`, piecewise step-duration ETAs in UTC (DST-safe), ceiling-hour bucketing for hourly precipitation/gusts vs linear interpolation for sustained wind, and a lexicographic 6-tuple preventing the deadly `No Travel` ranking inversion.
2. **Guaranteed 3 Routes & $0 Resilient APIs (40% Logic + Hosting):** TomTom truck routing (`vehicleWeight`, up to 5 alternatives) backed by Stadia Maps/Valhalla fallback and a deterministic 3-route guarantee (diversity queries → perpendicular via-waypoints → `<80%` overlap deduplication). Weather batches ~240–290 deduplicated coordinates (`10-mi` checkpoints + `±30 mi` corridor flanks) into **4–5 parallel Open-Meteo GETs** (`forecast_days=7` at identical 1× weighted quota cost!), cached 30 min per `0.1°` cell in Upstash Redis (`LocMemCache` fallback for zero-config local clones).
3. **60fps WebGL2 Corridor Heatmap & 0ms Load Re-Scoring (40% UI/Perf):** MapLibre GL JS v6 + **OpenFreeMap** keyless vector tiles (`positron` / `fiord`), skipping deck.gl's ~500 kB overhead. Perpendicular-transect stations (~80–140 pts, ~102 KB `Float32Array`) feed a continuous **corridor-masked WebGL2 IDW shader** (no KDE overlap hotspots!) scrubbed across 49 hourly frames via a **single `u_timeMix` uniform** (`<0.5 ms/frame`). Changing load weight (`15k / 35k / 45k / 80k lb`) or sampling interval (`10 / 25 / 50 mi`) executes **locally in `<1 ms` with 0 API calls**, kept in lockstep with Django via shared `fixtures/risk-rule-vectors.json` parity tests.
4. **Authentic Spotter Trust & Zero Bloat (15% Code + 5% Docs):** PDF pixel-sampled deep-teal chrome (`#043D4C`), a **colorblind-safe 5-tier severity palette** visually separated from the logo coral dot (`#F84960`), plain-English rule traces on every checkpoint, an instant pre-loaded flagship corridor (`Denver → Salt Lake City`), and zero auth/chatbot/TMS fluff.

---

## 2. Locked End-to-End Architecture & Tech Stack Decision Table

| Layer | Locked Primary Choice | Rationale | Fallback / Escape Hatch | Cost |
| :--- | :--- | :--- | :--- | :--- |
| **Frontend Framework** | **React 18/19 + Vite + TypeScript** | Zero SSR hydration conflicts with MapLibre WebGL2; fast builds; cleanest SPA fit alongside Django DRF | — | $0 |
| **Styling & UI Tokens** | **Tailwind CSS** + Spotter CSS custom properties | Fast crisp dispatch layout, tiny CSS bundle, effortless frosted light/dark surfaces & `tabular-nums` | MUI *(only if strict job-post parity desired)* | $0 |
| **Map Engine** | **MapLibre GL JS v6** (`^6.23.1`, ESM-only, WebGL2, `setWorkerUrl()`) via thin `useRef` wrapper | ~265 kB gzipped, zero API keys, full WebGL2 shader control, zero React re-renders during pans/scrubs | Pin `maplibre-gl@5.x` if Vite worker plugin clashes | $0 |
| **Basemap Vector Tiles** | **OpenFreeMap** (`positron` light default, `fiord` dark toggle) | Zero API key, zero signup, zero watermark risk for reviewers *(CARTO now mandates `?key=`!)* | Stadia Maps (200k non-comm credits/mo) or CARTO w/ free key; Protomaps R2 in prod | $0 |
| **Corridor Heatmap Renderer** | **Custom WebGL2 `CustomLayerInterface`** (IDW fragment shader, `DataTexture`) | Continuous scalar field, `<0.5 ms` GPU frame time, zero fake junction hotspots vs native KDE | Offscreen **`CanvasSource`** sparse precomputed IDW (`~90 lines TS`, 1–3 ms CPU) | $0 |
| **State & Scrubbing** | **React Context + lightweight external ref store** (`rAF` + `u_timeMix`) | Eliminates Redux/Zustand boilerplate; decouples 60fps map loop from ~15 Hz DOM timestamp ticks | — | $0 |
| **Backend API** | **Django 5 + Django REST Framework + Gunicorn** | Mandated by PDF; clean pure-Python domain modules isolated from views/serializers | — | $0 |
| **Routing API** | **TomTom Routing API v1** (`travelMode=truck`, `maxAlternatives=2`, `vehicleWeight`) | Free 2,500 req/day (**no CC**), native truck restrictions, up to 5 alts, step-level `travelTimeInSeconds` | **Stadia Maps / Valhalla** (`costing: "truck"`, `weight` in metric tons) → Mapbox → OSRM (flagged non-truck) | $0 |
| **Geocoding / Autocomplete** | **Bundled top-80 US freight hubs + Geoapify `/v1/geocode/autocomplete`** (Django proxy) | 0 ms for major hubs; 3,000 credits/day (**no CC**), autocomplete-permitted, 24h cached *(Nominatim banned!)* | Stadia Maps Geocoding v2 (Pelias) → Photon (dev only) | $0 |
| **Weather Forecast API** | **Open-Meteo Forecast API** (`best_match`, `forecast_days=7`, `wind_speed_unit=mph`, `precipitation_unit=inch`) | Only free API batching 60 coords/GET (10k weighted calls/day, no key, CC-BY 4.0); `7` days = same 1× weight as `4`! | **NWS `api.weather.gov`** (US-only emergency) + labeled cached golden corridor snapshot | $0 |
| **Cache Layer** | **Upstash Redis Free** (TLS `rediss://`) | 250 MB / 500k cmds/mo (**no CC**); shared across restarts; shields API quotas (30m wx / 6h route / 24h geo) | **Django `LocMemCache`** automatically if `REDIS_URL` unset (zero-config local run!) | $0 |
| **Frontend Hosting** | **Vercel Hobby** | User preference, instant global CDN, preview URLs, zero API keys in bundle | Cloudflare Pages / Netlify | $0 |
| **Backend Hosting** | **Render Free** (750 hrs/mo) + **UptimeRobot / cron-job.org** 10-min `/api/health` ping | Long-running WSGI avoids Vercel Python serverless ephemeral FS / SQLite / cache fragility | **Fly.io** (512 MB ≈ $3.69/mo inside $5 credit, CC) or **Railway Hobby** ($5/mo zero sleep) | $0 |
| **Testing** | **`pytest`** (backend) + **`Vitest`** (frontend) + shared **`risk-rule-vectors.json`** | Guarantees 100% parity between Python authoritative scoring and 0 ms TypeScript re-scoring | Playwright smoke test (optional) | $0 |

### System Data Flow

```mermaid
flowchart LR
    subgraph Client["React + Vite + TS (Vercel Hobby — $0)"]
        UI["Inputs: Origin/Dest, Departure,\nLoad Weight, 10/25/50 mi, 0–48h Slider"]
        Local["Instant 0ms Risk & Interval Engine\n(shared risk-rule-vectors.json parity)"]
        Map["MapLibre GL v6 + WebGL2 IDW Layer\n(OpenFreeMap Positron / Fiord)"]
    end

    subgraph Backend["Django 5 + DRF (Render Free + /api/health ping — $0)"]
        API["REST API\n/health · /geocode/autocomplete · /trips/analyze"]
        R3["3-Route Guarantee Pipeline\n(alts → diversity → ±perp via → dedup <80%)"]
        WX["Sampler + ETA Interp + Transects\n(10-mi base + ±30-mi flanks ≤150 grid pts)"]
        ENG["Authoritative Risk Engine\n(Decimal half-open + 6-tuple ranker)"]
        CACHE["Upstash Redis / LocMemCache\n(geo 24h · route 6h · wx 30m)"]
    end

    subgraph Ext["External APIs ($0 Free Tiers, No CC)"]
        GEO["Geoapify Autocomplete"]
        TT["TomTom Truck → Stadia Valhalla"]
        OM["Open-Meteo (forecast_days=7,\n≤60 coords/GET, 4–5 parallel)"]
    end

    UI -->|"debounced ≥3 chars"| API
    API <--> CACHE
    API --> GEO
    UI -->|"POST /api/trips/analyze"| API
    API --> R3 --> TT
    R3 --> WX --> OM
    WX --> ENG -->|"3 routes + 10-mi hourly checkpoints\n+ 49-hr corridor matrix (~102 KB)"| Local
    Local --> Map
    UI -->|"Weight / Interval / 0–48h scrub\n(0 API calls!)"| Local
```

### Mandatory Attribution & Security Checklist
- Display compact footer credits: **`© OpenStreetMap contributors · OpenFreeMap`** and **`Weather by Open-Meteo.com (CC-BY 4.0)`** (plus Geoapify if required by key terms).
- **Zero secret keys in Vite bundle** — only `VITE_API_BASE_URL` and `VITE_MAP_STYLE_URL=https://tiles.openfreemap.org/styles/positron`.
- Backend enforces `CORS_ALLOWED_ORIGINS` (plus Vercel preview regex), `CORS_ALLOW_CREDENTIALS = False`, DRF `ScopedRateThrottle` (`60/min` analyze, `120/min` geocode), and `timeout=(4, 12)`s with 1 retry/backoff on transient `429`/`5xx`.

---

## 3. Core Algorithms Contract

### 3.1 Exact Weather Threshold Table (Decimal Half-Open — Verbatim PDF Match)

Never round input weather values before classification. Use Python `Decimal(str(x))` (and exact numeric comparisons in TS) to eliminate IEEE-754 drift (`0.1 + 0.15`):

| Hazard Factor | Low (`0`) | Moderate (`1`) | High (`2`) | Severe (`3`) | No Travel (`4`) | Unit & Open-Meteo Formula (`wind_speed_unit=mph&precipitation_unit=inch`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **Wind (sustained)** | `[0, 25)` | `[25, 35)` | `[35, 45)` | `[45, 55)` | **`[55, +∞)`** | `wind_speed_10m` (mph, instantaneous at `t`) — **`≥55` inclusive** |
| **Rain (liquid)** | `[0, 0.10)` | `[0.10, 0.25)` | `[0.25, 0.50)` | **`[0.50, 1.00]`** | **`(1.00, +∞)`** | `rain + (showers or 0.0)` (in/hr, preceding-hr sum) — **`>1.00` strict!** |
| **Snow (new rate)** | `[0, 0.5)` | `[0.5, 1.0)` | `[1.0, 2.0)` | **`[2.0, 3.0]`** | **`(3.0, +∞)`** | `snowfall` (in/hr depth, **never** `snow_depth`!) — **`>3.0` strict!** |

- **Double-count guard:** NEVER map Open-Meteo `precipitation` to rain (`precipitation = rain + showers + SWE`, where `10 mm water ≈ 7 cm snow`).
- **Missing data guard:** Preserve `None` on null API responses; set **`weather_missing = true`** — **never** silently default `null` to `0.0` (clear sky). Negative API noise clamps to `0`.
- **Sustained vs. Gusts:** Classify deterministically on **`wind_speed_10m`** (matches PDF). Always fetch and show `wind_gusts_10m` as a subtle advisory chip when `gust >= 45 mph` (never mutates tier).

### 3.2 Load Escalation Rules & Combined Checkpoint Risk

Strict greater-than (`>`) weight boundaries applied verbatim to user-entered `load_weight_lb` (`0–120,000 lb`):
- **`wind >= 55 mph`** → **`No Travel (4)`** for any load (`escalated_by_load = false`, `dominant_factor = "wind"`).
- **`45 <= wind < 55 mph` AND `load_weight_lb > 30,000`** → **`No Travel (4)`** (`30,000 lb` stays `Severe`; `30,001 lb` escalates!).
- **`35 <= wind < 45 mph` AND `load_weight_lb > 40,000`** → **`Severe (3)`** (`40,000 lb` stays `High`; `40,001 lb` escalates!).
- **Combined Risk:** $s_{\text{final}} = \max(s_{\text{wind\_base}}, s_{\text{wind\_load}}, s_{\text{rain}}, s_{\text{snow}})$.
- **Tie-break priority for `dominant_factor`:** `"wind+load" > "wind" > "snow" > "rain"` (always also return full `contributing_factors[]` so blizzards show both wind & snow!).
- **Real-world physics candor (advisory only, never alters tier):** Show a quiet 1-line note when `load_weight_lb <= 25,000` and `wind >= 45 mph` referencing FMCSA `49 CFR § 392.14` / WYDOT I-80 blowover closures for empty high-profile trailers.
- **Weight label & routing GVW note:** UI labels **`Load Weight (lb)`** with presets `15k (Light)` · `35k (Standard, default)` · `45k (Heavy)` · `80k (Max Legal GVW)`. For TomTom/Valhalla truck routing only, compute `gross_weight_lb = min(80_000, load_weight_lb + TARE_32K)` (or document direct GVW mapping — see §7 Open Decision #2).

### 3.3 Sampling, Voronoi Weighting, ETA & Temporal Semantics

1. **Guaranteed 3-Route Pipeline:** Primary `maxAlternatives=2` → if `<3` distinct routes (`overlap < 80%`, `5 mi` point tolerance) try diversity queries (`avoid=tollRoads`, `routeType=shortest`, `avoid=motorways` if `≤300 mi`) → perpendicular via-waypoints at midpoint `±clamp(0.12*mi, 15, 75) mi` (detour cap `≤1.75×` fastest) → provider failover (`TomTom → Stadia → OSRM`) → tag `route_source` honestly.
2. **Geodesic Polyline Resampling:** Haversine cumulative distance + SLERP coordinate interpolation at `d_k = 0, h, 2h, ...` (`h ∈ {10, 25, 50}` mi) with duplicate guard `ε = 0.05 mi` plus final destination `L_api`. Scale factor $\alpha = L_{\text{api}} / L_{\text{hav}}$ ensures exact mile conservation.
3. **Voronoi / Midpoint Segment Weights:** $w_0 = (d_1-d_0)/2$, $w_i = (d_{i+1}-d_{i-1})/2$, $w_n = (d_n-d_{n-1})/2$. Proven telescoping sum: $\sum w_i \equiv L_{\text{api}}$, so `low + moderate + high + severe + no_travel ≡ total_miles` with $O(h^2)$ unbiased accuracy.
4. **Piecewise ETA Interpolation (UTC Internal):** Interpolate from routing API step/instruction/maneuver cumulative `(C_j, τ_j)` normalized to `T_api`; fallback to proportional `T_api * d_i / L_api` flagged `eta_method: "proportional_fallback"`. Convert wall-clock inputs via origin IANA TZ (`zoneinfo.ZoneInfo`, `fold=0` for DST fall-back); advance purely in **UTC seconds**; display local checkpoint TZ + `(+1d)` offset. Add subtle advisory badge if drive `>11 h` (FMCSA single-driver HOS limit).
5. **Temporal Weather Lookup at `checkpoint.eta`:**
   - **Sustained wind (`wind_speed_10m`):** Linear interpolation between `floor(t)` and `ceil(t)`.
   - **Precip (`rain`, `showers`, `snowfall`) & `wind_gusts_10m`:** **Ceiling-hour bucket** (`ceil(t)` for non-integer `t`, exact `t` at `:00`) because Open-Meteo stamps preceding-hour sums/maxes `(h-1, h]` — preserves true convective squall rates!
6. **Strict ETA vs. 0–48h Slider Separation:**
   - **Route polylines, checkpoints, ribbon bars, recommendation** = **ETA-locked** (`departure + travel_time(d)`). Do NOT mutate when scrubbing slider!
   - **Corridor heatmap overlay** = **Slider-locked** at `reference_time + T` where **`T = 0` anchors to `departure_time` rounded down to the hour** (`T ∈ [0, 48]`, backed by `forecast_days=7` so multi-day routes never clamp early!).
   - **Truck Position Ghost Markers** glide along recommended (chevron) + alternate (dots) routes via inverse-ETA lookup `d(T)` (`Not departed` / `MI 240` / `✓ Arrived`).
7. **Beyond-Horizon Flags:** `now + 48h < eta <= api_max` → real forecast with `is_extended_forecast = true`; `eta > api_max` → clamp to last hour with `is_forecast_clamped = true` and prominent UI badge.

### 3.4 Recommendation Ranking Tuple & All-Unsafe Handling

Lexicographic tuple (**lowest wins**; rounded to display precision so float noise falls through cleanly):

```text
rank_key(r) = (
  round(no_travel_miles, 1),   # 1. Safety gate — prevents deadly No Travel inversion!
  round(severe_miles, 1),      # 2. PDF Priority 1: Fewest Severe miles
  round(high_miles, 1),        # 3. PDF Priority 2: Fewest High miles
  round(weighted_avg_risk, 3), # 4. PDF Priority 3: Voronoi distance-weighted mean [0..4]
  round(duration_min, 1),      # 5. PDF Priority 4: Shortest travel time
  round(distance_miles, 1),    # 6. Tie-break: shortest distance
  r.id                         # 7. Stable deterministic tie-break
)
```

- **Why Gate #1 is mandatory:** Without `no_travel_miles` first, a route with `20 mi No Travel / 0 mi Severe` falsely beats a safe route with `0 mi No Travel / 1 mi Severe`!
- **All 3 routes contain `No Travel` miles:** Never show green `Recommended`. Display **`Best Available — Unsafe (No Travel)`** + Dispatch Hold banner (`49 CFR § 392.14`) + zero-extra-API-call **`earliest_safe_departure`** scan (`shift_hr` in `1..48`, `<5 ms` in Python/TS!) with a 1-click **`Apply +Xh`** button.

### 3.5 Locked REST API JSON Contract (`POST /api/trips/analyze`)

**Request:**
```json
{
  "origin": { "label": "Denver, CO", "lat": 39.7392, "lon": -104.9903 },
  "destination": { "label": "Salt Lake City, UT", "lat": 40.7608, "lon": -111.8910 },
  "departure_time": "2026-12-30T15:00:00Z",
  "load_weight_lb": 35000,
  "interval_miles": 25
}
```
*(Validation: US/NA lat/lon, `load_weight_lb ∈ [0, 120000]`, `interval_miles ∈ {10, 25, 50}`, `departure_time ∈ [now - 1h, now + 48h]` extendable to `+5d`.)*

**Response (abbreviated contract — compact columnar arrays for heatmap):**
```json
{
  "meta": {
    "request_id": "uuid",
    "provider": "tomtom",
    "weather_provider": "open-meteo",
    "data_source": "live",
    "cache_hit": { "routes": true, "weather": false },
    "reference_time_utc": "2026-12-30T15:00:00Z",
    "horizon_hours": 48,
    "forecast_max_utc": "2027-01-06T14:00:00Z",
    "weather_missing_count": 0
  },
  "routes": [
    {
      "id": "route-a",
      "label": "via I-80 W",
      "route_source": "primary",
      "detour_pct": 0.0,
      "truck_restricted": true,
      "total_miles": 521.4,
      "duration_seconds": 27480,
      "eta_method": "step_interpolation",
      "geometry": { "type": "LineString", "coordinates": [[-104.9903, 39.7392]] },
      "eta_profile": [[0.0, 0], [10.0, 560]],
      "checkpoints_base_10mi": [
        {
          "index": 0,
          "mile": 0.0,
          "lat": 39.7392,
          "lon": -104.9903,
          "segment_miles": 5.0,
          "eta_utc": "2026-12-30T15:00:00Z",
          "eta_local": "2026-12-30T08:00:00-07:00",
          "tz_abbr": "MST",
          "day_offset": 0,
          "weather": {
            "wind_mph": 38.4,
            "wind_gust_mph": 51.2,
            "rain_in_hr": 0.0,
            "snow_in_hr": 0.2,
            "temp_f": 28.0,
            "weather_missing": false,
            "is_extended_forecast": false,
            "is_forecast_clamped": false
          },
          "hourly_slice": { "wind_mph": [], "rain_in_hr": [], "snow_in_hr": [] },
          "risk": {
            "score": 2,
            "label": "High",
            "base_wind_score": 2,
            "load_wind_score": 2,
            "rain_score": 0,
            "snow_score": 0,
            "escalated_by_load": false,
            "dominant_factor": "wind",
            "contributing_factors": ["wind"],
            "explanation": "Wind 38.4 mph triggers High (35–44 mph threshold)."
          }
        }
      ],
      "summary": {
        "miles_by_tier": { "low": 410.0, "moderate": 68.9, "high": 42.5, "severe": 0.0, "no_travel": 0.0 },
        "weighted_avg_risk": 0.30,
        "rank_key": [0.0, 0.0, 42.5, 0.3, 458.0, 521.4, "route-a"]
      }
    }
  ],
  "recommendation": {
    "recommended_route_id": "route-b",
    "all_routes_unsafe": false,
    "deciding_criterion": "high_miles",
    "explanation": "Route B (I-70 W) chosen: tied on Severe mi (0.0), fewer High mi (0.0 vs 42.5 on Route A).",
    "earliest_safe_departure": null
  },
  "corridor_heatmap": {
    "hours": 49,
    "reference_time_utc": "2026-12-30T15:00:00Z",
    "bounds": [-112.4, 38.8, -104.4, 42.1],
    "mask_polygon": { "type": "Polygon", "coordinates": [] },
    "stations": {
      "lon": [-104.99],
      "lat": [39.74],
      "wind_mph": [[38.4]],
      "rain_in_hr": [[0.0]],
      "snow_in_hr": [[0.2]]
    }
  }
}
```
*(Columnar `stations.*` arrays pack `[stationIdx][hourIdx]` for `≤150` stations × `49` hours ≈ `102 KB` Float32 uncompressed / `~18–30 KB` gzipped! Companion endpoints: `GET /api/health` and `GET /api/geocode/autocomplete?q=...&country=us`.)*

### 3.6 Instant 0ms Client-Side Load Re-Scoring & Interval Slicing Contract
- On initial load, Django returns authoritative scoring at the requested `load_weight_lb` + `checkpoints_base_10mi` (including compact `hourly_slice` for `earliest_safe_departure` shift checks!).
- When **Load Weight** moves → TypeScript pure module (`src/domain/riskEngine.ts`) recomputes checkpoint `risk`, Voronoi `summary`, `rank_key`, `recommendation`, `earliest_safe_departure`, and the `Combined Risk` slice of the WebGL texture via `gl.texSubImage2D` in **`<1 ms` (0 API calls)**.
- When **Interval (`10 / 25 / 50 mi`)** toggles → TypeScript cleanly resamples `checkpoints_base_10mi` at `d = 0, step, 2*step, ..., L_api` and recalculates Voronoi weights (`0 API calls`, smooth fade!).
- **Zero-drift guarantee:** Both `pytest` and `Vitest` import the exact same `fixtures/risk-rule-vectors.json` covering all 30 golden cases.

---

## 4. Visual Brand, Map & Heatmap Design Spec

### 4.1 Brand & Colorblind-Safe Token System (Semantic Separation Locked)

| Category | Token | Hex / Value | Usage Rule |
| :--- | :--- | :--- | :--- |
| **Brand Chrome** *(PDF pixel-sampled)* | `--brand-teal-900` | **`#043D4C`** | 48px top header bar, primary CTA, active focus |
| **Brand Logo Badge** | `--brand-teal-950` / `--brand-ice-200` / `--brand-coral` | **`#043B4B`** / **`#BCDDDE`** / **`#F84960`** | **Coral `#F84960` strictly inside logo dot ONLY** — never buttons, alerts, or map markers! |
| **Light Surfaces** | Canvas / Panel / Border | `#F4F7F8` / `rgba(255,255,255,0.92)` / `#D5E0E3` | Default daylight dispatch UI (`backdrop-filter: blur(12px)`) |
| **Dark Surfaces** | Canvas / Panel / Border | `#061B22` / `rgba(10,38,48,0.88)` / `#194250` | Toggleable night-cab dispatch mode (`Fiord` basemap) |
| **Typography** | Display / UI / Telemetry | `Plus Jakarta Sans` / `Inter` / `JetBrains Mono` | **`font-variant-numeric: tabular-nums`** on ALL numbers (no scrub jitter!) |

| Risk Tier | Light Map Line/Marker | Dark Map Line/Marker | UI Badge (Bg / Text) | Non-Color Redundant Encoding |
| :--- | :--- | :--- | :--- | :--- |
| **Low (`0`)** | `#0D9488` *(Cool Teal)* | `#2DD4BF` | `#CCFBF1` / `#115E59` | Thin solid line, small `•` dot |
| **Moderate (`1`)** | `#D97706` *(Warm Amber)* | `#FBBF24` | `#FEF3C7` / `#92400E` | Medium dot, hollow `▲` |
| **High (`2`)** | `#EA580C` *(Vermilion)* | `#FB923C` | `#FFEDD5` / `#9A3412` | Ringed dot, solid `▲` |
| **Severe (`3`)** | `#BE123C` *(Deep Crimson)* | `#F43F5E` *(Rose)* | `#FFE4E6` / `#881337` | Thick dot, `◆` diamond + pulse ring |
| **No Travel (`4`)** | **`#2E1065`** + `#F43F5E` dash | `#FAFAFA` + `#E11D48` dash | `#2E1065` / `#FFFFFF` | **Double-dash line + `⊘` glyph + diagonal hatch on ribbon!** |

*(Continuous heatmap ramps fade lower tails to `alpha = 0` — Rain `<0.02`, Snow `<0.05`, Wind `<12 mph` — so calm corridors reveal crisp basemap roads.)*

### 4.2 Single-Screen `100dvh` Dispatch Map Canvas Wireframe

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ [● spotter RouteChoice]  [DEN → SLC] ● Live  │ [Risk|Wind|Rain|Snow] │ [☀/☾] [Presets▾]│ ← 48px #043D4C
├──────────────────────────┬─────────────────────────────────────────────────────────────┤
│ ╭─ Trip Controls ──────╮ │                                                             │
│ │ Origin   [Denver, CO]│ │             ╔═══╗                                           │
│ │ Dest     [SLC, UT   ]│ │        Route B (REC) ─── teal/amber risk segments           │
│ │ Departs  [Today 8am ]│ │             ░░░░░░░ ±30mi IDW corridor swath ░░░░░░░        │
│ │ Load Weight 35,000 lb│ │             ╚═══╝     🚚 (Truck Ghost @ +14h)               │
│ │ ●━━━━━━━━○────────── │ │             Alt Route A ── [◆ Severe] [⊘ No Travel]         │
│ │ [15k][35k][45k][80k] │ │                        ┌─────────────────────────┐          │
│ │ Sampling: [10|25|50] │ │                        │ Route A • MI 210        │          │
│ │ ⚡ Re-scored in 0.4ms │ │                        │ ETA Tue 11:32 AM MST    │          │
│ ╰──────────────────────╯ │                        │ Wind 47 mph (Gust 59)   │          │
│ ╭─ Route Comparison ───╮ │                        │ 45–54+>30k → No Travel  │          │
│ │ ★ RECOMMENDED   +18m │ │                        │ [← Prev]      [Next →]  │          │
│ │ Route B · I-70 W     │ │                        └─────────────────────────┘          │
│ │ ▓▓▓▓▓▓▓▓▓▒▒▒▒░░ (bar)│ │                                                ┌──────────┐ │
│ │ 0 NT · 0 Sev · 532mi │ │                                                │ Legend   │ │
│ │ "0 Severe vs 42 mi"  │ │                                                │ mph/in/hr│ │
│ ├──────────────────────┤ │                                                │ [+][-][⊡]│ │
│ │ ALT 2 · I-80 Fastest │ │   ╭─ 0–48h Forecast Timeline ────────────────────────────╮  │
│ │ ▓▓▓▓▓▒▒░░░██⊘  (bar) │ │   │ [▶] [1×▾]  Tue 2:00 PM (+14h)   Map Snapshot vs ETA │  │
│ ├──────────────────────┤ │   │ DEP▼ ░░▒▒▓▓███▓▓▒▒░░░░░▲ARR  (embedded risk strip!) │  │
│ │ ALT 3 · US-40 North  │ │   │ 0h     +12h     +24h     +36h     +48h              │  │
│ ╰──────────────────────╯ │   ╰──────────────────────────────────────────────────────╯  │
└──────────────────────────┴─────────────────────────────────────────────────────────────┘
    ↑ 372px collapsible rail (mobile: 3-snap bottom sheet!)
```

### 4.3 60fps Heatmap & Map Interaction Pipeline
1. **Z-Order (bottom→top):** Basemap → WebGL2 IDW Heatmap (`0.48–0.62` alpha, feathered `32→38 mi` corridor mask) → Alternate route casings/lines (`3.5–5px`, `0.58` opacity) → **Recommended route casing + glow (`5.5–8px`)** → Adaptive zoom checkpoints (`z<5.5`: High/Severe/No Travel only; `z5.5–7.5`: Mod+; `z≥7.5`: all + mile labels; zero blind numeric clusters!) → Origin/Dest & Truck Ghost markers (≤5 DOM nodes total).
2. **Texture Packing & Uniform Scrub:** Upload `stationCoords` + `corridorMask` (`512×512` `R8`) + `49 × N` `Float32` `DataTexture` once per route load. Dragging or playing updates **only `u_timeMix`** inside `rAF` + `map.triggerRepaint()` (`framebufferFactor = 0.5`). DOM timestamp badge throttles to ~15 Hz.
3. **Cross-Highlighting & Keyboard Controls:** Card↔polyline hover via `map.setFeatureState()` (never `setData()`!). Shortcuts: `Space` (play/pause), `←/→` (`±1h`, `Shift` = `±6h`), `1/2/3` (focus route), `Esc` (close popover).
4. **Resilient UX States:** Auto-load flagship corridor on open (`<2s` wow rule); phased stepper (`1. Routing ✓ → 2. Fetching 48h wx… → 3. Scoring`); calm cold-start pill after `3.5s` (`"Waking weather engine…"`), labeled `SAMPLE DATA` fallback + `Retry Live` button if API fails; `fitBounds` padding accounts for floating rail + bottom scrubber.

### 4.4 High-ROI Polish vs. Scope Creep Guardrails
- **SHIP:** 0 ms load re-scoring + shared parity vectors, WebGL2 IDW heatmap, risk sparkline on scrubber, truck ghost markers, proportional severity ribbons + `"Why Recommended"` delta, click-to-pin rule trace (`Prev/Next`), `earliest_safe_departure` chip, 1-click corridor presets, JSON/CSV trip brief export, cold-start/fallback banners.
- **SKIP:** Auth/login/JWT, payments/billing, AI chatbot/LLM summary box, mock FuelSeek/ELD/load-board data, marketing landing page before app, 3D terrain/globe/rain particles, multi-page nav, Redux/Zustand.

---

## 5. 4-Day Build Roadmap (Mapped to 40 / 40 / 15 / 5% Rubric)

| Day | Focus & Concrete Milestones | Rubric Pillar | Exit Criteria ("Done") |
| :--- | :--- | :--- | :--- |
| **Day 1** | **Backend Domain Engine + API Skeleton** — Django 5/DRF scaffold, `risk_engine.py` (`Decimal` thresholds, load rules, Voronoi, UTC DST, piecewise ETA, 6-tuple ranker, `earliest_safe_departure`), `fixtures/risk-rule-vectors.json`, TomTom + Stadia fallback + 3-route guarantee pipeline, Open-Meteo batching (`forecast_days=7`, `rain+showers`, `null → weather_missing`), Upstash/`LocMemCache`, `/api/health`, `/api/geocode/autocomplete`, `/api/trips/analyze`. | **40% Logic · 15% Code** | All **30 `pytest` cases green**; `POST /api/trips/analyze` returns real 3 routes + 49-hr corridor matrix for Denver → SLC in `<1.5s` warm / `<3s` cold. |
| **Day 2** | **Dispatch Canvas + MapLibre v6 + Core UX** — Vite+React+TS+Tailwind scaffold, Spotter `#043D4C` tokens & inline SVG lockup, OpenFreeMap `positron`/`fiord` + `setWorkerUrl()`, left control rail (bundled hubs + Geoapify autocomplete, presets, `Load Weight` slider + presets, `10/25/50 mi`), `src/domain/riskEngine.ts` + `Vitest` parity test, risk-segmented polylines + adaptive checkpoints + cross-highlighting + severity ribbon cards + rule-trace popover. | **40% UI/Map · 40% Logic** | Instant **0 ms load-weight flip** & `10/25/50 mi` toggle working end-to-end; `Vitest` parity suite **100% green** against shared JSON vectors. |
| **Day 3** | **60fps Corridor Heatmap + Scrubber Polish** — Perpendicular-transect mask polygon + WebGL2 IDW `CustomLayerInterface` (fall back to `CanvasSource` only if driver issues after 3h!), `Risk / Wind / Rain / Snow` toggles + numeric legend w/ threshold ticks, bottom 0–48h scrubber w/ embedded risk sparkline + `DEP`/`ARR` pins + Play/Pause (`Space`) + Truck Ghost Markers, responsive mobile 3-snap sheet, cold-start/all-unsafe/fallback banners, JSON/CSV brief export. | **40% UI/Map Smoothness** | Scrubbing 0–48h & dragging weight slider hit **locked 60fps** (zero dropped frames in DevTools FPS meter); mobile `390px` & desktop `1440px` clean. |
| **Day 4** | **Deploy, Audit, Visual QA & Loom** — Deploy Django on Render Free + Upstash Redis + 10-min `/api/health` cron ping; deploy React on Vercel Hobby w/ env vars; test cold start, error fallback, & all 4 golden corridors live; polish `README.md` (architecture diagram, rule table, assumptions, local 2-command setup); record **~7:30 Loom walkthrough**; final clean commit & link verification. | **15% Code · 5% Docs & Walkthrough** | Live hosted URL loads flagship corridor in `<2s` (warm), zero console/network errors, `pytest` + `vitest` + `build` green, Loom recorded & linked. |

---

## 6. Verification, Testing & Demo Plan

### 6.1 Golden Test Suite (Shared `pytest` + `Vitest` Vectors — 30 Cases)
Full matrix lives in [`03-risk-engine-and-math.md` §6.1](./03-risk-engine-and-math.md). Critical non-negotiable gates:
- **Boundaries:** Wind `24.99/25/34.9/35/44.99/45/54.99/55`, Rain `0.0999/0.10/0.2499/0.25/0.4999/0.50/1.00/1.0001`, Snow `0.4999/0.5/0.9999/1.0/1.9999/2.0/3.0/3.0001`, float epsilon `0.1 + 0.15`.
- **Load rules:** `45 mph` @ `30,000` (Severe) vs `30,001` (No Travel); `35 mph` @ `40,000` (High) vs `40,001` (Severe); `55 mph` @ `0` vs `80,000` (No Travel, `escalated_by_load=false`).
- **Weather hygiene:** `precipitation=1.0, rain=0, showers=0, snowfall=0.7` (no double-count!), `rain=0.12 + showers=0.20 = 0.32` (High), `null → weather_missing=true` (never `Low`), `snowfall_cm=5.08 → 2.0 in/hr`.
- **Geometry & time:** Voronoi sum `≡ L_api`, duplicate guard (`100.02 mi`), short route (`12.4 mi`), piecewise urban/hwy ETA, DST spring-forward (`2026-03-08 America/Denver`) & fall-back (`2026-11-01`), ceiling precip bucket vs wind lerp, `>48h` extended vs clamped.
- **Ranking:** `No Travel` inversion (`20 NT / 0 Sev` loses to `0 NT / 1 Sev`), PDF tier ties (`High`, `avg_risk`, `duration`), float-noise tie fallthrough, all-3-unsafe + `earliest_safe_departure`.

### 6.2 Showcase US Demo Corridors (Built-in 1-Click Presets)
1. **Denver, CO → Salt Lake City, UT *(Hero #1)*:** I-25/I-80 W (WY crosswinds `35–55+ mph`) vs I-70 W/US-6 (mountain snow) vs US-40 W — showcases live `35k → 45k lb` flip!
2. **Chicago, IL → Buffalo, NY *(Snow #2)*:** I-90 Lake Erie snow-squall band vs I-80 southern bypass — vivid heatmap animation.
3. **Atlanta, GA → Chicago, IL *(Rain / HOS #3)*:** I-75/I-65 vs I-24/I-57 — urban-vs-interstate ETA & `>11h` HOS badge.
4. **Dallas, TX → Denver, CO *(Multi-TZ Backup #4)*:** Crosses CT → MT, verifies `(+1d)` ETA & UTC continuity.

### 6.3 ~7:30 Loom Walkthrough Script (5–10 Min Target)
- **`0:00–0:45`** Cold open directly on pre-loaded live corridor (`Denver → SLC`) + smooth pan/zoom.
- **`0:45–2:00`** Route flow, toggle sampling **`50 → 25 → 10 mi`**, inspect checkpoint rule-trace popover + `Next →`, show severity ribbon & `"Why Recommended"` delta.
- **`2:00–3:15`** **KILLER MOMENT:** Drag load weight **`15k → 35k → 45k → 80k lb`** — watch Route A flip `Severe → No Travel` and recommendation swap live in `<1 ms` (0 API calls!).
- **`3:15–4:45`** Play/scrub **0–48h slider** @ 60fps (briefly flash DevTools FPS counter!), point out embedded risk sparkline, Truck Ghost Markers, `Risk → Wind → Rain → Snow`, and `Positron ↔ Fiord` dark toggle.
- **`4:45–6:15`** Code tour: pure `risk_engine.py`, 3-route guarantee + Open-Meteo batching/caching, WebGL2 `u_timeMix` uniform loop, OpenFreeMap zero-key rationale.
- **`6:15–7:15`** Run `pytest` + `Vitest` parity test suite live in terminal.
- **`7:15–7:45`** Wrap-up, GitHub/README link, and conscious trade-offs.

### 6.4 Deployment Checklist
- [ ] Pre-warm Render backend (`/api/health`) & configure 10-min UptimeRobot/cron-job.org monitor before sharing link.
- [ ] Verify CORS exact prod origin + Vercel preview regex; confirm **zero API keys** appear in `frontend/dist` bundle.
- [ ] Verify live `DEN → SLC` + fallback `SAMPLE DATA` mode (test by temporarily blocking backend URL).
- [ ] Verify `OpenFreeMap` + `Open-Meteo` attributions visible, `0` console errors, `0` horizontal overflow on desktop & `390px` mobile.

---

## 7. Remaining Open Decisions / Assumptions (Max 5)

1. **Free API Keys Provisioning (Day 1, ~5 min):** Confirm you'll create free no-CC keys for **TomTom**, **Stadia Maps** (fallback), **Geoapify**, and **Upstash Redis** — or tell us if you already have a Mapbox/HERE key to prefer instead.
2. **Weight Semantics (`Load Weight` vs `GVW` for Routing API):** Risk rules strictly apply user input directly to `>30,000` / `>40,000 lb`. Confirm default assumption for **TomTom truck routing** only: treat input as *cargo payload* and add `~32,000 lb` tare (capped at `80,000 lb` legal GVW) for bridge/weight routing — vs passing raw value as GVW.
3. **Zero-Cold-Start Backend Option:** Proceed with **$0 Render Free + 10-min keep-alive ping**, or prefer **Fly.io ($0 under $5 credit, CC)** / **Railway Hobby ($5/mo)** for zero sleep management?
4. **UI Component Library:** Lock **Tailwind CSS + custom Spotter tokens** (fastest, cleanest map overlays, smallest bundle), or prefer **Material UI (MUI)** to mirror Spotter's job-description frontend stack?
5. **Hero Demo Fallback When Live Weather Is Calm:** If `Denver → SLC` happens to have calm winds when recording the Loom, should we auto-fall back to whichever of our 4 preset corridors has active `35–54+ mph` wind that day (keeping a clearly labeled static `SAMPLE DATA` snapshot only as backup)?
