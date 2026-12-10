/** @fileoverview Page-local guidance for legacy CDO normals units and special values. */

type Units = 'metric' | 'standard' | undefined;
type Normal = { datatype: string; value?: number };

/**
 * Per dataset, the NORMAL_* datatype endings CDO converts like temperatures
 * under units=metric, subtracting 32 before scaling, though each is a
 * degree-day sum, a temperature range, or a standard deviation that only
 * scales. Verified examples are stored in the observation tool tests.
 *
 * - NORMAL_MLY and NORMAL_ANN offset the base-65 degree days and the
 *   thresholded growing degree days: MLY-GRDD-TB4886 is 695 °F-days raw and
 *   reads 368, where 695 × 5/9 is 386, and January MLY-HTDD-NORMAL 711 reads
 *   377. They offset the diurnal ranges (seasonal DJF-DUTR-NORMAL included),
 *   and NORMAL_MLY its standard deviations; NORMAL_ANN carries none.
 * - NORMAL_DLY offsets only its ranges and standard deviations (DLY-DUTR-NORMAL
 *   25.1 °F reads −3.8). Its degree days scale correctly: DLY-HTDD-NORMAL 16
 *   reads 9, DLY-GRDD-TB4886 23 reads 13.
 * - Base-specific degree days (MLY-HTDD-BASE60), base-only growing degree days
 *   (MLY-GRDD-BASE50), NORMAL_HLY degree hours, and GSOM's HTDD/CLDD only
 *   scale, so no dataset matches them.
 *
 * The raw values are the recovery the notice gives: degree days are whole
 * °F-days, and ranges and standard deviations tenths °F (raw DUTR equals raw
 * TMAX − TMIN on all three datasets). units=standard is not one: it leaves the
 * seasonal ranges unscaled (DJF-DUTR-NORMAL 157 raw and 157 standard, where the
 * range is 15.7 °F).
 */
const METRIC_OFFSET_ENDINGS = new Map<string, readonly string[]>([
  [
    'NORMAL_MLY',
    ['-HTDD-NORMAL', '-CLDD-NORMAL', '-GRDD-TB4886', '-GRDD-TB5086', '-DUTR-NORMAL', '-STDDEV'],
  ],
  ['NORMAL_ANN', ['-HTDD-NORMAL', '-CLDD-NORMAL', '-GRDD-TB4886', '-GRDD-TB5086', '-DUTR-NORMAL']],
  ['NORMAL_DLY', ['-DUTR-NORMAL', '-STDDEV']],
]);

/**
 * NCEI's special values for the 1981–2010 normals, as the CDO NORMAL_MLY,
 * NORMAL_DLY, NORMAL_HLY, and NORMAL_ANN documentation defines them
 * (https://www.ncei.noaa.gov/pub/data/cdo/documentation/NORMAL_MLY_documentation.pdf).
 */
const NORMALS_SPECIAL_VALUES = new Map([
  [-9999, 'missing or insufficient data'],
  [-7777, 'a non-zero value that would round to zero'],
  [-6666, 'parameter undefined: too few occurrences to compute'],
  [-4444, 'year-round risk of frost-freeze'],
]);

/**
 * Each special value as CDO prints it with units omitted or units=standard,
 * keyed to its code. Omitted units return the code itself; units=standard
 * scales it with the datatype, so the whole-degree-day MLY-CLDD-NORMAL keeps
 * -7777 while the tenths-of-days MLY-TMIN-AVGNDS-LSTH032 reads -777.7. The
 * hundredths form follows the same scaling and was not seen live. Division is
 * correctly rounded, so `-7777 / 10` is the same double as a parsed -777.7. No
 * real normal prints any of these: temperatures carry one decimal and stay
 * above −100 °F, and the hundredths-scaled precipitation is never negative.
 */
const SPECIAL_VALUE_CODES = new Map(
  [...NORMALS_SPECIAL_VALUES.keys()].flatMap((code) =>
    [code, code / 10, code / 100].map((printed) => [printed, code] as const),
  ),
);

/**
 * Under units=metric CDO converts a special value like a measurement
 * (MLY-CLDD-NORMAL -7777 reads -4338, the temperature offset applied), so its
 * code cannot be recovered. No metric normal reads near this: temperatures stay
 * above −60 °C, and every other element stays above −18 even where CDO applies
 * the temperature offset by mistake. A code on a datatype CDO leaves
 * unconverted falls below the ceiling too (the tenths-of-days counts read
 * -777.7); only a hundredths-scaled one (-99.99 … -44.44) would sit above it, so
 * those still match {@link SPECIAL_VALUE_CODES}. None was seen live.
 */
const METRIC_SPECIAL_VALUE_CEILING = -100;

