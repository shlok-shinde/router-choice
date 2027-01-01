# 01 — Spotter.ai Vision, Product Ecosystem & Brand Strategy

> **Scope & Ownership:** Deep company, brand, UX, and positioning research for the **Full Stack Developer — Weather-Aware Truck Routing** assessment ([fs-assessment-spotter.pdf](../fs-assessment-spotter.pdf)).  
> **Research Date:** December 2026  
> **Citation Integrity Note:** Product/domain URLs (`spotter.ai/*`) were directly returned via search results. Third-party sources (press releases, directories, app stores) are cited by publication, date (when surfaced), and domain rather than unverified deep slugs. Colors from the assessment PDF were **directly sampled from the rendered PDF raster** (`1275×1650`), while live `spotter.ai` CSS font/hex tokens are explicitly marked as *not publicly indexed* wherever no authoritative style guide exists.

---

## Executive Summary

- **Spotter.ai** (Spotter Labs Inc., founded 2019, co-founded by CEO/President **Gabrielius Stonys** and **Peidi Wu**) builds the **"Freight Execution Infrastructure Layer for Trucking"** — an AI-native operating system uniting dispatch, fuel optimization, safety/compliance, freight market data, claims, and driver workflows for fleets of **1 to 1,000+ trucks** (500+ fleets, 700+ employees globally).
- **Exact brand identity extracted from the assessment PDF:** Deep oceanic teal wave chrome (`#043D4C` / logo badge `#043B4B`), a vibrant **signal coral** lead dot (`#F84960`), and **pale seafoam-ice** trailing radar/constellation dots (`#BCDDDE`) beside a clean lowercase geometric wordmark (`spotter`).
- **Strategic alignment for our app:** Spotter's hiring rubric explicitly values *React + Django REST Framework*, *complex scoring/optimization rules*, *query/caching performance*, and *"correctness and clarity over extra features"*. Our product should feel like a **native module inside Spotter TMS** (right alongside *FuelSeek* and *Lens*) — e.g., **Spotter RouteChoice** (or **Spotter WeatherSeek** — note the word *FuelSeek* is an existing Spotter trademark pattern!) — built with crisp operational telemetry, load-weight risk transparency, and zero fluff.

---

## 1. Mission, Vision, Product Suite & Business Model

### Company Snapshot
| Attribute | Finding | Source |
| :--- | :--- | :--- |
| **Legal Name / Brand** | Spotter Labs Inc. / **spotter.ai** (also cited as Spotter Inc.) | `pitchbook.com`, `apple.com` (App Store developer) |
| **Founded** | 2019 | `pitchbook.com` |
| **Leadership** | **Gabrielius Stonys** (Co-founder, CEO/President) & **Peidi Wu** (Co-founder) | `foodlogistics.com` (Feb 2026), `tracxn.com` |
| **Headquarters / Footprint** | Wilmington, DE; Chicago metro (IL) & NY presence; globally distributed remote engineering (US, Argentina, India, Colombia, Mexico, Pakistan, Philippines, Bangladesh, Tashkent hub) | `pitchbook.com`, `privco.com`, `spotter.ai` careers |
| **Backing / Stage** | Privately held; early-stage backing includes **Entrepreneurs Roundtable Accelerator (ERA)** ($2M+ early seed/venture reported; distinct from the YouTube creator-economy company also named "Spotter") | `tracxn.com`, `privco.com` |
| **Scale & Proof Points** | **700+ employees** globally; trusted by **500+ fleets** (1 to 1,000+ trucks); Chrome extension has **2,000+ active users** and **5.0/5** rating (11 reviews) | `pitchbook.com`, `gomotive.com`, `capterra.in`, Chrome Web Store (`google.com`) |

### Core Mission & Vision
- **Mission:** Build the essential AI and execution infrastructure layer for trucking so that *"every carrier—from owner-operators to large fleets—[has] the exact same intelligence, discipline, and automated tools that were previously only available to the largest enterprise logistics companies."* (`spotter.ai`)
- **Strategic Thesis:** *"Trucking is not simply a load-matching problem. It is an execution problem."* Spotter deliberately differentiates itself from passive analytics dashboards and legacy spreadsheets by embedding automation directly into live dispatch, routing, compliance, and exception handling. (`spotter.ai`)
- **Operational Outcomes Emphasized Publicly:**
  - *"Within six months of using Spotter TMS, we cut driver turnover in half."* — Gabrielius Stonys (*Food Logistics*, Feb 2026).
  - Platform-reported metrics: up to **89% driver retention**, **12% fuel efficiency improvement**, **25% average maintenance savings**, **18% increase in revenue per gallon**, and **$40,000–$80,000/year fuel savings** for a 20-truck fleet via FuelSeek. (`spotter.ai`, `foodlogistics.com`)
  - Founder quote on Sentinel (*Food Logistics*, Feb 2026): *"greater trust, transparency, and accountability to trucking."*

