import {env} from 'cloudflare:workers';
import {toCoverageRow,COVERAGE_MIN_N,COVERAGE_MIN_DATES} from '@/lib/forecast-coverage';
/** Read-only. How often the actual end close fell inside the published range and inside its middle half, per market and horizon, from stored outcomes. Writes nothing. */
const SQL=`WITH t AS (SELECT r.market market,r.horizon horizon,substr(r.created_at,1,10) d,json_extract(r.data,'$.price') px,json_extract(r.data,'$.range[0]') lo,json_extract(r.data,'$.range[1]') hi,json_extract(o.data,'$.actualPrice') a
 FROM forecast_records r JOIN forecast_outcomes o ON o.id=r.id
 WHERE r.available=1 AND json_extract(o.data,'$.state')='complete' AND r.horizon IN (1,5,21,63,126,252) AND json_extract(r.data,'$.range[0]') IS NOT NULL AND json_extract(r.data,'$.price')>0 AND json_extract(o.data,'$.actualPrice')>0),
 b AS (SELECT market,horizon,d,px,lo,hi,a,SQRT(SQRT(lo*lo*lo*hi)) q25,SQRT(SQRT(lo*hi*hi*hi)) q75 FROM t WHERE lo>0 AND hi>lo)
 SELECT market,horizon,COUNT(*) n,COUNT(DISTINCT d) dates,AVG(a BETWEEN lo AND hi) full_cov,AVG(a BETWEEN q25 AND q75) base_cov,AVG((hi-lo)/px) full_w,AVG((q75-q25)/px) base_w FROM b GROUP BY 1,2`;
let memo:{at:number;body:any}|null=null;
export async function GET(){
 try{
  if(memo&&Date.now()-memo.at<30*60000)return Response.json(memo.body,{headers:{'Cache-Control':'public, max-age=1800'}});
  const res=await (env as any).DB.prepare(SQL).all();
  const rows=((res.results||[]) as any[]).map(toCoverageRow).filter(Boolean);
  const body={rows,minSample:COVERAGE_MIN_N,minDates:COVERAGE_MIN_DATES,generatedAt:new Date().toISOString()};
  memo={at:Date.now(),body};
  return Response.json(body,{headers:{'Cache-Control':'public, max-age=1800'}});
 }catch{return Response.json({error:'تعذر حساب تغطية النطاقات.'},{status:500,headers:{'Cache-Control':'no-store'}});}
}
