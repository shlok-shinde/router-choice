# Risk Engine, Mathematical Specification & Trucking Domain Grounding

**Author:** `risk-engine`  
**Evaluation Pillar:** **40% — "Routes, Weather, risk & recommendation logic"** (`docs/fs-assessment-spotter.pdf`)  
**Scope:** Exact deterministic algorithms, boundary math, temporal semantics, unit conversions, load rules, ranking proofs, unit test matrix, and demo corridors. Every threshold matches the assessment PDF verbatim; every external claim is cited.

---

## Executive Summary

1. **Zero-gap, zero-overlap classification** using `Decimal` arithmetic and half-open intervals matching every PDF endpoint (`<`, `–`, `≥`, `>`), including the subtle asymmetry where Rain/Snow *No Travel* uses strict **`>`** (`>1.00`, `>3.0`) while Wind *No Travel* uses inclusive **`≥`** (`≥55`).
2. **Exact Open-Meteo unit & precipitation correctness:** Fetch with `wind_speed_unit=mph&precipitation_unit=inch`, compute liquid rainfall as **`rain + showers`** (never raw `precipitation`, which double-counts snowfall water equivalent), and use **`snowfall`** (new snow rate, *never* `snow_depth`).
3. **Unbiased distance accounting:** Resample each route polyline with Haversine geodesic distance (optional scale factor normalization to API total miles), assign **Voronoi / midpoint segment weights** $w_i$ (proven to telescope identically to $L$ with $O(h^2)$ midpoint accuracy), and interpolate ETAs from routing API **step/annotation durations** in **UTC**.
4. **Safety-preserving ranking:** Prove via counterexample that the naive PDF 4-tuple `(severe, high, avg_risk, duration)` can pick a route with **`No Travel` miles** over a safe route. Enforce the lexicographic 6-tuple **`(no_travel_miles, severe_miles, high_miles, weighted_avg_risk, duration_min, distance_miles)`**, plus a zero-extra-API-call **"Earliest Safe Departure"** scan when all 3 routes hit `No Travel`.
5. **Trucking-physics candor:** Implement the PDF's exact load escalation rules (`>30,000 lb`, `>40,000 lb`) verbatim while documenting the real-world FMCSA/NWS/WYDOT nuance that *empty* high-profile dry vans actually tip at lower crosswinds (~45–50 mph) than heavy ballasted trailers.

---

## 1. Exact Threshold Table & Edge-Case Resolution

### 1.1 Verbatim Assessment PDF Rules

Source: [`docs/fs-assessment-spotter.pdf`](../fs-assessment-spotter.pdf), pages 1–2.

| Condition | Low (0) | Moderate (1) | High (2) | Severe (3) | No Travel (4) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Wind** | `<25 mph` | `25–34` | `35–44` | `45–54` | `≥55 mph` |
| **Rain** | `<0.10 in/hr` | `0.10–0.25` | `0.25–0.50` | `0.50–1.00` | `>1.00` |
| **Snow** | `<0.5 in/hr` | `0.5–1.0` | `1.0–2.0` | `2.0–3.0` | `>3.0` |

**Load rules (verbatim):**
- `≥55 mph` → **No Travel** for any load
- `45–54 mph` + `>30,000 lb` → **No Travel**
- `35–44 mph` + `>40,000 lb` → **Severe**

### 1.2 Gapless Mathematical Partition (Zero Ambiguity on Decimals)

Because weather APIs return floating-point values (e.g., `34.4`, `34.9`, `44.5`, `54.99`), integer-looking ranges like `25–34` leave illegal gaps between `34.0` and `35.0` if coded literally as `25 <= w <= 34`. We resolve this with exact **continuous intervals** using Python's `decimal.Decimal` (avoiding IEEE-754 traps like `0.1 + 0.15` or `1.0000000000000002`):

| Condition | Low (0) | Moderate (1) | High (2) | Severe (3) | No Travel (4) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Wind (mph)** | `[0, 25)` | `[25, 35)` | `[35, 45)` | `[45, 55)` | `[55, +∞)` |
| **Rain (in/hr)** | `[0, 0.10)` | `[0.10, 0.25)` | `[0.25, 0.50)` | **`[0.50, 1.00]`** | **`(1.00, +∞)`** |
| **Snow (in/hr)** | `[0, 0.5)` | `[0.5, 1.0)` | `[1.0, 2.0)` | **`[2.0, 3.0]`** | **`(3.0, +∞)`** |

> [!IMPORTANT]
> **Notice the intentional endpoint asymmetry matching the PDF verbatim:**
> - **Wind** No Travel is **inclusive**: `55.0 mph → No Travel (4)`, `54.99 mph → Severe (3)`.
> - **Rain** No Travel is **strictly greater**: `1.00 in/hr → Severe (3)`, `1.0001 in/hr → No Travel (4)`.
> - **Snow** No Travel is **strictly greater**: `3.0 in/hr → Severe (3)`, `3.0001 in/hr → No Travel (4)`.
> - Negative API noise or missing values: clamp `x = max(Decimal("0"), Decimal(str(raw)))` before classification; if `raw is None`, treat as `MISSING` and surface a warning flag rather than silently reporting `0` (clear sky).

**Boundary Walkthrough (Why Continuous Half-Open Beats Rounding):**

| Raw Wind (mph) | Naive `round()` | Half-Open `[a, b)` (Spec Policy) | Rationale |
| :---: | :---: | :---: | :--- |
| `24.99` | Moderate (`25`) ❌ | Low (`0`) ✅ | Strictly `< 25` |
| `25.00` | Moderate (`25`) | Moderate (`1`) ✅ | Enters `[25, 35)` |
| `34.40` | Moderate (`34`) | Moderate (`1`) ✅ | Strictly `< 35` |
| `34.90` | High (`35`) ❌ | Moderate (`1`) ✅ | Never silently escalates below threshold |
| `35.00` | High (`35`) | High (`2`) ✅ | Enters `[35, 45)` |
| `44.50` | Severe (`45`) ❌ | High (`2`) ✅ | Strictly `< 45` |
| `44.99` | Severe (`45`) ❌ | High (`2`) ✅ | Strictly `< 45` |
| `45.00` | Severe (`45`) | Severe (`3`) ✅ | Enters `[45, 55)` |
| `54.99` | No Travel (`55`) ❌ | Severe (`3`) ✅ | Strictly `< 55` |
| `55.00` | No Travel (`55`) | No Travel (`4`) ✅ | Meets `≥ 55` |

*Same rule for Rain & Snow:* `0.0999 → Low`, `0.10 → Moderate`, `0.2499 → Moderate`, `0.25 → High`, `0.4999 → High`, `0.50 → Severe`, `1.00 → Severe`, `1.01 → No Travel`.

> **Design rule:** **Never round input weather values before classification.** Round only for UI display (e.g., `34.9 mph` displayed as `34.9 mph` or `35 mph` with tooltip—actually best to display **1 decimal place** for wind `34.9 mph` or `floor` when right below a boundary so a user never sees "`35 mph` → Moderate"!).

### 1.3 Sustained Wind vs. Wind Gusts Handling