### Product Ecosystem
Spotter.ai operates as a modular, interconnected AI operating system where every product uses a short, crisp, operational name:

| Product | URL | Core Function | Relevance to Our Assessment |
| :--- | :--- | :--- | :--- |
| **Spotter TMS** | `spotter.ai/tms` | All-in-one Transportation Management System for 1–1,000+ truck fleets: load planning, automated geofencing/stop updates, Multi-MC management, payroll/settlements, document automation, and a **built-in weather map module** that monitors conditions across transit lanes and auto-issues hazardous weather alerts. | **Direct conceptual home** for Weather-Aware Truck Routing. |
| **FuelSeek** | inside Spotter TMS | In-house fuel stop optimizer using live diesel prices, tank levels, and route lanes to recommend the cheapest stops right at dispatch. | **Naming & UX blueprint:** focused, single-purpose, ROI-driven decision tool integrated into routing. |
| **Spotter Sentinel** | `spotter.ai/sentinel` | AI driver screening, recruiting, hiring, and DOT/FMCSA compliance (MVR monitoring, PSP, CDL verification, drug-test Slack alerts, onboarding <60s). Uses a **Sentinel Score** to quantify risk transparently. | **Risk-scoring precedent:** transparent, auditable scoring (`Low → No Travel`) with clear rule attribution. |
| **Spotter Lens** | `spotter.ai/lens` | Freight market intelligence & analytics: live **"market hotness map"**, market rankings, and rate history (dry van, reefer, flatbed). | **Map-visualization precedent:** choropleth/heatmap corridor thinking for rapid dispatch scanning. |
| **Spotter Extension** *(Load Spotter)* | `spotter.ai/extension` | Chrome/Edge/Brave extension for DAT load boards: one-click broker emailing, AI pricing analysis, "Best Load" ranking, filtering, and integrated mapping. | **Recommendation precedent:** decisive "Best Option" callout cutting through noisy alternatives. |
| **Spotter ClaimsOS** | `spotter.ai/claimsos` | Freight claims management layer tracking claim ownership, status, financials, documentation, and Slack collaboration. | **Auditability precedent:** structured records and human-readable status explanations. |
| **Spotter Driver App** | iOS / Android (`apple.com`, `google.com`) | Mobile companion connecting OTR drivers to dispatch/ELD/support in one chat channel, voice-to-text, BOL scanning, FuelSeek prices, routing, home-time schedules, and "No-Go" market maps. | **Driver-first UX:** instant clarity on "No-Go" zones, routing choices, and safety while on the road. |
| **Spotter CRM** | inside platform | Recruiting engine with engagement visibility. | Less relevant to routing; do not mimic CRM flows. |

