/**
 * @fileoverview Single-station GHCN-Daily observations from NCEI.
 * @module services/daily-summaries
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { ACCESS_DATA_URL, fetchAccessRows } from './access-data.js';

/** Only elements with verified conversions in all three modes. */
export const DailyDatatype = z.enum(['TMAX', 'TMIN', 'PRCP', 'SNOW', 'SNWD', 'AWND']);
type Code = z.infer<typeof DailyDatatype>;
type Units = 'native' | 'metric' | 'standard';

const labels = {
  native: {
    TMAX: 'tenths °C',
    TMIN: 'tenths °C',
    PRCP: 'tenths mm',
    SNOW: 'mm',
    SNWD: 'mm',
    AWND: 'tenths m/s',
  },
  metric: { TMAX: '°C', TMIN: '°C', PRCP: 'mm', SNOW: 'mm', SNWD: 'mm', AWND: 'm/s' },
  standard: { TMAX: '°F', TMIN: '°F', PRCP: 'in', SNOW: 'in', SNWD: 'in', AWND: 'mph' },
} satisfies Record<Units, Record<Code, string>>;

/** Raw attributes are kept alongside the numeric columns for SQL filtering. */
type DailyRow = { date: string; stationId: string } & Partial<
  Record<Code, number> & Record<`${Code}_ATTRIBUTES`, string>
>;

interface Query {
  datatypeId: Code[];
  endDate: string;
  startDate: string;
  stationId: string;
  units?: Exclude<Units, 'native'> | undefined;
}

const calendarDay = z.iso.date();

/** NCEI converts these elements on request. Omit units entirely for native scales. */
export async function dailySummaries(query: Query, ctx: Context) {
  const { stationId, startDate, endDate, datatypeId, units = 'native' } = query;
  const params = new URLSearchParams({
    dataset: 'daily-summaries',
    stations: stationId,
    dataTypes: datatypeId.join(','),
    startDate,
    endDate,
    includeAttributes: 'true',
    format: 'json',
  });
  if (units !== 'native') params.set('units', units);
  const rows = await fetchAccessRows(`${ACCESS_DATA_URL}?${params}`, 'daily-summaries', ctx);
  const records: DailyRow[] = [];
  const dates = new Set<string>();
  for (const row of rows) {
    const date = row.DATE;
    if (
      row.STATION !== stationId ||
      !date ||
      !calendarDay.safeParse(date).success ||
      date < startDate ||
      date > endDate ||
      dates.has(date)
    ) {
      throw serviceUnavailable(
        'NCEI returned a daily summary with an unexpected station, invalid date or repeated day.',
        { retryable: false },
      );
    }
    dates.add(date);
    const record: DailyRow = { stationId, date };
    for (const code of datatypeId) {
      const raw = row[code]?.trim();
      if (!raw) continue;
      const value = Number(raw);
      if (value === -9999) continue;
      if (!Number.isFinite(value))
        throw serviceUnavailable(`NCEI returned a nonnumeric ${code} observation for ${date}.`, {
          retryable: false,
        });
      record[code] = value;
      const attrs = row[`${code}_ATTRIBUTES`];
      if (attrs !== undefined) record[`${code}_ATTRIBUTES`] = attrs;
    }
    records.push(record);
  }
  records.sort((a, b) => a.date.localeCompare(b.date));
  return {
    records,
    units,
    unitLabels: Object.fromEntries(datatypeId.map((code) => [code, labels[units][code]])),
  } as const;
}
