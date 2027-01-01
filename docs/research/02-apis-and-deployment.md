# 02 — Third-Party APIs, Caching, Architecture & Vercel+Django Deployment

> **Assessment Ground Truth:** *Weather-Aware Truck Routing* (`docs/fs-assessment-spotter.pdf`)  
> **Mandated Stack:** React + Django | **Deliverables:** GitHub repo, hosted app, 5–10 min Loom  
> **Evaluation Weights:** 40% Routes / Weather / Risk / Recommendation · 40% UI / Map / Heatmap Smoothness · 15% Code Quality · 5% Docs & Walkthrough  
> **Guiding Rule:** *"Prioritize correctness and clarity over extra features."*  
> **Target Assessment Hosting Cost:** **$0/month** (with optional $3–$5/mo zero-cold-start upgrade path)

---

## Executive Summary

| Layer | Primary Choice | Fallback Choice | Monthly Cost (Assessment Traffic) | Key Reason |
| :--- | :--- | :--- | :--- | :--- |
| **Routing (3 truck routes)** | **TomTom Routing API** (`travelMode=truck`, `maxAlternatives=2..5`, `vehicleWeight`) | **Stadia Maps / Valhalla** (`costing: "truck"`, `alternates: 2`) → **Mapbox Directions** (`alternatives=true`, max 2 alts) → **OSRM** | **$0** (2,500 req/day free, **no credit card**) | Native truck weight/commercial routing, up to 5 alternatives, no CC barrier, clean per-leg points + `travelTimeInSeconds` |
| **Geocoding / Autocomplete** | **Geoapify Autocomplete API** (`/v1/geocode/autocomplete`) + bundled US freight city presets | **Stadia Maps Geocoding v2** (Pelias) → **Photon** (demo) / **Nominatim** (submit-only) | **$0** (3,000 credits/day free, **no credit card**, commercial OK w/ attribution) | Purpose-built type-ahead autocomplete without violating Nominatim's strict ban |
| **Weather (Checkpoints + 0–48h Corridor)** | **Open-Meteo Forecast API** (batched GET, `wind_speed_unit=mph`, `precipitation_unit=inch`) | **NWS / NOAA `api.weather.gov`** (US-only emergency fallback) + **cached golden corridor snapshots** | **$0** (10,000 weighted calls/day free, no API key, CC-BY 4.0) | Only free API that batches 50–100+ coordinates in a single HTTP request with hourly `rain`, `snowfall`, `wind_speed_10m`, and HRRR/RRFS `best_match` US models |
| **Frontend Hosting** | **Vercel Hobby** (React + Vite + TypeScript SPA) | Cloudflare Pages / Netlify | **$0** | User preference, instant CDN, preview deploys, zero SSR hydration friction with MapLibre GL / deck.gl |
| **Backend Hosting** | **Render Free** (Django 5 + DRF + Gunicorn) + external 10-min `/api/health` keep-alive ping during review | **Fly.io** (`shared-cpu-1x` 256–512MB under $5/mo credit w/ card) or **Railway Hobby** ($5/mo always-on) | **$0** (or $5/mo for zero sleep management) | True long-running WSGI container avoids Vercel serverless ephemeral FS / SQLite / cold-start fragility |
| **Cache & Rate-Limit Shield** | **Upstash Redis Free** (shared across restarts/workers) | Django `LocMemCache` (local dev zero-config fallback) | **$0** (250 MB, 500k cmds/mo, **no credit card**) | Shields routing/weather quotas; enables instant 0-API-call re-scoring on load-weight/interval edits |

> **Biggest Trap Avoided:** Never point live type-ahead autocomplete at **Nominatim**, never request **OpenRouteService** `alternative_routes` for routes >100 km (hosted API hard-caps them at **100 km**), never assume a routing API *always* returns 3 routes, and never treat **RainViewer** radar tiles as a 48-hour forecast.

---

## 1. Routing APIs (Must Yield 3 Route Options)

### Exact Assessment Requirements Impacting Routing
- Generate **3 route options** using a routing API.
- Compute truck **estimated arrival time (ETA)** at every **10 / 25 / 50 mi** checkpoint (requires accurate per-segment/per-step durations, not just a single average speed!).
- Factor **load weight** into weather risk rules (and ideally into truck-compliant routing for bridge/weight restrictions).

### Side-by-Side Comparison (2025/2026 Verified)

