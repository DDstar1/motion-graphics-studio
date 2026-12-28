import {expect,test,type Page,type Route} from '@playwright/test';
import {buildNarrationUploadFixture} from './support/narration-upload-fixture.mjs';
let fixture:{bundle:string;html:string};
test.beforeAll(async({},worker)=>{fixture=await buildNarrationUploadFixture(worker.workerIndex);});
const plan={title:'Campaign',visualDirection:'Bold',scenes:[{title:'Intro',intent:'Hook',startWord:0,endWord:1,onScreenText:'Hello',visual:'Logo'}],suggestedReferences:[]};
const base={prepared:true,narration:null,duration:30,plan,versions:[],pipelineStep:null};
async function pageFixture(page:Page,state:()=>Record<string,unknown>,render?:()=>void){
 await page.route('http://localhost/__narration__/**',(route:Route)=>route.fulfill({contentType:route.request().url().endsWith('bundle.js')?'application/javascript':'text/html',body:route.request().url().endsWith('bundle.js')?fixture.bundle:fixture.html}));
 await page.route('http://localhost/api/**',async(route:Route)=>{
  const url=new URL(route.request().url());
  if(url.pathname.endsWith('/render')){render?.();await route.fulfill({status:202,contentType:'application/x-ndjson',body:JSON.stringify({step:'images',status:'preparing'})+'\n'});return;}
  await route.fulfill({json:url.pathname.endsWith('/state')?state():{available:true,voices:[]}});
 });
}
test('accepted preparation is restored after navigation and switches to worker progress',async({page})=>{
 let step:string|null=null;let versions:Record<string,unknown>[]=[];let submissions=0;
 await pageFixture(page,()=>({...base,pipelineStep:step,versions}),()=>{step='images';submissions++;});
 await page.goto('http://localhost/__narration__/');
 await page.getByRole('button',{name:'Create video',exact:true}).click();
 await expect.poll(()=>submissions).toBe(1);
 await expect(page.getByRole('button',{name:'Project settings',exact:true})).toBeDisabled();
 // Preparation continues independently while this page is closed.
 await page.goto('about:blank');step='render';await page.goto('http://localhost/__narration__/');
 await expect(page.getByText('Submitting render',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Create video',exact:true})).toHaveCount(0);
 step=null;versions=[{id:'v1',revision:1,status:'rendering',progress:60,videoUrl:null}];
 await page.reload();await expect(page.getByRole('heading',{name:'Your video versions'})).toBeVisible();await expect(page.getByText('60%',{exact:true})).toBeVisible();
 expect(submissions).toBe(1);
});
test('pre-submission failure stays visible across reload and keeps the scene plan',async({page})=>{
 await pageFixture(page,()=>({...base,pipelineError:'The renderer could not accept this request.'}));
 await page.goto('http://localhost/__narration__/');
 for(let i=0;i<2;i++){
  await expect(page.getByRole('alert').filter({hasText:'Video creation stopped.'})).toContainText('Your scene plan is saved.');
  await expect(page.getByRole('button',{name:'Create video',exact:true})).toBeEnabled();
  if(!i)await page.reload();
 }
});
test('a temporary status error does not permanently stop polling',async({page})=>{
 await page.clock.install();let reads=0;
 await pageFixture(page,()=>({...base,pipelineStep:'render'}));
 await page.route('http://localhost/api/motion-graphics/state?**',async route=>{
  reads++;
  if(reads===2){await route.fulfill({status:503,json:{error:'Temporary status outage'}});return;}
  await route.fulfill({json:{...base,pipelineStep:reads>2?null:'render',versions:reads>2?[{id:'done',revision:1,status:'completed',progress:100}]:[]}});
 });
 await page.goto('http://localhost/__narration__/');await expect(page.getByText('Submitting render',{exact:true})).toBeVisible();
 await page.clock.runFor(5500);await expect.poll(()=>reads).toBe(2);
 await page.clock.runFor(5500);await expect.poll(()=>reads).toBeGreaterThan(2);
 await expect(page.getByText('Submitting render',{exact:true})).toHaveCount(0);await expect(page.getByRole('heading',{name:'Your video versions'})).toBeVisible();
});
