/**
 * Measured coverage of the published forecast ranges, shown next to the ranges themselves.
 * Pure and client-safe. It reads nothing and changes no forecast: the numbers come from the stored (forecast, outcome) pairs
 * through /api/forecast-coverage, and describe the past only. They are not a guarantee for any single forecast.
 *
 * Two bands are counted for every stored forecast (see lib/forecast-range.ts):
 *   narrow = the range the engine publishes now: half of the wide band's log distance from the point forecast, under the ±12% ceiling
 *   wide   = the previous definition of the range
 * Records issued before the current rule are counted with the same rule applied to their stored wide band.
 */
export const COVERAGE_MIN_N = 100;
export const COVERAGE_MIN_DATES = 10;
/** Shape marker of the API body, so a cached body from an older shape is ignored rather than misread. */
export const COVERAGE_SCHEMA = 3;
/** Capped cases are quoted separately only from this many on. */
export const CAPPED_MIN_N = 30;

export type CoverageRow = {
  market: 'sa' | 'us'; horizon: number; n: number; native: number; dates: number;
  narrowCoverage: number; wideCoverage: number; narrowWidthPct: number; wideWidthPct: number;
  /** How many of the n forecasts had at least one bound set by the ceiling, and how often the outcome fell inside those. */
  capped: number; cappedCoverage: number | null;
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const marketOfCurrency = (currency: unknown): 'sa' | 'us' | null => currency === 'SAR' ? 'sa' : currency === 'USD' ? 'us' : null;
export const MARKET_LABEL: Record<'sa' | 'us', string> = { sa: 'السعودي', us: 'الأمريكي' };

/** Raw aggregate row from SQL -> validated row, or null if anything is missing or out of range. */
export function toCoverageRow(r: any): CoverageRow | null {
  const market = r?.market === 'sa' || r?.market === 'us' ? r.market : null;
  // Number(null) is 0: only real numbers are accepted, so a missing aggregate can never turn into a 0% or 100% rate.
  const num = (v: unknown) => typeof v === 'number' ? v : NaN;
  const horizon = num(r?.horizon), n = num(r?.n), native = num(r?.native), dates = num(r?.dates), capped = num(r?.capped);
  const nc = num(r?.narrow_cov), wc = num(r?.wide_cov), nw = num(r?.narrow_w), ww = num(r?.wide_w);
  if (!market || ![horizon, n, native, dates, nc, wc, nw, ww, capped].every(finite) || n < 1 || native < 0 || native > n || capped < 0 || capped > n ||
    nc < 0 || nc > 1 || wc < 0 || wc > 1 || nw < 0 || ww < 0) return null;
  // AVG over no capped rows is NULL in SQL: that is the only case where the capped rate may be missing.
  let cappedCoverage: number | null = null;
  if (capped > 0) { const cc = num(r?.capped_cov); if (!finite(cc) || cc < 0 || cc > 1) return null; cappedCoverage = cc; }
  return { market, horizon, n, native, dates, narrowCoverage: nc, wideCoverage: wc, narrowWidthPct: 100 * nw, wideWidthPct: 100 * ww, capped, cappedCoverage };
}

/** A body from /api/forecast-coverage -> its validated rows, or null when the body has another shape. */
export function coverageRowsFrom(body: any): CoverageRow[] | null {
  if (!body || body.schema !== COVERAGE_SCHEMA || !Array.isArray(body.rows)) return null;
  return body.rows.map((r: any) => toCoverageRow(r)).filter((r: CoverageRow | null): r is CoverageRow => r !== null);
}

/** The row for this market and horizon, only when the sample is large enough to quote. */
export function coverageFor(rows: readonly CoverageRow[] | null | undefined, currency: unknown, sessions: number): { row: CoverageRow | null; small: boolean; market: 'sa' | 'us' | null } {
  const market = marketOfCurrency(currency);
  if (!market || !rows) return { row: null, small: false, market };
  const row = rows.find(r => r.market === market && r.horizon === sessions) || null;
  if (!row) return { row: null, small: false, market };
  return row.n >= COVERAGE_MIN_N && row.dates >= COVERAGE_MIN_DATES ? { row, small: false, market } : { row, small: true, market };
}

const pct = (v: number) => Math.round(v * 100) + '%';
/** One honest sentence per card. Never promises coverage; states the past rate and the sample. */
export function coverageSentence(c: ReturnType<typeof coverageFor>, period: string): string {
  if (!c.market) return '';
  if (!c.row) return `لا توجد نتائج ناضجة بعد لقياس نسبة وقوع السعر داخل النطاق لأفق ${period}.`;
  const r = c.row, who = `${MARKET_LABEL[c.market]} · ${period}`;
  const head = `وقع سعر النهاية الفعلي داخل النطاق المنشور في ${pct(r.narrowCoverage)} وداخل النطاق الواسع في ${pct(r.wideCoverage)} من ${r.n} توقعًا سابقًا (${who}، ${r.dates} تاريخًا).`;
  const capped = r.capped >= CAPPED_MIN_N && r.cappedCoverage !== null ? ` وفي ${r.capped} حالة قُصّ فيها النطاق بسقف ±12% وقع السعر داخله في ${pct(r.cappedCoverage)}.` : '';
  return head + capped + (r.native < r.n ? ' النطاق المنشور للتوقعات التي صدرت قبل القاعدة الحالية محسوب بالقاعدة نفسها.' : '') +
    (c.small ? ' العينة صغيرة؛ الرقم وصف لما حدث وليس مقياسًا مستقرًا.' : '') + ' النطاق الأضيق يخطئ أكثر، ولا ضمان لأي توقع منفرد.';
}
