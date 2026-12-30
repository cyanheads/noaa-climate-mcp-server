#!/usr/bin/env node
/**
 * @fileoverview noaa-climate-mcp-server MCP server entry point.
 * @module index
 */

import { createApp } from '@cyanheads/mcp-ts-core';
import { getPaginationConfig } from './config/server-config.js';
import { noaaDatasetsResource } from './mcp-server/resources/definitions/noaa-datasets.resource.js';
import { noaaStationResource } from './mcp-server/resources/definitions/noaa-station.resource.js';
import { noaaClimateDataframeDescribe } from './mcp-server/tools/definitions/noaa-climate-dataframe-describe.tool.js';
import { noaaClimateDataframeDrop } from './mcp-server/tools/definitions/noaa-climate-dataframe-drop.tool.js';
import { noaaClimateDataframeQuery } from './mcp-server/tools/definitions/noaa-climate-dataframe-query.tool.js';
import { noaaClimateFetchData } from './mcp-server/tools/definitions/noaa-climate-fetch-data.tool.js';
import { noaaClimateFindLocations } from './mcp-server/tools/definitions/noaa-climate-find-locations.tool.js';
import { noaaClimateFindStations } from './mcp-server/tools/definitions/noaa-climate-find-stations.tool.js';
import { noaaClimateGetAreaClimate } from './mcp-server/tools/definitions/noaa-climate-get-area-climate.tool.js';
import { noaaClimateGetBillionDollarDisasters } from './mcp-server/tools/definitions/noaa-climate-get-billion-dollar-disasters.tool.js';
import { noaaClimateGetDailyRecords } from './mcp-server/tools/definitions/noaa-climate-get-daily-records.tool.js';
import { noaaClimateGetDailySummaries } from './mcp-server/tools/definitions/noaa-climate-get-daily-summaries.tool.js';
import { noaaClimateGetHourlyObservations } from './mcp-server/tools/definitions/noaa-climate-get-hourly-observations.tool.js';
import { noaaClimateGetNormals } from './mcp-server/tools/definitions/noaa-climate-get-normals.tool.js';
import { noaaClimateGetStation } from './mcp-server/tools/definitions/noaa-climate-get-station.tool.js';
import { noaaClimateListDataCategories } from './mcp-server/tools/definitions/noaa-climate-list-data-categories.tool.js';
import { noaaClimateListDataTypes } from './mcp-server/tools/definitions/noaa-climate-list-data-types.tool.js';
import { noaaClimateListDatasets } from './mcp-server/tools/definitions/noaa-climate-list-datasets.tool.js';
import { noaaClimateListLocationCategories } from './mcp-server/tools/definitions/noaa-climate-list-location-categories.tool.js';
import { noaaClimateSearchStormEvents } from './mcp-server/tools/definitions/noaa-climate-search-storm-events.tool.js';
import { initAcisService } from './services/acis/acis-service.js';
import { initAreaClimateService } from './services/area-climate/area-climate-service.js';
import { initBillionDollarDisastersService } from './services/billion-dollar-disasters/billion-dollar-disasters-service.js';
import { setCanvas } from './services/canvas-accessor.js';
import { initCdoService } from './services/cdo/cdo-service.js';
import { initNormalsService } from './services/normals/normals-service.js';
import { initStormEventsService } from './services/storm-events/storm-events-service.js';

