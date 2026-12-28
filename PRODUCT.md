# Product

**What it is.** A tide predictor for every NOAA tide gauge on the US coast: tide tables from harmonic analysis, a
live three-day flood outlook driven by a real weather forecast, and each gauge's record of sea-level rise and flood
days, with every model's accuracy shown next to it.

**Who it's for.** Its author, and anyone curious how tides, storm surge and sea-level rise add up to a flooded street.
People who read charts and like to check the numbers; not an emergency-alert service.

**What it must do.**
- Find any coastal gauge quickly, on a map or by name.
- Answer "will it flood in the next three days?" and say why: tide, recent anomaly, wind and pressure.
- Show how often the gauge floods now compared with the past, and how much of that is the rising sea.
- Be honest about skill: held-out tests, NOAA's numbers alongside, and the places where the method is weak.

**Constraints.** A static site: no server, data precomputed in `web/data/`, the tide fit itself runs in the
browser with Pyodide. Live data comes straight from NOAA CO-OPS and Open-Meteo, both of which allow cross-origin
requests.

**Tone.** Plain, specific, a little dry. Numbers over adjectives. Never alarmist; the outlook is labelled as "if the
trend continues", not a climate projection.
