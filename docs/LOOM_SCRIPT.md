# Spotter RouteChoice — Loom Walkthrough Script (~7:30)

> **Target Length:** 7 min 30 sec (within the 5–10 min assessment window)  
> **Prep Checklist Before Recording:**
> - Pre-warm hosted backend (`GET /api/health`) so flagship corridor loads in `<2s`.
> - Open live app at `1440×900` (100% browser zoom, clean bookmarks bar hidden).
> - Have terminal ready in `/run/media/shlok/old SSD/projects/route-choice` for live `pytest` + `vitest` run.
> - Open `backend/routing/domain/risk_engine.py`, `frontend/src/domain/riskEngine.ts`, and `fixtures/risk-rule-vectors.json` in editor tabs.
> - Open DevTools Rendering → *Frame Rendering Stats* shortcut ready for the 60fps scrub moment.

---

## `0:00–0:45` — Cold Open & Value Thesis
**Screen:** Live app already loaded on **Denver, CO → Salt Lake City, UT** (light `Positron` map, Spotter `#043D4C` header, 3 color-coded routes, glowing corridor heatmap).

**Talking Points:**
- *"Hi team — this is **Spotter RouteChoice**, a weather-aware truck routing module designed to feel native inside Spotter TMS."*
- *"Instead of dumping dispatchers on a blank form, the app opens straight onto a flagship freight corridor — **Denver to Salt Lake City** — with three real routing alternatives, checkpoint weather sampled at the truck's actual ETA, and a 0–48 hour corridor weather heatmap."*
- *"My guiding rule from the brief was simple: prioritize **correctness and clarity** over extra features."*
- Briefly pan and zoom smoothly once to show vector tile crispness and adaptive checkpoint visibility.

## `0:45–2:00` — Core Dispatch Workflow & Rule Transparency
**Screen:** Left rail Trip Controls + Route Comparison Cards + Click-to-Pin Popover.

**Talking Points:**
- Show the **3 route comparison cards**: highlight the **proportional severity ribbon** (colorblind-safe Teal → Amber → Vermilion → Crimson → hatched Violet/Rose for No Travel), exact mile counts per tier, and the plain-English **"Why Recommended"** delta (e.g., *"0 Severe mi vs X Severe mi on Route A, despite +Y min longer drive"*).
- Toggle **Sampling Interval: `50 → 25 → 10 mi`**:
  - Point out this happens instantaneously with **0 API calls** by resampling the 10-mile base profile with Voronoi/midpoint weights so segment miles always sum exactly to `route.total_miles`.
- Click a high-risk checkpoint on **Route A (I-80 W)**:
  - Walk through the **rule-trace popover**: mile marker, local ETA with timezone (and `(+1d)` offset when crossing midnight), sustained wind + wind gust advisory chip, rain, snow, and the exact threshold rule triggered.
  - Click `Next →` to step along the corridor.

## `2:00–3:15` — Killer Moment: Instant Load-Weight Re-Scoring (`<1 ms`)
**Screen:** Load Weight slider & preset chips (`15k` · `35k` · `45k` · `80k lb`).

**Talking Points:**
- *"Here is the core trucking safety logic in action. Right now we're at `35,000 lb`."*
- Drag / click **`15k lb → 35k lb → 45k lb → 80k lb`**:
  - Watch the telemetry pill (`Re-scored in <1 ms — 0 API calls`).
  - Point out how **`45–54 mph + >30,000 lb`** escalates Wyoming crosswind segments from **Severe → No Travel** (dashed double-line + `⊘` glyph + hatched ribbon).
  - Point out **`35–44 mph + >40,000 lb`** escalating **High → Severe**.
  - Mention the **No Travel safety gate** in the ranking tuple: a route with `No Travel` miles can *never* beat a route with zero `No Travel` miles just because those miles moved out of the `Severe` bucket.
  - If all 3 routes show `No Travel` at heavy weight, click the **`Apply +Xh`** earliest-safe-departure suggestion (computed client-side in `<5 ms` with zero extra API calls!).

