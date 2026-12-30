<div align="center">
  <h1>@cyanheads/noaa-climate-mcp-server</h1>
  <p><b>Search NOAA climate stations and datasets, fetch historical weather observations via MCP. STDIO or Streamable HTTP.</b>
  <div>18 Tools (17 enabled by default) • 2 Data Resources • 1 Skill</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.11.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/noaa-climate-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/noaa-climate-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/noaa-climate-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/noaa-climate-mcp-server/releases/latest/download/noaa-climate-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22noaa-climate-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fnoaa-climate-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://noaa-climate.caseyjhand.com/mcp](https://noaa-climate.caseyjhand.com/mcp)

</div>

---

## Overview

Historical weather and climate records from NOAA: station observations from Climate Data Online, keyless NCEI Daily Summaries and LCDv2 Hourly Observations, official city Daily Records (RCC-ACIS / ThreadEx), NCEI Climate at a Glance area averages and trends, 1991–2020 U.S. Climate Normals, the Storm Events Database, and Billion-Dollar Weather and Climate Disasters. Find stations, pull daily or hourly observations in the units you want, query homogenized area trends or official city records, read a station's current normals, and look up storm damage or disaster costs.

### Tools

| Tool | Description |
|:---|:---|
| `noaa_climate_list_datasets` | List available CDO datasets with IDs, names, and temporal coverage |
| `noaa_climate_list_data_categories` | List data category groups (Temperature, Precipitation, Wind, etc.) |
| `noaa_climate_list_data_types` | List specific measurement labels (TMAX, TMIN, PRCP, SNOW, etc.) by dataset or category |
| `noaa_climate_list_location_categories` | List the 12 location categories that scope location search |
| `noaa_climate_find_locations` | Search geographic locations by category (states, cities, counties, zip codes, climate regions), with an optional name filter |
| `noaa_climate_find_stations` | Search weather stations by location, bounding box, dataset, and data type |
| `noaa_climate_get_station` | Fetch full metadata for a single station by ID |
| `noaa_climate_fetch_data` | Fetch historical observation records for a dataset and date range |
| `noaa_climate_get_daily_summaries` | Read multi-year daily observations at one station without a CDO token |
| `noaa_climate_get_hourly_observations` | Read sub-daily (METAR/SPECI/synoptic/SAO) observations at one station in local standard time without a token |
| `noaa_climate_get_daily_records` | Query official city daily weather records (calendar-date or all-time highs, lows, rain, snow) from RCC-ACIS / ThreadEx without a token |
| `noaa_climate_get_area_climate` | Fetch NCEI Climate at a Glance homogenized area-averaged time series, ranks, and decadal trends without a token |
| `noaa_climate_dataframe_describe` | Inspect a staged daily or hourly series and its SQL column types |
| `noaa_climate_dataframe_query` | Run read-only DuckDB SQL across the full staged series |
| `noaa_climate_dataframe_drop` | Delete a staged series from this server (opt-in) |
| `noaa_climate_get_normals` | Read one station's 1991–2020 U.S. Climate Normals — monthly, daily, hourly, or annual/seasonal — with completeness flags |
| `noaa_climate_search_storm_events` | Search the NCEI Storm Events Database for one year — tornadoes, hail, floods, hurricanes, with damage, casualties, narratives, and the county's CDO location ID |
| `noaa_climate_get_billion_dollar_disasters` | Query NOAA's retired 1980–2024 Billion-Dollar Weather and Climate Disasters archive — CPI-adjusted costs and deaths per disaster, or per-year totals by disaster class |

### Resources

| Resource | Description |
|:---|:---|
| `noaa://datasets` | All CDO datasets with IDs and temporal coverage — injectable context for orienting an agent before querying data |
| `noaa://stations/{stationId}` | Station metadata by ID — name, coordinates, elevation, and data coverage date range |

### Agent skill

[noaa-climate-guide](skills/noaa-climate-guide/SKILL.md) covers historical comparisons, area averages, hourly observations, official daily records, coverage checks, observation quality, and storm-to-station investigation. It ships with plugin, npm, Docker, and MCPB installs and is served through the MCP Skills extension and a skill resource alongside the two data resources.

## Capability reference

Every CDO `stationId` input, including the station resource, trims surrounding whitespace and uppercases the namespace. Copy mixed-case station IDs as listed. For example, the bare alias `US10sher026` works in observation filters even though CDO has no station-detail record for it. Only a payload written entirely in lowercase is uppercased. Bare 11-character GHCN IDs (`USW00024233`) become `GHCND:USW00024233`. Namespaced IDs such as `COOP:454769`, `NEXRAD:KATX`, and unfamiliar nonempty namespace/payload pairs remain accepted; ambiguous bare IDs are rejected. Tools disclose changes in a notice; the resource returns the canonical station ID. Syntax does not establish that a station exists.

`noaa_climate_get_normals`, `noaa_climate_get_daily_summaries`, and `noaa_climate_get_hourly_observations` take a GHCN-Daily ID only, bare or with a `GHCND:` prefix, and send the bare form: NCEI matches IDs case-sensitively, so an ID written entirely in lowercase is uppercased and a mixed-case legacy ID such as `US10adam002` goes as written. Other namespaces such as `COOP:454769` are rejected rather than returning an empty result. `noaa_climate_get_daily_records` accepts either a ThreadEx ID (`DENthr`, `PFIP1thr`) or a GHCN-Daily ID (`USW00024233` or `GHCND:USW00024233`), rejecting other namespaces.

