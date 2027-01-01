# 04 — Map, Weather Heatmap, UX Architecture & Loom Walkthrough Blueprint

> **Owner:** `map-ux`  
> **Scope:** Evaluation Pillar 2 (**40% UI, map & heatmap smoothness and performance**), product UX, visual accessibility, responsive dispatch canvas, and the **5–10 min Loom walkthrough** (contributing to the **5% Documentation & walkthrough** pillar) for [fs-assessment-spotter.pdf](file:///run/media/shlok/old%20SSD/projects/route-choice/docs/fs-assessment-spotter.pdf).  
> **Date verified:** 2025/2026 ecosystem state (all cited versions, pricing tiers, and API-key policies checked against live web sources).

---

## Executive Summary & Recommended Decisions

To hit the **top-4% bar** on the 40% UI/map/heatmap pillar while strictly honoring the PDF mandate (*"Prioritize correctness and clarity over extra features"*):

1. **Map Stack:** **MapLibre GL JS v6** (`maplibre-gl@^6.x`, WebGL2, ESM-only with explicit `setWorkerUrl()`) via a **thin `useRef` React wrapper** (zero React reconciliation during 60fps pans/scrubs). Skip `deck.gl` unless datasets exceed 50k+ points—our corridor only renders ~80–150 meteorological sample stations + 3 polylines + ≤350 checkpoints, saving ~500 kB gzipped.
2. **Basemap Tiles:** **OpenFreeMap** (`positron` light + `dark` / `fiord` dark vector styles) — **zero API key, zero signup, zero watermark breakage** for hosted assessment reviewers. *(Crucial 2025/2026 catch: CARTO basemaps now require an API key and return watermarks/errors without one!)*
3. **Corridor Weather Heatmap:** **Perpendicular-transect corridor sampling** (3–5 offsets across the union of the 3 routes, spatially deduplicated) rendered via a **true continuous Inverse Distance Weighting (IDW) scalar field**—*not* MapLibre's native point-density `heatmap` layer (which creates fake "storm hotspots" where routes overlap at origin/destination). Render via a **custom WebGL2 `CustomLayerInterface` shader** (primary) with a **precomputed-weight `CanvasSource` IDW fallback** (zero-risk Day-2 alternative).
4. **60fps 0–48h Scrubbing:** Pre-fetch all 49 hourly frames once (~94 KB as `Float32Array`), pack into GPU textures/buffers, and scrub via a single **`u_timeMix` float uniform + `map.triggerRepaint()`** inside `requestAnimationFrame`. Zero `setData()`, zero JSON parsing, zero React state churn per frame.
5. **Killer UX Optimization — Instant 0ms Load-Weight Re-Scoring:** Weather values do not depend on truck weight. Cache raw hourly checkpoint/grid weather client-side and run the deterministic risk/load rule engine locally in **<1 ms** whenever the user drags the weight slider (`15k / 35k / 45k / 80k lb`), flipping route ribbons, recommendation rank, checkpoint badges, and the `Combined Risk` heatmap live with **zero API requests**.
6. **Colorblind-Safe 5-Tier Risk Palette:** Cool Teal (`Low`) → Amber Gold (`Moderate`) → Vermilion Orange (`High`) → Deep Crimson (`Severe`) → **Dark Plum/Charcoal + dashed border + `⊘` glyph (`No Travel`)**. Luminance-ordered, dual-theme legible, and visually orthogonal to Spotter's deep-teal/coral brand chrome.

---

## 1. Mapping & WebGL Visualization Stack Comparison

### 1.1 Candidate Library Matrix (2025/2026 Verified)

| Criterion | **MapLibre GL JS v6 (Native + Custom WebGL2)** ✅ | **MapLibre GL JS v6 + deck.gl v10 (`@deck.gl/maplibre`)** | **Mapbox GL JS v3** | **Leaflet (`1.9.4` / `2.0-beta`) + `leaflet.heat`** |
| :--- | :--- | :--- | :--- | :--- |
| **API Key / Billing Risk** | **None (BSD-3, open-source)** — zero risk of reviewer token failure | **None (MIT/BSD-3)** | **High** — requires token + payment method on file; 50k loads/mo free tier, then $5/1k loads ([Mapbox Pricing](https://www.mapbox.com/pricing/)) | **None (BSD-2)** |
| **Gzipped Bundle Size** | **~265 kB** ([Bundlephobia](https://bundlephobia.com/package/maplibre-gl)) | **~265 kB + ~200–538 kB** (`deck.gl` full bundle ~538 kB gzipped; `@deck.gl/core` ~12.5% of that plus `luma.gl` shaders) ([Bundlephobia](https://bundlephobia.com/package/deck.gl)) | ~260–300 kB | **~42 kB** ([Bundlephobia](https://bundlephobia.com/package/leaflet)) |
| **Rendering Backend** | **WebGL2** (v6 dropped WebGL1, full ESM) ([MapLibre Releases](https://github.com/maplibre/maplibre-gl-js/releases)) | **WebGPU default / WebGL2 fallback** via `MapLibreOverlay` (`interleaved: true` shares WebGL2 context) ([deck.gl Releases](https://github.com/visgl/deck.gl/releases)) | WebGL2 | **HTML5 Canvas 2D / SVG** (`leaflet.heat` uses `simpleheat` 2D canvas) ([npm](https://www.npmjs.com/package/leaflet.heat)) |
| **3 Routes + 300 Checkpoints + 48h Heatmap @ 60fps** | **Locked 60fps** with WebGL2 `line`/`circle`/`symbol` + Custom IDW Shader or `CanvasSource` | **Locked 60fps** (overkill below 50k points; shines at 100k–1M+ points) | Locked 60fps | **Janky on rapid scrub** — CPU 2D pixel loops & DOM vector redraws during zoom/pan; no smooth shader interpolation |
| **Vector Typography & Crisp Rotation** | Crisp SDF vector labels, smooth fractional zoom, 3D-ready tilt | Inherits MapLibre vector tiles | Crisp SDF vector labels | Raster PNG tiles blur on zoom/HiDPI unless paired with plugins; no smooth rotation |
| **React 18 / 19 Compatibility** | **Both React 18 & 19** via thin `useRef` wrapper or `react-map-gl/maplibre` **v8** ([react-map-gl](https://visgl.github.io/react-map-gl/docs/get-started)) | **Warning:** `deck.gl` v10's new React API (`@deck.gl/react`) **requires React 19**; imperative `MapLibreOverlay` works with React 18/19 ([deck.gl v10](https://github.com/visgl/deck.gl/releases)) | Both via `react-map-gl/mapbox` v8 | React 18/19 (Leaflet 2.0 is still `2.0.0-beta.x`, legacy plugins lag) ([Leaflet](https://leafletjs.com/)) |
| **MapLibre Compatibility Trap** | N/A — native | **MUST use `@deck.gl/maplibre` (`MapLibreOverlay`)**, *NOT* legacy `@deck.gl/mapbox` (`MapboxOverlay`), which breaks on MapLibre v5/v6 because `map.transform` internals changed ([deck.gl docs](https://deck.gl/docs/api-reference/maplibre/overview)) | N/A | N/A |
| **Verdict for Assessment** | **WINNER** — fastest load, zero key risk, full shader control, smallest WebGL stack | Strong runner-up *only* if adding massive particle wind streamlines or 100k+ grid points | Reject (billing/token risk for hosted reviewer) | Reject (fails "smoothness & visual craft" bar vs WebGL vector maps) |

### 1.2 Crucial MapLibre v6 + Vite Setup Gotcha

MapLibre GL JS **v6** (`v6.23.1` latest verified release) made two breaking changes that catch engineers off guard:
1. **WebGL2 only** (WebGL1 dropped).
2. **ESM-only** — bundlers like Vite require explicitly declaring the worker URL via `setWorkerUrl()` ([MapLibre Blog](https://maplibre.org/), [deck.gl MapLibre guide](https://deck.gl/docs/api-reference/maplibre/overview)).

```ts
// src/map/initMapLibre.ts — Vite + MapLibre GL JS v6
import { Map, setWorkerUrl } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';

// Required once before constructing any Map instance in Vite/ESM bundlers
setWorkerUrl(maplibreWorkerUrl);

export function createDispatchMap(container: HTMLElement, styleUrl: string) {
  return new Map({
    container,
    style: styleUrl,
    center: [-96.5, 39.0], // Contiguous US framing
    zoom: 4.1,
    pitchWithRotate: false, // Keep 2D dispatch readability crisp
    attributionControl: { compact: true },
  });
}
```

> **React wrapper decision:** Use a **thin imperative `useRef<Map | null>` hook** (optionally `react-map-gl/maplibre` v8 if the team prefers declarative JSX for popups, though imperative `map.on` + lightweight portal tooltip eliminates React tree re-renders during 60fps pans and slider drags). If any build plugin conflicts with MapLibre v6 ESM workers, pinning `maplibre-gl@5.x` is an instant zero-rewrite fallback.

### 1.3 Free Basemap Tile Providers Comparison (2025/2026)

| Provider | API Key Needed? | Free Tier & Commercial Terms | Vector Styles Available | Assessment Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **OpenFreeMap** | **No** — zero signup, zero key ([openfreemap.org](https://openfreemap.org/)) | Unlimited public instance (donation-funded); open-source stack can also be self-hosted ([GitHub](https://github.com/hyperknot/openfreemap)) | `positron`, `dark`, `fiord`, `liberty`, `bright` | **PRIMARY** — zero breakage risk for reviewers |
| **CARTO Basemaps** | **Yes** (`?key=YOUR_KEY` now mandatory; unauthenticated tiles show watermark/errors!) ([CARTO](https://carto.com/basemaps/apikey/), [Docs](https://carto.com/basemaps/)) | 5M req/mo non-commercial, 1M req/mo commercial; paid starts at $500/mo ([CARTO](https://carto.com/basemaps/)) | `voyager`, `positron`, `dark-matter` | **FALLBACK ONLY** — requires key env var management |
| **Stadia Maps** | **Yes** in production (domain auth supported; `localhost` works keyless) ([Stadia Auth](https://docs.stadiamaps.com/authentication/)) | 200k credits/mo free (**non-commercial / demo only**); hard HTTP 429 cap, no overage shock ([Stadia Pricing](https://stadiamaps.com/pricing/)) | Alidade Smooth / Smooth Dark, Toner, Terrain | **Optional Backup** (great for local demos) |
| **Protomaps (PMTiles)** | **No** when self-hosted on Cloudflare R2 / S3 ([Protomaps](https://protomaps.com/)) | Pennies/mo in static R2 egress; zero third-party rate limits ([PMTiles](https://github.com/protomaps/PMTiles)) | Custom light/dark/black/white Protomaps themes | **Best Production Evolution** (mention in Loom as post-assessment hardening!) |

**Exact OpenFreeMap Style URLs (verified):**
- **Light (Default — crisp high-contrast dispatch aesthetic):** `https://tiles.openfreemap.org/styles/positron`
- **Dark (Toggleable night-cab dispatch mode):** `https://tiles.openfreemap.org/styles/dark` *(or `https://tiles.openfreemap.org/styles/fiord` for a deep navy-slate palette that pairs extraordinarily well with Spotter's deep-teal `#043D4C` aesthetic!)*
- *Mandatory attribution:* Keep `© OpenStreetMap contributors` (and OpenFreeMap/OpenMapTiles credit) visible in the compact MapLibre attribution control.

---

## 2. Corridor Weather Heatmap Engineering (0–48h Forecast Slider @ 60fps)

This section addresses the **single highest visual risk** in the assessment: naive implementations render blurry polka-dots, waste 80% of weather API budget on empty corners, or drop to 8fps when dragging the slider.

### 2.1 Corridor-Bounded Sampling Topology

Compare three ways to sample weather for the 0–48h corridor heatmap:

| Topology | How Points Are Generated | API Points (1,000 mi Diagonal Corridor) | Visual Quality | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Bounding-Box Grid** | Uniform `lat × lng` grid across `union_bbox(routes) + padding` | **400–900 pts** (65–80% wasted in corners hundreds of miles off-highway!) | Covers entire rectangle; looks un-focused; risks API rate limits / slow initial load | ❌ Reject |
| **Route-Centerline Only** | Reuse route checkpoints (`10/25/50 mi`) directly as heatmap dots | ~60–300 pts (0 extra calls) | Thin bead-like ribbon; cannot show storm fronts *approaching* adjacent to the highway | ⚠️ Fallback only |
| **Corridor Perpendicular Transects (Deduplicated)** ✅ | Resample each of the 3 routes every **~40–50 mi**, emit perpendicular normal offsets at **`[-30, 0, +30] mi`** (or `[-35, -17.5, 0, +17.5, +35] mi` for high-res short trips), then **spatially deduplicate** points within **18 mi** (grid hash cell) | **~80–140 unique pts** across all 3 routes combined! *(Exact budget reconcilable with `02-apis-and-deployment.md` Open-Meteo batch limits.)* | Smooth, cohesive **60–80 mi wide meteorological swath** hugging all 3 routes, showing approaching wind/rain/snow flanks cleanly | ✅ **PRIMARY** |

**Exact Geometry Math (per route):**
1. For each resampled centerline station `p_i` at distance `d_i` (every `Δs = 45 mi`, plus start/end):
   - Compute unit tangent bearing `θ_i` from `p_{i-1} → p_{i+1}`.
   - Compute left/right perpendicular normal bearings `θ_i - 90°` and `θ_i + 90°`.
   - Emit offsets `[−30 mi, 0 mi, +30 mi]` using spherical destination formula (or `@turf/destination`).
2. **Deduplicate overlapping hubs** (where Routes A, B, and C share the first/last 50–100 mi out of origin/destination cities) using an equirectangular spatial grid hash of cell size `18 mi`.
3. **Zero-edge feathering:** Generate a **corridor mask polygon** by buffering the union of the 3 route `LineString`s by `38 mi` (using `@turf/buffer` on a simplified 200-vertex copy of each route — <1 ms) with a smooth distance-falloff feather (`32 → 38 mi` alpha `1 → 0`) so the heatmap dissolves organically into the basemap rather than clipping at harsh rectangular edges!
4. **Adaptive resolution by trip length:**
   - Short trips (`<300 mi`): `Δs = 20 mi`, offsets `[-25, -12.5, 0, +12.5, +25] mi` (~60–90 pts).
   - Medium trips (`300–1,000 mi`): `Δs = 45 mi`, offsets `[-30, 0, +30] mi` (~80–130 pts).
   - Cross-country trips (`>1,000 mi`): `Δs = 70 mi`, offsets `[-40, 0, +40] mi` (~90–140 pts).
   - **Hard cap:** `MAX_GRID_POINTS = 150` guarantees predictable <1.5s weather fetch latency and tiny payload size regardless of route length!

> **Bonus Coordination Note:** Checkpoints themselves (`10/25/50 mi`) can *either* be fetched separately for exact route scoring *or* interpolated spatially+temporally if budget-constrained—recommended best practice is **exact API queries for all scored route checkpoints** (accuracy for the 40% logic pillar) plus the deduplicated **corridor flank points** (smoothness for the 40% heatmap pillar), keeping total coordinates batched via `02-apis-and-deployment.md`.

### 2.2 Why NOT MapLibre's Native `heatmap` Layer as Primary

MapLibre's built-in `type: 'heatmap'` computes **Kernel Density Estimation (KDE)** — i.e., *point count density* ([MapLibre Style Spec](https://maplibre.org/maplibre-style-spec/layers/#heatmap)). That creates two fatal meteorological bugs:
1. **Fake Hotspots at Route Junctions:** Where Routes A, B, and C converge leaving Chicago or entering Denver, 3× more sample points stack up, causing KDE accumulation to inflate a calm 15 mph breeze into a fake crimson "Severe" blob!
2. **Zoom-Dependent Distortion:** Constant pixel radii shrink/grow relative to geography unless manually offset with base-2 exponential zoom stops (`['interpolate', ['exponential', 2], ['zoom'], ...]`).

**The Right Algorithm — Corridor-Masked Inverse Distance Weighting (IDW):**
For any pixel `x` inside the corridor mask, compute the weighted *average* (never sum!) of nearby sample stations `s_k`:

$$v(x, t) = \frac{\sum_{k \in \mathcal{N}(x)} w_k(x) \cdot \text{lerp}\!\left(v_k[\lfloor t \rfloor],\, v_k[\lceil t \rceil],\, t - \lfloor t \rfloor\right)}{\sum_{k \in \mathcal{N}(x)} w_k(x)}, \qquad w_k(x) = \frac{1}{\left(d(x, s_k)^2 + \varepsilon^2\right)^{p/2}}$$

- **`p = 2.5`** yields crisp localized storm cells without bullseye artifacts; **`ε = 8 mi`** acts as a subtle smoothing kernel around stations.
- **Radius cutoff `R = 65 mi`** keeps distant unrelated stations from washing out local fronts.
- **Temporal linearity:** `lerp(h0, h1, frac)` smoothly advects weather bands across the 48-hour forecast as the user drags or plays!

### 2.3 Zero-Jank 60fps Pipeline Architecture (49 Hourly Frames: `t = 0..48`)

#### Payload & Memory Footprint (Shockingly Tiny!)
For `N = 130` corridor sample points × `T = 49` hours (`t = 0..48`) × `M = 3` raw metrics (`wind_mph`, `rain_in_hr`, `snow_in_hr`):
- Raw weather matrix: `130 × 49 × 3 × 4 bytes` (`Float32Array`) = **`76.4 KB`** in memory!
- Even precomputing `combined_risk` (float `0..4`) adds only `25.5 KB` → **`~102 KB` total** for the entire 48-hour animated heatmap!
- **Over the wire (gzipped JSON):** ~18–30 KB (or compact columnar arrays `[point][hour]` instead of verbose object arrays!).

#### Recommended Rendering Architecture (Primary + Fallback)

| Approach | Frame Time (Scrub) | Bundle Cost | Complexity | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **A. Custom WebGL2 `CustomLayerInterface` (IDW Fragment Shader)** | **< 0.5 ms GPU** (locked 60/120fps) | **0 kB** (native MapLibre API) | Medium (~160 lines TS/GLSL) | ✅ **PRIMARY** — windsocks/zoom crisp at ANY zoom level! |
| **B. Offscreen `CanvasSource` with Precomputed Sparse IDW Weights** | **1–3 ms CPU** (locked 60fps at `320×200` bilinear-upscaled!) | **0 kB** (native `CanvasSource`) | Low (~90 lines pure TS, zero GLSL) | ✅ **SAFE FALLBACK** — ship in 2 hours if WebGL shader has driver quirks! |
| **C. `@geoql/maplibre-gl-interpolate-heatmap`** ([GitHub](https://github.com/geoql/maplibre-gl-interpolate-heatmap)) | < 1 ms GPU | Small plugin dep | Low | Good reference / optional shortcut (supports MapLibre v5/v6) |
| **D. MapLibre Native `heatmap` + `setData()`** | 15–80 ms jank | 0 kB | Low | ❌ Reject (GC churn + fake overlap hotspots) |

**How Option A (WebGL2 `CustomLayerInterface`) Achieves Locked 60fps:**
1. **Upload once on route load:** Pack station `(lng, lat)` in Web Mercator coords + corridor signed-distance mask texture (`512×512` `R8` texture generated once per route load). Pack the `49 × N` values for the active metric into a single `RGBA32F` (or `R32F` / `RG16F`) **`DataTexture`** (`width = N`, `height = 49`).
2. **On every slider pixel drag or `rAF` tick:**
   - Do **NOT** call React `setState` for the map! Keep `sliderHourRef.current = t` in a lightweight external store or direct ref listener.
   - Only update **one scalar uniform**: `gl.uniform1f(uTimeLoc, t)` and call `map.triggerRepaint()`.
   - In the fragment shader, sample row `floor(t)` and `ceil(t)` from the DataTexture, `mix(..., fract(t))`, compute IDW across the `N` stations (at `framebufferFactor = 0.5` for crisp + blazing performance on 4K/Retina displays!), multiply alpha by the smooth corridor mask, and map through a 1D color-ramp LUT texture!
3. **Why `map.addLayer(weatherLayer, firstRouteLayerId)` matters:** Placing the custom heatmap layer **below** route casings, risk polylines, checkpoints, and place labels ensures highway names, route lines, and hazard icons always stay razor-sharp above the semi-transparent (`0.48–0.62` alpha) weather field!
4. **Updating when Load Weight Changes (`0 ms`!):** Only when the user drags the Load Weight slider AND metric is `Combined Risk`, recompute the `49 × N` float slice in JS (`130 × 49 = 6,370` evaluations → **~0.15 ms!**) and call `gl.texSubImage2D(...)` — the entire corridor heatmap shifts from `High` orange to `Severe` crimson / `No Travel` plum instantaneously!

**React/DOM Decoupling Pattern for the Scrubber:**
```ts
// Smooth 60fps Play/Pause loop decoupled from full React app re-renders
function useForecastPlayback(maxHour = 48, onTick: (hour: number) => void) {
  // Drive time via rAF delta-time (e.g., 1x = 4 hr/s, 2x = 8 hr/s, 0.5x = 2 hr/s)
  // Update Map WebGL uniform EVERY animation frame (60fps)
  // Throttle React timestamp badge text updates to ~15Hz (or integer-minute steps)
  // Pause automatically on pointerdown inside scrubber or user pressing Space
}
```
- **Integer-hour snap option:** By default scrub smoothly (`step = 0.1` hour) so storms glide fluidly; pressing `←` / `→` steps exact `±1h` (`Shift + ←/→` steps `±6h`), and a subtle detent tick every `1h` lets reviewers inspect exact API forecast hours cleanly.

### 2.4 Heatmap Metric Toggle & Numeric Legend Bar

Segmented control right at the top-center of the map canvas (persists across route switches):

`[ Combined Risk ] [ Wind (mph) ] [ Rain (in/hr) ] [ Snow (in/hr) ]`

- **`Combined Risk` (Default):** Displays the load-adjusted severity field (`0 = Low … 4 = No Travel`), synced with the current Load Weight slider. Small badge inside legend reads: `Load-adjusted @ 45,000 lb`.
- **`Wind (mph)`:** Continuous ramp aligned strictly to exact PDF threshold breaks: `0`, `25`, `35`, `45`, `55+ mph`. Shows faint dashed tick at `35 mph` (*if >40k lb → Severe*) and `45 mph` (*if >30k lb → No Travel*)!
- **`Rain (in/hr)`:** Continuous cool meteorological ramp aligned to PDF breaks: `0`, `0.10`, `0.25`, `0.50`, `1.00+ in/hr`.
- **`Snow (in/hr)`:** Continuous winter ramp aligned to PDF breaks: `0`, `0.5`, `1.0`, `2.0`, `3.0+ in/hr`.
- **Dry/calm transparency rule:** Values in the safe lower tail (e.g., Rain `< 0.02 in/hr`, Snow `< 0.05 in/hr`, Wind `< 12 mph`) fade to `alpha = 0` so clear corridors reveal the clean basemap cleanly instead of washing the entire map in tinted fog!

### 2.5 Truck Position Ghost Marker & Temporal Semantics Clarity

Because weather routing inherently involves **two timestamps**, great UX makes their relationship unmistakable in 1 second:
- **Checkpoint Risk Scores & Route Recommendation** are evaluated at each checkpoint's **ETA** (`departure_time + cumulative_travel_time(d)`).
- **The 0–48h Heatmap Slider** displays corridor weather everywhere at **forecast snapshot time `T`** (`reference_time + slider_hour`), aligned with `03-risk-engine-and-math.md` §4.3: anchor `T = 0` (`reference_time`) to **`departure_time` rounded down to the hour** (`DEP▼` at `T = 0`, or its exact minute fraction within hour 0), so `T = 0..48` spans departure through `+48h` backed by `forecast_days=7` API data (giving full headroom for multi-day ETAs and departure-shift previews).

**The Bridge — Animated Truck Position Ghost Marker:**
- As the user drags/plays the 0–48h slider to hour `T`:
  - **Recommended Route:** Crisp directional **truck chevron SVG marker** (`28px` circle with Spotter dark-teal ring + crisp white arrow rotated to local road bearing, subtle animated pulse ring) positioned at the route's exact coordinate for `elapsed = T - departure_offset`, interpolated using **cumulative leg/step durations** (never constant average speed!).
  - **Alternate Routes (2nd & 3rd):** Subtle translucent ghost dots (`10px`, `60%` opacity) moving along their respective paths so reviewers literally *watch* the race: *"At Hour +14, Route B's truck is clear south of the purple wind core while Route A's ghost drives right into it!"*
  - **State handling:**
    - `T < departure_offset`: Parked gently at Origin with micro-pill `Departs in 2h`.
    - `T > departure_offset + route.duration`: Parked at Destination with crisp `✓ Arrived` pill.
    - **Slider label micro-tooltip:** Displays `Map: Tue 2:00 PM (+14h)` and when hovering checkpoints clarifies `Scored at ETA: Tue 1:42 PM`.

---

## 3. Colorblind-Safe Risk Palette & Map Visual Hierarchy

### 3.1 Why Traditional Red-Green & Rainbow Ramps Fail

Standard traffic-light (red/yellow/green) and spectral rainbow maps fail ~8% of male users (deuteranopia/protanopia), obscure intensity ordering in grayscale, and create muddy brown blends over translucent map basemaps ([NOAA/NWS CVD Evaluation](https://www.weather.gov/), [SRON Paul Tol](https://sronpersonalpages.nl/~pault/)). Per visualization best practice, **Okabe-Ito** is strictly a *categorical* palette—ordinal risk severity requires a **perceptually ordered, luminance-monotone sequential palette** reinforced with **non-color encodings** (stroke, dash, icon, label) ([SRON](https://sronpersonalpages.nl/~pault/)).

### 3.2 Accessible 5-Tier Risk Palette (Dual-Polarity + WCAG Badges)

Designed to harmonize with **Paul Tol `YlOrBr`**, avoid red-green ambiguity, keep **Spotter's brand teal/coral** visually separate from hazard states (never using pure brand red/coral for `Low`/`Info`!), and maintain distinct luminance separation from `Low` (light/cool) down to `No Travel` (dark plum/charcoal):

| Risk Tier (Score) | Semantic Cue | Map Line / Marker — **Light Basemap** (`positron`) | Map Line / Marker — **Dark Basemap** (`dark`/`fiord`) | UI Badge (Bg / Text / Border — ≥4.5:1 Contrast) | Redundant Non-Color Encoding |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Low (`0`)** | Clear / Safe | `#0D9488` *(Muted Cool Teal)* | `#2DD4BF` *(Soft Sea-Teal)* | `#CCFBF1` / `#115E59` / `#5EEAD4` *(dark mode: `#134E4A` / `#99F6E4`)* | Solid thin line, small `•` dot |
| **Moderate (`1`)** | Caution | `#D97706` *(Warm Amber)* | `#FBBF24` *(Luminous Gold)* | `#FEF3C7` / `#92400E` / `#FCD34D` *(dark: `#451A03` / `#FDE68A`)* | Medium dot, `▲` hollow warning icon on card |
| **High (`2`)** | Elevated Hazard | `#EA580C` *(Vermilion Orange)* | `#FB923C` *(Bright Apricot-Orange)* | `#FFEDD5` / `#9A3412` / `#FDBA74` *(dark: `#431407` / `#FED7AA`)* | Enlarged ringed dot, `▲` solid triangle |
| **Severe (`3`)** | Dangerous | `#BE123C` *(Deep Crimson-Berry)* | `#F43F5E` *(High-Vis Rose-Crimson)* | `#FFE4E6` / `#881337` / `#FDA4AF` *(dark: `#4C0519` / `#FECDD3`)* | Thick bordered dot, `◆` diamond + bold pulse ring at z<7 |
| **No Travel (`4`)** | **PROHIBITED** | `#2E1065` *(Deep Obsidian-Plum)* + `#F43F5E` outer dash | `#FAFAFA` white core + `#E11D48` dashed casing | `#2E1065` / `#FFFFFF` / `#F43F5E` *(high-contrast invert!)* | **Broken double-dash line + `⊘` prohibited glyph + diagonal hatch on severity ribbon!** |

> **Why `No Travel` shifts to Deep Plum + Dash + `⊘`:** In a storm corridor, `No Travel` must *never* read as "slightly darker red." Shifting hue/luminance dramatically and adding a diagonal-striped ribbon segment + `⊘` glyph guarantees instant comprehension for **protanopia, deuteranopia, tritanopia, and monochrome screenshots**.

### 3.3 Continuous Heatmap Color Ramps (RGBA Stop Tables)

| Metric Toggle | 0% (Transparent Clear) | Low Stop | Mid Stop | High Stop | Peak / Extreme Stop |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Combined Risk** (`0–4`) | `rgba(13,148,136,0.00)` | `rgba(13,148,136,0.18)` (0.5) | `rgba(234,179,8,0.42)` (1.5) | `rgba(234,88,12,0.58)` (2.5) | `rgba(190,18,60,0.68)` (3.0) → `rgba(46,16,101,0.78)` (4.0) |
| **Wind** (`0–65+ mph`) | `rgba(148,163,184,0.00)` (<15) | `rgba(253,224,71,0.28)` (25) | `rgba(251,146,60,0.48)` (35) | `rgba(225,29,72,0.62)` (45) | `rgba(76,5,100,0.76)` (≥55) *(Paul Tol YlOrBr → Berry progression)* |
| **Rain** (`0–1.2+ in/hr`) | `rgba(56,189,248,0.00)` (<0.02) | `rgba(56,189,248,0.30)` (0.10) | `rgba(37,99,235,0.48)` (0.25) | `rgba(67,56,202,0.62)` (0.50) | `rgba(88,28,135,0.76)` (>1.00) |
| **Snow** (`0–3.5+ in/hr`) | `rgba(165,243,252,0.00)` (<0.05) | `rgba(103,232,249,0.32)` (0.5) | `rgba(96,165,250,0.48)` (1.0) | `rgba(129,140,248,0.62)` (2.0) | `rgba(192,38,211,0.74)` (>3.0) |

### 3.4 Recommended vs Alternate Route Visual Hierarchy

- **Z-Order (bottom → top):** Basemap → Corridor Heatmap → Corridor Feather Outline (subtle `1px` dashed edge) → Alternate Route Casings → Alternate Route Risk Lines → **Recommended Route Casing + Soft Glow** → **Recommended Route Risk Line** → Checkpoint Dots → **Hazard Glyphs (`Severe`/`No Travel`)** → Origin/Dest Pins → **Truck Position Ghost Markers** → Popovers/Tooltips.
- **Recommended Route:**
  - `line-width`: zoom-interpolated `5.5px` (z4) → `8px` (z9).
  - Outer **casing**: crisp high-contrast `#FFFFFF` (light map) or `#0F172A` (dark map) at `+4px`, plus subtle soft `line-blur` shadow beneath so it lifts cleanly off the heatmap!
  - **Risk-segmented coloring:** Every segment `[checkpoint_i → checkpoint_{i+1}]` renders in that segment's **load-adjusted risk color** so drivers immediately spot *which exact stretch of I-80* turns Severe!
- **Alternate Routes (Rank 2 & 3):**
  - `line-width`: `3.5px` (z4) → `5px` (z9), `line-opacity: 0.58` by default, `1.0` when hovered or selected!
  - Muted gray-slate casing (`1.5px`) so alternates read unmistakably as secondary options without vanishing.
  - **Sync via `map.setFeatureState()` (NOT `setData()`!):** Hovering Route Card #2 in the left rail immediately elevates Route #2's opacity/width on the map at 60fps — and hovering a route polyline on the map subtly highlights its matching sidebar card!
- **Smart `fitBounds` Padding:** Always pad camera framing for the floating UI chrome so routes never tuck behind the left rail or bottom timeline:
  ```ts
  map.fitBounds(unionBounds, {
    padding: isDesktop
      ? { top: 88, right: 64, bottom: 132, left: railOpen ? 416 : 64 }
      : { top: 72, right: 32, bottom: 210, left: 32 },
    duration: 650,
    maxZoom: 8.5,
  });
  ```

### 3.5 Checkpoint Marker Strategy (Handling 300+ Markers @ 10-Mile Interval!)

A 1,000-mile trip at `10 mi` interval yields **~101 checkpoints × 3 routes = 303+ markers**.
- **Rule 1 — Zero DOM Markers for Checkpoints:** Use native MapLibre WebGL `circle` + `symbol` layers (`100% GPU-rendered`). Reserve HTML DOM `<Marker>` strictly for Origin (`A`), Destination (`B`), and the 3 Truck Ghost markers (≤5 nodes total!).
- **Rule 2 — NEVER Use Blind Numeric Clustering:** A default cluster badge reading `"14"` hides a lethal `No Travel` checkpoint inside 13 `Low` ones! *If* clustering is ever turned on for huge 2,000-mi trips, aggregate with `clusterProperties: { maxRisk: ['max', ['get', 'riskLevel']] }` so the cluster pill always inherits the **worst** severity inside it. Even cleaner at ≤400 points: **adaptive zoom filtering** (zero clustering confusion!):
  - **`zoom < 5.5` (Corridor Overview):** Show ALL `Severe` (`6.5px`), `No Travel` (`8px` + `⊘` icon), and `High` (`4.5px`) checkpoints on the active/recommended route; render `Low`/`Moderate` checkpoints as tiny `2px` ticks (`0.35` opacity) or omit `Low` dots completely so the route reads cleanly without polka-dot clutter!
  - **`zoom 5.5–7.5` (Regional):** Show every `Moderate+` checkpoint (`4–7px`) + every 2nd/3rd `Low` dot (`3px`).
  - **`zoom ≥ 7.5` (Detail):** Show every single checkpoint (`5–8px` ringed circles) + crisp monospace mile labels (`MI 340`) with collision avoidance (`text-allow-overlap: false`).
- **Rule 3 — Rich Hover Tooltip vs Click-to-Pin Popover:**
  - **Hover Tooltip (lightweight floating div):** Shows Route tag, Mile Marker (`MI 340`), ETA (`Tue 1:42 PM CST`), compact `Wind / Rain / Snow` triple, and Risk badge. Follows hovered checkpoint via projected screen coords — zero layout thrash.
  - **Click-to-Pin Popover Card:** Stays open while exploring and includes **exact rule-trace transparency**:
    - Header: `Route A • Mile 340 / 982` + Risk Badge + `×` Close
    - Timestamp: `ETA Tue 1:42 PM CST (+13h 42m)` *(flagged if >48h horizon!)*
    - Telemetry table (`tabular-nums`):
      - Wind: `46 mph` *(raw: Severe)* → **`No Travel`** *(load rule: `45–54 mph + >30,000 lb → No Travel`)*
      - Rain: `0.08 in/hr` *(Low)*
      - Snow: `0.0 in/hr` *(Low)*
    - Dominant Factor chip: `Wind + Load Weight`
    - Footer: `[ ← Prev MI 330 ]`  `[ Next MI 350 → ]` (instant keyboard/click stepping through the storm zone!)

---

## 4. Screen Architecture & Anti-Slop Design System

### 4.1 Single-Screen `100dvh` Dispatch Map Canvas (Desktop Wireframe)

No multi-page nav, no marketing scroll, no dashboard card bloat — **100% of the viewport is a live operational dispatch canvas**.

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ [● spotter RouteChoice]  [CHI → DEN]  ● Live  │ [Risk|Wind|Rain|Snow] │ [☀/☾] [Presets▾]│ ← 48px slim bar
├──────────────────────────┬─────────────────────────────────────────────────────────────┤
│ ╭─ Trip Controls ──────╮ │                                                             │
│ │ Origin   [Chicago  ] │ │             ╔═══╗                                           │
│ │     ⇅                │ │        Route B (REC) ─── teal/amber dashed risk segments    │
│ │ Dest     [Denver   ] │ │             ░░░░░░░ 60-80mi corridor heatmap ░░░░░░░        │
│ │ Departs  [Now ▾    ] │ │             ╚═══╝     🚚 (Truck Ghost @ +14h)               │
│ │ Load Weight 45,000 lb│ │             Alt Route A ── [◆ Severe] [⊘ No Travel]         │
│ │ ●━━━━━━━━━━○──────── │ │                                                             │
│ │ [15k][35k][45k][80k] │ │                        ┌─────────────────────────┐          │
│ │ Sampling: [10|25|50] │ │                        │ Route A • MI 340        │          │
│ │ ⚡ Re-scored in 0.4ms │ │                        │ ETA Tue 1:42 PM CST     │          │
│ ╰──────────────────────╯ │                        │ Wind 46 mph · Rain 0.08 │          │
│                          │                        │ 45–54 + >30k → No Travel│          │
│ ╭─ Route Comparison ───╮ │                        └─────────────────────────┘          │
│ │ ★ RECOMMENDED   +14m │ │                                                             │
│ │ Route B · I-70/I-76  │ │                                                ┌──────────┐ │
│ │ ▓▓▓▓▓▓▓▓▓▒▒▒▒░░ (bar)│ │                                                │ Legend   │ │
│ │ 0 NoTrv · 0 Sev · 812│ │                                                │ mph/in/hr│ │
│ │ "0 Severe mi vs 48   │ │                                                ├──────────┤ │
│ │  on Fastest (+14m)"  │ │                                                │ [+][-][⊡]│ │
│ ├──────────────────────┤ │                                                └──────────┘ │
│ │ ALT 2 · I-80 Fastest │ │   ╭─ 0–48h Forecast Timeline ────────────────────────────╮  │
│ │ ▓▓▓▓▓▓▒▒░░░██⊘ (bar) │ │   │ [▶] [1×▾]  Tue 2:00 PM (+14h)   Map Snapshot vs ETA │  │
│ │ 22 NoTrv · 48 Sev mi │ │   │ DEP▼ ░░▒▒▓▓███▓▓▒▒░░░░░▲ARR  (embedded risk strip!) │  │
│ ├──────────────────────┤ │   │ 0h     +12h     +24h     +36h     +48h              │  │
│ │ ALT 3 · I-90 North   │ │   ╰──────────────────────────────────────────────────────╯  │
│ │ ▓▓▓▓▒▒▒▒▒▒░░░░ (bar) │ │                                                             │
│ ╰──────────────────────╯ │                                                             │
└──────────────────────────┴─────────────────────────────────────────────────────────────┘
    ↑ 372px collapsible rail (◀)                  ↑ Centered in free map canvas
```

### 4.2 High-Signal Route Comparison Cards

Every route card is scannable in **<2 seconds** and maps directly to the PDF's ranking logic:
1. **Header Row:** Rank badge (`★ RECOMMENDED`, `ALT 2`, `ALT 3`), Highway corridor summary (`via I-80 W`), Duration (`14h 22m`), Distance (`988 mi`).
2. **Proportional Severity Ribbon Bar:** Full-width `10px`-tall horizontal stacked bar showing exact miles fraction in `Low` / `Moderate` / `High` / `Severe` / `No Travel` (with diagonal stripe CSS pattern on `No Travel`!). Tooltip on bar segments shows exact miles (`"Severe: 48 mi (5%)"`).
3. **Key Metric Strip (`tabular-nums`):** Compact inline readouts matching the PDF lexicographic priority: `No Travel mi` (shown loudly whenever `> 0`!) · `Severe mi` · `High mi` · `Avg Risk` (`0.64 / 4`).
4. **"Why Recommended" Delta Callout (Winner Card Only):** Plain-English comparison line directly explaining the tie-breaker, e.g.:
   - *"0 No Travel & 0 Severe mi vs 48 Severe mi on Fastest (+14 min)"*
   - Or when weather is tied: *"Lowest avg risk (0.18 vs 0.41) & 12 min faster"*
5. **Expandable Details / Focus Action:** Clicking a card selects & focuses the route on the map; a chevron expands the top worst-case checkpoint chips (`Worst 3 spots`) so a dispatcher can jump the map straight to MI 340 in one click!

### 4.3 Controls That Feel Instant

- **Load Weight Slider (`0–80,000 lb`, `500 lb` step) + Trucking Presets:**
  - Preset chips: `15k (Light)` · `35k (Standard)` · `45k (Heavy)` · `80k (Max Legal)`.
  - Include a subtle info tooltip explaining **Gross/Payload weight note** clearly *(reconciled with `03-risk-engine-and-math.md`)*.
  - **0ms Client-Side Re-Scoring Architecture:**
    1. Django backend returns raw weather telemetry (`wind_mph`, `rain_in_hr`, `snow_in_hr`) for every checkpoint AND corridor grid point — **plus** its own authoritative initial risk scoring.
    2. When the user drags the Load Weight slider, React runs the **exact same deterministic TypeScript mirror** of the risk/load engine across all cached checkpoints + grid slices in **<1 ms**.
    3. To guarantee **zero drift** between Python (`Django`) and TypeScript (`React`), both test suites (`pytest` + `Vitest`) execute a **shared `fixtures/risk-rule-vectors.json`** golden test file covering every boundary (`29,999 / 30,000 / 30,001 lb`, `40,000 / 40,001 lb`, `34.9 / 35.0 / 44.9 / 45.0 / 54.9 / 55.0 mph`, rain, snow, tie-breaks)!
    4. When the user releases the slider (e.g., 400ms debounce), optionally fire a quiet background request to persist/sync URL query state (`?w=45000`) without replacing smooth client visuals!
    5. Subtle reassuring micro-badge flashes gently on change: `⚡ Re-scored locally (0.4ms)` — reviewers *love* seeing engineering clarity like this!
- **Sampling Interval Switcher (`10 / 25 / 50 mi`):**
  - Keep existing routes & heatmap visible at `0.7` opacity with a slim pill spinner inside the control (`Updating checkpoints…`) instead of wiping the canvas blank!
  - Cache previously fetched `(corridorKey, interval)` results in an in-memory `Map` so toggling `50 → 25 → 10 → 25 → 50` feels **instant** after the first fetch!
  - Optional power optimization: verify with `02-apis-and-deployment.md` whether fetching `10 mi` once or fetching on-demand per interval keeps total Open-Meteo call volume smallest (note: switching `10 → 25/50` should still accurately resample at exact `d = 0, step, 2*step, ...`!).

### 4.4 Embedded Risk Sparkline Inside the 0–48h Scrubber Track

Instead of a bare gray HTML `<input type="range">`, render a `36px`-tall canvas strip right behind the scrubber thumb:
- Each column `h = 0..48` encodes the **worst-case (or 90th-percentile) route risk** across the corridor at hour `h` using the exact 5-tier accessible palette, plus a thin hairline sparkline for peak wind mph!
- **Visual Pin Markers:**
  - `DEP` pin at `T = 0` (anchored to `departure_time` rounded down to the hour; minute offset shown if non-zero)
  - `ARR` pin at recommended route's ETA hour offset (visually showing the truck's travel window right inside the 48h timeline!)
- Reviewers immediately see *"Oh, a storm spikes between +10h and +18h!"* before touching the slider.

### 4.5 Initial, Loading, Error & Fallback States

| State | Exact UX Behavior |
| :--- | :--- |
| **Initial Open (<2s Wow Rule)** | Auto-load **1 curated flagship corridor** (with live forecast, fallback to cached snapshot if API cold) so reviewers immediately land on 3 crisp routes + glowing corridor weather heatmap instead of an empty blank US map! Pair with 3 clickable **Demo Corridor Chips** inside the top bar/inputs (*e.g. `CHI → DEN`, `SLC → DEN`, `DAL → MEM`*). |
| **Phased Progressive Loading** | Never block the map with a full-screen spinner! Show route card skeletons + a crisp non-blocking stepper pill over the map: `1. Routing 3 paths ✓ → 2. Fetching 48h weather… → 3. Scoring risk`. Render routes **immediately** when step 1 finishes while the weather heatmap fades in 0.8s later! |
| **Backend Cold Start (Render/Railway)** | If health/route call exceeds `3.5s`, display a calm amber pill: `"Waking weather engine (first load takes ~15–30s)…"` — zero generic spinner anxiety! |
| **API Failure / Rate Limit / Offline** | Clear dismissible banner (`"Live weather temporarily unavailable — showing cached sample forecast for CHI → DEN"`) with **`Retry Live`** button + explicit **`SAMPLE DATA`** badge so reviewers never mistake fallback data for broken live data. |
| **Fewer Than 3 Routes Returned** | If upstream routing returns 1–2 routes, Django's fallback strategy (`02-apis-and-deployment.md`) generates a waypoint-perturbed 3rd route; UI tags it subtly (`via alternate highway`) so all 3 slots stay transparent. |
| **All 3 Routes Have `No Travel` Miles** | Elevate a high-contrast plum/crimson **Dispatch Advisory Banner** above the cards: *"All 3 routes hit No Travel wind/weather at current load & departure."* Include a lightweight **"Earliest Clear Departure"** preview chip computed directly from the already-fetched 48h timeline (e.g., `"Try departing +6h (0 No Travel)"` — 1-click apply!). |
| **Trip Duration > 48h Forecast** | Flag checkpoints beyond hour `+48` (or weather API horizon) with a muted `?` dashed segment + honest inline badge: `"ETA exceeds 48h heatmap window — scored via extended forecast / clamped"`. |

### 4.6 Responsive Tablet & Mobile Behavior

- **Desktop (`≥1024px`):** Persistent floating left rail (`372px`, collapsible via `◀` edge toggle to reclaim full map width) + bottom-docked timeline scrubber centered over remaining canvas width.
- **Tablet (`768–1023px`):** Overlay rail (`320px`, auto-collapses when clicking Play or inspecting checkpoints) + full-width bottom timeline bar.
- **Mobile (`<768px`):** Full-bleed `100dvh` map + **3-snap Bottom Sheet** (`Peek`: winner route name + severity ribbon + `Edit`; `Half`: inputs + 3 route cards; `Full`: expanded checkpoint breakdowns) + compact slim scrubber bar docked cleanly above the peeked sheet. Enforce `≥44×44px` touch targets on scrubber thumb, Play button, preset chips, and map controls.

### 4.7 Anti-Slop Design System & Typography Guardrails

- **Typography:** Clean geometric/humanist sans (`Inter` or `DM Sans`) for UI controls; **monospace with `font-variant-numeric: tabular-nums`** (`JetBrains Mono`) for **all** numeric telemetry (ETAs, miles, `mph`, `in/hr`, `lb`, slider `+14h`, risk scores) so numbers **never jitter horizontally** while scrubbing at 60fps!
- **Surface Hierarchy:** Crisp single-system frosted surfaces (`backdrop-filter: blur(12px)`) — Light: `rgba(255,255,255,0.92)` + `1px solid #E2E8F0` border; Dark: `rgba(15,23,42,0.88)` + `1px solid rgba(148,163,184,0.18)`. Subtle directional shadow only (`0 8px 24px rgba(15,23,42,0.08)`).
- **No Slop Checklist:** Zero full-bleed neon gradients, zero boxed marketing hero headers, zero bouncing icons, zero fake telemetry charts, zero multi-page sidebar navigation, and keep Spotter's deep-teal `#043D4C` / coral accent strictly for **brand chrome, active buttons, and focus rings** so it never collides with risk severity colors!

---

## 5. Top-4% High-ROI Differentiators vs Scope Creep Guardrails

Remember the PDF's bold closing sentence: **"Prioritize correctness and clarity over extra features."**

| ✅ **SHIP (High-ROI Polish — Directly Lifts 40% + 40% + 5%)** | Effort | Pillar Impact | ❌ **SKIP (Scope Creep / Distractions)** |
| :--- | :--- | :--- | :--- |
| **Instant 0ms client-side load-weight re-scoring** (`15k/35k/45k/80k`) + shared Python/TS golden vector tests | ~2h | **40% UX + 40% Logic + 15% Code** | User auth / login / accounts / JWT / RBAC |
| **Corridor-bounded WebGL2 IDW heatmap** (with smooth mask feathering & zero fake hub hotspots) | ~4–6h | **40% Map/Heatmap** | Billing, Stripe, SaaS pricing, multi-tenant fleet portal |
| **Embedded risk sparkline inside 0–48h scrubber track** + `DEP`/`ARR` pins | ~2h | **40% UX Clarity** | Full 3D globe / terrain extrusion / animated WebGL clouds or rain particles |
| **Truck Position Ghost Markers** synced to exact cumulative leg durations | ~1.5h | **40% Temporal Intuition** | Multi-stop dispatch optimizer / HOS ELD logbook editor |
| **Proportional Severity Ribbon Bar** + plain-English *"Why Recommended"* delta callout | ~1.5h | **40% UX + 40% Logic** | Heavy dashboard analytics tabs / multi-page React Router app |
| **Click-to-pin Checkpoint Rule Trace** (raw vs load-adjusted risk + `Prev/Next`) | ~1.5h | **40% Logic Trustworthiness** | Live truck GPS websockets / driver chat / SMS alerts |
| **"Earliest Clear Departure" chip** when all 3 routes hit `No Travel` (uses data already fetched!) | ~1h | **40% Trucking Realism** | Full historical weather archive database |
| **Keyboard shortcuts** (`Space` play/pause, `←/→` ±1h, `1/2/3` route focus, `Esc` close popover) + **Export JSON/CSV brief** | ~1h | **5% Craft & Demo Wow** | Custom tile server hosting during take-home (use OpenFreeMap; mention Protomaps R2 as production path!) |
| **1-click Demo Corridor Presets** + **Graceful cold-start / cached fallback banner** | ~1h | **Zero-broken-review guarantee** | Complex Redux/Zustand boilerplate (React Context + lightweight external store ref is cleaner!) |

---

## 6. 5–10 Min Loom Walkthrough Blueprint (~7:45 Optimal Length)

Target **7 minutes 30 seconds** (right in the sweet spot of 5–10 min — crisp, zero rambling, every second maps to the evaluation rubric).

| Timestamp | Beat | On-Screen Action | Key Talking Point (Rubric Pillar) |
| :--- | :--- | :--- | :--- |
| **`0:00–0:45`** | **1. Cold Open — Live Canvas First** | Start directly on the **already-loaded** hosted app (`CHI → DEN` or best live weather corridor showing 3 routes + corridor heatmap). Pan/zoom briefly to show 60fps smoothness. | *"I built Spotter RouteChoice — a weather-aware truck routing app that prioritizes correctness, clarity, and 60fps map performance. Rather than an empty screen, reviewers land immediately on a live corridor."* (**40% UX**) |
| **`0:45–2:00`** | **2. Core Flow, Sampling & Rule Trace** | Enter/select origin, destination, departure time. Toggle sampling interval **`50 → 25 → 10 mi`** (smooth, no blank flash). Click a `High`/`Severe` checkpoint to open the rule-trace popover; step `Next →`. | Show exact PDF thresholds, ETA interpolation via leg durations, raw vs load-adjusted risk, and **distance-weighted** severity ribbon bar + `"Why Recommended"` delta callout. (**40% Logic**) |
| **`2:00–3:15`** | **3. KILLER MOMENT — Live Load-Weight Flip** | Drag Load Weight slider smoothly **`25k → 35k → 45k → 80k lb`** (click presets once to prove crispness). Watch **Route A flip `Severe → No Travel`**, the severity ribbon gain a dashed plum bar, the `Combined Risk` heatmap darken, and the **recommendation badge swap live to Route B**! | Call out the **0ms client-side re-scoring** architecture: *"Weather doesn't depend on trailer weight, so zero API calls fire — the shared deterministic engine runs in under 1 millisecond, parity-tested against Django with identical golden JSON vectors."* (**40% Logic + 40% Perf + 15% Code**) |
| **`3:15–4:45`** | **4. 0–48h Forecast Slider @ 60fps** | Press **Play (`Space`)**, then scrub rapidly back and forth across `0–48h`. Point to the **embedded risk sparkline** and **Truck Position Ghost Markers** crossing storm bands. Toggle **`Risk → Wind → Rain → Snow`**, switch Light/Dark basemap (`Positron ↔ Fiord`). | Explain **perpendicular-transect corridor sampling** vs wasteful bbox grid, why we chose **IDW WebGL2 shader** over KDE density heatmap (no fake junction hotspots!), and single `u_timeMix` uniform updates for locked 60fps. (**40% Map/Heatmap**) |
| **`4:45–6:15`** | **5. Architecture & Code Quality Tour** | Quick split view: Repo structure (`backend/` Django DRF + `frontend/` Vite React TS) → briefly show: (1) pure risk engine module + lexicographic tie-breaker `(no_travel, severe, high, avg_risk, duration)`, (2) corridor transect + caching layer, (3) `CustomLayerInterface` uniform update loop. | Highlight strict separation of concerns, OpenFreeMap zero-API-key reliability, cold-start/rate-limit fallback UX, and honest production roadmap (Protomaps PMTiles on R2, HERE/Valhalla truck profiles). (**15% Code + 5% Docs**) |
| **`6:15–7:15`** | **6. Automated Test Suite Proof** | Run `pytest` + `vitest` in terminal right in frame (boundary wind `34.9/35/44.9/45/54.9/55`, load `30k/30,001/40k/40,001`, rain/snow thresholds, ranking inversions, DST/timezone, >48h clamp, shared parity vectors). | *"Every boundary condition in the PDF is locked down on both backend and frontend — plus edge cases like all-routes No Travel."* (**40% Logic + 15% Code**) |
| **`7:15–7:45`** | **7. Wrap-Up & Trade-offs** | Back to hosted URL; mention GitHub repo link, README setup, and 1–2 conscious scope trade-offs (e.g., skipped auth/fleet features to keep routing math & map feel rock-solid). | Clear, confident sign-off matching the assessment's closing directive. (**5% Walkthrough**) |

**Pre-Recording Loom Checklist:**
- Pre-warm the Django backend URL 2 minutes before recording so live queries respond in <1.5s.
- Record at `1080p`, browser zoom `100%`, hide personal bookmarks bar, enable Do Not Disturb.
- Pick a corridor with **real active 35–54 mph wind** that day (check demo presets beforehand!) — *or* keep a labeled fallback wind scenario ready if US weather happens to be dead calm during recording.
- Toggle a subtle FPS readout (optional Chrome DevTools `Rendering → Frame Rendering Stats`) briefly during rapid slider scrubbing to *prove* 60fps visually!
- Keep GitHub README + hosted URL linked directly in the Loom description.

---

## 7. Sources & Verified References

1. **MapLibre GL JS Releases & v6 ESM/WebGL2 Changes:** [github.com/maplibre/maplibre-gl-js/releases](https://github.com/maplibre/maplibre-gl-js/releases) (`v6.23.1`)
2. **deck.gl v10 & `@deck.gl/maplibre` (`MapLibreOverlay`) Integration:** [github.com/visgl/deck.gl/releases](https://github.com/visgl/deck.gl/releases) & [deck.gl/docs/api-reference/maplibre/overview](https://deck.gl/docs/api-reference/maplibre/overview)
3. **react-map-gl v8 Modular Sub-path Imports (`react-map-gl/maplibre`):** [visgl.github.io/react-map-gl](https://visgl.github.io/react-map-gl/docs/get-started)
4. **OpenFreeMap Keyless Public Vector Tiles & Styles (`positron`, `dark`, `fiord`, `liberty`, `bright`):** [openfreemap.org](https://openfreemap.org/) & [github.com/hyperknot/openfreemap](https://github.com/hyperknot/openfreemap)
5. **CARTO Basemaps Mandatory API Key & Tier Limits (5M non-comm / 1M comm):** [carto.com/basemaps](https://carto.com/basemaps/) & [carto.com/basemaps/apikey](https://carto.com/basemaps/apikey/)
6. **Stadia Maps Free Tier (200k non-commercial credits) & Domain Auth:** [stadiamaps.com/pricing](https://stadiamaps.com/pricing/) & [docs.stadiamaps.com/authentication](https://docs.stadiamaps.com/authentication/)
7. **Protomaps / PMTiles Serverless Archive:** [protomaps.com](https://protomaps.com/) & [github.com/protomaps/PMTiles](https://github.com/protomaps/PMTiles)
8. **Mapbox GL JS Pricing (50k map loads/mo free, card required):** [mapbox.com/pricing](https://www.mapbox.com/pricing/)
9. **Leaflet 1.9.4 / 2.0-beta & `leaflet.heat` Canvas 2D:** [leafletjs.com](https://leafletjs.com/) & [npmjs.com/package/leaflet.heat](https://www.npmjs.com/package/leaflet.heat)
10. **Bundle Sizes (Bundlephobia):** [leaflet (~41.8 kB)](https://bundlephobia.com/package/leaflet), [maplibre-gl (~265.5 kB)](https://bundlephobia.com/package/maplibre-gl), [deck.gl (~538 kB)](https://bundlephobia.com/package/deck.gl)
11. **MapLibre Interpolated IDW Heatmap Custom Layer Reference:** [github.com/geoql/maplibre-gl-interpolate-heatmap](https://github.com/geoql/maplibre-gl-interpolate-heatmap)
12. **Colorblind-Safe Sequential Palettes (Paul Tol `YlOrBr`, Okabe-Ito distinction, NWS CVD research):** [sronpersonalpages.nl/~pault](https://sronpersonalpages.nl/~pault/) & [weather.gov](https://www.weather.gov/)
13. **Modular Turf.js Imports (`@turf/distance`, `@turf/along`, `@turf/line-slice-along`, `@turf/buffer`):** [turfjs.org](https://turfjs.org/)
