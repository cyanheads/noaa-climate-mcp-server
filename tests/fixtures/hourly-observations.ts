/**
 * @fileoverview Verbatim NCEI Access Data Service LCDv2 responses captured live
 * on 2026-12-30 across Sea-Tac (`USW00024233`), Central Park (`USW00094728`),
 * Denver (`USW00003017`), and Tokyo Haneda (`JAI0000RJTT`), plus a deterministic
 * full-year 2024 Sea-Tac builder matching the live 14,357-raw / 13,979-kept row
 * distribution.
 * @module tests/fixtures/hourly-observations
 */

/**
 * `USW00024233` `2024-11-19T17:00:00`..`2024-11-19T20:00:00` (`units=standard`):
 * 4 sub-daily rows during the November 2024 bomb cyclone (`17:53` trace precip +
 * 52 mph gust, `18:53` `0.03`, `19:00` `FM-12`, `19:53` `0.02`).
 */
export const SEATAC_WINDOW_A_STANDARD_JSON = `[
{"REPORT_TYPE":"FM-15","STATION":"USW00024233","HourlyPrecipitation":"T","HourlyWindSpeed":"30","HourlyAltimeterSetting":"29.54","HourlySeaLevelPressure":"29.57","HourlyDryBulbTemperature":"47","HourlyWetBulbTemperature":"39","HourlyDewPointTemperature":"29","DATE":"2024-11-19T17:53:00","HourlyVisibility":"10.00","HourlyWindDirection":"120","HourlyWindGustSpeed":"52","HourlyRelativeHumidity":"50","HourlyStationPressure":"29.08","SOURCE":"343","HourlySkyConditions":"OVC:08 46","REM":"MET11511/19/24 17:53:01 METAR KSEA 200153Z 12026G45KT 10SM OVC046 08/M02 A2954 RMK AO2 PK WND 13045/0147 SLP012 T00831017","WindEquipmentChangeDate":"05/17/2007"},
{"REPORT_TYPE":"FM-15","STATION":"USW00024233","HourlyPrecipitation":"0.03","HourlyWindSpeed":"34","HourlyAltimeterSetting":"29.49","HourlySeaLevelPressure":"29.51","HourlyPressureChange":"-0.15","HourlyDryBulbTemperature":"44","HourlyWetBulbTemperature":"39","HourlyDewPointTemperature":"33","DATE":"2024-11-19T18:53:00","HourlyVisibility":"8.00","HourlyWindDirection":"120","HourlyWindGustSpeed":"52","HourlyRelativeHumidity":"65","HourlyStationPressure":"29.03","SOURCE":"343","HourlyPressureTendency":"8","HourlySkyConditions":"OVC:08 34","REM":"MET14311/19/24 18:53:01 METAR KSEA 200253Z 12030G45KT 8SM -RA OVC034 07/01 A2949 RMK AO2 PK WND 12048/0209 RAB0157 SLP994 P0002 60002 T00670006 58051","HourlyPresentWeatherType":"-RA:02 |RA |RA","WindEquipmentChangeDate":"05/17/2007"},
{"REPORT_TYPE":"FM-12","STATION":"USW00024233","HourlyWindSpeed":"34","HourlySeaLevelPressure":"29.51","HourlyPressureChange":"-0.15","HourlyDryBulbTemperature":"44","HourlyWetBulbTemperature":"39","HourlyDewPointTemperature":"33","DATE":"2024-11-19T19:00:00","HourlyVisibility":"7.46","HourlyWindDirection":"120","HourlyRelativeHumidity":"65","HourlyStationPressure":"29.02","SOURCE":"223","HourlyPressureTendency":"8","REM":"SYN08672793 11662 81230 10067 20006 39826 49994 58051 69957 761// 90253 333 91045 555 92003=","HourlyPresentWeatherType":"||RA","WindEquipmentChangeDate":"05/17/2007"},
{"REPORT_TYPE":"FM-15","STATION":"USW00024233","HourlyPrecipitation":"0.02","HourlyWindSpeed":"29","HourlyAltimeterSetting":"29.48","HourlySeaLevelPressure":"29.50","HourlyDryBulbTemperature":"43","HourlyWetBulbTemperature":"40","HourlyDewPointTemperature":"35","DATE":"2024-11-19T19:53:00","HourlyVisibility":"9.00","HourlyWindDirection":"120","HourlyWindGustSpeed":"46","HourlyRelativeHumidity":"74","HourlyStationPressure":"29.02","SOURCE":"343","HourlySkyConditions":"BKN:07 41 OVC:08 49","REM":"MET13011/19/24 19:53:01 METAR KSEA 200353Z 12025G40KT 9SM -RA BKN041 OVC049 06/02 A2948 RMK AO2 PK WND 12051/0331 SLP991 P0003 T00610017","HourlyPresentWeatherType":"-RA:02 |RA |RA","WindEquipmentChangeDate":"05/17/2007"}
]`;