await createApp({
  name: 'noaa-climate-mcp-server',
  title: 'noaa-climate-mcp-server',
  sessionMode: 'stateless',
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  tools: [
    noaaClimateListDatasets,
    noaaClimateListDataCategories,
    noaaClimateListDataTypes,
    noaaClimateListLocationCategories,
    noaaClimateFindLocations,
    noaaClimateFindStations,
    noaaClimateGetStation,
    noaaClimateFetchData,
    noaaClimateGetDailySummaries,
    noaaClimateGetHourlyObservations,
    noaaClimateGetDailyRecords,
    noaaClimateGetAreaClimate,
    noaaClimateDataframeQuery,
    noaaClimateDataframeDescribe,
    noaaClimateDataframeDrop,
    noaaClimateGetNormals,
    noaaClimateSearchStormEvents,
    noaaClimateGetBillionDollarDisasters,
  ],
  resources: [noaaDatasetsResource, noaaStationResource],
  skills: 'skills',
  prompts: [],
  instructions: `NOAA Climate Data Online (CDO) API v2 — historical weather observations and climate data.
Primary workflow: noaa_climate_find_locations → noaa_climate_find_stations → noaa_climate_fetch_data.
Discovery: noaa_climate_list_datasets → noaa_climate_list_data_categories → noaa_climate_list_data_types.
Location categories: noaa_climate_list_location_categories enumerates the 12 valid locationCategoryId values.
CDO date range limits: daily datasets (GHCND etc.) max 1 year per request; monthly/annual (GSOM, GSOY) max 10 years.
For multi-year GHCND data at one station, noaa_climate_get_daily_summaries needs no token and takes TMAX, TMIN, PRCP, SNOW, SNWD or AWND. For sub-daily station weather (temperature, wind, gusts, visibility, precipitation, sky, METAR remarks) in local standard time without a token, use noaa_climate_get_hourly_observations (NCEI LCDv2). Page both with nextOffset; if a canvas_id is returned, keep it private and use noaa_climate_dataframe_describe or noaa_climate_dataframe_query on this server for the full staged table.
For official city daily records (calendar-date or all-time highs, lows, rain, snow in °F/in with ties), use keyless noaa_climate_get_daily_records (RCC-ACIS / ThreadEx 428 bundled city threads or direct GHCND/ThreadEx IDs).
For county, state, divisional, regional, Contiguous U.S. (FIPS:US), or global area averages, ranks, and OLS trends since 1895 (1850 global), use keyless noaa_climate_get_area_climate (NCEI Climate at a Glance) instead of averaging station series.
Prefer units=metric or units=standard for noaa_climate_fetch_data; omitted units preserve datatype-specific raw values, with guidance in the response. GHCND TMAX/TMIN use tenths °C, PRCP tenths mm, and SNOW/SNWD whole mm. Missing PRECIP_HLY/HPCP and PRECIP_15/QPCP observations carry missing=true with value omitted; GHCND flags.quality identifies failed quality checks without discarding values.
Copy station IDs as listed. CDO tools trim whitespace, uppercase the namespace and all-lowercase IDs, preserve mixed-case IDs, and prefix bare 11-character GHCN IDs with GHCND:. CDO observation queries are limited to 4000 encoded characters; reduce filters and make separate calls when exceeded.
Severe-weather events are a separate corpus: noaa_climate_search_storm_events reads the NCEI Storm Events Database (tornado, hail, flood, hurricane damage and casualties), needs no token, and requires a year selecting one export. Optional YYYY-MM-DD startDate/endDate match inclusive event-span overlap; missing or invalid source spans are excluded only when a date bound is active. County rows outside Alaska and the territories carry cdoLocationId (e.g. FIPS:53043), the locationId noaa_climate_find_stations and noaa_climate_fetch_data take for that county's stations over the event dates; countyFips filters to one county and never matches zone or marine rows. minTorFScale selects Tornado rows at or above an F/EF grade (0–5) and excludes unknown ratings.
Disaster costs are a separate corpus: noaa_climate_get_billion_dollar_disasters reads NCEI's retired Billion-Dollar Weather and Climate Disasters archive (1980–2024), needs no token, and reports every cost in whole US dollars. No years after 2024 are added; CPI-adjusted costs preserve the archive's adjustment without rebasing to current prices.
Climate normals are a separate source: noaa_climate_get_normals reads one station's 1991–2020 U.S. Climate Normals (monthly, daily, hourly, annualseasonal), NOAA's current baseline, from NCEI; it needs no token and takes a bare GHCN-Daily ID such as USW00024233 (the GHCND: form is accepted). Values stay in NCEI's native units (°F, inches, °F-days), and each carries a completeness flag: S standard, R/P/E fewer years or estimated. CDO's NORMAL_DLY/NORMAL_MLY/NORMAL_ANN/NORMAL_HLY datasets in noaa_climate_fetch_data are the superseded 1981–2010 normals.`,
  landing: { requireAuth: false },
  setup(core) {
    setCanvas(core.canvas);
    getPaginationConfig();
    initCdoService();
    initNormalsService();
    initStormEventsService();
    initBillionDollarDisastersService();
    initAreaClimateService();
    initAcisService();
  },
});
