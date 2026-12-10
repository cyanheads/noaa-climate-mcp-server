/** @fileoverview Decode the documented fields in CDO monthly and annual summary attributes. */

type Layout = readonly [daysMissing: number | undefined, source: number, dayOfOccurrence?: number];

const MONTHLY_TOTAL = [0, 3] as const;
const MONTHLY_AVERAGE = [0, 1] as const;
const MONTHLY_PRECIP_EXTREME = [0, 2, 3] as const;
const MONTHLY_TEMP_EXTREME = [0, 1, 2] as const;
const ANNUAL_TEMP = [undefined, 0] as const;
const ANNUAL_PRECIP = [undefined, 1] as const;
const ANNUAL_TEMP_EXTREME = [undefined, 0, 1] as const;
const ANNUAL_PRECIP_EXTREME = [undefined, 1, 2] as const;

/** NOAA's station CSVs and CDO share these positions. In GSOY there is no missing-days slot. */
const MONTHLY_LAYOUTS = new Map<string, Layout>([
  ['PRCP', MONTHLY_TOTAL],
  ['SNOW', MONTHLY_TOTAL],
  ['TMAX', MONTHLY_TOTAL],
  ['TMIN', MONTHLY_TOTAL],
  ['TAVG', MONTHLY_AVERAGE],
  ['EMXP', MONTHLY_PRECIP_EXTREME],
  ['EMSN', MONTHLY_PRECIP_EXTREME],
  ['EMSD', MONTHLY_PRECIP_EXTREME],
  ['EMXT', MONTHLY_TEMP_EXTREME],
  ['EMNT', MONTHLY_TEMP_EXTREME],
]);

const ANNUAL_LAYOUTS = new Map<string, Layout>([
  ['PRCP', ANNUAL_PRECIP],
  ['SNOW', ANNUAL_PRECIP],
  ['TMAX', ANNUAL_TEMP],
  ['TMIN', ANNUAL_TEMP],
  ['TAVG', ANNUAL_TEMP],
  ['EMXP', ANNUAL_PRECIP_EXTREME],
  ['EMSN', ANNUAL_PRECIP_EXTREME],
  ['EMSD', ANNUAL_PRECIP_EXTREME],
  ['EMXT', ANNUAL_TEMP_EXTREME],
  ['EMNT', ANNUAL_TEMP_EXTREME],
]);

const DAY = /^(?:0[1-9]|[12][0-9]|3[01])$/;
const MONTH_DAY = /^(?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01])$/;

/** Decode known GSOM and GSOY slots, omitting blank or unavailable values. */
export function summaryObservationFlags(
  dataset: string,
  datatype: string,
  attributes: string | undefined,
) {
  const layouts =
    dataset === 'GSOM' ? MONTHLY_LAYOUTS : dataset === 'GSOY' ? ANNUAL_LAYOUTS : undefined;
  const layout = layouts?.get(datatype);
  if (!layout || attributes === undefined) return;

  const [missingSlot, sourceSlot, dateSlot] = layout;
  const slots = attributes.split(',');
  const missing = missingSlot === undefined ? undefined : slots[missingSlot]?.trim();
  const source = slots[sourceSlot]?.trim();
  const day = dateSlot === undefined ? undefined : slots[dateSlot]?.trim();
  const daysMissing =
    missing && /^(?:[0-9]|[12][0-9]|3[01])$/.test(missing) ? Number(missing) : undefined;
  const dayOfOccurrence = day && (dataset === 'GSOM' ? DAY : MONTH_DAY).test(day) ? day : undefined;
  if (daysMissing === undefined && !source && dayOfOccurrence === undefined) return;
  return {
    ...(daysMissing !== undefined && { daysMissing }),
    ...(source && { source }),
    ...(dayOfOccurrence !== undefined && { dayOfOccurrence }),
  };
}