/**
 * `USW00024233` `2024-11-19T06:00:00`..`2024-11-19T09:00:00` (`units=standard`):
 * 4 morning rows distinct from Window A, including `HourlyWindDirection: "VRB"`.
 */
export const SEATAC_WINDOW_B_STANDARD_JSON = `[
{"REPORT_TYPE":"FM-15","STATION":"USW00024233","HourlyPrecipitation":"0.00","HourlyWindSpeed":"3","HourlyAltimeterSetting":"29.91","HourlySeaLevelPressure":"29.94","HourlyPressureChange":"-0.01","HourlyDryBulbTemperature":"38","HourlyWetBulbTemperature":"36","HourlyDewPointTemperature":"34","DATE":"2024-11-19T06:53:00","HourlyVisibility":"10.00","HourlyWindDirection":"VRB","HourlyRelativeHumidity":"86","HourlyStationPressure":"29.44","SOURCE":"343","HourlyPressureTendency":"5","HourlySkyConditions":"FEW:02 10 BKN:07 50 BKN:07 110","REM":"MET11311/19/24 06:53:02 METAR KSEA 191453Z VRB03KT 10SM FEW010 BKN050 BKN110 03/01 A2991 RMK AO2 SLP139 T00330011 55002","WindEquipmentChangeDate":"05/17/2007"},
{"REPORT_TYPE":"FM-12","STATION":"USW00024233","HourlyWindSpeed":"3","HourlySeaLevelPressure":"29.94","HourlyPressureChange":"-0.01","HourlyDryBulbTemperature":"38","HourlyWetBulbTemperature":"36","HourlyDewPointTemperature":"34","DATE":"2024-11-19T07:00:00","HourlyVisibility":"9.94","HourlyRelativeHumidity":"86","HourlyStationPressure":"29.43","SOURCE":"223","HourlyPressureTendency":"5","REM":"SYN06472793 32466 6//03 10033 20011 39966 40139 55002 91453 555 91915=","WindEquipmentChangeDate":"05/17/2007"},
{"REPORT_TYPE":"FM-15","STATION":"USW00024233","HourlyPrecipitation":"0.00","HourlyWindSpeed":"7","HourlyAltimeterSetting":"29.93","HourlySeaLevelPressure":"29.95","HourlyDryBulbTemperature":"38","HourlyWetBulbTemperature":"36","HourlyDewPointTemperature":"33","DATE":"2024-11-19T07:53:00","HourlyVisibility":"10.00","HourlyWindDirection":"110","HourlyRelativeHumidity":"83","HourlyStationPressure":"29.47","SOURCE":"343","HourlySkyConditions":"FEW:02 10 SCT:04 55 SCT:04 100","REM":"MET10711/19/24 07:53:02 METAR KSEA 191553Z 11006KT 10SM FEW010 SCT055 SCT100 03/01 A2993 RMK AO2 SLP143 T00330006","WindEquipmentChangeDate":"05/17/2007"},
{"REPORT_TYPE":"FM-15","STATION":"USW00024233","HourlyPrecipitation":"0.00","HourlyWindSpeed":"8","HourlyAltimeterSetting":"29.91","HourlySeaLevelPressure":"29.94","HourlyDryBulbTemperature":"39","HourlyWetBulbTemperature":"37","HourlyDewPointTemperature":"34","DATE":"2024-11-19T08:53:00","HourlyVisibility":"10.00","HourlyWindDirection":"100","HourlyRelativeHumidity":"82","HourlyStationPressure":"29.44","SOURCE":"343","HourlySkyConditions":"FEW:02 20 SCT:04 49 SCT:04 150","REM":"MET10711/19/24 08:53:02 METAR KSEA 191653Z 10007KT 10SM FEW020 SCT049 SCT150 04/01 A2991 RMK AO2 SLP138 T00390011","WindEquipmentChangeDate":"05/17/2007"}
]`;