/** Page-local notice naming the NORMAL_* datatypes that carry an NCEI special value. */
function specialValuesNotice(records: readonly Normal[], units: Units): string | undefined {
  if (units === 'metric') {
    const datatypes = new Set(
      records
        .filter(
          ({ value }) =>
            value !== undefined &&
            (value < METRIC_SPECIAL_VALUE_CEILING || SPECIAL_VALUE_CODES.has(value)),
        )
        .map((rec) => rec.datatype),
    );
    if (datatypes.size === 0) return;
    const codes = [...NORMALS_SPECIAL_VALUES]
      .map(([code, meaning]) => `${code} ${meaning}`)
      .join('; ');
    return `${[...datatypes].join(', ')} carry values on this page far below any normal's range: NCEI special-value codes (${codes}) that CDO converted under units=metric, so the number is not a measurement either. Values are kept as CDO returned them; omit units to read the codes.`;
  }
  const byCode = new Map<number, Map<string, number>>();
  for (const { datatype, value } of records) {
    if (value === undefined) continue;
    const code = SPECIAL_VALUE_CODES.get(value);
    if (code === undefined) continue;
    const printed = byCode.get(code) ?? new Map<string, number>();
    printed.set(datatype, value);
    byCode.set(code, printed);
  }
  if (byCode.size === 0) return;
  const groups = [...byCode].map(([code, printed]) => {
    const names = [...printed].map(([datatype, value]) =>
      value === code ? datatype : `${datatype} as ${value}`,
    );
    return `${code} (${NORMALS_SPECIAL_VALUES.get(code)}) in ${names.join(', ')}`;
  });
  const scaled = [...byCode].some(([code, printed]) =>
    [...printed.values()].some((value) => value !== code),
  );
  return `NCEI special values on this page are codes, not measurements, and are kept as CDO returned them: ${groups.join('; ')}.${scaled ? ' Under units=standard CDO scales a code with its datatype.' : ''}`;
}

/** The legacy annual thresholds in inch hundredths, and the one unscaled seasonal threshold. */
const RAW_PRECIP_DAY_COUNT =
  /^(?:ANN-PRCP-AVGNDS-GE(?:001|010|050|100)HI|(?:DJF|MAM|JJA|SON)-PRCP-AVGNDS-GE100HI)$/;
const DAILY_PRECIP_PERCENTILE = /^DLY-PRCP-(?:25|50|75)PCTL$/;

/** Compose caveats for the datatypes and codes on this page without changing their values. */
export function legacyNormalsNotices(dataset: string, results: readonly Normal[], units: Units) {
  const notices: string[] = [];
  const datatypes = [...new Set(results.map(({ datatype }) => datatype))];
  const offsetEndings = units === 'metric' ? METRIC_OFFSET_ENDINGS.get(dataset) : undefined;
  const offsetConverted = offsetEndings
    ? datatypes.filter((datatype) => offsetEndings.some((ending) => datatype.endsWith(ending)))
    : [];
  if (offsetConverted.length)
    notices.push(
      `CDO mis-converts ${offsetConverted.join(', ')} on this page under units=metric: it subtracts 32 before scaling, as for a temperature, though degree days, temperature ranges, and standard deviations only scale. Values are kept as CDO returned them. Re-request with units omitted and convert the raw values: degree days are whole °F-days (multiply by 5/9 for °C-days); diurnal ranges and standard deviations are tenths °F (multiply by 1/18 for °C).`,
    );
  const specialNotice = specialValuesNotice(results, units);
  if (specialNotice) notices.push(specialNotice);
  if (dataset === 'NORMAL_ANN') {
    if (datatypes.includes('DJF-PRCP-NORMAL')) {
      notices.push(
        'CDO returns DJF-PRCP-NORMAL in hundredths of an inch under every units option. Divide the value by 100 for inches or multiply it by 0.254 for millimeters.',
      );
    }
    const dayCounts = datatypes.filter((datatype) => RAW_PRECIP_DAY_COUNT.test(datatype));
    if (dayCounts.length) {
      notices.push(
        `CDO returns ${dayCounts.join(', ')} in tenths of a day under every units option. Divide these values by 10 for days.`,
      );
    }
  }
  if (dataset === 'NORMAL_DLY') {
    if (units === 'metric') {
      const totals = datatypes.filter(
        (datatype) => datatype === 'MTD-PRCP-NORMAL' || datatype === 'YTD-PRCP-NORMAL',
      );
      if (totals.length) {
        notices.push(
          `CDO returns ${totals.join(', ')} in centimeters under units=metric. Multiply these values by 10 for millimeters.`,
        );
      }
    }
    // The daily bulk files carry -6666. CDO drops one digit before converting the value.
    const codeAsReturned = units === 'metric' ? -16.92 : units === 'standard' ? -6.66 : -666;
    const percentiles = [
      ...new Set(
        results
          .filter(
            ({ datatype, value }) =>
              DAILY_PRECIP_PERCENTILE.test(datatype) && value === codeAsReturned,
          )
          .map(({ datatype }) => datatype),
      ),
    ];
    if (percentiles.length) {
      notices.push(
        `NCEI special value -6666 (${NORMALS_SPECIAL_VALUES.get(-6666)}) in ${percentiles.join(', ')} appears as ${codeAsReturned} on this page. The original CDO values are retained for reference.`,
      );
    }
  }
  return notices;
}
