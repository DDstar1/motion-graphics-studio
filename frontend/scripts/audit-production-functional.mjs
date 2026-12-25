import {chromium,expect} from '@playwright/test';
import nextEnv from '@next/env';
import {createClient} from '@supabase/supabase-js';
import {writeFileSync} from 'node:fs';
nextEnv.loadEnvConfig(process.cwd());
const origin='https://www.clipweave.xyz';
const results=[];const errors=[];
async function check(name,run){const start=Date.now();try{const detail=await run();results.push({name,passed:true,ms:Date.now()-start,detail});console.log('PASS '+name);}catch(e){results.push({name,passed:false,ms:Date.now()-start,error:String(e.message).split('\n')[0]});console.log('FAIL '+name+': '+String(e.message).split('\n')[0]);}}
const client=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const {data,error}=await client.auth.signInWithPassword({email:process.env.SPEED_TEST_EMAIL,password:process.env.SPEED_TEST_PASSWORD});if(error)throw Error('Audit sign-in failed');
const storageKey='sb-'+new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0]+'-auth-token';
const browser=await chromium.launch({headless:true});
const guest=await browser.newContext({viewport:{width:390,height:844}});const gp=await guest.newPage();
await check('Mobile signed-out auth buttons share an equal-width row',async()=>{
 await gp.goto(origin,{waitUntil:'networkidle',timeout:60000});await gp.getByRole('button',{name:'Open account menu'}).click();
 const sign=gp.locator('#landing-account-menu').getByRole('button',{name:'Sign in',exact:true});const create=gp.locator('#landing-account-menu').getByRole('button',{name:'Create account',exact:true});await expect(sign).toBeVisible();await expect.poll(async()=>{const a=await sign.boundingBox(),b=await create.boundingBox();return Math.abs(a.width-b.width)+Math.abs(a.y-b.y);}).toBeLessThan(2);const a=await sign.boundingBox(),b=await create.boundingBox();return {widths:[a.width,b.width]};
});
await check('Sign-in modal uses its own spinner without extra feedback',async()=>{await gp.locator('#landing-account-menu').getByRole('button',{name:'Sign in',exact:true}).click();const submit=gp.locator('button[type=submit]').filter({hasText:'Sign in'});await expect(submit).toHaveAttribute('data-loading-feedback','off');return {submitFound:true};});
await guest.close();
const context=await browser.newContext({viewport:{width:1440,height:1000}});
await context.addInitScript(({key,session})=>localStorage.setItem(key,JSON.stringify(session)),{key:storageKey,session:data.session});
// Prevent paid activity and edits, including automatic continuation of existing jobs.
await context.route('**/api/**',async route=>{const request=route.request(),path=new URL(request.url()).pathname;if(request.method()!=='GET'&&/\/(renders|story-runs|director|user-voices|payments)(\/|$)/.test(path))return route.fulfill({status:409,json:{error:'Blocked by read-only production audit'}});return route.continue();});
const page=await context.newPage();const calls=[];
page.on('pageerror',e=>errors.push(String(e.message).slice(0,200)));
page.on('request',r=>{const u=new URL(r.url());if(u.origin===origin&&u.pathname.startsWith('/api/'))calls.push({path:u.pathname,method:r.method()});});
await check('Desktop actions have separate rows and logout is last',async()=>{
 await page.goto(origin,{waitUntil:'networkidle',timeout:60000});await page.getByRole('button',{name:'Open account menu'}).click();
 const studio=page.locator('#landing-account-menu').getByRole('menuitem',{name:'Open studio',exact:true});const logout=page.getByRole('button',{name:'Log out',exact:true});await expect(logout).toBeVisible();await expect.poll(async()=>{const a=await studio.boundingBox(),b=await logout.boundingBox();return b.y-a.y-a.height;}).toBeGreaterThanOrEqual(0);const a=await studio.boundingBox(),b=await logout.boundingBox();await expect(studio).toHaveAttribute('href','/studio');return {studioWidth:a.width,logoutWidth:b.width};
});
await check('Mobile studio is wider than logout and both stay on one row',async()=>{await page.setViewportSize({width:390,height:844});const a=await page.locator('#landing-account-menu').getByRole('menuitem',{name:'Open studio',exact:true}).boundingBox(),b=await page.getByRole('button',{name:'Log out',exact:true}).boundingBox();if(Math.abs(a.y-b.y)>1||a.width<=b.width)throw Error('Mobile action sizing incorrect');return {widths:[a.width,b.width]};});
await page.setViewportSize({width:1440,height:1000});
await check('Native Open studio link navigates and loads project cards',async()=>{await Promise.all([page.waitForURL(origin+'/studio',{timeout:60000}),page.locator('#landing-account-menu').getByRole('menuitem',{name:'Open studio',exact:true}).click()]);await page.locator('.project-card').first().waitFor({timeout:60000});return {projectCards:await page.locator('.project-card').count()};});
await check('Wallet reused across studio navigation',async()=>{
 await expect.poll(()=>calls.filter(c=>c.path==='/api/wallet').length).toBeGreaterThan(0);
 const before=calls.filter(c=>c.path==='/api/wallet').length;
 await page.locator('a.nav-item').filter({hasText:'Reference library'}).click();await expect(page.getByRole('heading',{name:'Your reference library.'})).toBeVisible();await page.locator('a.nav-item').filter({hasText:'Voices'}).click();await expect(page.getByRole('button',{name:'Refresh platform voices'})).toBeVisible();await expect(page.locator('.voices-loading')).toHaveCount(0,{timeout:30000});
 const after=calls.filter(c=>c.path==='/api/wallet').length;if(after!==before)throw Error('Navigation requested wallet again');return {before,after};
});
await check('Platform catalogue reused when reopening voices; manual refresh refetches',async()=>{
 const before=calls.filter(c=>c.path==='/api/platform-voices').length;
 await page.locator('a.nav-item').filter({hasText:'Reference library'}).click();await page.locator('a.nav-item').filter({hasText:'Voices'}).click();await expect(page.locator('.voices-loading')).toHaveCount(0,{timeout:30000});
 const reused=calls.filter(c=>c.path==='/api/platform-voices').length;if(reused!==before)throw Error('Catalogue refetched while cached');await page.getByRole('button',{name:'Refresh platform voices'}).click();await page.waitForResponse(r=>new URL(r.url()).pathname==='/api/platform-voices');return {before,reused,afterManual:calls.filter(c=>c.path==='/api/platform-voices').length};
});
await check('Returning to page refreshes wallet',async()=>{const before=calls.filter(c=>c.path==='/api/wallet').length;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForResponse(r=>new URL(r.url()).pathname==='/api/wallet');return {before,after:calls.filter(c=>c.path==='/api/wallet').length};});
await check('Project opens and saved clips/media remain readable',async()=>{
 await page.goto(origin+'/studio/projects/8c61f0f1-60fa-42c1-876e-87ab4259408c?tab=clips',{waitUntil:'domcontentloaded',timeout:60000});await page.getByText('Scene brief',{exact:true}).first().waitFor({timeout:60000});return {videos:await page.locator('video').count(),signingCalls:calls.filter(c=>c.path==='/api/videos/sign').length};
});
await check('Admin, referrals and public pages respond',async()=>{const paths=['/admin','/admin/voices','/referrals','/contact','/privacy'];const statuses=[];for(const path of paths){const r=await page.goto(origin+path,{waitUntil:'domcontentloaded',timeout:60000});statuses.push({path,status:r.status()});if(r.status()!==200)throw Error(path+' returned '+r.status());}return statuses;});
await check('Protected APIs reject unauthenticated requests',async()=>{const statuses=[];for(const path of ['/api/wallet','/api/admin/analytics?days=30','/api/admin/voices']){const r=await fetch(origin+path);statuses.push({path,status:r.status});if(r.ok)throw Error('Unauthenticated API allowed '+path);}return statuses;});
await check('Showcase pauses inactive videos',async()=>{await page.goto(origin,{waitUntil:'domcontentloaded',timeout:60000});const menu=page.getByRole('button',{name:'Open account menu'});await expect(async()=>{await menu.click();await expect(menu).toHaveAttribute('aria-expanded','true',{timeout:1000});}).toPass({timeout:45000});const region=page.getByRole('region',{name:'Example ClipWeave projects'});await region.hover();await region.getByRole('tab',{name:'Show Last Train in Kyoto',exact:true}).click();const first=region.locator('[data-card-index="0"] video');await first.evaluate(async v=>{v.muted=true;await v.play();});await region.getByRole('tab',{name:'Show The Light Still On',exact:true}).click();await expect(first).toHaveJSProperty('paused',true);await expect(first).toHaveJSProperty('controls',false);return {previousPaused:true};});
await check('Personal voice polling does not reload platform catalogue (mocked pending voice)',async()=>{
 await page.route('**/api/user-voices',route=>route.fulfill({json:{voices:[{id:'audit-voice',name:'Audit pending voice',status:'queued',voice_description:'Test',sample_text:'Test',seed:1}]}}));
 await page.goto(origin+'/studio/voices',{waitUntil:'networkidle',timeout:60000});await expect(page.locator('.voices-loading')).toHaveCount(0,{timeout:30000});await page.clock.install();
 const platformBefore=calls.filter(c=>c.path==='/api/platform-voices').length,personalBefore=calls.filter(c=>c.path==='/api/user-voices').length;
 await page.clock.runFor(5500);await expect.poll(()=>calls.filter(c=>c.path==='/api/user-voices').length).toBeGreaterThan(personalBefore);
 const platformAfter=calls.filter(c=>c.path==='/api/platform-voices').length;if(platformAfter!==platformBefore)throw Error('Polling refetched platform catalogue');return {mocked:true,platformBefore,platformAfter,personalBefore,personalAfter:calls.filter(c=>c.path==='/api/user-voices').length};
});
await context.close();await browser.close();
writeFileSync('docs/performance/production-functional-2026-10-10.json',JSON.stringify({origin,release:process.env.SPEED_TEST_RELEASE,measuredAt:new Date().toISOString(),results,browserErrors:errors,limits:['No paid generations, payments or prompt edits','Pending voice polling used a mocked response','Timing includes automation overhead; not Core Web Vitals']},null,2)+'\n');
console.log(JSON.stringify({passed:results.filter(r=>r.passed).length,failed:results.filter(r=>!r.passed).length,browserErrors:errors.length}));