/**
 * Slice of `USW00024233` `2024-11-19`..`2024-11-20` (`units=standard`): `SOD`
 * summary (dropped), `FM-15`, `FM-12`, `FM-16`, and the `FM-12` row carrying
 * `HourlyPressureTendency: "9"`, covering all 17 verified datatypes.
 */
export const SEATAC_PAIR_STANDARD_JSON = `[
{"REPORT_TYPE":"SOD","DailyPrecipitation":"0.27","STATION":"USW00024233","DATE":"2024-11-19T00:00:00"},
{"REPORT_TYPE":"FM-15","STATION":"USW00024233","HourlyPrecipitation":"0.08","HourlyWindSpeed":"10","HourlyAltimeterSetting":"29.93","HourlySeaLevelPressure":"29.96","HourlyPressureChange":"0.00","HourlyDryBulbTemperature":"38","HourlyWetBulbTemperature":"37","HourlyDewPointTemperature":"35","DATE":"2024-11-19T00:53:00","HourlyVisibility":"6.00","HourlyWindDirection":"190","HourlyWindGustSpeed":"18","HourlyRelativeHumidity":"89","HourlyStationPressure":"29.47","SOURCE":"343","HourlyPressureTendency":"3","HourlySkyConditions":"SCT:04 14 OVC:08 20","REM":"MET12711/19/24 00:53:01 METAR KSEA 190853Z 19009G16KT 6SM -RA BR SCT014 OVC020 03/02 A2993 RMK AO2 SLP145 P0008 60013 T00330017 53001","HourlyPresentWeatherType":"-RA:02 BR:1 |RA BR |RA"},
{"REPORT_TYPE":"FM-12","STATION":"USW00024233","HourlyWindSpeed":"10","HourlySeaLevelPressure":"29.96","HourlyPressureChange":"0.00","HourlyDryBulbTemperature":"38","HourlyWetBulbTemperature":"37","HourlyDewPointTemperature":"35","DATE":"2024-11-19T01:00:00","HourlyVisibility":"5.59","HourlyWindDirection":"190","HourlyRelativeHumidity":"89","HourlyStationPressure":"29.45","SOURCE":"223","HourlyPressureTendency":"3","REM":"SYN09272793 11459 81909 10033 20017 39973 40145 53001 60037 761// 90853 333 91016 96010 555 91909=","HourlyPresentWeatherType":"||RA"},
{"REPORT_TYPE":"FM-16","STATION":"USW00024233","HourlyPrecipitation":"0.02","HourlyWindSpeed":"11","HourlyAltimeterSetting":"29.93","HourlyDryBulbTemperature":"38","HourlyWetBulbTemperature":"37","HourlyDewPointTemperature":"35","DATE":"2024-11-19T01:08:00","HourlyVisibility":"7.00","HourlyWindDirection":"190","HourlyWindGustSpeed":"23","HourlyRelativeHumidity":"89","HourlyStationPressure":"29.47","SOURCE":"343","HourlySkyConditions":"BKN:07 14 OVC:08 20","REM":"MET10511/19/24 01:08:01 SPECI KSEA 190908Z 19010G20KT 7SM -RA BKN014 OVC020 03/02 A2993 RMK AO2 P0002 T00330017","HourlyPresentWeatherType":"-RA:02 |RA |RA"},
{"REPORT_TYPE":"FM-12","STATION":"USW00024233","HourlyWindSpeed":"18","HourlySeaLevelPressure":"29.61","HourlyPressureChange":"0.08","HourlyDryBulbTemperature":"42","HourlyWetBulbTemperature":"40","HourlyDewPointTemperature":"38","DATE":"2024-11-20T04:00:00","HourlyVisibility":"9.94","HourlyWindDirection":"120","HourlyRelativeHumidity":"85","HourlyStationPressure":"29.11","SOURCE":"223","HourlyPressureTendency":"9","REM":"SYN10472793 11766 81216 10056 20033 39859 40027 50026 60031 761// 91153 333 10089 20056 70038 91023 555 92012=","HourlyPresentWeatherType":"||RA"}
]`;

