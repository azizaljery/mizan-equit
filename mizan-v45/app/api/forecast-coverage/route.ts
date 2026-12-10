import {env} from 'cloudflare:workers';
import {toCoverageRow,COVERAGE_MIN_N,COVERAGE_MIN_DATES,COVERAGE_SCHEMA} from '@/lib/forecast-coverage';
import {RANGE_BASIS_HALF_CAP,RANGE_CAP_LOG} from '@/lib/forecast-range';
/**
 * Read-only. How often the actual end close fell inside the range the engine publishes now and inside the wide band, per market and
 * horizon, from stored outcomes. Writes nothing.
 * Every record is counted with the current rule applied to its wide band (wideRange, or range for records that stored only the wide band):
 * half of the log distance from the predicted price (sqrt(P * bound)), then the ceiling P*exp(-cap) .. P*exp(cap) (lib/forecast-range.ts).
 * Only records whose predicted price lies inside the wide band are counted. `native` counts records issued under the current rule;
 * `capped` counts records where the ceiling set at least one bound, with their own coverage.
 */
const FLOOR=Math.exp(-RANGE_CAP_LOG).toPrecision(17),CEILING=Math.exp(RANGE_CAP_LOG).toPrecision(17);
const SQL=`WITH t AS (SELECT r.market market,r.horizon horizon,substr(r.created_at,1,10) d,json_extract(r.data,'$.price') px,json_extract(r.data,'$.predictedPrice') pp,
  json_extract(r.data,'$.range[0]') rl,json_extract(r.data,'$.range[1]') rh,json_extract(r.data,'$.wideRange[0]') wl0,json_extract(r.data,'$.wideRange[1]') wh0,
  json_extract(r.data,'$.rangeBasis') basis,json_extract(o.data,'$.actualPrice') a
 FROM forecast_records r JOIN forecast_outcomes o ON o.id=r.id
 WHERE r.available=1 AND json_extract(o.data,'$.state')='complete' AND r.horizon IN (1,5,21,63,126,252) AND json_extract(r.data,'$.range[0]') IS NOT NULL AND json_extract(r.data,'$.range[1]') IS NOT NULL
  AND json_extract(r.data,'$.price')>0 AND json_extract(r.data,'$.predictedPrice')>0 AND json_extract(o.data,'$.actualPrice')>0),
 b AS (SELECT market,horizon,d,px,pp,a,COALESCE(wl0,rl) wl,COALESCE(wh0,rh) wh,CASE WHEN basis='${RANGE_BASIS_HALF_CAP}' THEN 1 ELSE 0 END nat FROM t),
 h AS (SELECT *,SQRT(pp*wl) hl,SQRT(pp*wh) hh FROM b WHERE wl>0 AND wh>wl AND pp BETWEEN wl AND wh),
 q AS (SELECT *,MAX(hl,pp*${FLOOR}) nl,MIN(hh,pp*${CEILING}) nh,CASE WHEN hl<pp*${FLOOR} OR hh>pp*${CEILING} THEN 1 ELSE 0 END cap FROM h)
 SELECT market,horizon,COUNT(*) n,SUM(nat) native,COUNT(DISTINCT d) dates,AVG(a BETWEEN nl AND nh) narrow_cov,AVG(a BETWEEN wl AND wh) wide_cov,AVG((nh-nl)/px) narrow_w,AVG((wh-wl)/px) wide_w,
  SUM(cap) capped,AVG(CASE WHEN cap=1 THEN (a BETWEEN nl AND nh) END) capped_cov
 FROM q GROUP BY 1,2`;
let memo:{at:number;body:any}|null=null;
export async function GET(){
 try{
  if(memo&&Date.now()-memo.at<30*60000)return Response.json(memo.body,{headers:{'Cache-Control':'public, max-age=1800'}});
  const res=await (env as any).DB.prepare(SQL).all();
  const rows=((res.results||[]) as any[]).map(toCoverageRow).filter(Boolean);
  const body={schema:COVERAGE_SCHEMA,rows,minSample:COVERAGE_MIN_N,minDates:COVERAGE_MIN_DATES,generatedAt:new Date().toISOString()};
  memo={at:Date.now(),body};
  return Response.json(body,{headers:{'Cache-Control':'public, max-age=1800'}});
 }catch{return Response.json({error:'تعذر حساب تغطية النطاقات.'},{status:500,headers:{'Cache-Control':'no-store'}});}
}
