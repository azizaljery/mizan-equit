import test from 'node:test';
import assert from 'node:assert/strict';
import {forecasts,MODEL_VERSION} from '../lib/research-model.ts';
import {DEFAULT_SETTINGS} from '../lib/site-settings.ts';
import {halveRange,rangeBands,isInterval,RANGE_BASIS_HALF} from '../lib/forecast-range.ts';
import {syntheticReport,diagnosticCases,NOW} from '../research/forecast-repair/fixtures.mjs';

const near=(a,b,eps=1e-9)=>assert.ok(Math.abs(a-b)<=eps*Math.max(1,Math.abs(a),Math.abs(b)),`${a} vs ${b}`);

test('halveRange: half of the log distance from the centre on each side',()=>{
  const [lo,hi]=halveRange(100,[64,169]);
  near(lo,80);near(hi,130);                                   // sqrt(100*64)=80, sqrt(100*169)=130
  near(Math.log(100/lo),0.5*Math.log(100/64));near(Math.log(hi/100),0.5*Math.log(169/100));
  const [l2,h2]=halveRange(50,[40,81]);assert.ok(l2>40&&h2<81&&l2<50&&h2>50);
});
test('halveRange: the result stays inside the wide band and around the centre exactly',()=>{
  for(const [c,r] of [[100,[100,121]],[100,[81,100]],[7.123,[7.123,7.123]],[1e-3,[5e-4,2e-3]],[12345.678,[9000,20000]]]){
    const out=halveRange(c,r);assert.ok(out,String(r));
    assert.ok(r[0]<=out[0]&&out[0]<=c&&c<=out[1]&&out[1]<=r[1],`${c} ${r} -> ${out}`);
  }
});
test('halveRange refuses what it cannot place around the centre',()=>{
  assert.equal(halveRange(100,[101,120]),null);               // centre below the band
  assert.equal(halveRange(100,[80,99]),null);                 // centre above the band
  assert.equal(halveRange(0,[80,120]),null);assert.equal(halveRange(-5,[80,120]),null);
  assert.equal(halveRange(NaN,[80,120]),null);assert.equal(halveRange(null,[80,120]),null);assert.equal(halveRange(undefined,[80,120]),null);
  assert.equal(halveRange(100,[120,80]),null);assert.equal(halveRange(100,[0,120]),null);assert.equal(halveRange(100,[80]),null);assert.equal(halveRange(100,null),null);
  assert.equal(isInterval([1,2]),true);assert.equal(isInterval([2,1]),false);assert.equal(isInterval(['1',2]),false);
});
test('rangeBands: new records keep both bands, old records get the narrow band by the same rule, junk gets nothing',()=>{
  const fresh=rangeBands({range:[80,130],wideRange:[64,169],predictedPrice:100});
  assert.deepEqual(fresh,{narrow:[80,130],wide:[64,169],derived:false});
  const old=rangeBands({range:[64,169],predictedPrice:100});
  assert.equal(old.derived,true);assert.deepEqual(old.wide,[64,169]);near(old.narrow[0],80);near(old.narrow[1],130);
  assert.deepEqual(rangeBands({range:[64,169]}).wide,[64,169]);assert.equal(rangeBands({range:[64,169]}).narrow,null);   // no centre -> no invented narrow band
  assert.deepEqual(rangeBands(null),{narrow:null,wide:null,derived:false});
  assert.deepEqual(rangeBands({range:'x'}),{narrow:null,wide:null,derived:false});
  // a wideRange without a valid range is not trusted
  assert.equal(rangeBands({wideRange:[64,169],predictedPrice:100}).narrow,null);
});

test('engine: the published range is half the wide band in log distance, and everything shown agrees with it',()=>{
  let checked=0;
  for(const c of diagnosticCases(DEFAULT_SETTINGS)){
    const out=forecasts(c.report,null,c.now,c.settings);
    for(const row of out.rows.filter(r=>r.available)){
      checked++;
      const P=row.predictedPrice,[lo,hi]=row.range,[wl,wh]=row.wideRange,tag=`${c.id} h${row.sessions}`;
      assert.equal(row.rangeBasis,RANGE_BASIS_HALF,tag);
      assert.ok(wl<lo&&hi<wh&&lo<=P&&P<=hi,`${tag} ${wl} ${lo} ${P} ${hi} ${wh}`);
      near(Math.log(P/lo),0.5*Math.log(P/wl),1e-9);near(Math.log(hi/P),0.5*Math.log(wh/P),1e-9);
      assert.deepEqual(row.range,halveRange(P,row.wideRange),tag);
      // expected change and scenarios are cut from the published band
      near(row.change[0],(lo/row.price-1)*100);near(row.change[1],(hi/row.price-1)*100);
      const s=row.scenarios;assert.equal(s.negative[0],lo);assert.equal(s.positive[1],hi);
      assert.equal(s.negative[1],s.base[0]);assert.equal(s.base[1],s.positive[0]);assert.ok(s.negative[0]<s.negative[1]&&s.base[0]<s.base[1]&&s.positive[0]<s.positive[1]);
      // the diagnostics keep describing what the availability gate inspected: the wide band
      near(row.diagnostics.range.low,wl);near(row.diagnostics.range.high,wh);
      assert.deepEqual(rangeBands(row),{narrow:row.range,wide:row.wideRange,derived:false});
    }
  }
  assert.ok(checked>=6,'at least the calm fixture issues rows');
});
test('engine: availability is still decided on the wide band, never on the narrower published one',()=>{
  const tight=diagnosticCases(DEFAULT_SETTINGS).find(c=>c.id==='wide_range_policy');       // maxSigma 1: the wide band exceeds the policy
  const out=forecasts(tight.report,null,tight.now,tight.settings);
  const blocked=out.rows.filter(r=>!r.available);
  assert.ok(blocked.length>0,'the policy must still stop some horizons');
  for(const row of blocked){assert.equal(row.range,null);assert.equal(row.wideRange,undefined);assert.equal(row.rangeBasis,undefined);}
  assert.ok(blocked.some(r=>r.reasons.some(x=>/اتساع النطاق/.test(x))),'range_too_wide is still raised on the wide band');
  // rows that were never available keep no range at all
  const short=forecasts(syntheticReport({id:'TEST_US_SHORT',count:10}),null,NOW);
  assert.ok(short.rows.every(r=>!r.available&&r.range===null&&r.wideRange===undefined));
});
test('engine: the centre, the direction and availability do not depend on the published band',()=>{
  // The half-range rule only reads the finished wide band; run twice and from the single-horizon path: identical outputs.
  const a=forecasts(syntheticReport(),null,NOW),b=forecasts(syntheticReport(),null,NOW);
  assert.deepEqual(a.rows.map(r=>[r.sessions,r.available,r.predictedPrice,r.direction,r.range,r.wideRange]),b.rows.map(r=>[r.sessions,r.available,r.predictedPrice,r.direction,r.range,r.wideRange]));
  const one=forecasts(syntheticReport(),null,NOW,DEFAULT_SETTINGS,[{name:'أسبوع',sessions:5}]).rows[0],ref=a.rows.find(r=>r.sessions===5);
  assert.deepEqual([one.predictedPrice,one.range,one.wideRange],[ref.predictedPrice,ref.range,ref.wideRange]);
});
test('model version: new tag, same prefix, so the shadow range streams keep running',()=>{
  assert.equal(MODEL_VERSION,'mizan-scenarios-7-half-range-1');
  assert.ok(MODEL_VERSION.startsWith('mizan-scenarios-7-'));
  assert.ok(forecasts(syntheticReport(),null,NOW).version.startsWith(MODEL_VERSION+'-'));
});
