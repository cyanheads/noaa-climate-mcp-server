---
name: noaa-climate-guide
description: Use noaa_climate_* tools for historical climate comparisons, coverage checks, and connecting storm events to station observations. Resolve identifiers across corpora and check missing data, quality flags, baselines, and cost scope before drawing conclusions.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.1"
---

## Scope

Use historical observations for measured weather, climate normals for a specified baseline (`noaa_climate_get_normals` for 1991–2020), Storm Events for discrete severe-weather reports, and Billion-Dollar Disasters for archived disaster costs. These corpora answer different questions; a missing record in one does not establish absence in another.

## Identifiers

Resolve location categories with `noaa_climate_list_location_categories`, then names to location IDs with `noaa_climate_find_locations`. Category names are not location prefixes: countries use `FIPS:` IDs and climate regions use `CLIM:` IDs.

Obtain station IDs from `noaa_climate_find_stations` and measurement IDs from `noaa_climate_list_data_types`, scoped to the intended dataset and station. Carry returned identifiers forward instead of constructing them from display names. `noaa_climate_get_normals` and `noaa_climate_get_daily_summaries` take only a GHCN-Daily station ID, with or without its `GHCND:` prefix; a `COOP:` ID is rejected, and a normals query for a station without normals returns an empty result rather than an error. NCEI matches station IDs case-sensitively, so pass a mixed-case legacy ID such as `US10adam002` exactly as `noaa_climate_find_stations` returns it; `noaa_climate_get_station` cannot resolve those IDs.

To compare reported tornado intensity across years, query each year with `minTorFScale` (0–5). A threshold of 0 still excludes unrated tornadoes. Keep each recorded F or EF rating with its original scale. Storm episode IDs come from returned events. Keep the selected export year when following an episode; episode IDs are not CDO location or station IDs.

## Gates

1. Before reporting that observations are absent, check the dataset, station, measurement, and requested dates together. Coverage dates bound a record; they do not prove an uninterrupted series. Distinguish an exhausted page from a query with no matches.
2. Before calculating a total, mean, or extreme, retrieve every required page and nonoverlapping date window, or label the result as partial. Keep station series distinct: a location-scoped result is a collection of station observations, not a ready-made regional series.
3. Before aggregating, establish units for each measurement and a missing-data and quality policy. Do not replace missing precipitation with zero. GHCND values with nonblank `flags.quality` failed a quality check; exclude them from a quality-screened aggregate or explicitly disclose their inclusion. An absent decoded flag is not proof that another dataset passed the same checks.
4. Before calling a comparison an anomaly from normal, name the baseline. Read 1991–2020 normals with `noaa_climate_get_normals`, and report each record's `completeness` and `years`: `S` is a standard 30-year normal, while `R`, `P`, and `E` rest on fewer years or neighboring stations. CDO `NORMAL_*` supplies the superseded 1981–2010 normals; its 2010 proxy dates do not select another baseline, so a comparison against 1991–2020 needs the normals tool, not those datasets. If the response includes `omittedDatatypeIds`, request those separately with `offset` reset to zero. Advancing the page only retrieves records for the IDs already queried.
5. Before summing disaster costs, establish the corpus and geographic basis. State-scoped Billion-Dollar event rows carry national event costs; summing them across states double-counts. Preserve state annual cost bins as ranges, archived CPI adjustments as archived figures, and unreported Storm Events damage as unknown.

## Workflows

For a historical comparison, choose monthly or annual summaries when they answer the question; use daily observations when the question needs daily detail. Discover compatible stations and measurements before fetching. Report the stations and usable observation coverage behind the comparison, including gaps or exclusions that affect it.

For a multi-year temperature, precipitation, snow or wind series at one station, use `noaa_climate_get_daily_summaries`. Use CDO for other elements or comparisons across multiple stations. Count dates and usable measurements separately. A date can have precipitation without a temperature. A zero with measurement flag `T` is a trace.

With DuckDB enabled, `noaa_climate_get_daily_summaries` stages the full series only at `offset` 0 when `totalCount` exceeds `limit`; follow-up pages omit `canvas_id`, and if staging is unavailable or the active canvas cap is full, the page returns with a notice to continue paging. When a daily response returns `canvas_id`, keep it private. Use `noaa_climate_dataframe_describe` to confirm the staged columns. Query the full table with `noaa_climate_dataframe_query` and count non-null observations alongside any aggregate. In a column such as `TMAX_ATTRIBUTES`, the second comma-separated field is the quality flag. Missing attributes leave quality unknown. Without a canvas, follow `nextOffset` until the series ends.

To investigate weather around a storm, use the event's valid local calendar dates to scope a CDO search. Check whether its geography is a county or a forecast zone. A county event carries `cdoLocationId`, the location ID that `noaa_climate_find_stations` takes; use it before searching by name, and do not treat a forecast-zone name as a county. When it is absent (zone and marine rows, Alaska, the territories) or CDO returns no stations for it, search stations with `extent` around the event's coordinates instead. CDO's county catalog can disagree with the export: CDO still lists Oglala Lakota County, SD under its former name, Shannon County (46113), while the export writes 46102. If dates or geography cannot be resolved, state that limitation rather than inventing a join. Nearby station observations provide context, not proof of conditions at every point along an event's path.

For a storm-system investigation, follow a returned episode with `noaa_climate_search_storm_events`. Resolve narrative references within their response page; do not carry a page-local narrative reference into another page. For an interval spanning years, search the relevant annual exports rather than assuming date bounds expand the selected export.