/** Same 5 timestamps as {@link SEATAC_PAIR_STANDARD_JSON} under `units=metric`. */
export const SEATAC_PAIR_METRIC_JSON = `[
{"REPORT_TYPE":"SOD","DailyPrecipitation":"6.9","STATION":"USW00024233","DATE":"2024-11-19T00:00:00"},
{"REPORT_TYPE":"FM-15","STATION":"USW00024233","HourlyPrecipitation":"2.0","HourlyWindSpeed":"4.6","HourlyAltimeterSetting":"1013.5","HourlySeaLevelPressure":"1014.5","HourlyPressureChange":"0.1","HourlyDryBulbTemperature":"3.3","HourlyWetBulbTemperature":"2.6","HourlyDewPointTemperature":"1.7","DATE":"2024-11-19T00:53:00","HourlyVisibility":"9.656","HourlyWindDirection":"190","HourlyWindGustSpeed":"8.2","HourlyRelativeHumidity":"89","HourlyStationPressure":"997.8","SOURCE":"343","HourlyPressureTendency":"3","HourlySkyConditions":"SCT:04 4.27 OVC:08 6.10","REM":"MET12711/19/24 00:53:01 METAR KSEA 190853Z 19009G16KT 6SM -RA BR SCT014 OVC020 03/02 A2993 RMK AO2 SLP145 P0008 60013 T00330017 53001","HourlyPresentWeatherType":"-RA:02 BR:1 |RA BR |RA"},
{"REPORT_TYPE":"FM-12","STATION":"USW00024233","HourlyWindSpeed":"4.6","HourlySeaLevelPressure":"1014.5","HourlyPressureChange":"0.1","HourlyDryBulbTemperature":"3.3","HourlyWetBulbTemperature":"2.6","HourlyDewPointTemperature":"1.7","DATE":"2024-11-19T01:00:00","HourlyVisibility":"9.000","HourlyWindDirection":"190","HourlyRelativeHumidity":"89","HourlyStationPressure":"997.3","SOURCE":"223","HourlyPressureTendency":"3","REM":"SYN09272793 11459 81909 10033 20017 39973 40145 53001 60037 761// 90853 333 91016 96010 555 91909=","HourlyPresentWeatherType":"||RA"},
{"REPORT_TYPE":"FM-16","STATION":"USW00024233","HourlyPrecipitation":"0.5","HourlyWindSpeed":"5.1","HourlyAltimeterSetting":"1013.5","HourlyDryBulbTemperature":"3.3","HourlyWetBulbTemperature":"2.6","HourlyDewPointTemperature":"1.7","DATE":"2024-11-19T01:08:00","HourlyVisibility":"11.265","HourlyWindDirection":"190","HourlyWindGustSpeed":"10.3","HourlyRelativeHumidity":"89","HourlyStationPressure":"997.8","SOURCE":"343","HourlySkyConditions":"BKN:07 4.27 OVC:08 6.10","REM":"MET10511/19/24 01:08:01 SPECI KSEA 190908Z 19010G20KT 7SM -RA BKN014 OVC020 03/02 A2993 RMK AO2 P0002 T00330017","HourlyPresentWeatherType":"-RA:02 |RA |RA"},
{"REPORT_TYPE":"FM-12","STATION":"USW00024233","HourlyWindSpeed":"8.2","HourlySeaLevelPressure":"1002.7","HourlyPressureChange":"2.6","HourlyDryBulbTemperature":"5.6","HourlyWetBulbTemperature":"4.6","HourlyDewPointTemperature":"3.3","DATE":"2024-11-20T04:00:00","HourlyVisibility":"16.000","HourlyWindDirection":"120","HourlyRelativeHumidity":"85","HourlyStationPressure":"985.9","SOURCE":"223","HourlyPressureTendency":"9","REM":"SYN10472793 11766 81216 10056 20033 39859 40027 50026 60031 761// 91153 333 10089 20056 70038 91023 555 92012=","HourlyPresentWeatherType":"||RA"}
]`;

/**
 * Slice of `USW00024233` `1962-10-12` (Columbus Day storm): historical `SAO`
 * rows sharing `00:00:00` with an `SOD` row, plus decimal strings (`158.0`, `59.0`).
 */