## `3:15–4:45` — 60fps Corridor Heatmap, Scrubber & Night Mode
**Screen:** Bottom 0–48h Forecast Timeline Scrubber + Layer Selector + Dark Toggle.

**Talking Points:**
- Clearly call out the semantic separation: *"Routes and checkpoint dots are **ETA-locked** to when the truck actually arrives. The corridor heatmap tracks the **0–48 hour forecast snapshot** anchored at departure."*
- Toggle layers: **`Risk → Wind → Rain → Snow`**, showing the adaptive numeric legend with threshold ticks.
- Press **`Space`** (or click Play) and scrub the slider across `0–48h`:
  - Point out the **embedded risk sparkline** inside the slider track (`DEP▼` / `▲ARR`).
  - Point out the **Truck Position Ghost Markers** gliding smoothly along the routes via inverse-ETA lookup.
  - Briefly flash DevTools FPS counter to demonstrate smooth rendering.
- Toggle **Dark Mode (`Fiord` basemap)** — note contrast preservation and zero coral-dot leakage outside the Spotter logo SVG.
- Briefly show **Corridor Presets** dropdown (e.g., `Chicago → Buffalo` lake-effect snow or `Atlanta → Chicago` HOS `>11h` badge) and **Export Trip Brief**.

## `4:45–6:15` — Architecture & Code Walkthrough
**Screen:** Editor tabs: `risk_engine.py`, `riskEngine.ts`, `views.py` / providers, WebGL2 layer.

**Talking Points:**
- **Backend pure domain layer (`risk_engine.py`):**
  - Python `Decimal` half-open intervals matching the PDF verbatim (`wind ≥55` inclusive vs `rain >1.00` / `snow >3.0` strict).
  - Double-count guard: `rain + showers`, never Open-Meteo `precipitation`.
  - Missing data guard: `null` stays `None` + `weather_missing=True`, never silently treated as clear sky.
  - Voronoi midpoint weights telescoping identically to `total_miles`.
  - UTC internal math with `zoneinfo` DST safety; ceiling-hour bucketing for hourly precip/gusts vs linear interpolation for sustained wind.
- **3-Route Guarantee & Resilient APIs:**
  - TomTom truck routing (payload + 32k tare GVW capped at 80k lb) → Stadia Valhalla → public OSRM → labeled `SAMPLE DATA` fallback.
  - Perpendicular via-waypoint generation + `<80%` overlap deduplication.
  - Open-Meteo batched GETs (`≤60 coords/GET`, `forecast_days=7` at identical 1× quota weight!), cached in Upstash Redis (`LocMemCache` fallback for zero-config local clones).
- **Frontend performance & map choices:**
  - MapLibre GL + keyless **OpenFreeMap** vector tiles (zero key/watermark risk).
  - Continuous corridor-masked **WebGL2 IDW** shader scrubbed via a single `u_timeMix` uniform (with automatic `CanvasSource` IDW fallback when float texture filtering isn't available).
  - Zero secret API keys in the Vite bundle.

## `6:15–7:15` — Live Verification: Parity Tests
**Screen:** Terminal running `pytest` + `vitest`.

**Commands:**
```bash
cd backend && uv run pytest
cd ../frontend && bunx vitest run
```
- Highlight that **both Python and TypeScript test suites import the exact same `fixtures/risk-rule-vectors.json`** (30+ golden boundary, load-escalation, DST, weather-hygiene, Voronoi, and ranking-inversion vectors) — proving zero drift between authoritative server scoring and 0 ms client re-scoring.

## `7:15–7:45` — Wrap-Up & Honest Trade-Offs
- Recap key trade-offs:
  - Applied user-entered `load_weight_lb` directly to the PDF's `>30k / >40k lb` rules while adding a 32k lb tare assumption only for external truck bridge/weight routing.
  - Kept the UI focused on dispatch decision quality (no auth, billing, or mock TMS clutter).
  - Added subtle advisory chips (gusts ≥45 mph, empty-trailer blowover note per `49 CFR § 392.14`, HOS >11h drive badge) without ever altering the PDF's deterministic risk classifications.
- Share GitHub repo link, live URL, and thank the team.
