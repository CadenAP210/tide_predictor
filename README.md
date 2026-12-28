# Tide predictor

Tides, sea-level rise and flood forecasts for every NOAA tide gauge on the US coast, built on harmonic analysis
written from scratch. It started as one station (Key West) in my math projects collection and grew into this.

- **Every gauge.** 226 of NOAA's 239 coastal water-level stations, each fitted on 2022–2024 hourly data and tested on
  all of 2025, on a map you can click.
- **Sea-level rise and flooding.** Trends and acceleration from monthly means back to the 1850s, every day since 1950
  that reached minor flood stage, split into floods the tide and sea level managed alone vs floods that needed a
  storm, the 18.6-year lunar cycle, and an outlook to 2060.
- **A better surge model.** A simple linear wind-and-pressure model against a richer ridge-regression model, both
  driven by ERA5 reanalysis so they work at any gauge, compared with each year held out in turn.
- **A real flood forecast.** Scored on 2025 using weather forecasts that were actually issued one to three days
  ahead. The web page runs it live on Open-Meteo's current forecast.

The tide is modelled as a sum of cosines whose frequencies come from astronomy:

```
h(t) = Z₀ + Σᵢ fᵢ(t) Hᵢ cos(Vᵢ(t) + uᵢ(t) − κᵢ)
```

