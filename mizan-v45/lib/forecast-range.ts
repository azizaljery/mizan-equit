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
 * Pure and client-safe: no imports.
 */
export const RANGE_BASIS_HALF = 'half-log-width-v1';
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

export type RangeBands = {
  /** The range the engine publishes now (half width). */
  narrow: Interval | null;
  /** The previous definition: the wide band. */
  wide: Interval | null;
  /** true when `narrow` was computed here from an older record that stored only the wide band. */
  derived: boolean;
};

/**
 * The two bands of a stored forecast row.
 * New records carry `wideRange` and their `range` is already the narrow band.
 * Older records carry only the wide band in `range`; the narrow band is then computed with the same rule, which is
 * exactly what the engine would have published, so old and new rows can be shown and counted the same way.
 */
export function rangeBands(row: { range?: unknown; wideRange?: unknown; predictedPrice?: unknown } | null | undefined): RangeBands {
  if (!row) return { narrow: null, wide: null, derived: false };
  if (isInterval(row.range) && isInterval(row.wideRange)) return { narrow: row.range, wide: row.wideRange, derived: false };
  if (isInterval(row.range)) return { narrow: halveRange(row.predictedPrice, row.range), wide: row.range, derived: true };
  return { narrow: null, wide: null, derived: false };
}

/** Shown beside cumulative range-coverage figures, which count every forecast against the range as it was issued. */
export const RANGE_DEFINITION_NOTE = 'النطاق المنشور صار أضيق بالنصف في التوقعات الجديدة؛ هذه النسبة تجمع نتائج النطاقين (الواسع القديم والأضيق الجديد) وتنخفض كلما نضجت التوقعات الجديدة.';