On read-only tools, optional string, enum, and array parameters sent as empty strings (`""`) by form-based clients are treated as unset while whitespace-only strings and invalid non-empty values still fail validation. `noaa_climate_fetch_data`, `noaa_climate_get_normals`, `noaa_climate_get_daily_summaries`, and `noaa_climate_get_hourly_observations` also accept common NCEI and result field aliases (`station`, `dataTypes`, `datatype`, plus `stations`, `locations`, and `dataset` on `noaa_climate_fetch_data`); passing both a canonical key and its alias is rejected.

### `noaa_climate_list_datasets` <sub>tool</sub>

- No required inputs; optional data type, location, station, and date-range filters; `limit` 1–1000 (default 25) with `offset`, sortable by `id`, `name`, `mindate`, `maxdate`, or `datacoverage`
- Returns each dataset's ID, name, and date span — GHCND (daily, 1763–present), GSOM (monthly), GSOY (annual), NORMAL_DLY/MLY/ANN/HLY (the superseded 1981–2010 normals; `noaa_climate_get_normals` serves 1991–2020)
- Date filters check timestamp order first, then compare inclusive UTC calendar days. A start at noon on a dataset’s final day still matches. Counts and pages reflect overlap across the complete catalog matching the other filters.

---

### `noaa_climate_list_data_categories` <sub>tool</sub>

- Optional dataset, location, station, and date-range filters; `limit` 1–1000 (default 25) with `offset`, sortable by `id` or `name`
- Returns the 42 measurement categories (Temperature, Precipitation, Wind, Pressure, Sunshine, and more), whose IDs narrow `noaa_climate_list_data_types` as `datacategoryId`

---

### `noaa_climate_list_data_types` <sub>tool</sub>

- Filter by `datasetId` (e.g. `GHCND`) or `datacategoryId` (e.g. `TEMP`); `limit` 1–1000 (default 25) with `offset`
- Returns the datatype IDs `noaa_climate_fetch_data` takes — common GHCND types are `TMAX`, `TMIN`, `PRCP`, `SNOW`, `SNWD`, `AWND` — with coverage and date range when CDO carries them

---

### `noaa_climate_list_location_categories` <sub>tool</sub>

- Pagination and sort only: `limit` 1–1000 (default 25) with `offset`, sortable by `id` or `name`
- Returns the 12 category IDs `noaa_climate_find_locations` accepts as `locationCategoryId`: `CITY`, `ST`, `CNTY`, `CNTRY`, `ZIP`, `US_TERR`, `CLIM_REG`, `CLIM_DIV`, `HYD_ACC`, `HYD_CAT`, `HYD_REG`, `HYD_SUB`

---

### `noaa_climate_find_locations` <sub>tool</sub>

- `locationCategoryId` scopes the search (e.g. `ST` returns all 51 states); optional `datasetId`, `datacategoryId`, and date-range filters; `limit` 1–1000 (default 25) with `offset`
- Returns the location IDs `noaa_climate_find_stations` and `noaa_climate_fetch_data` take — `FIPS:37`, `CITY:US530018`, `ZIP:98101`
- `nameContains` adds a substring match ignoring case, accents, curly versus straight quotes, common dash variants and repeated whitespace. Leading and trailing spaces matter. Search within one category of at most 4,000 locations (every category but `ZIP`); it fails as `name_filter_requires_category` without a category and `name_filter_category_too_large` past the cap.

---

### `noaa_climate_find_stations` <sub>tool</sub>

- Filter by `locationId`, `extent` (lat/lon bounding box), `datasetId`, `datatypeId` (array), and date range; `limit` 1–1000 (default 25) with `offset`
- `extent` is `minLat,minLon,maxLat,maxLon`: four finite signed decimal or scientific numbers, with surrounding whitespace allowed, latitude within ±90 and longitude within ±180. Equal coordinates work; reversed axes return no matches and are forwarded unchanged, without antimeridian wrapping.
- Returns station IDs (`GHCND:USW00024233`, `COOP:010008`), names, coordinates, elevation, and data-coverage dates — the IDs feed `noaa_climate_fetch_data` as `stationId`

---

### `noaa_climate_get_station` <sub>tool</sub>

- Single required input: `stationId`, from `noaa_climate_find_stations`; the tool form of the `noaa://stations/{stationId}` resource
- Returns name, coordinates, elevation, and the full data-coverage date range; fails as `not_found` when a well-formed ID resolves to nothing

---

### `noaa_climate_fetch_data` <sub>tool</sub>