| Provider | Max Routes Returned (incl. primary) | Native Truck Profile (Weight / Height / Bridges) | Free Tier & Rate Limits | API Key / Credit Card | Typical Latency | Geometry Format | Step / Segment Durations (for Checkpoint ETAs) | Assessment Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **TomTom Routing API** (`calculateRoute`) | **Up to 6** (`maxAlternatives=0..5`) | **Yes** — `travelMode=truck`, `vehicleCommercial=true`, `vehicleWeight` (kg), height/width/length/axle/hazmat | **2,500 req/day** free on Freemium (some legacy/partner docs list 20k/mo tiers). Overage ~$0.50–$6/1k | Key required · **No CC** | ~250–600 ms | JSON `legs[].points[]` `{latitude, longitude}` | `summary.travelTimeInSeconds` + `guidance.instructions` / `sections` (speed/traffic) + leg durations | **✅ Primary Pick** |
| **Stadia Maps (Valhalla)** | **Up to 4** (`alternates: 0..3`; **0 if >2 waypoints!**) | **Yes** — `costing: "truck"`, `weight`, `height`, `width`, `length`, `axle_load`, `hazmat`, `use_truck_route` | **200,000 credits/mo** free (non-commercial dev/proto only; hard stop, no surprise bill). Paid Starter ~$20/mo | Key required · **No CC** | ~200–500 ms | **Polyline6** (`1e6` precision) | `trip.legs[].maneuvers[].time` & `length` (very granular per-maneuver ETAs!) | **✅ Best Fallback #1** |
| **Mapbox Directions API v5** | **Up to 3** (`alternatives=true` → up to 2 alternatives) | **Partial** — `mapbox/driving` supports `max_weight`, `max_height`, `max_width` (check profile availability; note `alternatives=true` + heavy constraints can reduce hits) | **100,000 req/mo** free; ~$2/1k after | Key required · **CC usually required** | ~150–400 ms | **Polyline6** (`geometries=polyline6`) or GeoJSON | **`annotations=duration,distance`** gives **per-coordinate** duration & distance arrays! | **✅ Strong Fallback #2** (gold-standard ETA annotations) |
| **HERE Routing API v8** | **Multiple** (`alternatives=N`; typically up to 5–6 depending on profile) | **Best-in-class** — `transportMode=truck`, `truck[grossWeight]` / `vehicle[grossWeight]`, height/width/length/axle/hazmat; auto speed profile tiers (≤7.5t, 7.5–18t, >18t) | **5,000 req/mo** free for advanced/truck routing (30k/mo car); ~$2.50/1k after | Key required · **CC required** (Limited card-free plan retired) | ~250–550 ms | **Flexible Polyline** (`return=polyline`, needs `flexpolyline` decoder) | **`spans=duration,length,speedLimit`** with polyline index `offset`s | **Strong alternative** if user already has a HERE key |
| **GraphHopper Cloud** | `algorithm=alternative_route` (typically 2–3; costs **2 credits/req**) | **Yes** (cloud & custom profiles; best on paid/self-hosted) | **500 credits/day** free (non-commercial only; max 5 locs/req). Basic ~€69/mo | Key required · No CC | ~200–500 ms | Encoded polyline or GeoJSON | `instructions[].time` & `distance` + `details` | Tight daily cap (250 alt queries/day) |
| **OpenRouteService (ORS)** | Hosted API: **`target_count: 3` BUT hard-capped at 100 km total distance!** | **Yes** — `driving-hgv` (weight, height, width, axle load from OSM) | Directions: **2,000 req/day** (40 req/min); 8k+ is total pool across endpoints | Key required · No CC | ~300–700 ms | Encoded polyline or GeoJSON | `segments[].steps[].duration` & `distance` | **❌ Disqualified** for US freight corridors (>100 km fails on hosted API!) |
| **Google Routes API** | `computeAlternativeRoutes: true` (typically 1–3 total) | **No native US truck weight/height/bridge routing** in standard Routes API (passenger vehicle focus) | **10,000/mo** Essentials ($5/1k after); **5,000/mo** Pro w/ traffic ($10/1k after) | Key required · **CC required** | ~200–450 ms | Encoded polyline (`encodedPolyline`) | `legs[].steps[].staticDuration` & `distanceMeters` | **❌ Not ideal** (no truck restrictions + CC) |
| **OSRM Public Demo** (`router.project-osrm.org`) | `alternatives=true` (or `3`, often returns 1–2) | **No** — car, bike, foot only; no truck Lua profile on public demo | **~1 req/sec**, zero SLA, testing/demo only, IP-ban risk on bursts | **No key / No CC** | ~150–600 ms (unreliable) | Polyline5/6 or GeoJSON | `annotations=duration,distance` per segment | **⚠️ Dev / last-resort only** (never primary for hosted demo) |

### Key API Parameter Snippets (Verified Schemas)