*(Note: Spotter's weather-aware routing assessment concept also shows up externally as a practical hiring project pairing commercial routing + weather APIs with cargo-weight-based risk escalation.)*

### Business Model & Target Customers
- **Model:** **B2B quote-based SaaS** (no publicly listed flat-rate pricing; buyers request a demo/quote filtered by product module and fleet-size bracket). (`spotter.ai`)
- **Fleet Size Brackets:** Owner-Operator (1 truck), 2–5 trucks, 6–10 trucks, 11–50 trucks, 51–150 trucks, and 151+ trucks (scaling up to 1,000+ trucks). (`spotter.ai`, `capterra.in`)
- **Primary Personas:**
  1. **Fleet Operators & Motor Carriers** — care about safety, auditability, fuel/maintenance margin, and driver retention.
  2. **Dispatchers** — live inside multi-panel map/table screens; need *fast, scannable, decisive recommendations* ("Why Route B over Route A?") with minimal clicks.
  3. **Owner-Operators & CDL Drivers** — care about rollover/crosswind safety, realistic ETAs, avoiding "No-Go" weather corridors, and trustworthy numbers at a glance.
  4. **Freight Brokers** *(secondary, primarily via Lens)* — market rate trends and lane intelligence.

---

## 2. Visual Identity, Palette, Typography & UI Feel

### A. Directly Verified Palette (Pixel-Sampled from `docs/fs-assessment-spotter.pdf`)
We rendered page 1 of the official assessment PDF (`1275×1650`) and sampled exact RGB hex values. These are **ground-truth Spotter.ai brand colors** present in the official header, footer wave, and logo badge:

| Element in PDF | Sampled Hex | Pixel Frequency / Note | Role |
| :--- | :--- | :--- | :--- |
| **Deep Brand Teal (Wave Header/Footer)** | `#043D4C` | 193,100 px (dominant wave fill) | Signature dark teal brand anchor |
| **Logo Badge Background** | `#043B4B` | 3,258 px (dark badge container) | Nearly identical deep teal container |
| **Signal Coral Dot** *(leading dot in emblem)* | `#F84960` | Dominant red/coral dot | High-visibility focal accent ("spotted" target / hazard pulse) |
| **Pale Radar / Constellation Dots** | `#BCDDDE` | 98 px (trailing pale dots) | Calm telemetry / path trail accent |
| **Document Subtitle Slate** | `#4A5A61` | 447 px (`Weather-Aware Truck Routing`) | Muted cool teal-gray secondary text |
| **Body Heading Blue** *(artifact caveat)* | `#1F4D78` | 772 px (`Requirements`, `Risk Rules`) | **Template artifact:** standard Word/Google Docs "Heading 2" blue; *not* a Spotter brand color |
| **Table Border Blue** *(artifact caveat)* | `#B4C6E7` / `#8EAADB` | 3,893 / 2,397 px | **Template artifact:** standard Word/Docs table grid; do *not* copy |

### B. Logo Motif Analysis (Observed in PDF)
- **Emblem:** A 3-dot/4-dot abstract radar/signal cluster inside a dark rounded-rectangle badge (`#043B4B`): **one vivid coral dot (`#F84960`)** paired with **smaller pale seafoam-ice dots (`#BCDDDE`)** forming a directional tracking/node motif (visually echoing route waypoints, radar blips, or a truck "spotting" hazards ahead).
- **Wordmark:** Clean, **all-lowercase geometric/humanist sans-serif** reading **`spotter`** in crisp white (`#FFFFFF`) beside the emblem. Flat, minimalist, vector-clean, zero 3D bevels or heavy gradients.
- **Header/Footer Shape:** Organic dark-teal wave curve framing a clean, high-whitespace white document body.

### C. Live Web Branding & Typography (Verification Status)
- **Public Style Guide / Brandfetch:** No official Brandfetch hex sheet or public design system PDF is indexed for `spotter.ai` (distinct from unrelated fitness app "Spotter AI" and ThoughtSpot's "Spotter" analytics agent — carefully excluded here).
- **Known UI Stack Clue:** Spotter's Teamtailor engineering job description (`spotter.ai` careers) explicitly requires **React + Material UI (MUI)**, confirming a clean, structured, component-driven SaaS dashboard feel rather than flashy WebGL marketing gimmicks.
- **Recommended Typography Inference (honestly flagged):** Because exact live `@font-face` CSS files could not be fetched inside the sandboxed environment, we pair **standard modern geometric/neo-grotesque sans-serifs** that faithfully match Spotter's clean lowercase wordmark and MUI-grade operational legibility:
  - **UI & Headings:** `Plus Jakarta Sans` (display/wordmark character, tight tracking `-0.02em`) or `Inter` (industry-standard utility readability in dense dispatch tables & map cards).
  - **Telemetry / Numbers:** `JetBrains Mono` (or `Inter` with `font-variant-numeric: tabular-nums`) for **ETAs, mile markers, wind mph, precipitation in/hr, and load weights** so columns align vertically and never jitter while scrubbing the 0–48h slider!
- **Visual Feel:** Calm, authoritative **light-mode SaaS clarity** grounded by **deep oceanic teal (`#043D4C`)** navigation/headers — *not* generic neon-purple "AI slop" or cluttered legacy grey ERP forms. Spotter's operational UI balances **trust and speed**: airy cards, crisp hairline borders, decisive numeric badges, and purposeful use of color exclusively for meaning (brand teal for chrome/selection, semantic ramp for risk/status).

---

## 3. What Spotter.ai Values in Full Stack Engineers & Logistics UX

Cross-referencing Spotter.ai's Teamtailor **Remote FullStack Engineer – React + Django – AI Systems** posting, engineering culture notes, and executive press statements reveals five clear evaluation signals:

| Spotter.ai Signal | Evidence | Direct Implication for Our App |
| :--- | :--- | :--- |
| **1. Exact Stack & Craft** | React + Material UI (frontend) + **Django / DRF** (backend), Docker/Redis/caching bonus (`spotter.ai` careers). | Clean DRF API design, strict separation of pure risk/routing domain logic from views/serializers, strong typing (TypeScript on frontend), zero hacks. |
| **2. Complex Scoring & Decision Logic** | Job post highlights *"complex business logic, algorithms, decision flows, scoring rules, or optimization logic"* (`spotter.ai` careers). | Our risk engine (wind/rain/snow thresholds, load-weight escalation, tie-breaking recommendation ranking) must be **deterministic, unit-tested, and explainable** down to the exact rule that fired. |
| **3. Performance & Caching Instincts** | Job post explicitly calls out *"query behavior, caching, avoiding pitfalls"* and *"data-heavy systems"* (`spotter.ai` careers). | Backend caching for route/weather lookups, batched weather requests, **instant 0ms client-side re-scoring** when load weight changes, and 60fps heatmap scrubbing across 49 hourly frames. |
| **4. Trust, Transparency & Safety** | CEO quote (*Food Logistics*, Feb 2026): *"trust, transparency, and accountability"*, *"clarity they need to make smarter decisions every day"*; Sentinel uses auditable compliance scores. | Every route recommendation must **show its math** (e.g., `"0 Severe mi vs 42 Severe mi on Route A (+18 min)"`), distinguish raw weather from load-adjusted risk, and never act like an opaque black box. |
| **5. Execution Over Passive Analytics** | *"Trucking is not simply a load-matching problem. It is an execution problem."* (`spotter.ai`); *"Prioritize correctness and clarity over extra features."* ([PDF](../fs-assessment-spotter.pdf)). | Give the driver/dispatcher an **immediate, actionable verdict** (Go / Caution / Reroute / Delay if No Travel), not just raw weather numbers on a pretty map. |

*Bonus engineering culture note:* Spotter explicitly encourages AI-assisted workflows (Cursor, Claude Code, multi-model design critique) paired with high engineering ownership and quality standards (`spotter.ai` careers) — meaning clean architecture, well-documented trade-offs, and verified tests will shine in the **5–10 min Loom walkthrough**.

---

## 4. Intentional Brand & Product Alignment (Without Scope Creep)

### 5 Subtle, High-Signal Alignments
1. **Speak Dispatch & Carrier Language:** Use authentic trucking terms naturally — *load weight (lb)*, *corridor*, *ETA at checkpoint*, *mile marker (mi)*, *crosswind rollover / high-wind escalation*, *No Travel*, *route delta (+14 min)*, and *safe alternative* — instead of generic map-app phrasing ("Trip 1 / Path B").
2. **Mirror Spotter's Explainable Scoring Pattern (Sentinel / Best Load):** Just as **Sentinel** reduces complex compliance into a clear score + audit trail and **Load Spotter** surfaces a *"Best Load"* callout, our route cards should lead with a **Recommended** badge, a **proportional severity bar** (Low / Moderate / High / Severe / No Travel miles), and a one-line *"Why chosen"* delta summary.
3. **Echo FuelSeek's Focused Single-Screen Efficiency:** One crisp **100dvh dispatch canvas** where changing load weight (`15k / 35k / 45k / 80k lb`) or sampling interval (`10 / 25 / 50 mi`) instantly clarifies the decision — zero multi-page onboarding maze.
4. **Apply True Spotter Brand Chrome (PDF-Verified):** Anchor the top header/wordmark, primary submit button, and active focus states in **`#043D4C` deep teal**, use the **coral + seafoam radar-dot mark** (`#F84960` + `#BCDDDE`) cleanly in the brand lockup, and keep cards on crisp light slate/white surfaces with `tabular-nums` telemetry.
5. **Respect the "Execution & Safety" Ethos on Edge Cases:** When *all 3 routes* contain `No Travel` segments, don't passively show "Recommended: Route C (12 No Travel mi)" — clearly flag **"No Safe Route — Consider Delaying Departure"** using the exact forecast data already loaded.

### What to Explicitly Avoid (Fluff / Bloat Guardrails)
| Avoid | Why It Violates the PDF & Hurts Evaluation |
| :--- | :--- |
| **Fake "AI Chatbot" / LLM Summary Box** | Pure fluff; risks hallucinated safety advice and directly violates *"Prioritize correctness and clarity over extra features."* |
| **Auth / Login / Multi-Tenant Fleet Accounts / Payments** | Blocks reviewers from testing the hosted URL in 2 seconds and steals time from the 40% logic + 40% map smoothness pillars. |
| **Mock FuelSeek Prices, ELD Feeds, Payroll, or Load Boards** | Confuses scope; the assessment asks for weather, load weight, and travel time — not a clone of Spotter TMS. |
| **Marketing Landing Page Before the App** | Reviewers should land straight on the interactive **live route map** (pre-loaded demo or 1-click corridors), not scroll past hero slogans. |
| **Using Spotter Coral `#F84960` for Both Brand Buttons AND "No Travel" Alerts** | Causes semantic ambiguity! Keep `#F84960` strictly in the **logo dot** (and subtle animated live-marker accent if needed); keep route/risk colors mapped to a dedicated **colorblind-safe severity ramp** coordinated with `map-ux` (`04-map-heatmap-and-ux.md`). |
| **Copying Word/Docs Template Artifacts (`#1F4D78` headings, `#B4C6E7` tables)** | Those came from the PDF document generator, not Spotter's brand system. |

---

## 5. Recommended Product Name, Tagline & Brand Design Tokens

### Naming Options
| Option | Tagline | Verdict |
| :--- | :--- | :--- |
| **Spotter RouteChoice** *(Recommended)* | *"Weather-aware truck routing, built for load safety."* | Clean, authentic, mirrors the project domain (`route-choice`) and Spotter's crisp two-word naming style (*Spotter TMS*, *Spotter Lens*, *Spotter Sentinel*). Clearly labeled as an assessment module, not claiming to be an official production product. |
| **RouteSeek** *(by Spotter)* | *"Safest lane, every mile, every load."* | Clever nod to *FuelSeek* and Spotter's naming family; punchy and memorable. |
| **Spotter Corridor** | *"Clear weather decisions from pickup to drop."* | Strong dispatch feel, slightly less obvious about route comparison than *RouteChoice*. |

### Concrete Brand Token System (Semantic Separation Guaranteed)

> **Critical Design Rule:** Brand chrome tokens (`#043D4C`, `#BCDDDE`, `#F84960`) are **decoupled** from Weather Risk severity tokens (owned and colorblind-verified in `04-map-heatmap-and-ux.md`).

```css
:root {
  /* ── Brand Identity (sampled directly from fs-assessment-spotter.pdf) ── */
  --brand-teal-900: #043D4C;   /* Primary header bar, wave motif, primary CTA */
  --brand-teal-950: #032B36;   /* Logo badge / hover pressed state / dark header */
  --brand-teal-700: #0B5C6E;   /* Secondary active state, selected route casing halo */
  --brand-ice-200:  #BCDDDE;   /* Logo trailing dots, subtle active tint, focus halo */
  --brand-coral:    #F84960;   /* Logo focal dot ONLY (avoid colliding with risk red!) */

  /* ── Light Dispatch Surfaces (Default — high daylight readability) ── */
  --surface-canvas:  #F4F7F8;  /* Subtle cool teal-tinted app backdrop */
  --surface-panel:   #FFFFFF;  /* Floating control rail, route cards, tooltip popovers */
  --surface-subtle:  #EBF1F2;  /* Inset controls, metric pills, inactive segments */
  --border-hairline: #D5E0E3;  /* Crisp 1px structural dividers */
  --border-strong:   #B1C3C8;  /* Focused inputs, active card outline */

  /* ── Text Hierarchy (WCAG AA+ on white & #F4F7F8) ── */
  --text-primary:    #0D242B;  /* Deep teal-charcoal (warmer & sharper than pure #000) */
  --text-secondary:  #4A5A61;  /* Sampled directly from PDF subtitle slate */
  --text-muted:      #697B82;  /* Helper labels, mile units, inactive timestamps */
  --text-on-brand:   #FFFFFF;  /* Text on #043D4C buttons & header */

  /* ── Optional Dark Map/Control Accent Surfaces (if dark basemap toggle offered) ── */
  --dark-surface:    #061B22;
  --dark-panel:      #0A2630;
  --dark-border:     #194250;

  /* ── Typography ── */
  --font-display: "Plus Jakarta Sans", "Inter", system-ui, -apple-system, sans-serif;
  --font-sans:    "Inter", system-ui, -apple-system, sans-serif;
  --font-mono:    "JetBrains Mono", ui-monospace, SFMono-Regular, monospace;
}
```

*Numeric Styling Standard:* Apply `font-variant-numeric: tabular-nums lining-nums;` to every ETA, distance (`mi`), speed (`mph`), precip rate (`in/hr`), load weight (`lb`), and slider hour (`+14h`) so values stay rock-steady during live scrubbing.

### Compact Inline SVG Brand Lockup Concept
Replicates the exact rhythm of the Spotter emblem from the PDF (dark `#043B4B` badge, **1 coral dot `#F84960`**, **3 pale `#BCDDDE` dots**, clean lowercase wordmark `spotter` + muted `RouteChoice` module label):
- Header height: `48–52px`, `#043D4C` deep teal bar with white wordmark + subtle `| RouteChoice` tag (`#BCDDDE`), maximizing vertical viewport height (`~93%`+) for the live map and 0–48h scrubber.
- Keep the badge free of distracting animations (static, crisp, vector).

### Alignment Note on Risk Colors vs Brand Coral
Because `#F84960` is close to crimson/red, **never** reuse it for "No Travel" markers or Severe route segments — give weather risk its own distinct, colorblind-safe palette (e.g., muted slate-green/teal for Low, warm amber for Moderate, vivid orange for High, crimson/magenta-red for Severe, and deep maroon/black-outlined hazard pattern for No Travel — finalized in `04-map-heatmap-and-ux.md`). Visually, **brand teal = navigation/app**, **warm-to-hazard ramp = weather risk**.

---

## Sources & Verification Log

| Source | Type | What Was Verified |
| :--- | :--- | :--- |
| [fs-assessment-spotter.pdf](../fs-assessment-spotter.pdf) | Primary local PDF | Exact requirements, evaluation weights (`40/40/15/5`), *"Prioritize correctness and clarity over extra features"*, logo geometry, and pixel-sampled hex values (`#043D4C`, `#043B4B`, `#F84960`, `#BCDDDE`, `#4A5A61`). |
| `https://spotter.ai` | Official homepage | Mission (*"Freight Execution Infrastructure Layer for Trucking"*), enterprise-parity vision, product overview, quote-based fleet-size pricing brackets (`1` to `151+` trucks). |
| `https://spotter.ai/tms` | Official product page | Spotter TMS modules, FuelSeek integration, Multi-MC, automated geofencing, weather map alerts (corroborated by `capterra.in`). |
| `https://spotter.ai/sentinel` | Official product page | Sentinel driver screening, MVR/PSP/CDL verification, onboarding <60s, Sentinel Score, Slack drug-test alerts. |
| `https://spotter.ai/lens` | Official product page | Freight market intelligence, live "market hotness map", rate history (van/reefer/flatbed). |
| `https://spotter.ai/claimsos` | Official product page | Freight claims OS, Slack collaboration, ownership/financial tracking (corroborated by `sdcexec.com`). |
| `https://spotter.ai/extension` | Official product page | Chrome/Edge/Brave load-board automation extension, click-to-email, Best Load ranking (stats from Chrome Web Store via `google.com`: 5.0★, 2,000+ users). |
| Spotter.ai Teamtailor Careers (`spotter.ai`) | Official job listing | FullStack Engineer (React + Django) role details: MUI, DRF, complex scoring/optimization rules, caching/query optimization, AI coding assistants (Cursor/Claude Code), global remote hubs. |
| *Food Logistics* (`foodlogistics.com`, Feb 2026) | Trade press | Gabrielius Stonys quotes on Spotter TMS (cut driver turnover in half within 6 months) and Spotter Sentinel launch; Peidi Wu co-founder reference; FuelSeek coverage. |
| *Supply & Demand Chain Executive* (`sdcexec.com`) & *National Law Review* (`natlawreview.com`) | Trade press | ClaimsOS, FuelSeek, and Spotter Lens product coverage. |
| `pitchbook.com`, `tracxn.com`, `privco.com`, `builtin.com`, `gomotive.com`, `capterra.in` | Company directories / reviews | Founded 2019, Wilmington DE / Chicago presence, ERA accelerator backing ($2M+ early seed), 700+ employees, 500+ fleets, weather-map integration inside Spotter TMS. |
| Apple App Store (`apple.com`) & Google Play (`google.com`) | Official app listings | Spotter Labs Inc. developer entity, Driver App features (chat, ELD, FuelSeek, load scoring, "No-Go" markets, home time). |