- Requires `datasetId`, `startDate`, `endDate`; optional `stationId`, `locationId`, `datatypeId` arrays. The span cap is 1 year for GHCND, PRECIP_15, PRECIP_HLY, NORMAL_DLY, NORMAL_HLY, NEXRAD2, NEXRAD3 and 10 years for GSOM, GSOY, NORMAL_MLY, NORMAL_ANN; any `NORMAL_*` dataset takes `startDate=2010-01-01` / `endDate=2010-12-31`. The `NORMAL_*` datasets are the superseded 1981–2010 normals; read 1991–2020 with `noaa_climate_get_normals`, and a notice on `NORMAL_*` pages says so.
- For multiple years at one GHCND station, use `noaa_climate_get_daily_summaries` when it covers the measurements you need.
- Returns flat observation records plus an `effectiveQuery` echo; `date_range_exceeded` names the latest `maxEndDate` CDO will accept. The encoded query ceiling is 4000 characters; longer queries fail as `validation_error` before any request. Reduce `stationId`, `locationId`, and `datatypeId` filters and make separate calls. Filters are never discarded or automatically split.
- Request `units: "metric"` or `"standard"`. Omission preserves NOAA's raw values and adds dataset-specific guidance, including on empty pages. Examples: GHCND `TMAX`/`TMIN` use tenths °C, `PRCP` tenths mm, and `SNOW`/`SNWD` whole mm; GSOM/GSOY temperature and precipitation use °C/mm; NORMAL_* temperature normals use tenths °F, degree days whole °F-days, and precipitation normals hundredths inches; PRECIP_HLY `HPCP` and PRECIP_15 `QPCP` use hundredths inches. Units and scale depend on datatype; these examples do not describe wind, direction, counts, percentages, or every snow datatype. See [NOAA's dataset documentation](https://www.ncei.noaa.gov/pub/data/cdo/documentation/).
- Under `units=metric`, CDO converts some `NORMAL_*` degree days, diurnal temperature ranges, and standard deviations as if they were temperatures, so the numbers are wrong: `-HTDD-NORMAL`, `-CLDD-NORMAL`, `-GRDD-TB4886`, `-GRDD-TB5086`, and `-DUTR-NORMAL` on NORMAL_MLY and NORMAL_ANN; `-STDDEV` on NORMAL_MLY; `-DUTR-NORMAL` and `-STDDEV` on NORMAL_DLY. Values are kept as CDO returned them and a notice names the affected datatypes. To recover them, omit `units` and convert the raw values: degree days are whole °F-days (×5/9 for °C-days), and ranges and standard deviations are tenths °F (×1/18 for °C). `units=standard` is no substitute, since it leaves the seasonal ranges unscaled.
- `NORMAL_*` pages can carry NCEI special-value codes: `-9999` missing or insufficient data, `-7777` a non-zero value that would round to zero, `-6666` parameter undefined, `-4444` year-round frost-freeze risk. They are not measurements and are kept as CDO returned them, with a notice naming the datatypes that carry them.
- Legacy normals pages identify CDO’s unscaled winter precipitation and affected precipitation day counts. Daily month-to-date and year-to-date precipitation under `metric` are in centimeters. For the daily precipitation percentiles, the notice identifies the insufficient-occurrences code in the unit system requested. If CDO returns HTTP 500 for an unfiltered `NORMAL_ANN` request with `units=metric`, try omitting `units`, setting `units=standard`, or narrowing `datatypeId`.
- PRECIP_HLY `HPCP` and PRECIP_15 `QPCP` missing sentinels become `missing: true` with `value` omitted: `99999` without units, `999.99` standard, or `25399.75` metric. Rows, raw `attributes`, order, totals, and offsets remain intact. Zero, trace, and accumulation-end measurements remain values; flags alone do not mark a row missing. A notice counts missing observations on this page.
- GHCND `attributes` remain raw and are also decoded as `flags: { measurement, quality, source, observationTime }`. Explicit blank slots and leading-zero times are preserved; absent trailing positions remain omitted. A nonblank `quality` means the observation failed a quality check. A notice counts those rows on this page; numeric values remain available for callers to decide how to aggregate them. GSOM and GSOY keep raw attributes and decode supported elements into `source` and, for extremes, `dayOfOccurrence` (`DD` monthly, `MMDD` yearly). GSOM can also report `daysMissing`, which counts missing or flagged days. Unreported slots are omitted. See [GHCND's flag layout](https://www.ncei.noaa.gov/pub/data/cdo/documentation/GHCND_documentation.pdf).

---

### `noaa_climate_get_daily_summaries` <sub>tool</sub>

Read one station’s GHCN-Daily record from the [NCEI Access Data Service](https://www.ncei.noaa.gov/support/access-data-service-api-user-documentation) without a token. For example, this request covers 24 years in Phoenix.

```json
{"stationId":"USW00023183","startDate":"2000-01-01","endDate":"2023-12-31","datatypeId":["TMAX"],"units":"standard"}
```

- Both dates are inclusive (`YYYY-MM-DD`). Request one or more of `TMAX`, `TMIN`, `PRCP`, `SNOW`, `SNWD` and `AWND`. Set `units` to `metric` or `standard`, or omit it for native scales. Read `unitLabels` before comparing values.
- `results` contains one row per returned date, oldest first. Missing measurements are absent. Each reported measurement retains its value and available raw attributes and decoded flags. A nonblank quality flag marks a failed check. The notice counts failures on the current page.
- `limit` counts dates (default 25, maximum 1000). Start at `offset` 0 and use `nextOffset` while `hasMore` is true. `totalCount` covers the full series. With DuckDB enabled, a series longer than the applied limit stages once at `offset` 0 and returns a private `canvas_id` and `table` for all dates; follow-up pages omit them, and if staging fails or hits the active canvas cap, the page still returns with a notice to continue paging with `nextOffset`.

---

### `noaa_climate_get_hourly_observations` <sub>tool</sub>

Read sub-daily (METAR `FM-15`, special `FM-16`, synoptic `FM-12`, and historical `SAO`) weather observations at one station from NCEI Local Climatological Data Version 2 (`doi:10.25921/96dw-mb77`) without a token. Covers about 24,000 global stations (USW, USC, and international 11-character IDs such as `USW00024233` or `JAI0000RJTT`) with a typical 2–3 week publication lag.

- `startDate` and `endDate` accept inclusive `YYYY-MM-DD` (anchored at `T00:00:00` through `T23:59:59`) or `YYYY-MM-DDTHH:MM:SS` in station local standard time (`timeScale: "local_standard_time"`, no timezone suffix). `SOD` and `SOM` summary rows are dropped while DST duplicate timestamps remain in ascending order.
- Omit `datatypeId` for the 8 core elements (`HourlyDryBulbTemperature`, `HourlyDewPointTemperature`, `HourlyRelativeHumidity`, `HourlyWindSpeed`, `HourlyWindGustSpeed`, `HourlyWindDirection`, `HourlyVisibility`, `HourlyPrecipitation`), or select from the 17 verified LCDv2 elements to add wet-bulb temperature, atmospheric pressures, three-hour pressure change/tendency, `HourlySkyConditions`, `HourlyPresentWeatherType`, or raw `REM`. `units` defaults to `metric` (`°C`, `m/s`, `km`, `mm`, `hPa`, `100 m` cloud base) and supports `standard` (`°F`, `mph`, `mi`, `in`, `inHg`, `100 ft` cloud base); `unitLabels` reports the verified scale for each numeric or coded field.
- Special codes `T` (trace), `*` (erroneous), and `VRB` (variable wind direction) omit `value` rather than coercing to `0`. Trailing `V` (variable visibility) and `s` (suspect) keep numeric `value` alongside `variable`/`suspect` flags and `raw`. The page notice counts suspect and erroneous cells on the current page. An empty response can reflect an out-of-coverage station, an empty window, publication lag, or a case-sensitive station ID mismatch.
- `limit` counts observations (default 25, maximum 1000) with 0-based `offset`, `hasMore`, `nextOffset`, and `totalCount`. With DuckDB enabled, a series longer than the applied limit stages once at `offset` 0 into `hourly_observations` (`TIMESTAMP` `date` in local standard time, `DOUBLE` numeric columns plus `VARCHAR` `<Field>_RAW`) and returns `canvas_id` and `table`; follow-up pages omit them, and staging or capacity failures degrade to a paging notice.

---

### `noaa_climate_get_daily_records` <sub>tool</sub>

Query official daily weather extremes — `recordHigh`, `lowestHigh`, `recordLow`, `highestLow`, `maxPrecipitation`, and `maxSnowfall` — from NOAA/RCC-ACIS Web Services (`StnData`) in a single keyless request.

- Pass `city` and a two-letter US `state` postal code to match against the bundled 428-station ThreadEx v21.2 catalog of multi-station historical city threads (stitching pre-relocation downtown and airport records), or pass `stationId` directly for a ThreadEx ID (`DENthr`, `PFIP1thr`) or an 11-character GHCN-Daily ID (`USW00024233` or `GHCND:USW00024233`). Multi-station cities (for example New York, Dallas, Seattle, and Los Angeles) fail as `ambiguous_city` listing every candidate `stationId` instead of guessing.
- Pass `month` and `day` for calendar-date extremes across all available years (February 29 supported; Gregorian calendar dates validated), or omit both for all-time single-day extremes over the period of record.
- Values stay in native ACIS units (`°F` for temperature, `in` for precipitation and snowfall). Multi-day accumulated (`"A"`-suffixed) totals are excluded from single-day extremes and counted in `validDateRange` and the notice. `isThreaded` distinguishes a ThreadEx multi-station thread from a single GHCN-Daily station.
- In all-time mode, `tiesTruncated: true` marks ties that hit ACIS's 100-date summary cap, and ACIS `smry` ranks trace (`"T"`) with `0.0` (so `0` cannot distinguish zero from trace). Calendar-date mode distinguishes trace via `trace: true` with `value` omitted.

---

### `noaa_climate_get_area_climate` <sub>tool</sub>

Fetch homogenized area-averaged climate time series, dual competition ranks (`rankHighest`, `rankLowest`), ties, extremes, and OLS linear trend per decade from NCEI Climate at a Glance (`doi:10.7289/V5M32STR` for U.S. scopes; Global Time Series for `globe`) without a token. Use this instead of averaging individual station series from `noaa_climate_fetch_data`.

- Six scopes via CDO location IDs or `globe`: Contiguous U.S. (`FIPS:US`, 48 states plus DC excluding Alaska and Hawaii), NOAA climate regions (`CLIM:101` through `CLIM:109`), states (e.g., `FIPS:53` for Washington, `FIPS:11` for DC), climate divisions (e.g., `CLIM:5303`, translating CDO FIPS state codes internally to nClimDiv), counties (e.g., `FIPS:53033` for King County, WA; `FIPS:11001` for DC), and global land-and-ocean (`globe`). District of Columbia (`FIPS:11` and `FIPS:11001`) routes to NCEI's county series `MD-511`; U.S. territories are not covered.
- Period of record starts in 1895 for CONUS and DC, 1925 for Alaska, 1991 for Hawaii, 1850 for global temperature, and 1979 for global precipitation. Base periods are 1901–2000 (CONUS/DC, regions, and global `tavg`), 1925–2000 (Alaska), and 1991–2020 (Hawaii and global `pcp`).
- Parameters are `tavg`, `tmax`, `tmin`, `pcp`, `hdd`, `cdd`, and `pdsi`. `globe` supports only `tavg` (°C departures without an absolute `value`) and `pcp` (mm); Alaska and Hawaii exclude `hdd`, `cdd`, and `pdsi`; `pdsi` requires `months=1`. Ending `month` is 1–12 (`0` is excluded), window `months` is 1–60 (default 1; `months=12` with `month=12` is the calendar year), and optional `year` selects the summarized year (defaulting to the latest valid year). `hdd`, `cdd`, and `pdsi` omit `units` because NCEI states the scale in `title`. Recent monthly values are provisional and subject to revision.

---

### `noaa_climate_dataframe_describe` <sub>tool</sub>

Pass a staged daily or hourly result’s `canvas_id` to inspect the table name (`daily_summaries` or `hourly_observations`), row count, columns, and types. The ID grants access on the server process that issued it. If it expires or the process restarts, request the daily or hourly series again.

---

### `noaa_climate_dataframe_query` <sub>tool</sub>

Send the same `canvas_id` with read-only `sql`, for example `SELECT count(*) AS dates, count(TMAX) AS observations FROM daily_summaries` or `SELECT count(*) AS rows, count(HourlyDryBulbTemperature) AS temps FROM hourly_observations`. Missing values are SQL nulls. Check the raw `TMAX_ATTRIBUTES` quality slot in `daily_summaries`, or `<Field>_RAW` flags (`T`, `*`, `VRB`, `V`, `s`) in `hourly_observations`, before aggregating. If the result is truncated, aggregate or page the SQL query with a stable `ORDER BY`, `LIMIT` and `OFFSET`.

---

### `noaa_climate_dataframe_drop` <sub>tool</sub>

When enabled, this removes the entire local canvas for a `canvas_id` (whether staged from daily summaries or hourly observations). Every holder loses access. Upstream NOAA records remain unchanged.

---

### `noaa_climate_get_normals` <sub>tool</sub>

- No token required; reads NCEI's Access Data Service, not CDO. Takes one GHCN-Daily `stationId` per call (`USW00024233`), a `granularity` (`monthly`, `daily`, `hourly`, or `annualseasonal`), optional `datatypeId` (1–1000 IDs held to the granularity's prefix), `month` (1–12), `limit` 1–1000 (default 100), and `offset`
- The tool validates every entry, trims and uppercases IDs, then queries the first 50 distinct IDs in order. If `omittedDatatypeIds` is present, send those IDs as `datatypeId` in batches of up to 50, starting each at offset 0. Paging and `effectiveQuery` cover only the queried IDs. The response lists omissions even on empty pages.
- Returns NOAA's current 1991–2020 U.S. Climate Normals as flat records, one datatype on one row, with an `effectiveQuery` echo. `date` is NCEI's row key with no year (`"01"`, `"01-31"`, `"01-01T00:00:00"` in local standard time) and is absent for `annualseasonal`. Defaults: monthly and annual/seasonal read average, maximum, and minimum temperature, precipitation, and snowfall (`MLY-TAVG-NORMAL`, `ANN-PRCP-NORMAL`, and so on); daily reads `DLY-TAVG-NORMAL`, `DLY-TMAX-NORMAL`, `DLY-TMIN-NORMAL`; hourly reads `HLY-TEMP-NORMAL` and `HLY-DEWP-NORMAL`. NCEI's documentation for each product lists the other datatypes: degree days, standard deviations, percentiles, frost dates.
- `hourly` requires `month`, since a full year is 8,760 rows per datatype; `annualseasonal` rejects it, and its seasons are the `DJF-`, `MAM-`, `JJA-`, and `SON-` datatype prefixes. `daily` with a `month` narrows to that month and February includes `02-29`.
- Values stay in NCEI's native units and are never converted: the tool does not send `units`, because the service's conversion is wrong for some datatypes. `unit` is labeled for temperature and dew point (`°F`), precipitation and snowfall (`in`), base-65 heating and cooling degree days (`°F-days` on the monthly, daily, seasonal, and annual `-HTDD-NORMAL` and `-CLDD-NORMAL`), and hourly sea-level pressure (`hPa` on `HLY-PRES-NORMAL`, `HLY-PRES-10PCTL`, and `HLY-PRES-90PCTL`; NCEI's documentation says inches of mercury, but the values are hPa); any other datatype has none, degree days at other bases included, and a notice links NCEI's documentation.
- Each record carries NCEI's `completeness` flag and `years` of data: `S` is a standard normal, while `R`, `P`, and `E` are built from fewer years or estimated from nearby stations. A notice counts the non-standard records on the page. NCEI's `-9999` special value becomes `missing: true` with `value` omitted, and its `measurementFlag` is relayed.
- About 15,600 stations carry monthly, daily, and annual/seasonal normals and about 470 carry hourly; precipitation-only stations carry no temperature normals. NCEI answers an unknown station and a station without normals alike, so both return a successful empty result whose notice points to `noaa_climate_get_station` and `noaa_climate_find_stations`. When the ID was written with a lowercase letter, the notice also names its case as a cause: NCEI matches IDs case-sensitively, the ID should be passed exactly as `noaa_climate_find_stations` lists it, and `noaa_climate_get_station` cannot resolve the mixed-case legacy CoCoRaHS IDs (about 290 stations with normals). A requested datatype no row carries is named in the notice while the rest return.
- Fails as `validation_error` (a datatype outside the granularity's prefixes, `month` missing for `hourly` or given for `annualseasonal`, or a parameter NCEI rejected), `service_unavailable` (unreachable, a server error other than 504, or a body that is not JSON rows), or `rate_limited`. A 504 and a request that times out, its 45-second deadline included, fail with the `Timeout` code and no declared reason, as on the CDO tools.

---

### `noaa_climate_search_storm_events` <sub>tool</sub>

- No token required; `year` selects one export (1950 through the current partial year); filter by `episodeId` (exact digit string from a returned event; whitespace is trimmed, blank means unset, leading zeros remain significant), `state` (the full NCEI name, e.g. `"FLORIDA"`), `countyFips` (five digits, optionally behind `FIPS:`, e.g. `"53043"`), `eventType`, `minTorFScale`, `month`, `startDate`/`endDate`, and `minDamageInUsd`; page ceiling 100 (default 10) with `offset`
- `state` and `eventType` match whole labels after normalizing case, accents, curly quotes, common dash variants and whitespace. Results preserve NOAA’s spelling.
- Events carry `stateFips` and `czFips` (NCEI's codes, zero-padded to two and three digits), `wfo` (the NWS forecast office), `beginLocation` (the place NWS measures the start from, not the start point), and `endLatitude`/`endLongitude` (a tornado's track end), each omitted when NCEI left the cell blank. `cdoLocationId` (`FIPS:53043` for Lincoln County, WA) is the `locationId` that `noaa_climate_find_stations` and `noaa_climate_fetch_data` take. It appears only on county rows (`countyOrZoneType` `C`) in DC and every state but Alaska, whose county rows carry NWS zone numbers; zone and marine rows and the territories (NCEI writes them as `96`–`99`) have none.
- `minTorFScale` accepts grades 0–5. It selects Tornado rows with a reported F or EF rating at least that high. An unknown rating is excluded even at 0. The response preserves the original scale.
- `countyFips` selects exactly the events whose `cdoLocationId` it names, ANDed with the other filters and applied before damage accounting, totals, and paging. A county whose events were filed under forecast zones returns nothing, and the zero-match notice says so. CDO's county catalog can lag Census changes: the export writes Oglala Lakota County, SD as 46102 while CDO still lists it under its former name, Shannon County (46113), so when CDO returns no stations for a `cdoLocationId`, search stations by `extent` around the event coordinates.
- Optional `startDate`/`endDate` are real `YYYY-MM-DD` dates and match inclusive event-span overlap before damage accounting, totals, and pagination. One-sided, equal, and cross-year intervals work; only `year` selects the export. Active date bounds exclude missing, invalid, or reversed source spans; without bounds those rows remain visible. `appliedDateRange` echoes supplied bounds on both surfaces. Reversed request dates fail as `invalid_date_range` before downloading.
- Each distinct episode narrative appears once in `episodeNarratives`, linked from events by `episodeNarrativeRef`; individual `eventNarrative` text stays on each event. Rendered narratives preserve literal punctuation and line breaks. Optional local ISO `beginDate`/`endDate` values can feed CDO date filters alongside the unchanged NCEI date-time and timezone fields.
- Damage arrives as the raw magnitude-suffixed string (`"1.20M"`) and a parsed dollar amount, omitted rather than zeroed when NCEI reported none; a zero-match response names the event types and states the year contains
- Fails as `year_unavailable` when NCEI publishes no file for the year, and `malformed_export` when a downloaded file is not the expected table

---

### `noaa_climate_get_billion_dollar_disasters` <sub>tool</sub>

- Individual disasters by default, or `summary=true` for per-year counts and costs by disaster class; filter by `startYear`/`endYear`, `disasterType` (one of seven NCEI classes), `minCostInUsd`, and `state` (two-letter postal code); `limit` 1–100 (default 50) with `offset`
- Use a two-letter postal code such as `CA`. A missing state file returns `unknown_state`. A missing national file (including explicit `US`) or an HTML outage page returns `service_unavailable`.
- Every cost is whole US dollars whatever unit the export declares (echoed as `declaredCostUnit`); a `state` scope reports national costs (`costBasis: "national"`) and binned per-year `costRangeInUsd`
- NOAA retired the product after 2024; the 1980–2024 archive remains available with no later years added. `coveredYears` reports the span actually present in the selected export. DC’s event file has a valid header and no rows, so it returns zero events without `coveredYears`. Its annual summaries remain available. Every successful response carries this archive notice alongside any clamp or paging guidance.
- CPI-adjusted costs preserve the archived export’s adjustment; the server does not rebase them to current prices or infer a CPI base year.

---

### `noaa://datasets` <sub>resource</sub>

- All CDO datasets as `application/json` — IDs, names, temporal coverage
- Equivalent to `noaa_climate_list_datasets` with no filters and a high limit — injectable, zero-fetch context

---

### `noaa://stations/{stationId}` <sub>resource</sub>

- `stationId` from `noaa_climate_find_stations`; the resource form of `noaa_climate_get_station`
- Returns station metadata; fails as `not_found` when a well-formed ID resolves to nothing

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

NOAA-specific:

- Full CDO API v2 coverage — datasets, data categories, data types, locations, stations, and observations — plus seven keyless data tools across five separate NCEI and RCC-ACIS sources: daily observations, LCDv2 hourly observations, and 1991–2020 climate normals (Access Data Service), homogenized area averages and trends (Climate at a Glance), official city daily records (RCC-ACIS / ThreadEx), and two bulk-CSV corpora, severe-weather events (Storm Events Database) and billion-dollar disaster costs
- Client-side date-range validation enforced per dataset before hitting the API, reporting the exact upstream limit back to the caller
- Discovery date intervals reject `startDate > endDate` before any request, with `validation_error` and a hint to swap the values. Equal and single-ended dates remain valid; compact `YYYYMMDD`, unpadded dashed dates, and fractional-second datetime forms are compared at full precision.
- Unit conversion via CDO's `units` parameter, with datatype-qualified guidance when raw values are requested
- CDO's own rejection message is recovered and surfaced — an over-long date range, malformed date, or missing parameter reports the reason CDO gave instead of a bare status line
- Billion-Dollar Disasters costs are converted to whole US dollars from whichever unit each NCEI export declares in its own preamble, since the unit differs by export

Agent-friendly output:

- Paginated results across every list and search tool — zero-based `offset` in inputs and returned metadata. Locally filtered dataset and location views synthesize metadata from the filtered results; other CDO pages preserve absent upstream metadata. Coordinates and coverage retain upstream precision; coverage text uses raw fractions labeled 0–1.
- Positive integer read limits are clamped to the page ceiling: 1000 for CDO, daily summaries, hourly observations, and climate normals, 100 for Storm Events and Billion-Dollar Disasters. A notice names the requested and applied limits alongside any empty-page or exhaustion guidance; use the applied limit to advance `offset`. Each clamp is logged and counted as `noaa.pagination.limit_clamped`. Normals datatype clamps are counted separately as `noaa.normals.datatypes_clamped`.
- Station, location, and dataset IDs flow naturally between tools — find a location, find stations in it, fetch data from those stations
- Structured error contracts with typed `reason` codes and recovery hints — agents branch on data, not string parsing
- Damage and cost fields are honest about upstream gaps — an unreported NCEI figure is omitted rather than reported as a confirmed zero

## Getting started

Connect to the hosted instance, no install:

```sh
claude mcp add --transport http noaa-climate-mcp-server https://noaa-climate.caseyjhand.com/mcp
```

Or run it locally:

```sh
claude mcp add noaa-climate-mcp-server -- npx -y @cyanheads/noaa-climate-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "noaa-climate-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/noaa-climate-mcp-server"]
    }
  }
}
```

Get a free [NOAA CDO API token](https://www.ncdc.noaa.gov/cdo-web/token) for CDO requests; daily summaries, hourly observations, official daily records, area climate averages, 1991–2020 climate normals, Storm Events, and Billion-Dollar Disasters need no token. For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

Server-specific configuration uses Zod schemas in `src/config/server-config.ts`. The page-limit policy is validated at startup; the CDO token is required when a CDO request runs. Key environment variables:

| Variable | Description | Default |
|:---|:---|:---|
| `NOAA_CDO_TOKEN` | **Required for CDO.** Obtain free at [ncdc.noaa.gov/cdo-web/token](https://www.ncdc.noaa.gov/cdo-web/token); daily summaries, hourly observations, official daily records, area climate averages, 1991–2020 climate normals, Storm Events, and Billion-Dollar Disasters need no token | — |
| `NOAA_CLAMP_LIMITS` | `true` clamps oversized pages and accepts up to 1000 normals IDs. `false` rejects oversized pages and more than 50 raw normals IDs. Only the exact strings `true` and `false` are accepted. Other nonempty values fail startup. Restart after changing this setting. | `true` |
| `CANVAS_PROVIDER_TYPE` | Set `duckdb` for SQL over multi-page daily summaries (`daily_summaries`) and hourly observations (`hourly_observations`) on npm, Docker, or source installs. The portable MCPB omits native bindings and uses paging. | `none` |
| `NOAA_ENABLE_DATAFRAME_DROP` | Set `true` to register canvas deletion for staged `daily_summaries` or `hourly_observations` series. Requires DuckDB to delete a series. | `false` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http` | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port | `3010` |
| `MCP_HTTP_ENDPOINT_PATH` | HTTP endpoint path where the MCP server is mounted | `/mcp` |
| `MCP_SESSION_MODE` | HTTP session posture: `stateful`, `stateless`, or `auto`. Ships as `stateless` — no tool asks the caller for input mid-handler | `stateless` |
| `MCP_PUBLIC_URL` | Public origin override for TLS-terminating reverse-proxy deployments | none |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth` | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.) | `info` |
| `MCP_GC_PRESSURE_INTERVAL_MS` | Opt-in Bun-only forced-GC pressure loop (ms). Try `60000` if heap growth is observed under sustained HTTP load. | `0` (disabled) |
| `STORAGE_PROVIDER_TYPE` | Storage backend: `in-memory`, `filesystem`, `supabase`, `cloudflare-kv/r2/d1` | `in-memory` |
| `OTEL_ENABLED` | Enable OpenTelemetry | `false` |
| `MCP_USAGE_REPORTING` | Set to `true` to send a daily summary of tool-call counts, failure types, and latency. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | OTLP base URL; traces go to `/v1/traces` and metrics to `/v1/metrics`. Nothing is exported without it | none |
| `LOG_TOOL_FAILURE_PAYLOADS` | Log each failed tool call's arguments and result, redacted by key name and capped at `LOG_TOOL_FAILURE_PAYLOAD_MAX_BYTES` (default `16384`). A secret inside a free-form value is not redacted. | `false` |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports are **off by default**. Set `MCP_USAGE_REPORTING=true` to opt in. A `DO_NOT_TRACK` value other than `0`, `false`, `no`, or `off` keeps reports off.

When enabled, the server sends tool-call counts, failure types, latency, server and runtime versions, OS, and CPU architecture to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown. Reports identify the installation by a keyed hash of a random ID and exclude argument values, results, error messages, environment values, and hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Prerequisites

- [Bun v1.5.0](https://bun.sh/) or higher (or Node.js ≥24.0.0).
- A free [NOAA CDO API token](https://www.ncdc.noaa.gov/cdo-web/token) for CDO requests; daily summaries, hourly observations, official daily records, area climate averages, 1991–2020 climate normals, Storm Events, and Billion-Dollar Disasters need no token.

### Source installation

```sh
git clone https://github.com/cyanheads/noaa-climate-mcp-server.git
cd noaa-climate-mcp-server
bun install
cp .env.example .env
# Set NOAA_CDO_TOKEN in .env for CDO requests.
```

### Local development

- **Build and run the production version**:

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:http
  # or
  bun run start:stdio
  ```

- **Run checks and tests**:
  ```sh
  bun run devcheck  # Lints, formats, type-checks, and more
  bun run test      # Runs the test suite
  bun run test:live # Opt-in: resolves every documented example identifier against the live CDO API
  ```

### Docker

```sh
docker build -t noaa-climate-mcp-server .
docker run --rm -e NOAA_CDO_TOKEN=your-token-here -p 3010:3010 noaa-climate-mcp-server
```

The Dockerfile defaults to HTTP transport, stateless session mode, and logs to `/var/log/noaa-climate-mcp-server`. OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`). Eighteen tools (17 enabled by default) across datasets, locations, stations, observations, daily/hourly series, official city records, area climate averages, SQL, climate normals, storm events, and disaster costs. |
| `src/mcp-server/resources` | Resource definitions. Datasets catalog and station metadata resources. |
| `src/services/cdo` | CDO HTTP client with retry, backoff, camelCase→lowercase parameter translation, and recovery of CDO's own rejection message. |
| `src/services/access-data.ts` | Shared NCEI transport, retry deadline, and response validation. |
| `src/services/daily-summaries.ts` | Single-station daily observations, attributes, and unit labels. |
| `src/services/hourly-observations.ts` | Single-station LCDv2 sub-daily observations, cell flag parsing, and unit labels. |
| `src/services/area-climate` | NCEI Climate at a Glance client — FIPS-to-nClimDiv translation, 6-hour single-flight cache, OLS decadal trend, and competition rankings. |
| `src/services/acis` | RCC-ACIS `StnData` client, bundled 428-station ThreadEx v21.2 catalog, city/state matcher, and calendar-date/all-time record parsers. |
| `src/services/normals` | NCEI Access Data Service client for 1991–2020 climate normals — per-granularity datasets, padded-string parsing, native-unit labels. |
| `src/services/csv` | Incremental RFC 4180 CSV reader shared by the two NCEI bulk-CSV corpora. |
| `src/services/storm-events` | NCEI Storm Events bulk-CSV client — filename discovery, streamed decompression, damage parsing. |
| `src/services/billion-dollar-disasters` | NCEI Billion-Dollar Disasters client — declared-unit resolution and conversion to whole US dollars. |
| `src/config` | Server-specific environment variable parsing and validation with Zod. |
| `tests/` | Unit and integration tests, mirroring the `src/` structure. |
| `skills/` | Published agent guide, discovered by plugin hosts and served over MCP. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for logging, `ctx.state` for storage
- Register new tools and resources in the `createApp()` arrays
- Wrap external API calls as validate raw → normalize to domain types → return the output schema; never fabricate missing fields

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details.
