import test from 'node:test';
import assert from 'node:assert/strict';
const m = await import(process.env.MIZAN_TEST_MODULE), C = m.forecastCoverage;
const row = (o = {}) => ({ market: 'us', horizon: 21, n: 1030, dates: 36, fullCoverage: 0.79, baseCoverage: 0.528, fullWidthPct: 34.7, baseWidthPct: 17.1, ...o });
test('SQL rows are validated; bad or out-of-range rows are dropped', () => {
  const ok = C.toCoverageRow({ market: 'sa', horizon: 5, n: 10, dates: 3, full_cov: 0.86, base_cov: 0.53, full_w: 0.117, base_w: 0.0585 });
  assert.equal(ok.market, 'sa'); assert.ok(Math.abs(ok.fullWidthPct - 11.7) < 1e-9);
  assert.equal(C.toCoverageRow({ market: 'eu', horizon: 5, n: 10, dates: 3, full_cov: 0.8, base_cov: 0.5, full_w: 0.1, base_w: 0.05 }), null);
  assert.equal(C.toCoverageRow({ market: 'us', horizon: 5, n: 10, dates: 3, full_cov: 1.2, base_cov: 0.5, full_w: 0.1, base_w: 0.05 }), null);
  assert.equal(C.toCoverageRow({ market: 'us', horizon: 5, n: 0, dates: 0, full_cov: 0.8, base_cov: 0.5, full_w: 0.1, base_w: 0.05 }), null);
  assert.equal(C.toCoverageRow({ market: 'us', horizon: 5, n: 10, dates: 3, full_cov: null, base_cov: 0.5, full_w: 0.1, base_w: 0.05 }), null);
});
test('market comes from the currency; unknown currency gets nothing', () => {
  const rows = [row(), row({ market: 'sa', n: 682, dates: 36, fullCoverage: 0.877 })];
  assert.equal(C.coverageFor(rows, 'USD', 21).row.market, 'us');
  assert.equal(C.coverageFor(rows, 'SAR', 21).row.market, 'sa');
  assert.equal(C.coverageFor(rows, 'EUR', 21).row, null);
  assert.equal(C.coverageSentence(C.coverageFor(rows, 'EUR', 21), 'شهر'), '');
});
test('small samples are flagged, missing horizons say so, nothing is invented', () => {
  const rows = [row({ n: 40, dates: 5 })];
  const small = C.coverageFor(rows, 'USD', 21);
  assert.equal(small.small, true);
  assert.match(C.coverageSentence(small, 'شهر'), /العينة صغيرة/);
  const none = C.coverageFor(rows, 'USD', 252);
  assert.equal(none.row, null);
  assert.match(C.coverageSentence(none, 'سنة'), /لا توجد نتائج ناضجة/);
});
test('the sentence quotes the measured rates and never promises coverage', () => {
  const s = C.coverageSentence(C.coverageFor([row()], 'USD', 21), 'شهر');
  assert.match(s, /79%/); assert.match(s, /53%/); assert.match(s, /1030/);
  assert.match(s, /لا ضمان/); assert.doesNotMatch(s, /يضمن/);
});
test('likely band: saved base scenario first, otherwise the middle half of the range in log space', () => {
  assert.deepEqual(C.likelyBand({ scenarios: { base: [101, 109] }, range: [90, 120] }), [101, 109]);
  const [a, b] = C.likelyBand({ range: [80, 125] });
  const L = Math.log(125 / 80);
  assert.ok(Math.abs(a - 80 * Math.exp(L * 0.25)) < 1e-9 && Math.abs(b - 80 * Math.exp(L * 0.75)) < 1e-9);
  assert.ok(a > 80 && b < 125 && a < b);
  assert.equal(C.likelyBand({ range: [100, 100] }), null);
  assert.equal(C.likelyBand({}), null);
});
