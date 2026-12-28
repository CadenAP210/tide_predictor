---
name: Tide predictor
description: A dark working console for one NOAA tide gauge at a time.
colors:
  bg: "#111317"
  panel: "#171a1f"
  raised: "#1f2329"
  hover: "#242931"
  seam: "#2a2f37"
  seam-strong: "#3b424c"
  ink: "#e4e7eb"
  ink-soft: "#9ba4ae"
  ink-faint: "#7f8893"
  sea: "#5fb0f0"
  sea-bright: "#86c4f4"
  sea-fill: "#1b3a55"
  sea-ink: "#071a2b"
  near: "#e2b04b"
  near-tint: "#2e2616"
  flood: "#f26b5f"
  flood-tint: "#351b19"
  ok: "#5cc28f"
typography:
  title:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.25
  headline:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.25
  body:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  small:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.5
  numeric:
    fontFamily: "ui-monospace, SF Mono, Cascadia Mono, Menlo, Consolas, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
rounded:
  bar: "2px"
  segment: "4px"
  radius: "6px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius}"
    padding: "0 14px"
    height: "32px"
  button-hover:
    backgroundColor: "{colors.hover}"
  button-primary:
    backgroundColor: "{colors.sea}"
    textColor: "{colors.sea-ink}"
    rounded: "{rounded.radius}"
    padding: "0 14px"
    height: "32px"
  button-primary-hover:
    backgroundColor: "{colors.sea-bright}"
  input:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius}"
    padding: "0 10px"
    height: "32px"
  panel:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.radius}"
  panel-head:
    typography: "{typography.body}"
    padding: "6px 12px 6px 16px"
    height: "44px"
  verdict:
    backgroundColor: "{colors.raised}"
    typography: "{typography.headline}"
    padding: "12px 16px"
  verdict-near:
    backgroundColor: "{colors.near-tint}"
  verdict-flood:
    backgroundColor: "{colors.flood-tint}"
  tab-selected:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    padding: "8px 14px"
  station-row-current:
    backgroundColor: "{colors.sea-fill}"
    padding: "5px 12px"
---

# Design System: Tide predictor

## Overview
**Creative North Star: "The Gauge Console"**

A working console for one gauge at a time, in the dark-first developer-console canon: a graphite shell, a fixed top bar, a 300px gauge list on the left and a scrolling main column on the right. Nothing is read before the answer; the flood verdict and the 72-hour outlook sit in the first viewport and everything else lives behind tabs.

Structure comes from flat graphite planes split by 1px seams and a single step of lightness, never from shadows or decoration. Colour carries meaning only: one water blue for the forecast and selection, amber and red for flood state, green for "ready" and "no flood". Every number is monospaced with tabular figures so columns line up and values can be compared at a glance.

It replaced an earlier nautical-chart look; paper textures, chart ornament and scroll-through explainer sections are not part of this world.

**Key Characteristics:**
- Graphite ground, panels on one elevation step, 1px seams.
- One accent (sea blue); state colours reserved for flood state.
- System sans for interface text, tabular monospace for every figure.
- Dense, small type (12 to 20px); no display tier.
- Status shown with small filled dots, not icons.

## Colors
A near-black graphite neutral ramp with one cool blue accent and a strict two-step warning scale.