export const SEATAC_1962_SAO_JSON = `[
{"REPORT_TYPE":"SAO","STATION":"USW00024233","HourlyWindSpeed":"25","HourlySeaLevelPressure":"29.31","HourlyDryBulbTemperature":"52","HourlyWetBulbTemperature":"45","HourlyDewPointTemperature":"38","DATE":"1962-10-12T00:00:00","HourlyVisibility":"14.91","HourlyWindDirection":"158.0","HourlyRelativeHumidity":"59.0","HourlyStationPressure":"28.84","SOURCE":"335","HourlySkyConditions":"BKN:06 130 FEW:02 722","HourlyPresentWeatherType":"||00 00 00"},
{"REPORT_TYPE":"SOD","DailyPrecipitation":"0.11","STATION":"USW00024233","DATE":"1962-10-12T00:00:00"},
{"REPORT_TYPE":"SAO","STATION":"USW00024233","HourlyWindSpeed":"21","HourlySeaLevelPressure":"29.35","HourlyDryBulbTemperature":"52","HourlyWetBulbTemperature":"45","HourlyDewPointTemperature":"37","DATE":"1962-10-12T01:00:00","HourlyVisibility":"14.91","HourlyWindDirection":"180.0","HourlyRelativeHumidity":"57.0","HourlyStationPressure":"28.87","SOURCE":"335","HourlySkyConditions":"FEW:02 100 BKN:06 722","HourlyPresentWeatherType":"||00 00 00"}
]`;

/**
 * Slice of Central Park `USW00094728` `2024-01-15`: pipe-delimited
 * `HourlyPresentWeatherType` (`-SN:03 |SN |SN`) and raw `REM` containing `$`.
 */
export const CENTRAL_PARK_PIPE_WX_JSON = `[
{"REPORT_TYPE":"FM-15","STATION":"USW00094728","HourlyPrecipitation":"T","HourlyWindSpeed":"0","HourlyAltimeterSetting":"30.22","HourlySeaLevelPressure":"30.20","HourlyDryBulbTemperature":"28","HourlyWetBulbTemperature":"24","HourlyDewPointTemperature":"15","DATE":"2024-01-15T20:51:00","HourlyVisibility":"5.00","HourlyWindDirection":"000","HourlyRelativeHumidity":"58","HourlyStationPressure":"30.05","SOURCE":"343","HourlySkyConditions":"OVC:08 40","REM":"MET11201/15/24 20:51:01 METAR KNYC 160151Z 00000KT 5SM -SN OVC040 M02/M09 A3022 RMK AO2 SNB42 SLP226 P0000 T10221094 $","HourlyPresentWeatherType":"-SN:03 |SN |SN"},
{"REPORT_TYPE":"FM-16","STATION":"USW00094728","HourlyPrecipitation":"T","HourlyWindSpeed":"3","HourlyAltimeterSetting":"30.22","HourlyDryBulbTemperature":"27","HourlyWetBulbTemperature":"24","HourlyDewPointTemperature":"17","DATE":"2024-01-15T21:12:00","HourlyVisibility":"2.50","HourlyWindDirection":"240","HourlyRelativeHumidity":"66","HourlyStationPressure":"30.05","SOURCE":"343","HourlySkyConditions":"OVC:08 34","REM":"MET10301/15/24 21:12:01 SPECI KNYC 160212Z 24003KT 2 1/2SM -SN OVC034 M03/M08 A3022 RMK AO2 P0000 T10281083 $","HourlyPresentWeatherType":"-SN:03 |SN |SN"}
]`;

/**
 * Slice of `USW00024233` `2024-11-03` (DST fall-back): `SOD` plus two distinct
 * `FM-15` rows sharing `2024-11-03T01:53:00` (`030853Z` 47 °F/`0.00` vs
 * `030953Z` 46 °F/`0.01`).
 */