#### TomTom Routing API v1 (Primary)
```http
GET https://api.tomtom.com/routing/1/calculateRoute/{origLat},{origLon}:{destLat},{destLon}/json
  ?travelMode=truck
  &vehicleCommercial=true
  &vehicleWeight={grossWeightKg}
  &vehicleHeight=4.11
  &vehicleWidth=2.59
  &vehicleLength=21.3
  &maxAlternatives=2
  &alternativeType=anyRoute
  &computeTravelTimeFor=all
  &routeType=fastest
  &sectionType=motorway,tollRoad,tunnel
  &departAt={ISO8601_UTC}
  &instructionsType=tagged
  &key={TOMTOM_API_KEY}
```
> **Note on `vehicleWeight` vs Assessment `load_weight`:** The PDF asks for **load weight** (cargo weight, e.g., 15k–45k+ lb; typical US Class 8 empty tractor-trailer tare weight ≈ 30,000–35,000 lb, max legal GVW = 80,000 lb). Be explicit in code and README whether you pass `gross_weight_kg = round((load_weight_lb + TARE_WEIGHT_LB) * 0.453592)` (or clamp to a legal GVW cap like 80,000 lb so routing doesn't fail on edge-case inputs like `load_weight = 60,000 lb`). Meanwhile, **always apply the PDF's exact load-weight thresholds** (`>30,000 lb`, `>40,000 lb`) directly to the **user-entered Load Weight** field!

> **TomTom ETA Granularity Note:** TomTom `legs[].points[]` gives exact coordinates, while `guidance.instructions[]` (with `instructionsType=tagged` or `coded`) gives maneuver `pointIndex`, `routeOffsetInMeters`, and `travelTimeInSeconds` cumulative from departure! That lets us linearly interpolate exact **ETA at every 10/25/50-mile checkpoint** (honoring highway vs urban vs mountain grade speed changes).

> **Important `departAt` Constraint:** Only pass `departAt` if the departure time is in the future (TomTom rejects past timestamps with HTTP 400). If user chooses "now" or a slightly past time, omit `departAt` (defaults to current time).

#### Stadia Maps / Valhalla (Fallback #1)
```http
POST https://api.stadiamaps.com/route/v1?api_key={STADIA_API_KEY}
Content-Type: application/json

{
  "locations": [
    { "lat": 41.8781, "lon": -87.6298 },
    { "lat": 39.7392, "lon": -104.9903 }
  ],
  "costing": "truck",
  "costing_options": {
    "truck": {
      "weight": 36.2,
      "height": 4.11,
      "width": 2.59,
      "length": 21.3,
      "use_truck_route": 1.0
    }
  },
  "alternates": 2,
  "units": "miles",
  "directions_options": { "shape_format": "polyline6" }
}
```
- **Unit Gotcha:** Valhalla `costing_options.truck.weight` is in **metric tons** (`t`), NOT kg! (`1,000 lb = 0.453592 t`).
- **Response Parsing:** Primary route is `response.trip.legs[0].shape` (polyline6, factor `1e6`); alternates are `response.alternates[i].trip.legs[0].shape`.

### Guaranteed 3-Route Fallback Strategy (CRITICAL for 40% Pillar)

On rural corridors (e.g., Denver → Salt Lake City, Fargo → Billings) or heavily constrained truck routes, **every** routing API will occasionally return only **1 or 2** distinct routes. The assessment requires **3 route options**, so the Django backend must enforce a deterministic **Guaranteed 3-Route Pipeline**:

```text
Step 1: Primary Query (e.g., TomTom truck, maxAlternatives=2, routeType=fastest, alternativeType=anyRoute)
        └─ Returns 3 distinct routes (pairwise path overlap < 80%)? → DONE!

Step 2: Strategy Diversity Query (if < 3 routes)
        ├─ Query A: avoid=tollRoads (or Stadia Maps `use_tolls: 0.0`)
        ├─ Query B: routeType=shortest (for TomTom)
        └─ Query C: avoid=motorways (ONLY if trip ≤ 300 mi; otherwise US highways detour 2–3×)
        └─ Deduplicate against existing routes (require ≤ 80% corridor overlap AND duration ≤ 1.65× fastest).

Step 3: Perpendicular Via-Waypoint Injection (if still < 3 routes)
        ├─ Compute corridor midpoint M (45–55% along primary route) and unit perpendicular normal N.
        ├─ Generate candidate waypoints offset ±Δ miles along N where Δ = clamp(0.12 × trip_miles, 15, 75) miles.
        ├─ Also try a second offset (±1.6×Δ or shifted 35% / 65% along route) if the first fails or snaps back to the interstate.
        ├─ Query routing API with origin → via_point → destination (remember: Valhalla forces `alternates=0` when >2 waypoints, which is fine here!).
        └─ Filter out: routes violating detour cap (> 1.75× fastest duration) or overlapping ≥ 85% with existing routes.

Step 4: Cross-Provider Fallback (if primary API fails / times out / hits 429)
        └─ Automatic failover: TomTom → Stadia Maps (Valhalla) → OSRM (flagged `truck_restricted: false` warning badge in UI).

Step 5: Final Honest Labeling
        └─ Never fabricate fake geometry! If a route was found via Step 2/3, tag its metadata (`route_source: "alternative" | "avoid_tolls" | "shortest" | "via_waypoint"`, `detour_pct`) so the UI clearly explains how all 3 corridors differ (and if an extreme edge case like a single island highway truly only has 1 physical road, surface an honest notice).
```

**Corridor Overlap Deduplication Metric (fast & robust):**  
Downsample each route polyline to ~50 evenly spaced points, project into approximate miles (or use haversine), and compute the fraction of points on Route B that lie within **5 miles** of any point on Route A. If `overlap > 0.80`, treat them as effectively identical and reject the duplicate.

---

## 2. Geocoding & Autocomplete APIs

### Side-by-Side Comparison (2025/2026 Verified)

| Provider | Free Tier | Credit Card? | Autocomplete Allowed? | Rate Limit | US Address & City Precision | Commercial / Attribution TOS | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Geoapify** (`/v1/geocode/autocomplete`) | **3,000 credits/day** (1 credit/req) | **No** | **Yes** — dedicated type-ahead endpoint | ~5 req/sec free | Excellent (OSM + OpenAddresses + US TIGER) | **Yes**, commercial OK with OSM/Geoapify attribution | **✅ Primary Pick** |
| **Stadia Maps Geocoding v2** (Managed Pelias) | **200,000 credits/mo** (~1 credit/keystroke optimized) | **No** | **Yes** — dedicated Autocomplete v2 | Generous burst | Excellent (Pelias + OpenAddresses + Who's On First) | Non-commercial free tier (hard stop) | **✅ Best Fallback #1** |
| **Photon (Komoot)** (`photon.komoot.io`) | Free public demo | No | Engine supports it, **but live prod traffic discouraged** | Unwritten dynamic throttle (~1 req/s safe) | Good (OSM, typo-tolerant) | Best-effort, no SLA, IP ban risk | Dev fallback only |
| **OpenStreetMap Nominatim** (`nominatim.openstreetmap.org`) | Free public server | No | **❌ STRICTLY BANNED!** | **1 req/sec global app cap** + custom `User-Agent` required | Good | Submit-only geocoding; aggressive banning | **❌ Never for autocomplete** (OK only for final Enter-key geocode fallback) |
| **Mapbox Geocoding / Search Box** | 100k temp geocoding/mo · Search Box sessions: **500–1,000 free/mo** | Usually **Yes** | Yes (Search Box) | High | Very strong | Proprietary (no permanent storage on temp tier) | Overkill + CC required |
| **OpenCage** | 2,500 req/day (testing/trial) | No | Basic forward search only (not optimized for type-ahead) | **1 req/sec** | Good (OSM-based) | Testing only on free tier | Not built for type-ahead |
| **Google Places (New) Autocomplete** | **10,000/mo** Essentials ($2.83/1k after) + Place Details **10k/mo** ($5/1k after) | **Yes** | Yes (session tokens) | High | Best-in-class | Strict Google Maps display/TOS restrictions | Overkill + CC + TOS |
| **Self-hosted Pelias** | Free software | N/A | Yes | Unlimited | Excellent | Apache 2.0 | Way too heavy for 4-day take-home (~95GB+ RAM/disk indices) |

### Recommended Autocomplete Design (Fast + Quota-Safe)
1. **Zero-latency bundled US freight hubs** (top ~60–100 US cities & logistics hubs: Chicago, Dallas, Atlanta, Denver, Memphis, Seattle, Los Angeles, etc.) checked **client-side first** (`0 ms`, `0 API calls`).
2. **Backend proxy `/api/geocode/autocomplete?q=...&country=us`** (with **300 ms debounce**, min **3 characters**, abort previous in-flight `AbortController` request, and **24-hour Redis/DB cache** keyed on normalized lowercase query) calling **Geoapify** (`filter=countrycode:us`, `limit=6`).
   - Proxying through Django keeps `GEOAPIFY_API_KEY` secret and lets multiple reviewers share the cached results!
3. **Structured Demo Presets** (e.g., *Chicago → Denver*, *Seattle → Salt Lake City*, *Dallas → Atlanta*, *Minneapolis → Kansas City*) bypass geocoding completely (`lat`/`lon` embedded).

---

## 3. Weather APIs (Point Forecasts + 0–48h Corridor Heatmap Grid)

### Exact Assessment Requirements Impacting Weather
- Sample weather every **10 / 25 / 50 miles** at the truck's **ETA** at each checkpoint.
- Classify using exact thresholds:
  - **Wind (mph):** `<25` Low · `25–34` Moderate · `35–44` High · `45–54` Severe · `≥55` No Travel
  - **Rain (in/hr):** `<0.10` Low · `0.10–0.25` Moderate · `0.25–0.50` High · `0.50–1.00` Severe · `>1.00` No Travel
  - **Snow (in/hr):** `<0.5` Low · `0.5–1.0` Moderate · `1.0–2.0` High · `2.0–3.0` Severe · `>3.0` No Travel
- Load rules: `≥55 mph` → No Travel (any load); `45–54 mph + >30,000 lb` → No Travel; `35–44 mph + >40,000 lb` → Severe.
- Display a **weather heatmap along the trip corridor** with a **0–48 hour forecast slider**.

### Side-by-Side Comparison (2025/2026 Verified)

| Provider | Multi-Point Batching? | 0–48h Hourly Forecast? | Variables & Units | Free Tier & Rate Limits | API Key / CC | Commercial / Demo TOS | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Open-Meteo Forecast API** | **✅ Yes — up to 1,000 coords/req** (chunk 50–80/GET to stay <2 KB URL!) | **✅ Yes** (`forecast_days=3` covers 72h; US **HRRR 3 km** runs out to 48h on 00/06/12/18 UTC cycles, `best_match` auto-blends HRRR/RRFS/GFS) | `wind_speed_10m`, `wind_gusts_10m`, `rain`, `showers`, `snowfall`, `precipitation`, `temperature_2m`, `weather_code` | **10,000 weighted calls/day**, 5,000/hr, 600/min | **No key / No CC** | **Free for non-commercial, evaluation, prototyping & portfolios** (CC-BY 4.0 attribution required!). Commercial Standard: ~$29/mo (1M calls) | **✅ Unbeatable Primary Pick** |
| **NWS / NOAA (`api.weather.gov`)** | **❌ No** (1 `/points` lookup + 1 `/gridpoints` fetch **per coordinate**!) | **✅ Yes** (US-only, ISO 8601 time intervals) | `windSpeed` (`wmoUnit:km_h-1`), `quantitativePrecipitation` (`wmoUnit:mm`), `snowfallAmount` (`wmoUnit:cm` or `mm`) | Generous, undocumented soft limits; caches heavily; **mandatory custom `User-Agent`** (`App/1.0 (email)`) | **No key / No CC** | US Public Domain (commercial OK) | **Fallback only** (100 pts = 100–200 HTTP requests — too slow for corridor!) |
| **OpenWeatherMap One Call 3.0** | **❌ No** (1 req/coord) | **✅ Yes** (48h hourly) | `wind_speed`, `wind_gust`, `rain.1h`, `snow.1h` (mm/hr liquid equiv!) | **1,000 calls/day** free ($0.0015/call after) | Key + **CC required** | Commercial OK | **❌ Exhausted in ~5 corridor trips!** |
| **Tomorrow.io** | Batch limited / consumes quota fast | Yes | wind, rain/snow intensity | **500 req/day, 25 req/hr**, 3 req/sec | Key required | Free dev tier | **❌ Disqualified** (25 req/hr kills heatmap!) |
| **RainViewer API** | Tile-based radar mosaic | **❌ NO 48h forecast!** Free tier is past radar + **~30 min nowcast** (max zoom 7) | Radar dBZ reflectivity only (no wind, no rain/snow split, no quantitative in/hr!) | Free personal/edu only | No key | Non-commercial | **❌ Radar nowcast ≠ 0–48h forecast** |
| **Iowa Environmental Mesonet (IEM)** | Archive / WMS radar tiles | **❌ Radar/ASOS archive** (not ready-made 48h JSON point forecast API) | NEXRAD mosaics, surface obs | Free open academic infrastructure | No key | Public | Great for radar imagery research; wrong fit for tabular risk scoring |

### CRITICAL Unit & Variable Verification (Open-Meteo Exact Formulas!)

> **Every engineer gets at least one of these wrong. Lock this contract across backend & frontend:**

1. **API Query String:**
   ```http
   GET https://api.open-meteo.com/v1/forecast
     ?latitude={lat1,lat2,...}
     &longitude={lon1,lon2,...}
     &hourly=wind_speed_10m,wind_gusts_10m,rain,showers,snowfall,precipitation,temperature_2m,weather_code
     &wind_speed_unit=mph
     &precipitation_unit=inch
     &timezone=UTC
     &forecast_days=7
     &models=best_match
   ```
   *(Use `forecast_days=7` [168h] — `max(1, 7/14) = 1`, so **identical weighted Open-Meteo quota cost** to `forecast_days=4`! This ensures multi-day routes, `departure_time` up to `+48h` (or extended forecasts up to `+5d`), and `risk-engine`'s 48h `earliest_safe_departure` shift scan never run off the edge of the array. Note Open-Meteo's `models=best_match` automatically selects **HRRR 3 km / RRFS** for US points inside 48h and seamlessly falls back to **GFS** beyond 48h or outside CONUS.)*

2. **Exact Unit Mapping & Accumulation Semantics (Verified from Open-Meteo Docs):**
   - **Time convention:** `rain`, `showers`, `snowfall`, and `precipitation` are all **"Preceding hour sum"** — meaning the value timestamped `14:00Z` is the total accumulation from `13:00Z` to `14:00Z`, which **equals average rate in `in/hr`** directly!
   - **Wind (`mph`):** `wind_speed_10m` returned directly in **mph** because `wind_speed_unit=mph`. (Always store and display `wind_gusts_10m` as secondary advisory telemetry; clarify in README & UI whether risk rules evaluate **sustained `wind_speed_10m`** — standard — while optionally showing a "Use gusts (conservative)" toggle or advisory icon!)
   - **Snow (`in/hr`):** When `precipitation_unit=inch` is set, Open-Meteo **converts `snowfall` directly to inches of accumulated snow depth** (`cm` → `inch` via ÷ 2.54). It is **NOT** liquid water equivalent! *(If ever querying metric defaults instead: `snow_in_hr = snowfall_cm / 2.54`, and note Open-Meteo's documented water-equivalent ratio is `10 mm water ≈ 7 cm snow`.)*
   - **Rain (`in/hr`) — Subtle Gotcha (`rain` vs `showers` vs `precipitation`):**
     - `rain` = large-scale **liquid** rain **only** (misses convective thunderstorm **`showers`**!).
     - `precipitation` = `rain + showers + snow_water_equivalent` (double-counts snow as liquid rain if used raw during blizzards!).
     - **Correct formula (preserving missing data flags):**  
       ```python
       rain_raw = hourly["rain"][i]
       showers_raw = hourly["showers"][i]
       snow_raw = hourly["snowfall"][i]  # already inches when precipitation_unit=inch
       wind_raw = hourly["wind_speed_10m"][i]

       weather_missing = any(v is None for v in (rain_raw, snow_raw, wind_raw))
       rain_in_hr = None if rain_raw is None else (rain_raw + (showers_raw or 0.0))
       snow_in_hr = snow_raw
       wind_mph = wind_raw
       ```
       *(If a regional model leaves `showers` as `null` while `rain` is present, `rain + (showers or 0.0)` cleanly equals `rain` and still captures convective summer thunderstorms when `showers` is reported!)*
   - **Single vs Multi-Coordinate Response Shape Gotcha:**  
     When you pass **1 coordinate**, Open-Meteo returns a JSON **object** `{ ... }`. When you pass **≥2 coordinates**, it returns a JSON **array** `[ { ... }, { ... } ]`! Always normalize:
     ```python
     records = data if isinstance(data, list) else [data]
     ```
   - **Null / Missing-Weather Handling (Aligned with `03-risk-engine-and-math.md` §1.2 & `T30`):** Do **not** silently default `null` API values to `0.0` (which falsely classifies missing storm data as "Low / clear sky"). Preserve `None`, set `weather_missing=True`, and surface an explicit warning badge in the UI (carrying forward nearest valid hour only as a clearly flagged visual fallback if needed).
   - **Attribution Requirement:** Display a subtle footer link: *"Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC-BY 4.0)"*.

### Batching Efficiency & Open-Meteo Weighted Quota Math

Open-Meteo measures free-tier usage (**10,000 calls/day**, 5,000/hr, 600/min) using a **weighted formula**:

$$\text{Weight} \approx n_{\text{locations}} \times \max\!\left(1, \frac{n_{\text{days}}}{14}\right) \times \max\!\left(1, \frac{n_{\text{variables}}}{10}\right) \times n_{\text{models}}$$

- With `n_days = 7` (≤14), `n_variables = 8` (≤10), and `n_models = 1` (`best_match`), **each coordinate costs ~1 weighted call** (`max(1, 7/14) = 1` — zero extra cost over `forecast_days=4`!).
- **URL Length Safety:** Cloudflare/proxies cap GET URLs around 2,048–8,192 chars. Each rounded coord pair (`41.88,-87.63`) takes ~13–15 chars (`lat` list + `lon` list). **Chunking at 60 coordinates per GET request** produces URLs around **~1,100 chars** — 100% immune to HTTP 414 URI Too Long!

#### Example Quota Budget (1,000-Mile Trip, 3 Routes, 10-Mile Checkpoints + 0–48h Heatmap Corridor)

| Point Set | Raw Points | After Rounding/Dedup (~0.08° ≈ 5 mi cell) | HTTP Requests (chunk=60) | Weighted Calls |
| :--- | :--- | :--- | :--- | :--- |
| Route A checkpoints (10 mi) | 101 | — | — | — |
| Route B checkpoints (10 mi) | 106 | — | — | — |
| Route C checkpoints (10 mi) | 112 | — | — | — |
| **Union of all 3 routes (deduped)** | 319 | **~160–210** (shared starts/ends & overlapping highways collapse!) | 3–4 parallel GETs | ~185 |
| **Corridor heatmap transects** (deduped `±30 mi` flank stations aligned with `04-map-heatmap-and-ux.md` §2.1, capped at **≤150 heatmap stations / ~102 KB Float32**) | ~60–90 | **~60–80** | 1–2 parallel GETs | ~70 |
| **Total per uncached corridor trip** | ~400 | **~240–290 unique coords** | **4–5 parallel GETs (~400–700 ms total!)** | **~255** |

- **Daily capacity (uncached, zero reuse):** `10,000 / 255 ≈ ~39 unique 1,000-mile corridors/day` (and **~100+ shorter 300–500 mi corridors/day**).
- **Daily capacity (with 30-min Redis/DB cache rounded to 0.1° grid cell + UTC hour):**
  - Reviewer clicking **preset corridors**: **0 calls** after first warm!
  - User dragging **0–48h slider**: **0 calls** (all 49 hourly frames pre-fetched in that single batch!).
  - User changing **Load Weight** (`15k → 35k → 45k → 80k lb`): **0 calls** (instant 0 ms client-side re-score!).
  - User toggling **10 / 25 / 50 mi interval**: **0 calls** (always sample 10 mi internally or re-slice the cached 10-mi series!).
- **Optimization Tip:** Round coordinates sent to Open-Meteo to **2 decimals** (`0.01° ≈ 0.7 mi`) for compact URLs, and cache **per-point hourly arrays** keyed by `wx:{round(lat,1)}:{round(lon,1)}:{utc_model_hour}` (10–11 km cell, matches HRRR/GFS resolution!) with a **30–45 min TTL**. That way, even two *different* trips crossing Chicago → Des Moines reuse cached I-80 weather points!

---

## 4. Django Backend Architecture & Hosting

### Deployment Topology Comparison (2025/2026 Verified)

Since the user prefers **Vercel** and the assessment mandates **React + Django**, here are the three realistic topologies:

| Topology | Cold Start | Free Tier Reality | SQLite / Cache Safety | Reliability for Reviewer | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **A. React (Vite + TS) on Vercel + Django (DRF + Gunicorn) on Render Free** | **30–50+ s** after 15-min idle spin-down *(eliminated by 10-min external `/api/health` ping!)* | **750 free instance hrs/mo** (1 always-on app = ~720 hrs/mo!), 0.1 CPU, 512 MB RAM, **no CC required** | Ephemeral disk on restart → use **Upstash Redis** for cache; no persistent user DB needed (stateless routing engine + optional Postgres for saved trips) | High *with* keep-alive ping + warm-up UI fallback | **✅ Best $0 Pick** |
| **A2. React (Vite + TS) on Vercel + Django on Fly.io (`shared-cpu-1x` 256–512 MB)** | **0 ms** (always-on) | **$5/mo free credit** with CC on file (256 MB ≈ $2.19/mo; 512 MB ≈ $3.69/mo; 1 GB ≈ $6.70/mo) | Supports persistent volumes ($0.15/GB/mo) + Upstash Redis | **Highest** (no cron ping needed!) | **✅ Best Upgrade ($0 under credit, CC req)** |
| **A3. React (Vite + TS) on Vercel + Django on Railway Hobby** | **0 ms** (always-on) | Trial then **$5/mo** base plan (includes $5 usage credit; free tier sleeps when idle, 0.5 GB RAM) | Easy GitHub auto-deploy, great DX | **Highest** (minimal config) | **Great $5/mo option** |
| **A4. React (Vite + TS) on Vercel + Django on Koyeb Free** | **1–5 s** (faster wake than Render!) | 1 free service (0.1 vCPU, 512 MB RAM, sleeps after **1 hr** idle); CC auth hold often required | Ephemeral FS → pair with Upstash Redis | High | **Solid $0 alternative to Render** |
| **B. Both React & Django on Vercel (Python Serverless)** | 1–4 s importing Django + DRF + deps per cold start | Hobby supports **Fluid Compute**: **500 MB** standard bundle (5 GB Large Functions beta via `VERCEL_SUPPORT_LARGE_FUNCTIONS=1`), **300 s** `maxDuration`! Entrypoint via `pyproject.toml` `[tool.vercel]` | **Read-only ephemeral FS kills SQLite!** Must add external Postgres (Neon/Supabase) + **zero shared `LocMemCache`** across workers | **Fragile** — serverless Django quirks, dual configs, import overhead, harder local/reviewer parity | **⚠️ Avoid** (adds unnecessary risk for a 4-day take-home) |
| **C. Next.js (App Router) on Vercel + Django on PaaS** | Same as A | Free | Same as A | Dual backend layer (Node SSR + Django DRF) confuses reviewers; MapLibre/deck.gl SSR hydration errors | **❌ Skip** — **Vite React SPA** is cleaner, faster, smaller |

### Why Separate `Vite + React` (Vercel) + `Django + DRF` (Render/Fly/Koyeb) Wins
1. **Clean Separation of Concerns** (scored in the 15% Code Quality pillar): React handles map/WebGL rendering, 60 fps scrubbing, and instant load-weight re-scoring; Django owns routing API orchestration, 3-route guarantee logic, weather batching/unit normalization, server-side risk scoring verification, caching, and CORS/secret isolation.
2. **Zero API Keys in Browser:** `TOMTOM_API_KEY`, `STADIA_API_KEY`, `GEOAPIFY_API_KEY`, and `REDIS_URL` live solely on Django.
3. **Resilient Cold-Start UX (Zero Awkward Demo Moments):**
   - Add lightweight `GET /api/health` (returns `{"status":"ok","cache":"redis|locmem"}`, **0 external API calls**).
   - Set up a free **UptimeRobot** / **cron-job.org** ping every **10 minutes** to `/api/health` while the assessment is under review (keeps Render inside its 15-min idle window using ~720 of 750 free hrs/mo).
   - On frontend mount, fire a non-blocking `GET /api/health` wake-up ping immediately — if it takes >1.5 s, show a sleek subtle banner *"Warming up routing service…"* so even an unlucky cold start looks intentional and polished.
4. **Exact CORS Configuration (`django-cors-headers`):**
   ```python
   # settings.py
   ALLOWED_HOSTS = os.getenv("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
   CORS_ALLOWED_ORIGINS = [
       o.strip() for o in os.getenv("CORS_ALLOWED_ORIGINS", "http://localhost:5173").split(",") if o.strip()
   ]
   # Allow Vercel preview deployments automatically:
   CORS_ALLOWED_ORIGIN_REGEXES = [
       r"^https://[a-z0-9-]+-your-vercel-scope\.vercel\.app$",
   ]
   CORS_ALLOW_CREDENTIALS = False  # stateless public API, no cookies needed!
   ```
5. **Caching Tier Strategy (Rate-Limit Shielding + Speed):**
   - **Primary:** **Upstash Redis Free** (250 MB, 500,000 cmds/mo, $0, no CC) via `django-redis` or `redis` + `CACHES["default"]` (`rediss://` TLS URL).
   - **Zero-config fallback:** If `REDIS_URL` env var is unset (e.g., reviewer clones repo and runs `python manage.py runserver` locally!), automatically fall back to `LocMemCache` — **zero external dependency required to run locally!**
   - **Cache TTLs:**
     - Geocoding autocomplete: **24 hours** (normalized lowercase query)
     - Routing (origin/dest rounded 3 decimals ≈ 100 m + truck weight bucket rounded to 10k lb + strategy): **6 hours**
     - Weather hourly series (per point rounded 1 decimal ≈ 7 mi + model cycle hour): **30 minutes** (matches HRRR refresh cadence)
     - Full `/api/trips/analyze` response: **not** strictly required if routes + weather are cached separately — caching *components* gives way higher hit rates!

6. **Basic Abuse Protection (Zero Auth Needed):**
   - DRF `ScopedRateThrottle` (`anon` default e.g. `60/min` on `/api/trips/analyze`, `120/min` on `/api/geocode/autocomplete`).
   - Hard input validation via DRF serializers (valid US/North America lat/lon bounds, `load_weight_lb` in `[0, 120_000]`, `interval_miles` in `{10, 25, 50}`, `departure_time` within `[now - 1h, now + 48h]` by default, optionally extending up to `+5d` for advance ETA forecasts supported by `forecast_days=7`).
   - Request timeouts (`httpx` / `requests` `timeout=(4, 12)`s) + 1 retry with exponential backoff on transient `5xx`/`429`.

---

## 5. Recommended Primary + Fallback Stack Summary

### Environment Variables

#### Backend (Django — Render / Fly / Koyeb `.env`)
```env
DJANGO_SECRET_KEY=<random-50-char-secret>
DJANGO_DEBUG=False
DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1,your-app.onrender.com
CORS_ALLOWED_ORIGINS=http://localhost:5173,https://your-app.vercel.app

# Routing (primary + fallbacks)
TOMTOM_API_KEY=<free-key-no-cc>          # Primary: truck routing + up to 5 alts
STADIA_API_KEY=<free-key-no-cc>          # Fallback #1: Valhalla truck + alternates
MAPBOX_ACCESS_TOKEN=<optional>           # Fallback #2: optional if user has key

# Geocoding
GEOAPIFY_API_KEY=<free-key-no-cc>        # Primary: autocomplete (3k/day, no CC)

# Weather (zero key required!)
OPEN_METEO_BASE_URL=https://api.open-meteo.com/v1/forecast
NWS_USER_AGENT=RouteChoiceAssessment/1.0 (your-email@example.com)

# Cache (optional locally; Upstash free in prod)
REDIS_URL=rediss://default:<token>@<endpoint>.upstash.io:6379
```

#### Frontend (React + Vite — Vercel `.env`)
```env
VITE_API_BASE_URL=https://your-app.onrender.com
VITE_MAP_STYLE_URL=https://tiles.openfreemap.org/styles/positron
# Zero paid/secret API keys ever shipped in the frontend bundle! (OpenFreeMap needs no key; CARTO now requires ?key= or watermarks)
```

### Internal Django REST API Endpoints

| Method & Path | Purpose | External Calls Made | Cache Key / TTL |
| :--- | :--- | :--- | :--- |
| `GET /api/health` | Cold-start wake ping & keep-alive check | None | None |
| `GET /api/geocode/autocomplete?q=chi` | Type-ahead US location suggestions | Geoapify (fallback: Stadia/Photon) | `geo:{norm_q}` · 24 h |
| `POST /api/trips/analyze` | Main endpoint: `{origin, destination, departure_time, load_weight_lb, interval_miles}`. Returns **3 routes** (polyline GeoJSON, total mi/sec, source tag), **checkpoints** at **10-mi base spacing** (with ETA, mile, hourly `wind_mph`, `wind_gust_mph`, `rain_in_hr`, `snow_in_hr`, server-computed risk & rule trace), **recommendation** + deltas, and **corridor heatmap matrix** (points × 49 hourly frames `t=0..48` for Wind/Rain/Snow/Risk) | TomTom (→ Stadia → OSRM) + Open-Meteo batched GETs (4–5 parallel) | Routes 6 h · Weather points 30 m |
| `POST /api/trips/rescore` *(optional helper)* | Pure CPU re-score (if client ever wants server authority check); in practice UI re-scores instantaneously client-side using identical deterministic rules! | None | None |

> **Why return 10-mile base checkpoints (or include `interval_miles` slicing)?** Returning the compact hourly weather at the base 10-mile checkpoints means toggling **10 → 25 → 50 miles** and adjusting **load weight** happen in **0 ms on the client** with **0 extra API calls** — huge smoothness win for the 40% UI pillar while remaining 100% consistent with the Django scoring engine (verified via shared fixture tests!).

### System Data Flow Diagram

```mermaid
flowchart LR
    subgraph Client["React + Vite + TS (Vercel Hobby - $0)"]
        UI["Origin/Dest, Time, Load Weight,\n10/25/50 mi, 0-48h Slider"]
        Engine["Client Instant Re-scorer\n(load weight & interval = 0 ms)"]
        Map["WebGL Map & 60fps Heatmap\n(49 pre-fetched hourly frames)"]
    end

    subgraph Backend["Django 5 + DRF (Render Free / Fly.io - $0)"]
        API["REST API\n/health · /geocode/autocomplete · /trips/analyze"]
        Guarantee["3-Route Guarantee Pipeline\n(alts → avoid → ±perp via → fallback)"]
        Sampler["Checkpoint Sampler + ETA Interp\n+ Corridor Transect Generator"]
        Risk["Risk & Load Rule Engine\n(Recommendation Ranker)"]
        Cache["Cache Layer\nUpstash Redis ($0) / LocMemCache"]
    end

    subgraph External["Third-Party APIs ($0 Free Tiers)"]
        Geo["Geoapify Autocomplete\n(3k/day, no CC)"]
        TomTom["TomTom Truck Routing\n(2.5k/day, no CC)"]
        Stadia["Stadia Valhalla Fallback\n(200k credits/mo, no CC)"]
        Meteo["Open-Meteo Forecast\n(10k/day, batched, no key)"]
        NWS["NWS api.weather.gov\n(US Fallback, no key)"]
    end

    UI -->|"debounced query"| API
    API <--> Cache
    API --> Geo
    UI -->|"POST /trips/analyze"| API
    API --> Guarantee
    Guarantee --> TomTom
    Guarantee -.->|"fallback"| Stadia
    Guarantee --> Sampler
    Sampler -->|"chunked GETs (≤60 coords)"| Meteo
    Sampler -.->|"US fallback"| NWS
    Sampler --> Risk
    Risk -->|"JSON: 3 routes + checkpoints\n+ 49-hr corridor grid"| Engine
    Engine --> Map
    UI -->|"Load weight / 0-48h scrub\n(0 API calls!)"| Engine
```

### Estimated Monthly Cost Breakdown (Assessment Traffic)

| Service | Tier | Credit Card Required? | Monthly Cost |
| :--- | :--- | :--- | :--- |
| Vercel (React + Vite SPA) | Hobby | No | **$0.00** |
| Render (Django + Gunicorn) | Free (750 hrs/mo + 10-min ping) | No | **$0.00** |
| Upstash Redis | Free (250 MB / 500k cmds/mo) | No | **$0.00** |
| TomTom Routing API | Freemium (2,500 req/day) | No | **$0.00** |
| Stadia Maps (Valhalla fallback) | Free (200k credits/mo, non-commercial) | No | **$0.00** |
| Geoapify Autocomplete | Free (3,000 credits/day) | No | **$0.00** |
| Open-Meteo Forecast API | Free (10k weighted calls/day, non-commercial + attribution) | No | **$0.00** |
| UptimeRobot / cron-job.org (keep-alive) | Free (1 monitor, 5–10 min interval) | No | **$0.00** |
| **Total (Zero-Card $0 Stack)** | | **No CC anywhere!** | **$0.00 / mo** |
| *Optional Zero-Sleep Upgrade* | Fly.io (`shared-cpu-1x` 512 MB ≈ $3.69/mo within $5 credit) **or** Railway Hobby ($5/mo) | Yes | **$0.00 – $5.00 / mo** |

---

## Key Sources & Verification Links (2025/2026)

- **TomTom Routing API (`calculateRoute`, `travelMode=truck`, `maxAlternatives`, `vehicleWeight`, `vehicleCommercial`):** [developer.tomtom.com](https://developer.tomtom.com/routing-api/documentation/routing-service/calculate-route)
- **Stadia Maps / Valhalla Routing & Geocoding v2:** [docs.stadiamaps.com](https://docs.stadiamaps.com/routing/api/) · [stadiamaps.com/pricing](https://stadiamaps.com/pricing/)
- **Mapbox Directions API v5 (`alternatives`, `annotations=duration`, `polyline6`):** [docs.mapbox.com/api/navigation/directions](https://docs.mapbox.com/api/navigation/directions/)
- **HERE Routing API v8 (`transportMode=truck`, `spans`, Flexible Polyline):** [developer.here.com](https://www.here.com/docs/bundle/routing-api-developer-guide-v8/page/README.html)
- **OpenRouteService (100 km `alternative_routes` cap, 2,000/day directions limit):** [openrouteservice.org](https://openrouteservice.org/restrictions/) · [giscience.github.io/openrouteservice](https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/)
- **Google Routes & Places (New) Per-SKU Free Caps:** [developers.google.com/maps/billing-and-pricing](https://developers.google.com/maps/billing-and-pricing/pricing)
- **GraphHopper Pricing & Credits:** [graphhopper.com/pricing](https://www.graphhopper.com/pricing/)
- **OSRM Public Demo Policy:** [router.project-osrm.org](https://github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy)
- **Nominatim Usage Policy (autocomplete banned, 1 req/s):** [operations.osmfoundation.org/policies/nominatim](https://operations.osmfoundation.org/policies/nominatim/)
- **Photon Public Instance Guidelines:** [github.com/komoot/photon](https://github.com/komoot/photon)
- **Geoapify Geocoding Autocomplete & Pricing:** [geoapify.com/pricing](https://www.geoapify.com/pricing/)
- **Open-Meteo Forecast Docs (batching, `snowfall` cm/in, `rain` vs `precipitation`, preceding hour sum, HRRR/RRFS `best_match`, non-commercial terms):** [open-meteo.com/en/docs](https://open-meteo.com/en/docs) · [open-meteo.com/en/terms](https://open-meteo.com/en/terms) · [open-meteo.com/en/pricing](https://open-meteo.com/en/pricing)
- **NWS / NOAA API (`api.weather.gov` gridpoints, `User-Agent`, `uom`):** [weather.gov/documentation/services-web-api](https://www.weather.gov/documentation/services-web-api)
- **RainViewer Free API Limits:** [rainviewer.com/api](https://www.rainviewer.com/api.html)
- **OpenWeatherMap One Call 3.0:** [openweathermap.org/price](https://openweathermap.org/price)
- **Tomorrow.io Rate Limits:** [docs.tomorrow.io](https://docs.tomorrow.io/reference/rate-limiting)
- **Vercel Fluid Compute (`maxDuration` 300s) & Python/Django Bundle Limits (500 MB / 5 GB beta):** [vercel.com/docs/functions/limitations](https://vercel.com/docs/functions/limitations) · [vercel.com/docs/frameworks/full-stack/django](https://vercel.com/docs/frameworks/full-stack/django)
- **Render Free Tier Spin-Down & 750 hrs/mo:** [render.com/docs/free](https://render.com/docs/free)
- **Railway Pricing (Free vs Hobby $5/mo):** [railway.com/pricing](https://railway.com/pricing)
- **Fly.io Pricing & Free Plan ($5/mo credit):** [fly.io/pricing](https://fly.io/pricing/)
- **Koyeb Free Tier & Scale-to-Zero:** [koyeb.com/docs/reference/instances](https://www.koyeb.com/docs/reference/instances)
- **Upstash Redis Free Tier (250 MB, 500k cmds/mo):** [upstash.com/pricing/redis](https://upstash.com/pricing/redis)