### Primary
- **Sea Blue** (#5fb0f0): the forecast line, high-tide marks, primary button, range-slider accent, focus ring, link hover. Brightens to **Sea Glint** (#86c4f4) on primary hover; text on it is **Deep Sea** (#071a2b).
- **Sea Fill** (#1b3a55): the selected row, in the gauge list and in tables.

### State
- **Near Amber** (#e2b04b), tinted ground **#2e2616**: within reach of flood stage; also the "loading" runtime dot and false-alarm score bars.
- **Flood Red** (#f26b5f), tinted ground **#351b19**: at or over flood stage, the official flood line in charts (`--official`), load errors, failed runtime.
- **Ok Green** (#5cc28f): runtime ready and the "no flood" verdict dot only.

### Neutral
- **Graphite** (#111317): page ground, inputs, selected tab.
- **Panel** (#171a1f): top bar, sidebar, panels, sticky table heads, chart surface (`--surface`).
- **Raised** (#1f2329): buttons, verdict strip, tooltip, checked segment.
- **Hover** (#242931): row and button hover.
- **Seam** (#2a2f37) / **Seam Strong** (#3b424c): dividers and borders; strong for control borders and day breaks in tables.
- **Ink** (#e4e7eb), **Ink Soft** (#9ba4ae), **Ink Faint** (#7f8893): primary text, secondary text and labels, placeholder and tertiary text.

### Named Rules
**The State Colour Rule.** Amber and red mean flood state and nothing else; the verdict strip is the one place a state colour fills an area (plus flood rows in the outlook table).

**The One Water Rule.** Sea blue is the only accent; it marks the forecast and the current selection, never decoration.

## Typography
**UI Font:** system-ui (with -apple-system, Segoe UI, Roboto, Helvetica Neue). The console speaks in the platform's own interface face.
**Numeric Font:** ui-monospace (SF Mono, Cascadia Mono, Menlo, Consolas) with tabular figures, applied through `.num`, `.mono`, `output` and `.stat`; canvas and SVG chart labels use it at 11px.

### Hierarchy
- **Title** (600, 20px, 1.25): the station name only.
- **Headline** (600, 16px, 1.25): brand in the top bar and the verdict line.
- **Body** (400, 14px, 1.5): default text; panel headings at 600, tabs at 500.
- **Small** (400, 13px): meta lines, table cells, notes (`.fine`, capped at 80ch), segmented options.
- **Label** (500, 12px): table column heads, sort buttons, legends, definition terms. Sentence case, no tracking, no uppercase.
- **Numeric** (mono, 12 to 13px, tabular): every measured or predicted value.

## Layout
Full-height grid: a 48px top bar spanning two columns, a 300px sidebar and a fluid main column (padding 20px 24px 40px, 16px between stacked blocks). Forecast and tides panels split into chart plus a 340 to 440px table column, separated by a seam. Spacing steps are 4, 8, 12, 16 and 24px; panel interiors use 12px vertical by 16px horizontal.

Breakpoints: at 1180px the chart/table splits, history pair and map layout collapse to one column; at 820px the shell becomes a single scrolling column with a sticky top bar, the runtime status hides, the gauge list caps at 210px and charts shorten (300 to 240px, 360 to 280px); at 480px the outlook table drops its offset column.

## Elevation & Depth
Flat with tonal layering. Depth is one lightness step (graphite, panel, raised) plus a 1px seam; layout surfaces carry no shadows.

**Shadow Vocabulary**
- Tooltip (`0 6px 18px rgba(0, 0, 0, 0.45)`): the only shadow, for the floating chart tooltip.
- Checked segment (`inset 0 0 0 1px #3b424c`): an inset hairline, not a lift.

**The Seam Rule.** Separate regions with a 1px seam (#2a2f37), never with a shadow or a gap of colour.

## Shapes
One radius (6px) for panels, inputs, buttons, tables in a frame, tooltips and the map figure; 4px for segmented options; 2px for score bars and the legend ramp. Tabs are square-cornered. Status dots are circles (8px in the top bar, 10px in the verdict). Sort carets are a 10px chevron drawn by an SVG mask.

## Components
**Buttons.** Quiet raised blocks. 32px tall, 0 14px, 6px radius, 1px seam-strong border, raised fill, weight 500; hover goes to the hover fill with a #4a525d border, active drops to seam. Primary is solid sea blue with deep-sea text at 600, brightening on hover. Colour transitions 150ms ease-out when motion is allowed.

**Inputs and selects.** Recessed into the ground: 32px, 0 10px, graphite fill, seam-strong border (hover #4a525d), faint placeholder.

**Segmented control.** A 2px-padded graphite track; options are 13px soft ink, the checked one raised with an inset seam-strong hairline. Used for units.

**Tabs.** 14px weight 500, 8px 14px, square; the selected tab takes the graphite ground and a seam border that opens into the pane below.

**Panels.** Panel fill, 1px seam, 6px radius; a 44px head with a 14px 600 heading and a seam beneath.

**Data tables.** 13px, 6px 10px cells, seam row rules, sticky 12px label heads on panel fill, right-aligned tabular numbers, hover fill on rows, sea-fill selection, seam-strong rule at each day break.

**Gauge list.** Rows of name, state and flood days per year (mono, right-aligned); hover fill; the current gauge in sea fill.

**Verdict strip (signature).** The answer: a raised band with a 10px state dot and a 16px 600 line, a 13px soft explanation indented 20px beneath. Background tints amber for near, red for minor, moderate and major; the dot goes faint while loading or unknown.

**Runtime status.** Top-bar text led by an 8px dot: amber while Python loads, green ready, red failed.

## Do's and Don'ts
### Do:
- **Do** set every number in the monospace stack with `font-variant-numeric: tabular-nums`.
- **Do** read chart colours from CSS custom properties (`--surface`, `--rule`, `--ink`, `--ink-soft`, `--sea`, `--official`) so canvas charts follow the tokens.
- **Do** separate regions with 1px seams (#2a2f37) and one lightness step.
- **Do** keep labels sentence case at 12px weight 500.
- **Do** show status with small filled dots in the state colours.

### Don't:
- **Don't** use amber (#e2b04b) or red (#f26b5f) for anything but flood state, loading and errors.
- **Don't** add shadows to layout surfaces; the tooltip is the only lifted element.
- **Don't** add a second accent beside sea blue.
- **Don't** put uppercase tracked eyebrows or kickers above headings.
- **Don't** bring back the nautical-chart ornament or long explainer text before the answer.