In [Open-Meteo's API](https://open-meteo.com/en/docs):
- **`wind_speed_10m`** is the **instantaneous** horizontal wind speed at 10 m above ground at timestamp `t`.
- **`wind_gusts_10m`** is the **maximum wind gust over the preceding hour** `(t - 1h, t]` at 10 m above ground.

| Strategy | Pros | Cons | Verdict |
| :--- | :--- | :--- | :--- |
| **A. Classify on `wind_speed_10m` (sustained), display `wind_gusts_10m` as advisory** | Matches PDF wording (PDF says "Wind", not "Gusts"); matches sustained hourly forecast semantics; avoids false-positive `No Travel` closures across entire corridors | May under-flag brief convective gust spikes | **✅ Recommended Default** |
| **B. Classify on `wind_gusts_10m`** | Conservative for rollover | Over-triggers `No Travel` (`≥55 mph` gusts occur during routine afternoon wind advisories where sustained is `25–30 mph`), obscuring route differentiation | ❌ Too aggressive as silent default |
| **C. Blended / Effective (`max(sustained, 0.8 * gust)`)** | Balances both | Arbitrary `0.8` magic constant not in the assessment PDF; harder to defend in Loom walkthrough | ❌ Violates "clarity & exact spec fidelity" |

**Recommended Policy:** Classify deterministically using **`wind_speed_10m`** (sustained) so every reviewer checking a checkpoint number against the PDF table gets an exact 1:1 match. Always fetch and return `wind_gust_mph` alongside `wind_mph`, displaying a subtle advisory tag (e.g., *"Gusts to 52 mph"*) whenever `gust >= 45 mph` (or `gust >= 55 mph` for extreme rollover awareness) without mutating the spec's deterministic tier. Document an optional UI toggle (`Basis: Sustained | Gusts`) *only* as a post-MVP enhancement if desired—defaulting strictly to Sustained.

### 1.4 Weather API Unit Conversion & Precipitation Double-Counting Guard

Verified against [Open-Meteo Documentation](https://open-meteo.com/en/docs):

| Variable | Metric Default | With `wind_speed_unit=mph` & `precipitation_unit=inch` | Exact Conversion Factor (if metric returned) | Temporal Semantics |
| :--- | :--- | :--- | :--- | :--- |
| `wind_speed_10m` | `km/h` | **`mph`** | `1 km/h = 0.6213711922 mph` | **Instantaneous** at `t` |
| `wind_gusts_10m` | `km/h` | **`mph`** | `1 km/h = 0.6213711922 mph` | **Max of preceding hour** `(t-1h, t]` |
| `rain` | `mm` | **`inch`** | `1 mm = 0.0393700787 in` | **Sum of preceding hour** `(t-1h, t]` |
| `showers` | `mm` | **`inch`** | `1 mm = 0.0393700787 in` | **Sum of preceding hour** `(t-1h, t]` |
| `snowfall` | `cm` | **`inch`** | `1 cm = 0.3937007874 in` | **Sum of preceding hour** `(t-1h, t]` |
| `precipitation` | `mm` | `inch` | `1 mm = 0.0393700787 in` | **Sum: `rain + showers + SWE`** |
| `snow_depth` | `m` | `m` (cumulative ground pack!) | **DO NOT USE AS RATE** | Instantaneous ground thickness |

> [!WARNING]
> **Two classic weather-API bugs to prevent by construction:**
> 1. **Double-counting snow as rain:** Open-Meteo explicitly defines `precipitation = rain + showers + snowfall_water_equivalent` (where `SWE [mm] ≈ snowfall [cm] / 0.7`, i.e., roughly a **7:1 snow-to-liquid ratio** in standard models). Therefore:
>    $$\text{rain\_rate\_in\_hr} = \text{rain} + \text{showers}$$
>    *Never* map `precipitation` directly to `rain`. (Note: some models leave `showers = 0` when they combine convective and stratiform rain into `rain`, so `rain + showers` works identically across all models.)
> 2. **Confusing `snow_depth` with `snowfall`:** `snow_depth` is the total accumulated snowpack on the ground in **meters** (e.g., `0.30 m = 11.8 in` sitting on the roadside in February even on a sunny day!). Only **`snowfall`** measures new snow falling during the preceding hour.
>
> **Metric cross-check table** (useful when validating raw metric payloads):
> - Rain: `0.10 in = 2.54 mm`, `0.25 in = 6.35 mm`, `0.50 in = 12.70 mm`, `1.00 in = 25.40 mm`
> - Snow: `0.5 in = 1.27 cm`, `1.0 in = 2.54 cm`, `2.0 in = 5.08 cm`, `3.0 in = 7.62 cm`

### 1.5 Combined Checkpoint Risk & Dominant Factor Attribution

Each checkpoint evaluates four independent severities on the integer scale `{0, 1, 2, 3, 4}`:

$$s_{\text{wind\_base}} = f_{\text{wind}}(w), \qquad s_{\text{rain}} = f_{\text{rain}}(r), \qquad s_{\text{snow}} = f_{\text{snow}}(n)$$

$$s_{\text{wind\_load}} = f_{\text{load}}(w, m)$$

where $f_{\text{load}}(w, m)$ applies the PDF load rules (Section 2.1):

$$f_{\text{load}}(w, m) = \begin{cases} 4 & \text{if } w \ge 55 \\ 4 & \text{if } 45 \le w < 55 \text{ and } m > 30{,}000 \\ 3 & \text{if } 35 \le w < 45 \text{ and } m > 40{,}000 \\ s_{\text{wind\_base}} & \text{otherwise} \end{cases}$$

**Final combined checkpoint severity (max-severity rule):**

$$s_{\text{final}} = \max\!\big(s_{\text{wind\_base}},\ s_{\text{wind\_load}},\ s_{\text{rain}},\ s_{\text{snow}}\big)$$

**`dominant_factor` and `escalated_by_load` semantics:**
- Define `escalated_by_load = (s_wind_load > s_wind_base) and (s_wind_load == s_final)`.
- Compute `contributing_factors` = all factors whose severity equals `s_final` (using `"wind+load"` instead of `"wind"` when `escalated_by_load` is true, and `"none"` when `s_final == 0`).
- If `s_final == 0`, `dominant_factor = "none"`.
- Otherwise, if multiple factors tie at `s_final`, break ties deterministically by physical acute danger for trucks: **`"wind+load"` > `"wind"` > `"snow"` > `"rain"`**. Always return the full `contributing_factors` list so the UI tooltip never hides a co-dominant hazard (e.g., blizzard = High wind + High snow).

**Human-readable explanation generator (stored per checkpoint):**

| Case | Template Example |
| :--- | :--- |
| `Low (0)` | `"Clear/light conditions (12.4 mph wind, 0.00 in/hr rain, 0.00 in/hr snow)."` |
| `wind` | `"Wind 48.2 mph triggers Severe (45–54 mph threshold)."` |
| `wind+load` | `"Wind 39.6 mph + 45,000 lb load (>40,000 lb) escalates High → Severe."` |
| `wind+load` (No Travel) | `"Wind 47.0 mph + 35,000 lb load (>30,000 lb) escalates Severe → No Travel."` |
| `wind` (≥55) | `"Wind 58.3 mph triggers No Travel for any load (≥55 mph)."` |
| `rain` | `"Rain 0.62 in/hr triggers Severe (0.50–1.00 in/hr threshold)."` |
| `snow` | `"Snow 1.4 in/hr triggers High (1.0–2.0 in/hr threshold)."` |
| Tie (`wind`, `snow`) | `"Severe: Wind 46.1 mph and Snow 2.3 in/hr both reach Severe."` |

> **Subtle edge case:** At `w = 56 mph` and `m = 45,000 lb`, `s_wind_base = 4` already! So `escalated_by_load` is **`false`** and `dominant_factor = "wind"` (load did not cause the escalation). That precision builds trust in the checkpoint popup.

---

## 2. Load Rules & Trucking Physics Grounding

### 2.1 Exact Load Rule Boundary Matrix

All weight comparisons use **strict greater-than (`>`)** matching the PDF verbatim:

| Wind Speed `w` (mph) | Weight `m` (lb) | Base Wind Tier | Load-Adjusted Tier | `dominant_factor` | Notes |
| :---: | :---: | :---: | :---: | :---: | :--- |
| `34.99` | `80,000` | Moderate (1) | Moderate (1) | `wind` | Below 35 mph |
| `35.00` | `40,000` | High (2) | High (2) | `wind` | **`= 40,000` does NOT trigger `>40,000`!** |
| `35.00` | `40,001` | High (2) | **Severe (3)** | **`wind+load`** | First lb triggering rule 3 |
| `44.99` | `40,001` | High (2) | **Severe (3)** | **`wind+load`** | Upper bound of `[35, 45)` |
| `45.00` | `30,000` | Severe (3) | Severe (3) | `wind` | **`= 30,000` does NOT trigger `>30,000`!** |
| `45.00` | `30,001` | Severe (3) | **No Travel (4)** | **`wind+load`** | First lb triggering rule 2 |
| `54.99` | `30,001` | Severe (3) | **No Travel (4)** | **`wind+load`** | Upper bound of `[45, 55)` |
| `55.00` | `0` | No Travel (4) | **No Travel (4)** | `wind` | Applies to *any* load |
| `55.00` | `80,000` | No Travel (4) | **No Travel (4)** | `wind` | Base already No Travel |

**Input validation bounds:**
- Reject negative numbers and non-numeric strings (`400 Bad Request` + inline UI error).
- Allow `0` to `120,000 lb` (covering empty/light payloads up to permitted oversize loads), with a soft informational badge *"Exceeds standard 80,000 lb federal interstate GVW limit"* above `80,000 lb` (still classified accurately with the PDF rules).

### 2.2 Real-World Trucking Physics & Federal/State Research

The assessment rules are grounded in the broader real-world regulatory ecosystem, **with one crucial physics inversion worth noting transparently**:

- **FMCSA Hazardous Weather Rule ([49 CFR § 392.14](https://www.ecfr.gov/current/title-49/subtitle-B/chapter-III/subchapter-B/part-392/subpart-B/section-392.14)):** Mandates *extreme caution* (reduced speed) in hazardous weather including high wind, rain, or snow, and states that if conditions become sufficiently dangerous, **operation must be discontinued** until the vehicle can be safely driven. No single national mph number is codified federally.
- **NWS Operational Wind Criteria ([weather.gov](https://www.weather.gov/)):**
  - *Wind Advisory:* Typically sustained `31–39 mph` or gusts `46–57 mph` — explicitly warns high-profile vehicles.
  - *High Wind Warning:* Typically sustained `≥40 mph` or gusts `≥58 mph` — warns light/high-profile vehicles are at severe risk of being blown over.
  - *Blizzard Warning:* Falling/blowing snow + sustained wind/gusts **`≥35 mph`** + visibility `<1/4 mile` for `≥3 hours`.
  - *Rainfall intensity (NOAA/NWS):* Light `<0.10 in/hr`, Moderate `0.10–0.30 in/hr`, Heavy `>0.30 in/hr` (notice the PDF splits Heavy more finely at `0.25 / 0.50 / 1.00 in/hr` for highway hydroplaning & wiper visibility).
  - *Snowfall rate (NWS):* Heavy snow typically `≥1–2 in/hr`, frequently cutting visibility below `1/4 mile`.
- **WYDOT & University of Wyoming Rollover Closures ([wyoroad.info](https://www.wyoroad.info/)):** On I-80 in southern Wyoming, WYDOT enforces **weight-based closures for light/high-profile vehicles** (e.g., *"Closed to all high-profile vehicles under 35,000 / 40,000 lb GVW"*). Penalties for ignoring a closure start around `$1,000` for a first offense.
- **The Physics Nuance (Empty vs. Heavy Trailers):** A standard 53-foot dry van presents ~400+ sq ft of lateral sail area.
  - **Empty / lightly loaded rigs** have less ballast on the upwind tires and can experience crosswind **blowover/rollover at ~45–50 mph gusts** (lower speed than heavy rigs!).
  - **Heavy loaded rigs** (low center of gravity) resist pure crosswind blowover up to ~60–75+ mph, *though* they suffer longer stopping distances, higher jackknife/brake-fade risk on grades, and worse stability if freight sits high (e.g., hanging loads or partial-slosh liquid tankers).

> [!NOTE]
> **How our app handles this cleanly (without violating the PDF):**
> - **Classification:** Strictly follows the **assessment PDF load rules** (`>30k`, `>40k`). Never alter or invert a checkpoint's computed risk tier!
> - **Quiet Informational Advisory (optional 1-line note when `weight <= 25,000 lb` and `wind >= 45 mph`):** *"Note: Real-world DOT advisories (e.g., WYDOT I-80) also warn light/empty high-profile trailers of blowover risk at 45–54 mph winds. Classification above follows the specified rule table."*
> - That single sentence in the UI/Loom walkthrough demonstrates domain rigor *without* confusing reviewers or breaking deterministic test grading.

### 2.3 Weight Input Semantics: Cargo Payload vs. Gross Vehicle Weight (GVW)

Under federal interstate limits (**FHWA / 23 U.S.C. § 127**):
- **Max Legal GVW:** **`80,000 lb`** (20,000 lb single axle, 34,000 lb tandem axle, subject to the Federal Bridge Formula).
- **Typical Empty Tractor + Trailer (Tare Weight):** **`27,000–35,000 lb`** (sleeper cab `15–25k lb` + 53' dry van `10–15k lb` + fuel `~1,000–2,000 lb` at ~7 lb/gal).
- **Typical Max Legal Cargo Payload:** **`~45,000–53,000 lb`** (`80,000 − tare`).

**Ambiguity in the PDF:** The PDF says *"Load weight"* and tests thresholds **`>30,000 lb`** and **`>40,000 lb`**, which conveniently sit right in the middle of **typical cargo payload (`0–48k lb`)** AND **light-to-mid GVW (`30–80k lb`)**!

**Recommended UI Design:**
- Label: **`Load Weight (lb)`** with concise subtitle/tooltip: *"Applied directly to risk rules: `>30,000 lb` at 45–54 mph → No Travel; `>40,000 lb` at 35–44 mph → Severe. (Note: Federal max interstate GVW is 80,000 lb; typical max dry-van cargo is ~45,000 lb.)"*
- **Default value:** `35,000 lb` (immediately sits between `>30k` and `≤40k` so toggling to `45,000` vividly flips 35–44 mph segments from High → Severe!).
- **Preset chips:**
  - `Empty / Light · 15,000 lb` *(never triggers load escalation rules)*
  - `Standard · 35,000 lb` *(triggers 45–54 mph → No Travel)*
  - `Heavy · 45,000 lb` *(triggers both 35–44 → Severe AND 45–54 → No Travel)*
  - `Max Legal GVW · 80,000 lb` *(explicitly labeled GVW)*

---

## 3. Checkpoint Sampling (10 / 25 / 50 miles) & Exact ETA Calculation

### 3.1 Geodesic Polyline Resampling Algorithm

Let a route's geometry be an ordered sequence of coordinates $P = [p_0, p_1, \dots, p_{M-1}]$ where $p_j = (\phi_j, \lambda_j)$ in radians (decoded from GeoJSON `[lng, lat]` or polyline5/polyline6 — **watch lat/lng axis order!**).

**1. Edge geodesic length (Haversine, mean Earth radius $R = 3958.7613\text{ mi}$):**

$$\Delta\phi = \phi_{j+1}-\phi_j, \quad \Delta\lambda = \lambda_{j+1}-\lambda_j$$
$$a = \sin^2\!\frac{\Delta\phi}{2} + \cos\phi_j\cos\phi_{j+1}\sin^2\!\frac{\Delta\lambda}{2}, \quad \Delta s_j = 2R\arcsin\!\left(\min(1, \sqrt{a})\right)$$

*(Haversine agrees with WGS-84 geodesic distance to within ~0.3% across the contiguous US — negligible error for 10–50 mi highway sampling.)*

**2. Cumulative distance array:** $D_0 = 0$, $D_{j+1} = D_j + \Delta s_j$, total Haversine length $L_{\text{hav}} = D_{M-1}$.

**3. Scale normalization to routing API distance:**
Let $L_{\text{api}}$ be the routing API's reported total distance in miles. Define:

$$\alpha = \frac{L_{\text{api}}}{L_{\text{hav}}}$$

Typically $\alpha \in [0.997, 1.003]$. Multiplying displayed cumulative distances and segment weights by $\alpha$ guarantees that **`sum(severity_miles) == route.total_miles`** to the last tenth of a mile! (Guard: if $L_{\text{hav}} = 0$, return single checkpoint at `p_0`.)

**4. Target sampling distances for step $h \in \{10, 25, 50\}$ miles:**
- Generate $d_k = k \cdot h$ for $k = 0, 1, 2, \dots$ while $d_k < L_{\text{api}} - \epsilon_{\text{dup}}$, where **$\epsilon_{\text{dup}} = 0.05\text{ mi}$** (~264 ft).
- Always append final destination checkpoint $d_n = L_{\text{api}}$ (guarantees destination weather & ETA are always included, and avoids a near-zero duplicate checkpoint if `L_api = 100.02 mi`!).
- Short route guard: if `L_api <= 0.05 mi`, emit origin and destination (or 1 checkpoint with `segment_miles = L_api`).

**5. Coordinate interpolation inside edge $[p_j, p_{j+1}]$ for fraction $u = \frac{d^* - D_j}{\Delta s_j} \in [0, 1]$:**
Use **spherical linear interpolation (SLERP)** when $\Delta s_j > 0.01\text{ mi}$ (exact along great circle, negligible extra CPU cost) and linear lerp otherwise:

$$\delta = \frac{\Delta s_j}{R}, \quad A = \frac{\sin((1-u)\delta)}{\sin\delta}, \quad B = \frac{\sin(u\delta)}{\sin\delta}$$
$$\mathbf{v}(u) = A\,\mathbf{u}_j + B\,\mathbf{u}_{j+1}, \quad \text{where } \mathbf{u} = (\cos\phi\cos\lambda,\ \cos\phi\sin\lambda,\ \sin\phi)$$
$$\phi(u) = \operatorname{atan2}(v_z, \sqrt{v_x^2 + v_y^2}), \quad \lambda(u) = \operatorname{atan2}(v_y, v_x)$$

*Performance:* Linear scan pointer `j` walks `[0..M-1]` once ⇒ **$O(M + n)$** (<1 ms for a 10,000-vertex cross-country route!).

### 3.2 Segment Distance Weights (`segment_miles`): Proof of Voronoi / Midpoint Superiority

Suppose a route of length $L = 105\text{ mi}$ is sampled at $h = 50\text{ mi}$, giving 4 checkpoints at:
$$d = [0,\ 50,\ 100,\ 105]$$

Compare the three ways to assign distance weight $w_i$ to each checkpoint $i$:

| Method | Formula | Weights for `[0, 50, 100, 105]` | Sum | Bias & Failure Mode |
| :--- | :--- | :---: | :---: | :--- |
| **Unweighted count** | $w_i = L / 4$ | `[26.25, 26.25, 26.25, 26.25]` | `105` | **Severe bias!** Destination at `105` gets 25% weight despite representing ~2.5 mi of road. |
| **Forward interval** | $w_i = d_{i+1} - d_i$, $w_n = 0$ | `[50, 50, 5, 0]` | `105` | **$O(h)$ phase shift:** Weather at mile `0` speaks for miles `0–50`; destination weather gets **0 weight** even if destination is in a blizzard! |
| **✅ Midpoint / Voronoi Partition** | $w_0 = \frac{d_1 - d_0}{2}$, $w_i = \frac{d_{i+1} - d_{i-1}}{2}$, $w_n = \frac{d_n - d_{n-1}}{2}$ | **`[25, 50, 27.5, 2.5]`** | **`105`** | **Unbiased ($O(h^2)$):** Every road point $x \in [0, L]$ is assigned to its **nearest** sampled checkpoint! |

**Exact Conservation Proof (Telescoping Sum):**

$$\sum_{i=0}^{n} w_i = \frac{d_1 - d_0}{2} + \sum_{i=1}^{n-1} \frac{d_{i+1} - d_{i-1}}{2} + \frac{d_n - d_{n-1}}{2}$$

Expanding the middle sum:
$$\sum_{i=1}^{n-1} d_{i+1} - \sum_{i=1}^{n-1} d_{i-1} = (d_2 + \dots + d_n) - (d_0 + \dots + d_{n-2}) = (d_{n-1} + d_n) - (d_0 + d_1)$$

Adding the two endpoint terms $(d_1 - d_0)$ and $(d_n - d_{n-1})$:
$$\sum_{i=0}^{n} w_i = \frac{(d_1 - d_0) + (d_{n-1} + d_n - d_0 - d_1) + (d_n - d_{n-1})}{2} = \frac{2(d_n - d_0)}{2} = d_n - d_0 = L \quad \blacksquare$$

*Consequence:* Because every checkpoint has a unique severity $s_i \in \{0,1,2,3,4\}$, the bucketed route totals satisfy:
$$\text{low\_mi} + \text{moderate\_mi} + \text{high\_mi} + \text{severe\_mi} + \text{no\_travel\_mi} \equiv L_{\text{api}}$$
*Note on UI wording:* In the checkpoint popup, display `"Covers ~27.5 mi (mi 75–102.5)"` so users immediately understand Voronoi coverage bands.

### 3.3 Exact ETA Interpolation Using Per-Step / Annotation Durations

Constant average speed (`t(d) = T * d / L`) introduces **15–45 minute ETA errors** on real trips that mix urban beltways (25–40 mph), mountain passes (45 mph), and flat interstates (65–70 mph).

**Primary Algorithm (Piecewise Linear on Routing API Step/Annotation Durations):**
1. From the routing API response (e.g., OSRM `annotations=duration,distance`, Mapbox `legs[].annotation.duration` / `distance`, ORS `segments[].steps[]`, Valhalla `legs[].maneuvers[]`), build cumulative pairs $\{(C_j, \tau_j)\}_{j=0}^{K}$ where $C_j$ is cumulative **scaled** miles and $\tau_j$ is cumulative travel seconds.
2. Normalize $\tau_j$ to match the routing API's authoritative total duration $T_{\text{api}}$: $\tau_j \leftarrow \tau_j \cdot \frac{T_{\text{api}}}{\tau_K}$ (handles turn penalties / minor rounding).
3. For each checkpoint at distance $d_i$, locate edge $C_j \le d_i \le C_{j+1}$ and interpolate:
   $$t_i = \tau_j + \frac{d_i - C_j}{C_{j+1} - C_j}(\tau_{j+1} - \tau_j)$$
   (Guard: if $C_{j+1} - C_j = 0$, return $\tau_j$.)
4. **Fallback:** If the routing API omits per-edge durations or lengths mismatch, fall back cleanly to proportional cumulative duration:
   $$t_i = T_{\text{api}} \cdot \frac{d_i}{L_{\text{api}}}$$
   and flag `eta_method: "proportional_fallback"` in the API payload for observability.

**Note on HOS Rest Stops:** Commercial drivers are legally capped at 11 hrs driving per 14-hr window (49 CFR § 395.3). For clarity and deterministic route comparison aligned to the assessment PDF, **ETA uses pure driving duration from the routing API**. If a trip exceeds 11 hrs, display a subtle non-intrusive advisory badge (*"~14.2 hr drive — exceeds single-driver 11h HOS limit"*) rather than silently altering ETAs by arbitrary rest-stop placements.

### 3.4 Timezone Handling & DST Safety

1. **Internal invariant:** **100% UTC everywhere** in the risk engine, cache keys, DB rows, and API JSON (`eta_utc`: `"2026-12-30T21:45:00Z"`).
2. **Input parsing:** Treat the user's `departure_local` input as wall-clock time in the **origin's IANA timezone** (derived via `timezonefinder` on origin lat/lng, or browser TZ fallback when lookup unavailable), converted to UTC with Python's stdlib `zoneinfo.ZoneInfo`!
   - *DST ambiguous fall-back hour (e.g., 1:30 AM Nov):* default `fold=0` (first occurrence, daylight time) and echo resolved offset back to user.
   - *DST nonexistent spring-forward hour (e.g., 2:30 AM Mar):* normalize forward to `3:00 AM` and return an informational notice.
3. **Advancing time:** Compute `eta_utc = departure_utc + timedelta(seconds=t_i)`. Elapsed UTC seconds **never jump backwards or skip an hour** across DST transitions or state timezone lines!
4. **Display:** Return both `eta_utc` and `eta_local` (converted to **checkpoint's local IANA timezone**, falling back to origin TZ if not resolved) plus `tz_abbr` (e.g., `MST`, `CST`, `EST`) and `day_offset` (`+1d` when local date advances past departure date). Example UI readout: `2:15 PM MST` (or `2:15 PM CST · +1d` with UTC in tooltip).

---

## 4. Weather Temporal Lookup & 0–48h Forecast Slider Semantics

### 4.1 Lookup Method at `checkpoint.eta`: Instantaneous vs. Preceding-Hour Sums

Because weather variables have **different valid-time definitions** in Open-Meteo (Section 1.4), treating them identically creates subtle errors!

| Variable Type | Nearest-Hour Lookup | Linear Interpolation | Recommended Method |
| :--- | :--- | :--- | :--- |
| **`wind_speed_10m`** (instantaneous at `t`) | Step jumps of up to 10–15 mph when crossing `:30` | Smooth $C^0$ continuous curve; exact at integer hours | **✅ Linear Interpolation** between `h0 = floor(t)` and `h1 = h0 + 1`: `w(t) = (1-f)*w[h0] + f*w[h1]` |
| **`wind_gusts_10m`** (preceding-hour max) | Preserves peak gust of the hour `[h-1, h]` | Smooths down a real `55 mph` peak gust to `38 mph` | **✅ Ceiling-Hour Bucket** (`h_bucket = ceil(t)` if `t > floor(t)` else `floor(t)`), since `t` lies inside `(h_bucket - 1, h_bucket]`! |
| **`rain`, `showers`, `snowfall`** (preceding-hour sums) | Nearest-hour shifts storm arrival by ±30 min; misses convective cells | Dilutes a real `1.2 in/hr` squall at `[13:00, 14:00]` to `0.6 in/hr` at `13:00`! | **✅ Ceiling-Hour Bucket** (`h_bucket` covering `[h-1, h]`) — preserves true storm intensity rate `in/hr`! |

**Verification Example (Convective Squall in `13:00–14:00`):**
- Open-Meteo reports: `snowfall[13:00] = 0.0`, `snowfall[14:00] = 2.4 in/hr`, `snowfall[15:00] = 0.0`.
- Truck arrives at **`13:15 UTC`**.
  - Naive linear interpolation: `0.75 * 0.0 + 0.25 * 2.4 = 0.6 in/hr` (**Moderate** ❌ — truck is *literally* inside a 2.4 in/hr Severe squall!).
  - Nearest-hour lookup: picks `13:00` → **`0.0 in/hr`** (**Low** ❌ — misses the storm completely!).
  - **Ceiling-hour bucket (`14:00`, which covers `(13:00, 14:00]`):** **`2.4 in/hr`** (**Severe** ✅ — exact hourly rate occurring at 13:15!).
- At exact top of hour `13:00:00`, `h_bucket = 13:00` (covering `(12:00, 13:00]`), ensuring zero ambiguity at integer hours. Always clamp `h_bucket` to `[0, len(hourly)-1]`.

### 4.2 Trips Exceeding 48 Hours (and API Horizon Limits)

| Scenario | Weather Data Available? | Engine Behavior | UI Badge |
| :--- | :--- | :--- | :--- |
| **`checkpoint.eta <= now + 48h`** | Yes (full high-res HRRR/best_match hourly) | Normal risk calculation; covered by 0–48h heatmap slider | None (normal) |
| **`now + 48h < checkpoint.eta <= API horizon`** (e.g., Open-Meteo `forecast_days=7` or `16`, up to 168–384h) | Yes (GFS/ECMWF global hourly) | **Use real forecast hourly value** — do *not* clamp to hour 48 when real future data exists! | Subtle `Extended Forecast (>48h)` amber dot on checkpoint & tooltip |
| **`checkpoint.eta > max_api_timestamp`** (or departure set beyond API range) | No | Clamp to last available hour, set **`is_forecast_clamped = true`**, **`weather_confidence = "unavailable"`** | Prominent banner: *"Trip extends beyond forecast horizon — final segments use last available forecast."* |
| **`departure_time` in the past** | Historical/archive only | Enforce UI validation `min = floor(now, 15m)` (allow up to 1h grace for testing/clock skew via `past_hours=1`) | Inline hint if user selects past date |

*Recommended API request:* `forecast_days=7` (168 hourly slots; trivial JSON overhead when batched) so even a **4-day coast-to-coast route** or a **departure set 2 days from now** gets genuine ETA weather instead of clamped data!

### 4.3 Semantic Separation: ETA Risk vs. 0–48h Corridor Heatmap Slider

This is the single most important UX/correctness distinction in the app — conflating these two modes confuses both drivers and reviewers:

| Layer | Timestamp Evaluated | Changes When User Drags 0–48h Slider? | Purpose |
| :--- | :--- | :---: | :--- |
| **Route Polylines, Checkpoints, Summary Stats, Recommendation** | **ETA-locked:** `checkpoint.eta = departure + travel_time(d)` | **NO** (locked to actual trip!) | Shows what weather the driver will *actually encounter* along the journey |
| **Corridor Weather Heatmap Overlay** | **Slider-locked:** `slider_time = reference_time + T hours` (`T ∈ [0, 48]`) | **YES** (smooth 60 fps scrubbing) | Shows how storms move across the entire corridor over the next 48 hours |
| **Live Truck Position Marker on Recommended Route** | **Inverse-ETA lookup:** $d(T)$ where `eta(d) == slider_time` | **YES** (glides along route!) | Instantly answers: *"Where will my truck be at T+12h, and is the storm there then?"* |

**`reference_time` choice:**
- Anchor **`T = 0`** to **`departure_time` rounded down to the hour** (labeled clearly, e.g., `T+0h · Departure · Wed 8:00 AM MT`).
  - *Why better than anchoring to `now`?* When a user sets departure for tomorrow at 6:00 AM, anchoring `T=0` to `departure_time` guarantees the truck position marker starts right at the **Origin** at `T=0` and moves forward through the trip — while remaining bounded within `[departure, departure + 48h]`. (If `departure + 48h` exceeds the API horizon, cap `slider_max_hour` cleanly and display why.)
- **Truck marker states while scrubbing `T`:**
  - `slider_time < departure`: parked at Origin (`"Not departed"`)
  - `departure <= slider_time < arrival`: interpolated along recommended route polyline via binary search on `(cum_t, lat, lng)` (`"Mile 240 · ETA match"`)
  - `slider_time >= arrival`: parked at Destination (`"Arrived at T+8.2h"`)

---

## 5. Route Recommendation Ranking Algorithm & Tie-Breaking

### 5.1 Numeric Risk Scale & Distance-Weighted Average Proof

Numeric severity mapping:

$$0 = \text{Low}, \quad 1 = \text{Moderate}, \quad 2 = \text{High}, \quad 3 = \text{Severe}, \quad 4 = \text{No Travel}$$

**Distance-weighted average risk formula:**

$$\bar{R}(r) = \frac{\sum_{i=0}^{n} w_i \cdot s_i}{\sum_{i=0}^{n} w_i} = \frac{\sum_{i=0}^{n} w_i \cdot s_i}{L_{\text{api}}}$$

**Why unweighted average fails (worked counterexample):**
- Route length $L = 101\text{ mi}$, step $h = 50\text{ mi}$ ⇒ checkpoints at $d = [0, 50, 100, 101]$.
- Suppose mile `0` and `50` are **Low (`0`)**, while a tiny storm cell sits over the destination (miles `100–101` are **Severe (`3`)**).
  - **Unweighted average:** $(0 + 0 + 3 + 3) / 4 = \mathbf{1.50}$ (*reads like High-ish trip!* — 1 mile of road gets **50%** of the vote!).
  - **Voronoi distance-weighted:** $w = [25, 50, 25.5, 0.5]$ ⇒ $(25\cdot0 + 50\cdot0 + 25.5\cdot3 + 0.5\cdot3) / 101 = 78 / 101 = \mathbf{0.77}$ (accurately reflects ~26% affected mileage!).

*(And even more starkly, for a `102 mi` route where only the very destination `102` hits Severe: unweighted gives `0.75`, Voronoi gives `1.0 * 3 / 102 = 0.03`!)*

### 5.2 Formal Lexicographic Ranking Key (Preventing the `No Travel` Inversion!)

> [!CAUTION]
> **Proof by counterexample why the naive PDF 4-tuple `(severe_miles, high_miles, avg_risk, duration)` is broken:**
> - **Route A (DEADLY):** 100 mi total → **20 mi `No Travel`**, `0 mi Severe`, `0 mi High`, 80 mi Low.  
>   - `avg_risk = (20×4 + 80×0)/100 = 0.80`, `severe_miles = 0.0`, `duration = 90 min`.
> - **Route B (SAFE):** 100 mi total → **`0 mi No Travel`**, **1 mi `Severe`**, `0 mi High`, 99 mi Low.  
>   - `avg_risk = (1×3 + 99×0)/100 = 0.03`, `severe_miles = 1.0`, `duration = 95 min`.
>
> Under the naive 4-tuple: `(0.0, 0.0, 0.80, 90) < (1.0, 0.0, 0.03, 95)` — **it ranks Route A (with 20 miles of closed/rollover highway!) ahead of Route B!** Because the hazardous miles were *promoted* out of `severe_miles` into `no_travel_miles`, the count of Severe miles fell to zero.

**Correct Lexicographic Tuple (Lowest Wins):**

$$\text{rank\_key}(r) = \Big(\,\underbrace{\text{round}(M_{\text{no\_travel}}, 1)}_{\text{1. Safety Gate}},\ \underbrace{\text{round}(M_{\text{severe}}, 1)}_{\text{2. PDF Rule 1}},\ \underbrace{\text{round}(M_{\text{high}}, 1)}_{\text{3. PDF Rule 2}},\ \underbrace{\text{round}(\bar{R}, 3)}_{\text{4. PDF Rule 3}},\ \underbrace{\text{round}(T_{\text{min}}, 1)}_{\text{5. PDF Rule 4}},\ \underbrace{\text{round}(L_{\text{api}}, 1)}_{\text{6. Final Tie}},\ r.\text{id}\,\Big)$$

**Why rounding inside `rank_key` matters:** Without rounding, two genuinely tied routes (`0.0000000000` vs `0.0000000001` due to Haversine float drift) would stop at tier 2 instead of cleanly falling through to tier 3 or 4. Rounding to `0.1 mi`, `0.001 risk`, `0.1 min` matches human-meaningful display precision.

**Special Case — Duplicate / Identical Routes:** If routing API returns near-identical polylines (e.g., >95% shared geometry & `<1 min` diff), still score them deterministically; tie breaks cleanly to `route_index / id` (document fallback routing strategy in `02-apis-and-deployment.md`).

### 5.3 All-3-Routes `No Travel` Case & Lightweight "Earliest Safe Departure" Bonus

When **every** returned route has `no_travel_miles > 0`:
1. **Never display a green "Recommended" badge!** Label the top-ranked route **`Best Available — Unsafe (No Travel)`** in red/crimson styling with an explicit **Hold / Delay Departure** warning referencing `49 CFR § 392.14`.
2. Still sort all 3 routes by `rank_key` so dispatchers see which route has the smallest exposure.
3. **Zero-extra-API-call bonus (`earliest_safe_departure`):**
   - Because we already fetched hourly weather for every checkpoint across `0–48h` (or 7 days), evaluate departure shifts $\Delta \in \{1, 2, \dots, 48\}$ hours in-memory:
     ```python
     for shift_hr in range(1, 49):
         for route in routes:
             if compute_no_travel_miles(route, departure_utc + timedelta(hours=shift_hr), weight_lb) == 0:
                 return SafeWindow(shift_hours=shift_hr, departure_utc=..., route_id=route.id)
     return None  # No safe window found in next 48h
     ```
   - **Time complexity:** At most `48 × 3 × 100 ≈ 14,400` arithmetic lookups → **<5 ms** in pure Python! **0 extra HTTP calls!**
   - **UI banner (only rendered when all 3 routes are No Travel):** *"All routes currently contain No Travel segments. Delaying departure by **+6 hours (Thu 2:00 PM MT)** clears Route B of No Travel conditions."* Plus a single optional **`Apply +6h`** button. Lightweight, genuinely helpful, zero bloat.

### 5.4 Transparent Explanation Copy Generator

The recommendation card MUST explain **why** the winner beat the runner-up (and the fastest route, if different), referencing the **exact deciding tier** from `rank_key`:

| Deciding Criterion | Generated Explanation Copy Template |
| :--- | :--- |
| **`no_travel_miles`** | `"{W} recommended: 0 No Travel mi vs {R_nt:.1f} No Travel mi on {R} ({Δt_copy})."` |
| **`all_unsafe`** | `"⚠ No safe route now: {W} has fewest No Travel mi ({W_nt:.1f} vs {R_nt:.1f} on {R}). Consider delaying departure."` |
| **`severe_miles`** | `"{W} chosen: {W_sev:.1f} Severe mi vs {R_sev:.1f} Severe mi on {R}, despite {Δt_copy}."` *(or `and {Δt_copy}` if faster!)* |
| **`high_miles`** | `"{W} chosen: tied on Severe mi ({W_sev:.1f}), fewer High mi ({W_hi:.1f} vs {R_hi:.1f} on {R})."` |
| **`weighted_avg_risk`** | `"{W} chosen: lower average risk ({W_avg:.2f} vs {R_avg:.2f} on {R}); tied on Severe/High miles."` |
| **`duration_min`** | `"{W} chosen: fastest option ({W_dur} vs {R_dur} on {R}) with equivalent weather risk."` |
| **`distance_miles`** | `"{W} chosen: shortest distance ({W_mi:.0f} mi) with equivalent risk and travel time."` |

*Real example:* `"Route B (I-70) chosen: 0.0 Severe mi vs 42.5 Severe mi on Route A (I-80), despite +22 min longer drive."`

---

## 6. Golden Test Suite & Showcase Demo Corridors

### 6.1 Concrete Unit Test Matrix (Backend `pytest`)

| ID | Category | Input / Scenario | Expected Output |
| :--- | :--- | :--- | :--- |
| `T01` | Wind boundary | `wind = [0, 24.99, 25.0, 34.4, 34.9, 34.99, 35.0, 44.5, 44.99, 45.0, 54.99, 55.0, 72.0]`, `weight=0` | `[0, 0, 1, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4]` |
| `T02` | Rain boundary | `rain = [0, 0.0999, 0.10, 0.2499, 0.25, 0.4999, 0.50, 1.00, 1.0001]` | `[0, 0, 1, 1, 2, 2, 3, 3, 4]` (`1.00` is **Severe**!) |
| `T03` | Snow boundary | `snow = [0, 0.4999, 0.5, 0.9999, 1.0, 1.9999, 2.0, 3.0, 3.0001]` | `[0, 0, 1, 1, 2, 2, 3, 3, 4]` (`3.0` is **Severe**!) |
| `T04` | Float epsilon trap | `rain = 0.1 + 0.15` (IEEE-754 checked via `Decimal(str(...))`) | `High (2)` (never flips to Moderate) |
| `T05` | Load rule `30k` edge | `wind = 45.0`, `weight = 30_000` vs `30_001` | `Severe (3), wind` vs **`No Travel (4), wind+load`** |
| `T06` | Load rule `40k` edge | `wind = 35.0`, `weight = 40_000` vs `40_001` | `High (2), wind` vs **`Severe (3), wind+load`** |
| `T07` | Load rule `≥55` | `wind = 55.0`, `weight = 0` vs `80_000` | Both `No Travel (4)`, `dominant_factor = "wind"` (`escalated_by_load = False`) |
| `T08` | Multi-hazard max | `wind=30 (1)`, `rain=0.6 (3)`, `snow=0.2 (0)`, `weight=45_000` | `Severe (3)`, `dominant_factor = "rain"` |
| `T09` | Multi-hazard tie | `wind=46 (3)`, `snow=2.2 (3)`, `weight=15_000` | `Severe (3)`, `dominant="wind"`, `contributing=["wind","snow"]` |
| `T10` | Precip double-count | Open-Meteo `precipitation=1.0`, `rain=0.0`, `showers=0.0`, `snowfall=0.7` | `rain_rate = 0.0` (Low), `snow_rate = 0.7` (Moderate) — NOT Severe rain! |
| `T11` | Convective showers | `rain=0.12`, `showers=0.20` | `rain_rate = 0.32` → `High (2)` |
| `T12` | Metric conversion | `snowfall_cm = 5.08`, `rain_mm = 6.35` | `snow = 2.00 in/hr (Severe)`, `rain = 0.25 in/hr (High)` |
| `T13` | Voronoi sum invariant | `L=105 mi`, steps `10, 25, 50` | `sum(w_i) == 105.0 ± 1e-9`; `w(50) == [25, 50, 27.5, 2.5]` |
| `T14` | Exact multiple dup guard | `L=100.02 mi`, step `50` | 3 checkpoints `[0, 50, 100.02]` (no duplicate at `100.00`!) |
| `T15` | Short route `<step` | `L=12.4 mi`, step `50` | 2 checkpoints `[0, 12.4]`, weights `[6.2, 6.2]` |
| `T16` | Unweighted vs weighted | `d=[0,50,100,101]`, `s=[0,0,3,3]` | Weighted avg = `0.772` (not `1.500`!) |
| `T17` | Piecewise ETA | 50 mi urban @ 25 mph (2h) + 50 mi hwy @ 65 mph (0.77h) | Checkpoint at `50 mi` has ETA `+120 min` (NOT `+83 min`!) |
| `T18` | ETA fallback | Missing step durations | Falls back cleanly to proportional `T_api * d / L_api`, sets `eta_method="proportional_fallback"` |
| `T19` | DST Spring Forward | `2026-03-08 01:30 America/Denver` + 3 hr drive | `eta_utc` advances exactly `+10800 s`; local reads `05:30 MDT` |
| `T20` | DST Fall Back + TZ cross | `2026-11-01 00:30 MDT` → `+4h` crossing into CST | `eta_utc` advances `+14400 s`; no negative/duplicate elapsed duration |
| `T21` | Precip bucket vs wind lerp | `13:15` between `13:00 (w=20, sn=0)` and `14:00 (w=40, sn=2.4)` | `wind = 25.0 mph` (lerp), `snow = 2.4 in/hr` (ceiling bucket!) |
| `T22` | >48h extended forecast | `eta = now + 60h` (within 168h API data) | Uses real `h=60` weather, `is_extended_forecast=True`, `is_forecast_clamped=False` |
| `T23` | Beyond API horizon | `eta = now + 200h` (API max 168h) | Clamps to `h=168`, sets `is_forecast_clamped=True` |
| `T24` | **`No Travel` inversion** | A: `20 NT, 0 Sev, 0 Hi, 90m` vs B: `0 NT, 1 Sev, 0 Hi, 95m` | **Picks B!** Explanation cites `0 No Travel mi vs 20.0 No Travel mi` |
| `T25` | PDF tier-2 tie (`High`) | A: `0 NT, 0 Sev, 25 Hi, 100m` vs B: `0 NT, 0 Sev, 0 Hi, 120m` | **Picks B!** Explanation cites `High mi` |
| `T26` | PDF tier-3 tie (`avg_risk`) | A: `0 NT, 0 Sev, 0 Hi, avg=0.40` vs B: `0 NT, 0 Sev, 0 Hi, avg=0.15` | **Picks B!** Explanation cites `average risk` |
| `T27` | PDF tier-4 tie (`duration`) | Identical risk metrics, A: `240m`, B: `215m` | **Picks B!** Explanation cites `fastest option` |
| `T28` | Float-noise tie fallthrough | A: `avg=0.1000001, dur=200m` vs B: `avg=0.1000002, dur=180m` | Rounded `0.100 == 0.100` ⇒ **Picks B** on duration! |
| `T29` | All-3 `No Travel` + delay | All 3 unsafe at `T=0`, Route B clears at `T=+6h` | `all_routes_unsafe=True`, badge `Best Available — Unsafe`, `earliest_safe_departure.shift_hours=6` |
| `T30` | Missing API weather | `wind_speed_10m[h] = None` | Flags `weather_missing=True`; never silently reports `Low (0)` |

### 6.2 Showcase Demo Corridors (for Dev Testing & 5–10 Min Loom Walkthrough)

| # | Corridor | Real-World Alternate Routes | Approx. Miles / Time | Why It Shines in a Demo |
| :-: | :--- | :--- | :--- | :--- |
| **1 (Hero)** | **Denver, CO → Salt Lake City, UT** | • **I-25 N → I-80 W** (via Cheyenne / Rawlins, WY)<br>• **I-70 W → US-6 W** (via Eisenhower Tunnel / Grand Junction / Price, UT)<br>• **US-40 W** (via Steamboat Springs / Vernal, UT) | ~520–536 mi<br>~7.5–8.5 hr | **Gold standard for Load Weight demo!** I-80 WY frequently hits `35–55+ mph` crosswinds (toggling `15k → 35k → 45k lb` live flips route recommendation!), while I-70 CO contrasts mountain snowfall rates. |
| **2 (Snow)** | **Chicago, IL → Buffalo, NY** | • **I-94 / I-90 E** (Indiana Toll Rd / Lake Erie shore)<br>• **I-80 E → I-79 N** (Southern bypass away from lake fetch)<br>• **I-80/I-76 → US-219 / I-71** | ~535–600 mi<br>~8.5–9.5 hr | **Dramatic heatmap animation!** Lake-effect snow squalls hug I-90 along Lake Erie (`1–3+ in/hr`!) while I-80 stays clearer just ~40–70 mi south. Clean `25 mi` vs `10 mi` checkpoint sampling comparison. |
| **3 (Midwest)** | **Atlanta, GA → Chicago, IL** | • **I-75 N → I-65 N** (via Louisville / Indianapolis)<br>• **I-24 W → I-57 N** (via Nashville / Paducah)<br>• **I-75 N → I-71 / I-65** (eastern Cincinnati swing) | ~720–830 mi<br>~12–14 hr | **Clean rain & urban-vs-interstate ETA showcase.** Shows meaningful ~60–110 mi route separation across convective Midwest fronts + triggers single-driver 11h HOS advisory! |
| **4 (Multi-TZ)** | **Atlanta, GA → Denver, CO** *(or quick backup: Dallas, TX → Denver, CO)* | • **I-24 W → I-64 W → I-70 W** (Nashville / St. Louis / Kansas City)<br>• **I-20 W → I-22 W → I-40/I-44** (Birmingham / Memphis / OKC)<br>• Southern US-60 / I-70 variants | ~1,410–1,560 mi<br>~21–25 hr | **Crosses ET → CT → MT timezones + multi-day progression!** Great for verifying UTC math, `(+1d)` ETA badges, and 0–48h heatmap truck marker scrubbing over a full day cycle. |

> **Loom Demo Pro-Tip:** During the 5–10 min walkthrough, start on **Denver → Salt Lake City** with `35,000 lb`, show the exact ETA checkpoint popup math, switch load weight `35k → 45k lb` to prove rule reactivity, toggle sampling `50 → 25 → 10 mi` to show Voronoi mile stability, and scrub the 0–48h heatmap slider to show the truck gliding *independent* of the ETA-locked summary cards.

---

## 7. Sources & References

1. **Assessment Specification:** [`docs/fs-assessment-spotter.pdf`](../fs-assessment-spotter.pdf) (pages 1–2, exact thresholds, load rules, ranking order, evaluation weights).
2. **Open-Meteo Forecast API Documentation** (`wind_speed_10m`, `wind_gusts_10m`, `rain`, `showers`, `snowfall`, `snow_depth`, `precipitation_unit=inch`, `wind_speed_unit=mph`, SWE ~7:1 ratio): [https://open-meteo.com/en/docs](https://open-meteo.com/en/docs)
3. **FMCSA Hazardous Conditions Regulation (`49 CFR § 392.14`):** [https://www.ecfr.gov/current/title-49/subtitle-B/chapter-III/subchapter-B/part-392/subpart-B/section-392.14](https://www.ecfr.gov/current/title-49/subtitle-B/chapter-III/subchapter-B/part-392/subpart-B/section-392.14)
4. **FHWA Commercial Vehicle Size & Weight Program (80,000 lb GVW, 20k single, 34k tandem, Federal Bridge Formula):** [https://ops.fhwa.dot.gov/freight/sw/index.htm](https://ops.fhwa.dot.gov/freight/sw/index.htm)
5. **WYDOT High-Wind / Weight-Based Closure System (I-80 & University of Wyoming research):** [https://www.wyoroad.info/](https://www.wyoroad.info/)
6. **National Weather Service (NWS) Wind Advisory / High Wind Warning / Blizzard / Snow Squall & Precipitation Intensity Criteria:** [https://www.weather.gov/](https://www.weather.gov/)
