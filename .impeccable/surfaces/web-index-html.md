---
version: 1
slug: "web-index-html"
primary_target: "web/index.html"
related_targets: ["web/app.css","web/main.js","web/national.js"]
---

# Surface brief: web/index.html

Scope: the whole tide predictor page (index.html, app.css, main.js, national.js, charts.js).
Mode: Operate. Audience: the author and data-curious people on a laptop, checking one gauge.
Job: pick a gauge, see whether it floods in the next three days and why; then tides, history, the national map, accuracy.
Constraints: static site, Pyodide in the tab, live NOAA + Open-Meteo. Desktop first; phone must work.
Decisions: teaching sections (constituents, record length, held-out week) are cut. Text is short and plain.

## Direction contract

THESIS: A working console for one gauge at a time. Refuses the scroll-through explainer: nothing to read before the answer.

OWN-WORLD: Graphite ground, panels split by 1px seams and one step of elevation, no shadows. One water blue for the forecast; state colours only for flood state (amber near, red flood). System sans for UI, monospaced tabular figures for every number.

STORY: The visitor finds a gauge in the sidebar (or on the map), reads the flood verdict and the next high tides, and opens a tab when they want tides, history, the map or the scores.

FIRST VIEWPORT: Top bar (name, units, Python status, source). Left: a 300px gauge list with search and flood days per year. Right: station header, then the verdict strip coloured by state, then the 72-hour outlook chart beside the coming high tides table. Tabs start right under it.

FORM: Dev console (catalog challenger digital-design-canon-dark-first-developer-console), chosen by the user over the assigned tide-staff direction. seed:655d58e7fdc31505

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
