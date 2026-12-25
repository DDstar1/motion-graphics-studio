import { writeFileSync, readFileSync } from 'node:fs';
import nextEnv from '@next/env';
import { createClient } from '@supabase/supabase-js';
nextEnv.loadEnvConfig(process.cwd());
const origin = 'https://www.clipweave.xyz';
const paths = ['/', '/studio', '/studio/projects/8c61f0f1-60fa-42c1-876e-87ab4259408c?tab=clips', '/studio/library', '/studio/voices', '/admin', '/admin/voices', '/referrals', '/contact', '/privacy'];
const apiPaths = ['/api/wallet', '/api/platform-voices', '/api/admin/voices', '/api/admin/analytics?days=30', '/api/admin/payment-mode'];
const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {auth:{persistSession:false,autoRefreshToken:false}});
const {data,error} = await client.auth.signInWithPassword({email:process.env.SPEED_TEST_EMAIL,password:process.env.SPEED_TEST_PASSWORD});
if(error) throw Error('Audit login failed: '+error.message);
const measurements=[];
for(let run=1;run<=3;run++) {
 for(const path of [...paths,...apiPaths]) {
  const start=performance.now();
  const response=await fetch(origin+path,{headers:path.startsWith('/api/')?{Authorization:'Bearer '+data.session.access_token}:{},signal:AbortSignal.timeout(60000)});
  const headerMs=Math.round(performance.now()-start);
  const body=await response.arrayBuffer();
  measurements.push({path,run,status:response.status,headerMs,totalMs:Math.round(performance.now()-start),bytes:body.byteLength,cache:response.headers.get('x-vercel-cache')});
 }
 console.log('Finished production sample '+run);
}
const output='docs/performance/production-speed-followup-2026-10-10.json';
writeFileSync(output,JSON.stringify({origin,release:process.env.SPEED_TEST_RELEASE,measuredAt:new Date().toISOString(),measurements},null,2)+'\n');
const previous=JSON.parse(readFileSync('docs/performance/production-speed-2026-10-10.json','utf8')).measurements;
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
let report='# Production speed follow-up — 10 October 2026\n\nRelease: `'+process.env.SPEED_TEST_RELEASE+'`. Three sequential samples per route, including full response reading from this machine. API requests use the authorized owner account. HTML measurements cover the response shell, not hydration, LCP, or time to usable data. No paid generation or prompt edits were initiated.\n\n| Route | Previous median | New median | Range | Status |\n| --- | --- | --- | --- | --- |\n';
for(const path of [...paths,...apiPaths]) {
 const rows=measurements.filter(row=>row.path===path);
 const old=previous.filter(row=>row.path===path).map(row=>row.totalMs);
 const times=rows.map(row=>row.totalMs);
 report+='| '+path+' | '+(old.length?median(old)+' ms':'—')+' | '+median(times)+' ms | '+Math.min(...times)+'–'+Math.max(...times)+' ms | '+[...new Set(rows.map(row=>row.status))].join(', ')+' |\n';
 console.log(path,median(times)+' ms',rows.map(row=>row.status).join('/'));
}
report+='\nThe comparison uses small samples taken at different times; network conditions and server warmth can affect results. It does not isolate the cause of each timing change. Project asset parallelism, deferred archives and background showcase preparation require browser/database traces to measure their full interaction benefit. Inactive showcase video preload is disabled, but this HTTP audit does not measure media transfer savings.\n';
writeFileSync('docs/performance/production-audit-followup-2026-10-10.md',report);