export const SEATAC_DST_FALLBACK_JSON = `[
{"REPORT_TYPE":"SOD","STATION":"USW00024233","DATE":"2024-11-03T00:00:00"},
{"REPORT_TYPE":"FM-15","STATION":"USW00024233","HourlyPrecipitation":"0.00","HourlyWindSpeed":"6","HourlyDryBulbTemperature":"47","HourlyDewPointTemperature":"41","DATE":"2024-11-03T00:53:00","HourlyVisibility":"10.00","HourlyWindDirection":"150","HourlyRelativeHumidity":"80","REM":"MET11011/02/24 23:53:02 METAR KSEA 030753Z 15005KT 10SM BKN015 OVC021 08/05 A2994 RMK AO2 SLP146 T00830050 401170072"},
{"REPORT_TYPE":"FM-15","STATION":"USW00024233","HourlyPrecipitation":"0.00","HourlyWindSpeed":"3","HourlyDryBulbTemperature":"47","HourlyDewPointTemperature":"42","DATE":"2024-11-03T01:53:00","HourlyVisibility":"10.00","HourlyWindDirection":"140","HourlyRelativeHumidity":"83","REM":"MET10411/03/24 00:53:02 METAR KSEA 030853Z 14003KT 10SM OVC016 08/06 A2996 RMK AO2 SLP152 T00830056 52020 (SM)"},
{"REPORT_TYPE":"FM-15","STATION":"USW00024233","HourlyPrecipitation":"0.01","HourlyWindSpeed":"0","HourlyDryBulbTemperature":"46","HourlyDewPointTemperature":"43","DATE":"2024-11-03T01:53:00","HourlyVisibility":"4.00","HourlyWindDirection":"000","HourlyRelativeHumidity":"89","HourlyPresentWeatherType":"-RA:02 BR:1 |RA BR |RA","REM":"MET12311/03/24 01:53:02 METAR KSEA 030953Z 00000KT 4SM -RA BR BKN010 OVC017 08/06 A2999 RMK AO2 RAB32 SLP161 P0001 T00780061 (SM)"},
{"REPORT_TYPE":"FM-15","STATION":"USW00024233","HourlyPrecipitation":"T","HourlyWindSpeed":"0","HourlyDryBulbTemperature":"46","HourlyDewPointTemperature":"44","DATE":"2024-11-03T02:53:00","HourlyVisibility":"10.00","HourlyWindDirection":"000","HourlyRelativeHumidity":"93","REM":"MET11711/03/24 02:53:02 METAR KSEA 031053Z 00000KT 10SM FEW009 OVC014 08/07 A3000 RMK AO2 RAE35 SLP167 P0000 T00780067 (SM)"}
]`;

/** Slice of international station Tokyo Haneda `JAI0000RJTT` `2024-11-19` (half-hourly `FM-15`). */
export const TOKYO_INTL_JSON = `[
{"REPORT_TYPE":"FM-15","STATION":"JAI0000RJTT","HourlyWindSpeed":"29","HourlyAltimeterSetting":"30.15","HourlyDryBulbTemperature":"52","HourlyDewPointTemperature":"34","DATE":"2024-11-19T00:00:00","HourlyVisibility":"6.15","HourlyWindDirection":"350","HourlyWindGustSpeed":"40","HourlyRelativeHumidity":"50","SOURCE":"223","REM":"MET054METAR RJTT 181500Z 35025G35KT CAVOK 11/01 Q1021 NOSIG="},
{"REPORT_TYPE":"FM-15","STATION":"JAI0000RJTT","HourlyWindSpeed":"28","HourlyAltimeterSetting":"30.15","HourlyDryBulbTemperature":"52","HourlyDewPointTemperature":"32","DATE":"2024-11-19T00:30:00","HourlyVisibility":"6.21","HourlyWindDirection":"340","HourlyRelativeHumidity":"47","SOURCE":"223","HourlySkyConditions":"BKN:07 60","REM":"MET068METAR RJTT 181530Z 34024KT 9999 BKN060 11/00 Q1021 TEMPO 35026G36KT="}
]`;

/** Slice of `USW00024233` `2024-12-10`..`28` (`units=metric`): `0.805V`, `2.816V`, `*`, `T`, `VRB`. */
export const SEATAC_METRIC_DECORATIONS_JSON = `[
{"DATE":"2024-12-10T06:51:00","REPORT_TYPE":"FM-16","HourlyVisibility":"3.219","HourlyWindDirection":"VRB","STATION":"USW00024233","SOURCE":"343","HourlyWindSpeed":"2.1","HourlyDryBulbTemperature":"1.0"},
{"DATE":"2024-12-10T07:46:00","REPORT_TYPE":"FM-16","HourlyVisibility":"2.816V","HourlyWindDirection":"030","STATION":"USW00024233","SOURCE":"343","HourlyWindSpeed":"3.6","HourlyDryBulbTemperature":"1.1"},
{"DATE":"2024-12-10T08:24:00","REPORT_TYPE":"FM-16","HourlyVisibility":"0.805V","HourlyWindDirection":"050","STATION":"USW00024233","SOURCE":"343","HourlyWindSpeed":"2.6","HourlyDryBulbTemperature":"1.7"},
{"DATE":"2024-12-12T07:53:00","REPORT_TYPE":"FM-15","HourlyVisibility":"16.093","HourlyWindDirection":"130","STATION":"USW00024233","SOURCE":"343","HourlyPrecipitation":"T","HourlyWindSpeed":"2.1","HourlyDryBulbTemperature":"7.2"},
{"DATE":"2024-12-25T12:12:00","REPORT_TYPE":"FM-16","HourlyVisibility":"*","HourlyWindDirection":"170","STATION":"USW00024233","SOURCE":"343","HourlyWindSpeed":"5.1","HourlyDryBulbTemperature":"6.1"}
]`;