- V is the constituent's equilibrium argument: an integer combination of the mean sun's hour angle and the mean
  longitudes of the moon, sun, lunar perigee and solar perigee (Schureman's convention, which NOAA uses).
- f and **u** are the node factor and phase correction for the 18.61-year precession of the moon's orbit.
- H (amplitude) and **κ** (Greenwich phase lag) are the unknowns.

Expanding the cosine makes the model linear in `Hᵢ cos κᵢ` and `Hᵢ sin κᵢ`, so fitting is a single linear
least-squares problem. It is solved with Householder QR written from scratch, which avoids the normal equations and the
squaring of the condition number that comes with them.

## Every gauge

`scripts/fetch_national.py` downloads NOAA's data for all 239 coastal water-level stations (tidal, not Great Lakes),
and `scripts/national.py tides` fits each one. 226 had at least 60% of hours in both the training years and 2025.

| Across 226 gauges, tested on 2025 | Result |
|---|---|
| This fit beats NOAA's official prediction (RMS against the gauge) | **196 of 226** |
| With each prediction's mean offset removed, median RMS | 13.8 cm (NOAA 13.3 cm) |
| This fit vs NOAA's prediction, offsets removed, median | 3.2 cm |

The first line flatters the fit. NOAA predicts around the 1983–2001 mean sea level, and the sea has risen since, so a
fit on 2022–2024 starts several centimetres closer. Take the offsets out and NOAA's constants, fitted from up to 19
years, are better by a median 3 mm. Most of the remaining error at both is weather, which no tide prediction
contains.

## Sea level and flood days

For the 119 gauges with at least 30 years of monthly means (`tides/sealevel.py`):

- **Trend.** Linear fit to deseasonalized monthly means, with the standard error inflated for AR(1) noise by
  √((1 + φ)/(1 − φ)), because one year's El Niño wobble carries into the next. The median trend is 2.75 mm/yr, from
  −18.1 mm/yr at Skagway, Alaska (the land is still rebounding since the glaciers melted) to +11.7 mm/yr at Eagle
  Point in Galveston Bay, where pumping groundwater sank the ground. 112 of 119 match NOAA's published trend within
  0.5 mm/yr (median difference 0.04 mm/yr).
  - Earthquakes broke this at first. Seward came out at +11.9 mm/yr against NOAA's −3.1, because its record crosses
    the 1964 Alaska earthquake, which moved the land metres in a day. Where NOAA flags an earthquake, datum shift or
    bad stretch of data, the fit now starts where NOAA's does, and Seward gives −3.09.
  - The two largest remaining gaps, Virginia Key (6.3 vs 3.2) and Philadelphia (5.3 vs 3.2), are not errors. NOAA
    splices on older neighbouring gauges back to 1931 and 1900, while the API's monthly means start in 1994 and 1989,
    and the sea has risen faster in the last 30 years than over the century.
- **Acceleration.** The quadratic term is positive by more than two standard errors at 69 of the 119.

For the 158 gauges with a published NWS minor flood stage and ten years of daily highs (`tides/floodstats.py`),
each day's peak since 1950 is split into **astronomical tide + that month's mean sea level + weather**. The tide comes
from the harmonic fit, run backwards with each year's node factors. Then:

- **Flood days a year.** The median gauge went from 1 a year in 1950–1969 to 5.7 a year in 2016–2025.
- **No-rise counterfactual.** Lower every peak by the gauge's own trend × years since 1950 and recount. At the median
  gauge 2016–2025 would have had 1.5 flood days a year instead of 5.7.
- **Sunny-day floods.** At Key West 89% of recent flood days needed no storm: the tide on top of that month's sea level
  was enough. Nationally the median share is 9%; most gauges still flood mainly in storms.
- **The 18.6-year cycle.** Freezing the node factors at their average (f = 1, u = 0) and differencing, paired day by
  day so spring-neap noise cancels, gives each gauge's nodal swing in its highest tides: about ±2 cm at Honolulu,
  ±1 cm at The Battery.
- **Outlook.** Replay 2016–2025's actual tides and storms on a sea raised by the fitted trend. In 2050 the median gauge
  gets 13 flood days a year on the straight line, or 37 if the acceleration fitted since 1970 continues. Key West: 69
  or 192. This is "if the recent trend continues", not an emissions scenario.

## Weather and the flood forecast

Most of what a tide prediction misses is weather: wind piling water against the coast and low pressure lifting it.
For the 90 gauges that flooded at least three days in 2023–2025, hourly wind and pressure from ERA5
(`tides/meteo.py`) are regressed against what's left after the tide (`tides/surge_ml.py`). Leaving each year out in
turn and predicting it from the other two:

| Hourly error, mean over gauges | |
|---|---:|
| Tide alone | 15.4 cm |
| Simple weather model (wind and pressure, ridge regression) | 11.0 cm |
| Detailed weather model (lagged, direction-binned, filtered inputs) | 10.8 cm |

The detailed model is a median 3% better than the simple one. Local wind and pressure cut the error by about 30%; the rest
is mostly slower changes in the ocean that one point's weather doesn't capture.

The forecast test is 2025 with models trained on 2023–2024 and the weather forecasts as they were actually issued
(Open-Meteo's previous-runs archive), 1 to 3 days ahead. Each day's peak is called flood or no flood against the
NWS minor stage, and scored by critical success index, hits / (hits + misses + false alarms), pooled over all 90
gauges (1,334 flood days):

| CSI | 1 day | 2 days | 3 days |
|---|---:|---:|---:|
| Tide alone | 0.19 | 0.19 | 0.19 |
| Tide + recent offset | 0.33 | 0.26 | 0.24 |
| Tide + offset + simple weather | **0.48** | **0.46** | **0.45** |
| Tide + offset + detailed weather | 0.47 | 0.45 | 0.43 |
| Detailed, with perfect weather | 0.51 | 0.48 | 0.47 |

The tide alone catches 302 of the 1,334 flood days. Adding the offset and the weather forecast catches 927 a day
ahead, at the cost of more false alarms (586 against 272). The detailed model loses to the simple one on forecasts
because it reacts harder to forecast errors; per gauge, each wins about half the time (27 vs 28, the rest tied or
unscored), so the page uses whichever scored better at that gauge. Even perfect weather only reaches 0.51, so most of
the remaining misses aren't the weather forecast's fault.

## Key West in depth

The original single-station study, kept as it was. Trained on 2021–2023 (26,280 hours, no gaps), 37 constituents. 2024 was held out entirely.

| Check | Result |
|---|---|
| NOAA's own constants run through this code's astronomy, vs NOAA's official hourly predictions (Jan 2024) | **2.0 mm RMS, 3.3 mm max** |
| High and low tide times, same comparison (119 turning points) | **within 3 minutes** |
| Main constituents (M2, K1, O1, S2, N2) fitted from data vs NOAA's published constants | **within 2 mm and 0.6°** |
| This fit vs the gauge, all of 2024 | **7.5 cm RMS** |
| NOAA's official prediction vs the gauge, all of 2024 | 17.1 cm RMS |
| This fit vs NOAA's prediction, mean level removed | 2.3 cm RMS |

Why does the fit beat NOAA's official prediction? NOAA predicts around mean sea level for the 1983–2001 datum epoch.
The fit measures the mean level of 2021–2023, which is 15.9 cm higher. Once that offset is removed, the two
predictions agree to 2.3 cm, and nearly all of that difference is in the weather-driven seasonal terms (SA, SSA), which
NOAA fits from 20 years of monthly means.

The full amplitude and phase table is in [`results/comparison.md`](results/comparison.md).

![Hindcast, first week of 2024](results/hindcast.png)

What the astronomy can't explain is weather. The two largest positive residuals in 2024 fall on the dates
Hurricane Helene (26 September, +34 cm) and Hurricane Milton (9 October, +23 cm) passed through the Gulf of Mexico:

![Residuals for 2024](results/residuals.png)

### The station's own surge model and flood alert

The model includes the shallow-water constituents (M4, MS4, MN4, M6, M8, S4, S6, MK3, 2MK3, M3, 2SM2). On top of
the tide sits a surge model, `tides/weather.py`, fitted by least squares to the training residual (gauge minus tide).
It uses the gauge's own anemometer and barometer:

- Pressure relative to 1013.25 hPa, now and smoothed over 24 hours. The two coefficients sum to −0.91 cm per hPa. A sea in hydrostatic balance (the inverse barometer) would give −0.99, and nothing in the fit was told that.
- Wind stress ∝ |U|U, split east and north, through causal exponential filters with 6, 24 and 72-hour memory.
  The sea needs days to set up, so a constant wind keeps raising the water for about three days.

On held-out 2024 it explains 20% of the residual variance (7.5 → 6.7 cm RMS). It reproduces the timing and shape of
Hurricanes Helene and Milton, including the drop after Milton when the wind swung offshore, but it peaks lower
(22 cm vs 34 cm for Helene):

![Surge model through Helene and Milton](results/surge.png)

The flood alert (`tides/flood.py`) compares each high tide against NOAA/NWS flood stages, converted from the station
datum to MLLW (minor flooding at Key West is 88.6 cm above MLLW). Each scheme is scored day by day over 2024, and none
of them sees the day it is forecasting. The anomaly is the mean unexplained water level over the 24 hours before the
day starts. That window was chosen before scoring; the other windows are in [`results/flood.md`](results/flood.md).

| Forecast | Flood days caught (of 34) | Missed | False alarms |
|---|---:|---:|---:|
| Tide alone | 15 | 19 | 0 |
| Tide + wind and pressure | 22 | 12 | 11 |
| Tide + last day's anomaly | 27 | 7 | 5 |
| Tide + anomaly + wind and pressure | **28** | **6** | **3** |

Caveat: the hindcast uses the wind that was actually measured, which stands in for a perfect weather forecast. The
web page runs the same model live: it reads the gauge's last three days of water level, wind and pressure from NOAA,
holds the current weather steady, and checks the next three days of high tides. A what-if mode takes wind, pressure
and anomaly from sliders. It warns when the wind is stronger than anything in the training record, because a linear
model fitted to ordinary weather says nothing reliable about a hurricane's track.

### The Rayleigh criterion

Two frequencies can only be separated when the record lets one drift a full cycle past the other:
`|ω₁ − ω₂| · L ≥ 360°`. K2 and S2 differ by 0.082°/h and need 183 days of data; SA needs a full year to separate from
the mean level. `fit_auto` keeps every constituent the record can resolve, in priority order. Shortening Key West's record shows
what this costs on the held-out year:

| Record | Constituents | Held-out RMS |
|---|---:|---:|
| 2 weeks | 16 | 13.4 cm |
| 1 month | 24 | 13.1 cm |
| 3 months | 25 | 17.4 cm |
| 6 months | 29 | 13.5 cm |
| 1 year | 37 | 7.9 cm |
| 3 years | 37 | 7.5 cm |

Three months does worse than one because neither can resolve the seasonal cycle. The window's mean level, which here is
autumn's, gets applied to the whole year, and in autumn the mean level happens to be far from its annual average.

## Two things that took debugging

1. Matching NOAA to the millimetre. The first version reproduced NOAA's predictions only to 7 mm. A spectrum of the
   error put it in the diurnal band and in a 13.7-day ripple. Two causes accounted for most of it:
   - The model left out M1, whose amplitude is 4 mm.
   - NOAA holds f and u fixed for each calendar year at their mid-year values, rather than letting them vary
     continuously.

   `equilibrium(..., nodal="yearly")` now follows NOAA's convention, and `"continuous"` is still available.
2. Schureman's exact node factors. The truncated cosine series for f and u is accurate, but swapping in the exact
   spherical-trigonometry formulas (with I, ν, ξ, ν′, 2ν″) first made things worse. Comparing u against the series
   showed ν and ξ coming out exactly twice their true size: the half-angle from Napier's analogies had been applied
   twice.

## Run it

```bash
pip install numpy pytest matplotlib certifi
python -m pytest -q                       # 47 tests; fixtures are saved NOAA responses, no network needed
python scripts/analyze.py                 # Key West deep dive: results/ and web/data/8724580.json
python scripts/fetch_national.py noaa     # every coastal gauge into data/national (cached, resumable; ~1 hour)
python scripts/national.py tides          # fits, sea level, flood history; picks gauges for the weather step
python scripts/fetch_national.py weather  # ERA5 and archived forecasts, paced for Open-Meteo's free tier
python scripts/national.py surge          # surge models and the 2025 forecast score
python -m tides 2025-12-25 --days 2       # high and low tides from the saved Key West fit
```

`python3 serve.py` and open http://localhost:8778/web/. The page runs this package in the browser with Pyodide.
Key West's data ships with the page; any other gauge is fetched live from NOAA and fitted in the tab. The map, the
sea-level panels and the forecast scores come from the precomputed files in `web/data/`.

## Layout

| File | What it does |
|---|---|
| `tides/astro.py` | 38 constituents, equilibrium arguments V, Schureman node factors f and u (yearly, continuous, fixed or none) |
| `tides/linalg.py` | Householder QR and least squares |
| `tides/harmonic.py` | `fit`, `fit_auto` (Rayleigh selection), `TideModel.predict / components / derivative` |
| `tides/extrema.py` | High and low tides as roots of dh/dt, bracketed on a 6-minute grid and refined by bisection |
| `tides/sealevel.py` | Trend and acceleration with AR(1) error bars, annual means, projections |
| `tides/floodstats.py` | Daily tide peaks, flood days by cause, the no-rise counterfactual, the outlook |
| `tides/surge.py` | Storm-surge events in the residual |
| `tides/weather.py` | Wind stress and pressure features, causal filters, the linear surge model |
| `tides/surge_ml.py` | The rich surge features, ridge regression, leave-one-year-out comparison |
| `tides/forecast.py` | Forecasts as issued: the bias known at issue time, daily peaks, hit/miss/false-alarm scoring |
| `tides/flood.py` | Flood stages, alert levels, persistence anomaly |
| `tides/noaa.py` | NOAA CO-OPS client; every request pins UTC and units, and backs off when NOAA throttles |
| `tides/meteo.py` | Open-Meteo client: ERA5 reanalysis and archived forecasts |
| `tides/cli.py` | Command-line tide table |
| `scripts/` | `analyze.py` (Key West), `fetch_national.py`, `national.py` |
| `web/` | The page: `main.js` (gauge list, forecast, tides, tabs), `national.js` (map, history and accuracy tabs), `bridge.py` (the Python side) |

All times inside the code are hours since 1970-01-01 UTC. Local time appears only at display.

Reference: Schureman, *Manual of Harmonic Analysis and Prediction of Tides* (1958); Pugh, *Tides, Surges and Mean
Sea-Level*; Sweet et al., *Patterns and Projections of High Tide Flooding Along the U.S. Coastline* (NOAA, 2018).
