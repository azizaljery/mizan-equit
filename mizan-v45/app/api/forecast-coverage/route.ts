import {env} from 'cloudflare:workers';
import {toCoverageRow,COVERAGE_MIN_N,COVERAGE_MIN_DATES,COVERAGE_SCHEMA} from '@/lib/forecast-coverage';
/**
 * Read-only. How often the actual end close fell inside the published (narrow) range and inside the wide band, per market and horizon,
 * from stored outcomes. Writes nothing.
 * Records of the half-range model carry both bands (range = narrow, wideRange = wide). Older records carry only the wide band in `range`;
 * their narrow band is sqrt(predictedPrice * bound), the same rule the engine applies (lib/forecast-range.ts), counted only when the
 * predicted price lies inside the wide band. `native` is how many of the counted records stored their narrow band themselves.
 */
const SQL=`WITH t AS (SELECT r.market market,r.horizon horizon,substr(r.created_at,1,10) d,json_extract(r.data,'$.price') px,json_extract(r.data,'$.predictedPrice') pp,
  json_extract(r.data,'$.range[0]') rl,json_extract(r.data,'$.range[1]') rh,json_extract(r.data,'$.wideRange[0]') wl0,json_extract(r.data,'$.wideRange[1]') wh0,json_extract(o.data,'$.actualPrice') a
 FROM forecast_records r JOIN forecast_outcomes o ON o.id=r.id
 WHERE r.available=1 AND json_extract(o.data,'$.state')='complete' AND r.horizon IN (1,5,21,63,126,252) AND json_extract(r.data,'$.range[0]') IS NOT NULL AND json_extract(r.data,'$.range[1]') IS NOT NULL
  AND json_extract(r.data,'$.price')>0 AND json_extract(r.data,'$.predictedPrice')>0 AND json_extract(o.data,'$.actualPrice')>0),
 b AS (SELECT market,horizon,d,px,pp,a,COALESCE(wl0,rl) wl,COALESCE(wh0,rh) wh,CASE WHEN wl0 IS NOT NULL THEN rl ELSE SQRT(pp*rl) END nl,CASE WHEN wl0 IS NOT NULL THEN rh ELSE SQRT(pp*rh) END nh,CASE WHEN wl0 IS NOT NULL THEN 1 ELSE 0 END nat FROM t)
 SELECT market,horizon,COUNT(*) n,SUM(nat) native,COUNT(DISTINCT d) dates,AVG(a BETWEEN nl AND nh) narrow_cov,AVG(a BETWEEN wl AND wh) wide_cov,AVG((nh-nl)/px) narrow_w,AVG((wh-wl)/px) wide_w
 FROM b WHERE wl>0 AND wh>wl AND pp BETWEEN wl AND wh AND nl>0 AND nh>=nl GROUP BY 1,2`;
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