/** Slice of Denver `USW00003017` `2024-01`: `SOD`, `-16` °F, `T`, and `SOM` at month-end `23:59:00`. */
export const DENVER_WINTER_JSON = `[
{"DATE":"2024-01-01T00:00:00","REPORT_TYPE":"SOD","STATION":"USW00003017"},
{"HourlyDewPointTemperature":"16","DATE":"2024-01-08T00:40:00","REPORT_TYPE":"FM-16","HourlyVisibility":"10.00","STATION":"USW00003017","HourlyStationPressure":"24.25","SOURCE":"343","HourlyPrecipitation":"T","HourlyWindSpeed":"13","HourlyDryBulbTemperature":"24"},
{"HourlyDewPointTemperature":"-25","DATE":"2024-01-15T23:53:00","REPORT_TYPE":"FM-15","HourlyVisibility":"10.00","STATION":"USW00003017","HourlyStationPressure":"24.59","SOURCE":"343","HourlyPrecipitation":"0.00","HourlyWindSpeed":"11","HourlyDryBulbTemperature":"-16"},
{"DATE":"2024-01-31T23:59:00","REPORT_TYPE":"SOM","STATION":"USW00003017"}
]`;

/**
 * Slice of `USW00024233` 2024 (`units=standard`): identical duplicate
 * `2024-03-09T18:53:00`, `0.50V` variable visibility, `*` visibility, and `*` wind speed.
 */
export const SEATAC_STANDARD_DECORATIONS_JSON = `[
{"HourlyDewPointTemperature":"33","DATE":"2024-03-09T18:53:00","REPORT_TYPE":"FM-15","HourlyVisibility":"10.00","HourlyWindDirection":"160","STATION":"USW00024233","HourlyRelativeHumidity":"63","SOURCE":"343","HourlyPrecipitation":"0.00","HourlyWindSpeed":"11","HourlyDryBulbTemperature":"45"},
{"HourlyDewPointTemperature":"33","DATE":"2024-03-09T18:53:00","REPORT_TYPE":"FM-15","HourlyVisibility":"10.00","HourlyWindDirection":"160","STATION":"USW00024233","HourlyRelativeHumidity":"63","SOURCE":"343","HourlyPrecipitation":"0.00","HourlyWindSpeed":"11","HourlyDryBulbTemperature":"45"},
{"HourlyDewPointTemperature":"56","DATE":"2024-08-10T03:33:00","REPORT_TYPE":"FM-16","HourlyVisibility":"0.50V","HourlyWindDirection":"220","STATION":"USW00024233","HourlyRelativeHumidity":"93","SOURCE":"343","HourlyWindSpeed":"7","HourlyDryBulbTemperature":"58"},
{"HourlyDewPointTemperature":"37","DATE":"2024-12-25T12:12:00","REPORT_TYPE":"FM-16","HourlyVisibility":"*","HourlyWindDirection":"170","STATION":"USW00024233","HourlyWindGustSpeed":"20","HourlyRelativeHumidity":"80","SOURCE":"343","HourlyWindSpeed":"11","HourlyDryBulbTemperature":"43"},
{"HourlyDewPointTemperature":"44","DATE":"2024-12-26T07:28:00","REPORT_TYPE":"FM-16","HourlyVisibility":"4.00","HourlyWindDirection":"180","STATION":"USW00024233","HourlyWindGustSpeed":"33","HourlyRelativeHumidity":"90","SOURCE":"343","HourlyPrecipitation":"0.02","HourlyWindSpeed":"*","HourlyDryBulbTemperature":"47"}
]`;

/** Verbatim HTTP 400 body returned by LCDv2 for reversed date bounds. */
export const REVERSED_DATES_400_JSON =
  '{"errorCode":400,"errorMessage":"Bad Request","errors":[{"field":"startDate","message":"The start date can not be after the end date.","value":"2024-11-20"},{"field":"endDate","message":"The end date can not be before the start date.","value":"2024-11-19"}]}';

/**
 * Deterministic 2024 Sea-Tac dataset matching the live full-year counts:
 * 14,357 raw rows (366 `SOD`, 12 `SOM`, 13,979 kept observations including
 * duplicate `2024-11-03T01:53:00`, `T`, `VRB`, `0.50V`, and `*`).
 */
