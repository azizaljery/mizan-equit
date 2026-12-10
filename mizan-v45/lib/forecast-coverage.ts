/**
 * Measured coverage of the published forecast ranges, shown next to the ranges themselves.
 * Pure and client-safe. It reads nothing and changes no forecast: the numbers come from the stored (forecast, outcome) pairs
 * through /api/forecast-coverage, and describe the past only. They are not a guarantee for any single forecast.
 */
export const COVERAGE_MIN_N = 100;
export const COVERAGE_MIN_DATES = 10;

export type CoverageRow = {
  market: 'sa' | 'us'; horizon: number; n: number; dates: number;
  fullCoverage: number; baseCoverage: number; fullWidthPct: number; baseWidthPct: number;
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const marketOfCurrency = (currency: unknown): 'sa' | 'us' | null => currency === 'SAR' ? 'sa' : currency === 'USD' ? 'us' : null;
export const MARKET_LABEL: Record<'sa' | 'us', string> = { sa: 'السعودي', us: 'الأمريكي' };

/** Raw aggregate row from SQL -> validated row, or null if anything is missing or out of range. */
export function toCoverageRow(r: any): CoverageRow | null {
  const market = r?.market === 'sa' || r?.market === 'us' ? r.market : null;
  // Number(null) is 0: only real numbers are accepted, so a missing aggregate can never turn into a 0% or 100% rate.
  const num = (v: unknown) => typeof v === 'number' ? v : NaN;
  const horizon = num(r?.horizon), n = num(r?.n), dates = num(r?.dates);
  const f = num(r?.full_cov), b = num(r?.base_cov), fw = num(r?.full_w), bw = num(r?.base_w);
  if (!market || ![horizon, n, dates, f, b, fw, bw].every(finite) || n < 1 || f < 0 || f > 1 || b < 0 || b > 1) return null;
  return { market, horizon, n, dates, fullCoverage: f, baseCoverage: b, fullWidthPct: 100 * fw, baseWidthPct: 100 * bw };
}

/** The row for this market and horizon, only when the sample is large enough to quote. */
export function coverageFor(rows: readonly CoverageRow[] | null | undefined, currency: unknown, sessions: number): { row: CoverageRow | null; small: boolean; market: 'sa' | 'us' | null } {
  const market = marketOfCurrency(currency);
  if (!market || !rows) return { row: null, small: false, market };
  const row = rows.find(r => r.market === market && r.horizon === sessions) || null;
  if (!row) return { row: null, small: false, market };
  return row.n >= COVERAGE_MIN_N && row.dates >= COVERAGE_MIN_DATES ? { row, small: false, market } : { row, small: true, market };
}

/** The narrower "likely" band: the saved base scenario when present, otherwise the middle half of the range in log space (same rule the engine uses). */
export function likelyBand(row: { scenarios?: { base?: unknown } | null; range?: unknown }): [number, number] | null {
  const ok = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && finite(v[0]) && finite(v[1]) && v[0] > 0 && v[1] > v[0];
  const base = row?.scenarios?.base;
  if (ok(base)) return base;
  const r = row?.range;
  if (!ok(r)) return null;
  const L = Math.log(r[1] / r[0]);
  return [r[0] * Math.exp(L * 0.25), r[0] * Math.exp(L * 0.75)];
}

const pct = (v: number) => Math.round(v * 100) + '%';
/** One honest sentence per card. Never promises coverage; states the past rate and the sample. */
export function coverageSentence(c: ReturnType<typeof coverageFor>, period: string): string {
  if (!c.market) return '';
  if (!c.row) return `لا توجد نتائج ناضجة بعد لقياس نسبة وقوع السعر داخل النطاق لأفق ${period}.`;
  const r = c.row, who = `${MARKET_LABEL[c.market]} · ${period}`;
  const head = `وقع سعر النهاية الفعلي داخل النطاق الواسع في ${pct(r.fullCoverage)} وداخل النطاق الأرجح في ${pct(r.baseCoverage)} من ${r.n} توقعًا سابقًا (${who}، ${r.dates} تاريخًا).`;
  return head + (c.small ? ' العينة صغيرة؛ الرقم وصف لما حدث وليس مقياسًا مستقرًا.' : '') + ' النطاق الأضيق يخطئ أكثر، ولا ضمان لأي توقع منفرد.';
}
