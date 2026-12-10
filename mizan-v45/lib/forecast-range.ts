/**
 * Published forecast range: half-width policy (model mizan-scenarios-7-half-range-1 and later).
 *
 * The engine still builds its historical band: the percentile widths of the horizon-return history, scaled by the
 * data-quality penalty. That is the WIDE range; every availability check (inspectScenarioRange) still looks at it.
 * The range that is published, stored, displayed and scored is half of the wide band's log distance from the point
 * forecast on each side:
 *   low = sqrt(P * wideLow),  high = sqrt(P * wideHigh)       (P = predicted end-of-horizon price)
 * The wide band is kept on the record as `wideRange`.
 *
 * This is a fixed rule that the owner asked for, not a fitted parameter. The coverage of the narrower band is measured
 * on stored outcomes and shown beside it; it is never assumed and no coverage is promised.
 *
 * Ceiling (model mizan-scenarios-7-half-range-cap12-1 and later, owner's example 2026-12-10: price 6.15 -> about 5.50-7.00):
 * after halving, neither bound may lie further than RANGE_CAP_LOG (0.12 in log terms, about -11.3% / +12.7%) from the point
 * forecast. Where the ceiling binds the range is no longer derived from the stock's volatility; the row says so (rangeCapped).
 * Pure and client-safe: no imports.
 */
export const RANGE_BASIS_HALF = 'half-log-width-v1';
export const RANGE_BASIS_HALF_CAP = 'half-log-width-cap12-v1';
/** Owner's ceiling: furthest log distance of a published bound from the point forecast. exp(0.12) = 1.1275, exp(-0.12) = 0.8869. */
export const RANGE_CAP_LOG = 0.12;
export type Interval = [number, number];
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
export const isInterval = (v: unknown): v is Interval =>
  Array.isArray(v) && v.length === 2 && positive(v[0]) && positive(v[1]) && v[0] <= v[1];

/**
 * Half of the log distance from `center` to each bound of `range`.
 * Null unless 0 < range[0] <= center <= range[1]. The result is clamped so that range[0] <= low <= center <= high <= range[1]
 * holds exactly, not only up to floating-point rounding.
 */
export function halveRange(center: unknown, range: unknown): Interval | null {
  if (!positive(center) || !isInterval(range) || center < range[0] || center > range[1]) return null;
  const low = Math.min(center, Math.max(range[0], Math.sqrt(center * range[0])));
  const high = Math.max(center, Math.min(range[1], Math.sqrt(center * range[1])));
  return [low, high];
}

/**
 * Clamp a range so that neither bound lies further than `capLog` (log distance) from `center`.
 * Null unless 0 < range[0] <= center <= range[1]. `capped` tells whether the ceiling changed either bound.
 */
export function capRange(center: unknown, range: unknown, capLog: number = RANGE_CAP_LOG): { range: Interval; capped: boolean } | null {
  if (!positive(center) || !isInterval(range) || center < range[0] || center > range[1] || !(capLog > 0) || !Number.isFinite(capLog)) return null;
  const floor = center * Math.exp(-capLog), ceiling = center * Math.exp(capLog);
  const low = Math.min(center, Math.max(range[0], floor)), high = Math.max(center, Math.min(range[1], ceiling));
  return { range: [low, high], capped: low > range[0] || high < range[1] };
}

/** The published rule: half of the wide band's log distance from the point forecast, then the owner's ceiling. */
export function publishedRange(center: unknown, wide: unknown): { range: Interval; capped: boolean } | null {
  const half = halveRange(center, wide);
  return half ? capRange(center, half) : null;
}

export type RangeBands = {
  /** The range the engine publishes now (half width). */
  narrow: Interval | null;
  /** The previous definition: the wide band. */
  wide: Interval | null;
  /** true when `narrow` was computed here from an older record that stored only the wide band. */
  derived: boolean;
  /** true when the owner's ceiling, not the volatility, set at least one bound of `narrow`. */
  capped: boolean;
};

/**
 * The two bands of a stored forecast row.
 * New records carry `wideRange` and their `range` is already the narrow band.
 * Older records carry only the wide band in `range`; the narrow band is then computed with the same rule, which is
 * exactly what the engine would have published, so old and new rows can be shown and counted the same way.
 */
export function rangeBands(row: { range?: unknown; wideRange?: unknown; predictedPrice?: unknown; rangeCapped?: unknown } | null | undefined): RangeBands {
  if (!row) return { narrow: null, wide: null, derived: false, capped: false };
  if (isInterval(row.range) && isInterval(row.wideRange)) return { narrow: row.range, wide: row.wideRange, derived: false, capped: row.rangeCapped === true };
  if (isInterval(row.range)) { const p = publishedRange(row.predictedPrice, row.range); return { narrow: p ? p.range : null, wide: row.range, derived: true, capped: !!p?.capped }; }
  return { narrow: null, wide: null, derived: false, capped: false };
}

/** Shown beside cumulative range-coverage figures, which count every forecast against the range as it was issued. */
export const RANGE_DEFINITION_NOTE = 'النطاق المنشور صار أضيق في التوقعات الجديدة (نصف المسافة، وبسقف ±12% حول السعر المتوقع)؛ هذه النسبة تجمع نتائج التعريفين القديم والجديد وتنخفض كلما نضجت التوقعات الجديدة.';
