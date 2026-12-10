import test from 'node:test';
import assert from 'node:assert/strict';
const m = await import(process.env.MIZAN_TEST_MODULE), C = m.forecastCoverage;
const row = (o = {}) => ({ market: 'us', horizon: 21, n: 1030, native: 0, dates: 36, narrowCoverage: 0.531, wideCoverage: 0.789, narrowWidthPct: 17.0, wideWidthPct: 34.6, capped: 0, cappedCoverage: null, ...o });
const sql = (o = {}) => ({ market: 'sa', horizon: 5, n: 10, native: 4, dates: 3, narrow_cov: 0.53, wide_cov: 0.86, narrow_w: 0.0585, wide_w: 0.117, capped: 2, capped_cov: 0.5, ...o });
test('SQL rows are validated; bad or out-of-range rows are dropped', () => {
  const ok = C.toCoverageRow(sql());
  assert.equal(ok.market, 'sa'); assert.equal(ok.native, 4); assert.ok(Math.abs(ok.wideWidthPct - 11.7) < 1e-9); assert.ok(Math.abs(ok.narrowWidthPct - 5.85) < 1e-9);
  assert.equal(C.toCoverageRow(sql({ market: 'eu' })), null);
  assert.equal(C.toCoverageRow(sql({ wide_cov: 1.2 })), null);
  assert.equal(C.toCoverageRow(sql({ n: 0, native: 0, dates: 0 })), null);
  assert.equal(C.toCoverageRow(sql({ narrow_cov: null })), null);      // a missing aggregate must never become 0%
  assert.equal(C.toCoverageRow(sql({ native: null })), null);
  assert.equal(C.toCoverageRow(sql({ native: 11 })), null);            // more native rows than rows
  assert.equal(C.toCoverageRow(sql({ narrow_w: -0.1 })), null);
  // the capped part: a count within n, and a rate only when there is at least one capped case
  assert.equal(ok.capped, 2); assert.equal(ok.cappedCoverage, 0.5);
  assert.equal(C.toCoverageRow(sql({ capped: 11 })), null);
  assert.equal(C.toCoverageRow(sql({ capped: null })), null);
  assert.equal(C.toCoverageRow(sql({ capped_cov: null })), null);                // capped cases without a rate are rejected
  assert.equal(C.toCoverageRow(sql({ capped: 0, capped_cov: null })).cappedCoverage, null);
  assert.equal(C.toCoverageRow(sql({ capped_cov: 1.5 })), null);
});
test('the API body is accepted only in the current shape; an older cached body is ignored, not misread', () => {
  const body = { schema: C.COVERAGE_SCHEMA, rows: [sql(), sql({ market: 'xx' })] };
  const rows = C.coverageRowsFrom(body);
  assert.equal(rows.length, 1); assert.equal(rows[0].market, 'sa');
  assert.equal(C.coverageRowsFrom({ rows: [sql()] }), null);                         // the first shape had no schema marker
  assert.equal(C.coverageRowsFrom({ schema: 1, rows: [sql()] }), null);
  assert.equal(C.coverageRowsFrom({ schema: 2, rows: [sql()] }), null);                 // the half-range shape, without capped counts
  assert.equal(C.coverageRowsFrom({ schema: C.COVERAGE_SCHEMA, rows: 'x' }), null);
  assert.equal(C.coverageRowsFrom(null), null);
  // an old-shape row (fullCoverage/baseCoverage from the first version) cannot pass as a new one
  assert.equal(C.toCoverageRow({ market: 'us', horizon: 5, n: 10, dates: 3, full_cov: 0.8, base_cov: 0.5, full_w: 0.1, base_w: 0.05 }), null);
});
test('market comes from the currency; unknown currency gets nothing', () => {
  const rows = [row(), row({ market: 'sa', n: 682, dates: 36, wideCoverage: 0.877 })];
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
test('the sentence quotes the measured rates of both bands and never promises coverage', () => {
  const s = C.coverageSentence(C.coverageFor([row()], 'USD', 21), 'شهر');
  assert.match(s, /53%/); assert.match(s, /79%/); assert.match(s, /1030/);
  assert.ok(s.indexOf('53%') < s.indexOf('79%'), 'the published (narrow) band is named first');
  assert.match(s, /لا ضمان/); assert.doesNotMatch(s, /يضمن/);
  // old records have a computed narrow band: the sentence says so, once their count is below the total
  assert.match(s, /محسوب بالقاعدة نفسها/);
  assert.doesNotMatch(C.coverageSentence(C.coverageFor([row({ native: 1030 })], 'USD', 21), 'شهر'), /محسوب بالقاعدة نفسها/);
  // capped cases are quoted on their own once there are enough of them, never below the minimum
  const capped = C.coverageSentence(C.coverageFor([row({ capped: 195, cappedCoverage: 0.369 })], 'USD', 21), 'شهر');
  assert.match(capped, /195 حالة/); assert.match(capped, /37%/); assert.match(capped, /±12%/);
  assert.doesNotMatch(C.coverageSentence(C.coverageFor([row({ capped: 29, cappedCoverage: 0.2 })], 'USD', 21), 'شهر'), /حالة قُصّ/);
});

// The paper bot and VOSA were tuned on the wide band: narrowing the published range must not reach them.
const NOW = Date.parse('2026-12-10T12:00:00Z');
const fakeDb = records => ({ prepare: () => ({ bind: () => ({ all: async () => ({ results: records }) }) }) });
const rec = (id, data) => ({ id, symbol: 'AAA', horizon: 5, confidence: 'متوسط', created_at: '2026-12-10T10:00:00.000Z', model: 'mizan-scenarios-7-x', data: JSON.stringify(data) });
const call = { policy: 'mizan-direction-v1', direction: 'صاعد', votes: 3, strength: 'متوسطة', targetPrice: 103 };
test('bot signals read the wide band: wideRange when the record has it, range for older records', async () => {
  const fresh = await m.botData.mizanSignals(fakeDb([rec('f1', { price: 100, range: [96, 108], wideRange: [90, 115], call })]), 'us', NOW);
  assert.equal(fresh.length, 1); assert.deepEqual(JSON.parse(fresh[0].basis_json).range, [90, 115]);
  const old = await m.botData.mizanSignals(fakeDb([rec('f2', { price: 100, range: [95, 106], call })]), 'us', NOW);
  assert.equal(old.length, 1); assert.deepEqual(JSON.parse(old[0].basis_json).range, [95, 106]);
  const none = await m.botData.mizanSignals(fakeDb([rec('f3', { price: 100, call })]), 'us', NOW);
  assert.equal(JSON.parse(none[0].basis_json).range, null);
});