export function seatacFullYearRows(): Record<string, string>[] {
  const station = 'USW00024233';
  const rows: Record<string, string>[] = [];
  const startMs = Date.UTC(2024, 0, 1);

  // 366 days in leap year 2024: 1 SOD + 24 FM-15 + 8 FM-12 + extra FM-16s = 14,357 raw rows.
  let kept = 0;
  for (let dayOffset = 0; dayOffset < 366; dayOffset++) {
    const dayDate = new Date(startMs + dayOffset * 86_400_000);
    const yyyy = dayDate.getUTCFullYear();
    const mm = String(dayDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dayDate.getUTCDate()).padStart(2, '0');
    const dayStr = `${yyyy}-${mm}-${dd}`;

    rows.push({ STATION: station, DATE: `${dayStr}T00:00:00`, REPORT_TYPE: 'SOD' });

    for (let hour = 0; hour < 24; hour++) {
      const hh = String(hour).padStart(2, '0');
      const idx = kept++;
      rows.push({
        STATION: station,
        DATE: `${dayStr}T${hh}:53:00`,
        REPORT_TYPE: 'FM-15',
        HourlyDryBulbTemperature: String(40 + (idx % 30)),
        HourlyDewPointTemperature: String(32 + (idx % 20)),
        HourlyRelativeHumidity: String(50 + (idx % 45)),
        HourlyWindSpeed: idx === 8001 ? '*' : String(4 + (idx % 18)),
        ...(idx % 5 === 0 && { HourlyWindGustSpeed: String(20 + (idx % 25)) }),
        HourlyWindDirection: idx % 37 === 0 ? 'VRB' : String(((idx % 36) + 1) * 10),
        HourlyVisibility: idx === 5000 ? '0.50V' : idx === 8000 ? '*' : '10.00',
        HourlyPrecipitation: idx % 12 === 0 ? 'T' : idx % 17 === 0 ? '0.03' : '0.00',
      });
      if (hour % 3 === 1) {
        kept++;
        rows.push({
          STATION: station,
          DATE: `${dayStr}T${hh}:00:00`,
          REPORT_TYPE: 'FM-12',
          HourlyDryBulbTemperature: String(40 + (idx % 30)),
          HourlyDewPointTemperature: String(32 + (idx % 20)),
          HourlyRelativeHumidity: String(50 + (idx % 45)),
          HourlyWindSpeed: String(4 + (idx % 18)),
          HourlyWindDirection: String(((idx % 36) + 1) * 10),
          HourlyVisibility: '9.94',
        });
      }
    }

    // DST fall-back duplicate timestamp on 2024-11-03T01:53:00
    if (dayStr === '2024-11-03') {
      kept++;
      rows.push({
        STATION: station,
        DATE: '2024-11-03T01:53:00',
        REPORT_TYPE: 'FM-15',
        HourlyDryBulbTemperature: '46',
        HourlyDewPointTemperature: '43',
        HourlyRelativeHumidity: '89',
        HourlyWindSpeed: '0',
        HourlyWindDirection: '000',
        HourlyVisibility: '4.00',
        HourlyPrecipitation: '0.01',
      });
    }

    // Month-end SOM summary row (12 in 2024)
    const nextDay = new Date(startMs + (dayOffset + 1) * 86_400_000);
    if (nextDay.getUTCDate() === 1) {
      rows.push({ STATION: station, DATE: `${dayStr}T23:59:00`, REPORT_TYPE: 'SOM' });
    }
  }

  // Pad remaining FM-16 special rows to hit exact live kept total (13,979; raw total 14,357).
  const remaining = 13_979 - kept;
  for (let i = 0; i < remaining; i++) {
    const dayIndex = i % 366;
    const dayDate = new Date(startMs + dayIndex * 86_400_000);
    const yyyy = dayDate.getUTCFullYear();
    const mm = String(dayDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dayDate.getUTCDate()).padStart(2, '0');
    const hh = String(Math.floor(i / 366) % 24).padStart(2, '0');
    const min = String(10 + (i % 40)).padStart(2, '0');
    rows.push({
      STATION: station,
      DATE: `${yyyy}-${mm}-${dd}T${hh}:${min}:00`,
      REPORT_TYPE: 'FM-16',
      HourlyDryBulbTemperature: '45',
      HourlyDewPointTemperature: '41',
      HourlyRelativeHumidity: '86',
      HourlyWindSpeed: '8',
      HourlyWindDirection: '180',
      HourlyVisibility: '6.00',
    });
  }

  return rows;
}
