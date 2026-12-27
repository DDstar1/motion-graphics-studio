import { readFile } from 'node:fs/promises';
import { NARRATION_PRESETS } from '../src/lib/narration-presets';
import { expect, test } from '@playwright/test';
import { buildNarrationUploadFixture } from './support/narration-upload-fixture.mjs';
let fixture: {bundle: string; html: string};
test.beforeAll(async ({}, worker) => { fixture = await buildNarrationUploadFixture(worker.workerIndex); });
const sound = {id:'30000000-0000-4000-8000-000000000003',name:'voice.wav',duration:12,audioUrl:'/private-audio'};
const plan = {title:'Launch',visualDirection:'Bold',scenes:[{title:'Intro',intent:'Hook',startWord:0,endWord:1,onScreenText:'Hello',visual:'Logo'}],suggestedReferences:[]};
test('upload, preview, transcribe and restore the original narration without choosing a generated voice', async ({page}) => {
  let prepared = false;
  const requests: Record<string, unknown>[] = [];
  await page.route('http://localhost/__narration__/**', route => route.fulfill({contentType:route.request().url().endsWith('bundle.js')?'application/javascript':'text/html',body:route.request().url().endsWith('bundle.js')?fixture.bundle:fixture.html}));
  await page.route('http://localhost/api/**', async route => {
    const req = route.request(); const url = new URL(req.url()); let data: unknown = {};
    if (url.pathname.endsWith('/state')) data = {prepared,narration:prepared?'Hello world':null,voiceId:prepared?'voiceover':null,uploadedNarration:prepared?sound:null,plan:prepared?plan:null,versions:[]};
    else if (url.pathname.endsWith('/extract-narration')) data = {narration:''};
    else if (url.pathname.endsWith('/catalog')) data = {voices:[{id:'voice',name:'Test voice'}]};
    else if (url.pathname.endsWith('/narration-upload')) {
      if (req.method() === 'PUT') data = {uploaded:true};
      else data = req.postDataJSON().action === 'reserve' ? {soundId:sound.id,chunkSize:3*1024*1024} : {sound};
    } else if (url.pathname.endsWith('/prepare')) {
      requests.push(req.postDataJSON()); prepared = true;
      data = {narration:'Hello world',manifest:{duration:12,words:[]},plan};
    }
    await route.fulfill({json:data});
  });
  await page.goto('http://localhost/__narration__/');
  await page.getByRole('button',{name:'With voice-over',exact:true}).click();
  await page.getByRole('button',{name:'Upload my narration',exact:true}).click();
  await expect(page.getByLabel('Narrator',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Transcribe & create scene plan'})).toBeDisabled();
  await page.getByLabel('Your narration audio',{exact:true}).setInputFiles({name:'voice.wav',mimeType:'audio/wav',buffer:Buffer.from('test recording')});
  await expect(page.getByLabel('Your uploaded narration')).toHaveAttribute('src',sound.audioUrl);
  await page.getByRole('button',{name:'Transcribe & create scene plan'}).click();
  await expect(page.getByLabel('Transcript',{exact:true})).toHaveValue('Hello world');
  expect(requests[0].voiceoverSoundId).toBe(sound.id);
  expect(requests[0]).not.toHaveProperty('voiceId'); expect(requests[0]).not.toHaveProperty('narration');
  await expect(page.getByRole('button',{name:'Create video',exact:true})).toBeEnabled();
  await page.reload();
  await expect(page.getByRole('button',{name:'Upload my narration',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByLabel('Transcript',{exact:true})).toHaveValue('Hello world');
  await expect(page.getByRole('button',{name:'Create video',exact:true})).toBeEnabled();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for (const unavailableInCatalogue of [true, false]) {
  test(`unavailable narration directs users to upload and preserves recordings if transcription is blocked (${unavailableInCatalogue ? 'catalogue' : 'generation'})`, async ({page}, testInfo) => {
    await page.route('http://localhost/__narration__/**', route => route.fulfill({contentType:route.request().url().endsWith('bundle.js')?'application/javascript':'text/html',body:route.request().url().endsWith('bundle.js')?fixture.bundle:fixture.html}));
    await page.route('http://localhost/api/**', async route => {
      const req=route.request(), url=new URL(req.url());let data:unknown={},status=200;
      if(url.pathname.endsWith('/state')) data={prepared:false,narration:null,voiceId:null,plan:null,versions:[]};
      else if(url.pathname.endsWith('/extract-narration')) data={narration:'Hello world'};
      else if(url.pathname.endsWith('/catalog')) data={available:!unavailableInCatalogue,voices:[{id:'voice',name:'Test voice'}]};
      else if(url.pathname.endsWith('/narration-upload')) data=req.method()==='PUT'?{uploaded:true}:req.postDataJSON().action==='reserve'?{soundId:sound.id,chunkSize:3*1024*1024}:{sound};
      else if(url.pathname.endsWith('/prepare')) {
        status=503;data=req.postDataJSON().voiceoverSoundId?{code:'NARRATION_TRANSCRIPTION_UNAVAILABLE',error:'Transcription is temporarily unavailable. Your recording is saved. Try again later or continue without voice-over.'}:{code:'NARRATION_GENERATION_UNAVAILABLE',error:'Voice generation is temporarily unavailable. Upload your recorded narration instead.'};
      }
      await route.fulfill({status,json:data});
    });
    await page.goto('http://localhost/__narration__/');
    if(!unavailableInCatalogue) await page.getByRole('button',{name:'Create voice-over & plan',exact:true}).click();
    await page.getByRole('button',{name:'Upload my recording',exact:true}).click();
    await expect(page.getByRole('button',{name:'Choose audio file',exact:true})).toBeVisible();
    await expect(page.getByText('Bring your own voice',{exact:true})).toBeVisible();
    await page.locator('.motion-timing-section').screenshot({path:`/workspace/scratch/narration-upload-empty-${testInfo.project.name}-${unavailableInCatalogue}.png`});
    await page.getByLabel('Your narration audio',{exact:true}).setInputFiles({name:'voice.ogg',mimeType:'audio/ogg',buffer:Buffer.from('test recording')});
    await expect(page.getByRole('button',{name:'Replace audio',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Transcribe & create scene plan',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('Your recording is saved');
    await expect(page.getByLabel('Your uploaded narration')).toHaveAttribute('src',sound.audioUrl);
    await expect(page.getByRole('button',{name:'Upload my recording',exact:true})).toHaveCount(0);
    await page.locator('.motion-timing-section').screenshot({path:`/workspace/scratch/narration-upload-ready-${testInfo.project.name}-${unavailableInCatalogue}.png`});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}

test('project settings sits at the top right and opens the existing settings action',async({page})=>{
 await page.route('http://localhost/__narration__/**',route=>route.fulfill({contentType:route.request().url().endsWith('bundle.js')?'application/javascript':'text/html',body:route.request().url().endsWith('bundle.js')?fixture.bundle:fixture.html}));
 await page.route('http://localhost/api/**',route=>route.fulfill({json:route.request().url().includes('/state')?{prepared:false,narration:null,plan:null,versions:[]}:{narration:''}}));
 await page.goto('http://localhost/__narration__/');
 const button=page.getByRole('button',{name:'Project settings',exact:true});await expect(button).toBeEnabled();
 const settings=await button.boundingBox(),back=await page.getByRole('button',{name:'Projects',exact:true}).boundingBox();
 expect(settings!.x).toBeGreaterThan(back!.x+back!.width);expect(Math.abs(settings!.y-back!.y)).toBeLessThan(10);
 await button.click();await expect(page.locator('body')).toHaveAttribute('data-settings-opened','true');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('reference filenames stay hidden and every image needs a brief before updating the plan',async({page})=>{
 const images=[{id:'10000000-0000-4000-8000-000000000001',name:'private-file-one.png',description:'Show this logo at the end',url:'/reference-one'},{id:'10000000-0000-4000-8000-000000000002',name:'private-file-two.png',description:'',url:'/reference-two'}];
 await page.route('http://localhost/__narration__/**',route=>route.fulfill({contentType:route.request().url().endsWith('bundle.js')?'application/javascript':'text/html',body:route.request().url().endsWith('bundle.js')?fixture.bundle:fixture.html}));
 let prepares=0;
 await page.route('http://localhost/api/**',async route=>{
  const req=route.request(),url=new URL(req.url());let data:unknown={};
  if(url.pathname.endsWith('/state'))data={prepared:true,duration:30,narration:null,voiceId:null,plan,images,versions:[]};
  else if(url.pathname.endsWith('/references')){images[1].description=req.postDataJSON().description;data={images};}
  else if(url.pathname.endsWith('/prepare')){prepares++;data={narration:null,manifest:{duration:30,words:[]},plan};}
  await route.fulfill({json:data});
 });
 await page.goto('http://localhost/__narration__/');
 await expect(page.getByText('private-file-one.png',{exact:true})).toHaveCount(0);await expect(page.getByText('private-file-two.png',{exact:true})).toHaveCount(0);
 const prepare=page.getByRole('button',{name:'Update scene plan',exact:true});await expect(prepare).toBeDisabled();await expect(page.getByRole('button',{name:'Create video',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Add image brief for reference 2',exact:true}).click();await page.getByLabel('Image brief',{exact:true}).fill('Show the product in the opening scene');await page.getByRole('button',{name:'Save image brief',exact:true}).click();
 await expect(prepare).toBeEnabled();await expect(page.getByRole('button',{name:'Create video',exact:true})).toBeDisabled();await prepare.click();await expect(page.getByRole('button',{name:'Create video',exact:true})).toBeEnabled();expect(prepares).toBe(1);
});

test('completion clears the submitting spinner and releases project controls',async({page})=>{
 await page.clock.install();let reads=0;
 await page.route('http://localhost/__narration__/**',route=>route.fulfill({contentType:route.request().url().endsWith('bundle.js')?'application/javascript':'text/html',body:route.request().url().endsWith('bundle.js')?fixture.bundle:fixture.html}));
 await page.route('http://localhost/api/**',async route=>{
  let data:unknown={};if(route.request().url().includes('/state')){reads++;data={prepared:true,duration:30,narration:null,voiceId:null,plan,versions:reads===1?[]:[{id:'recovered',revision:2,status:'completed',progress:100}],pipelineStep:reads===1?'render':null};}
  await route.fulfill({json:data});
 });
 await page.goto('http://localhost/__narration__/');await expect(page.getByText('Submitting render',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Project settings',exact:true})).toBeDisabled();
 await page.clock.runFor(5500);await expect(page.getByText('Submitting render',{exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Project settings',exact:true})).toBeEnabled();await expect(page.getByRole('button',{name:'Create another video',exact:true})).toBeEnabled();await expect(page.getByRole('checkbox',{name:'Music & effects'})).toBeEnabled();
});

for (const legacyVoice of ['legacy-eleven-id','kokoro:af_heart','elevenlabs-turbo:Roger','elevenlabs-turbo:Sarah']) test(`legacy saved voice ${legacyVoice} keeps the plan renderable and unavailable animation off`,async({page})=>{
 const requests:Record<string,unknown>[]=[];
 await page.route('http://localhost/__narration__/**',route=>route.fulfill({contentType:route.request().url().endsWith('bundle.js')?'application/javascript':'text/html',body:route.request().url().endsWith('bundle.js')?fixture.bundle:fixture.html}));
 await page.route('http://localhost/api/**',async route=>{
  const req=route.request(),url=new URL(req.url());let data:unknown={};
  if(url.pathname.endsWith('/state'))data={prepared:true,narration:'Hello world',voiceId:legacyVoice,plan,versions:[],animateScenesEnabled:true,animatedScenesAvailable:false};
  else if(url.pathname.endsWith('/catalog'))data={available:true,voices:NARRATION_PRESETS};
  else if(url.pathname.endsWith('/render')){requests.push(req.postDataJSON());await route.fulfill({status:503,json:{error:'Test render stopped'}});return;}
  await route.fulfill({json:data});
 });
 await page.goto('http://localhost/__narration__/');
 await expect(page.getByLabel('Narrator',{exact:true})).toHaveValue(legacyVoice==='elevenlabs-turbo:Sarah'?'elevenlabs-v4-turbo:Sarah':'elevenlabs-v4-turbo:Roger');
 await expect(page.getByRole('checkbox',{name:/Animated backgrounds/})).toBeDisabled();
 await expect(page.getByRole('checkbox',{name:/Animated backgrounds/})).not.toBeChecked();
 await expect(page.getByRole('button',{name:'Create video',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Create video',exact:true}).click();
 await expect.poll(()=>requests.length).toBe(1);expect(requests[0].animateScenes).toBe(false);
});

test('all Turbo presets have previews and a selected preset is submitted and restored',async({page})=>{
 let prepared=false;let selected='';
 await page.route('http://localhost/__narration__/**',route=>route.fulfill({contentType:route.request().url().endsWith('bundle.js')?'application/javascript':'text/html',body:route.request().url().endsWith('bundle.js')?fixture.bundle:fixture.html}));
 await page.route('http://localhost/voices/v4-turbo/**',async route=>route.fulfill({contentType:'audio/mpeg',body:await readFile(new URL('../public/voices/v4-turbo/sarah.mp3',import.meta.url))}));
 await page.route('http://localhost/api/**',async route=>{
  const req=route.request(),url=new URL(req.url());let data:unknown={};
  if(url.pathname.endsWith('/state'))data={prepared,narration:prepared?'Hello world':null,voiceId:prepared?selected:null,plan:prepared?plan:null,versions:[]};
  else if(url.pathname.endsWith('/extract-narration'))data={narration:'Hello world'};
  else if(url.pathname.endsWith('/catalog'))data={available:true,voices:NARRATION_PRESETS};
  else if(url.pathname.endsWith('/prepare')){selected=req.postDataJSON().voiceId;prepared=true;data={narration:'Hello world',manifest:{duration:2,words:[]},plan};}
  await route.fulfill({json:data});
 });
 await page.goto('http://localhost/__narration__/');
 const picker=page.getByLabel('Narrator',{exact:true});await expect(picker).toHaveValue('elevenlabs-v4-turbo:Roger');
 await expect(picker.locator('option')).toHaveCount(23);
 await picker.selectOption('elevenlabs-v4-turbo:Sarah');
 await expect(page.getByRole('button',{name:'Play Sarah preview',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Play Sarah preview',exact:true}).click();
 await expect(page.getByRole('button',{name:'Pause Sarah preview',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Create voice-over & plan',exact:true}).click();
 await expect.poll(()=>selected).toBe('elevenlabs-v4-turbo:Sarah');await expect(page.getByRole('button',{name:'Create video',exact:true})).toBeEnabled();
 await page.reload();await expect(page.getByLabel('Narrator',{exact:true})).toHaveValue('elevenlabs-v4-turbo:Sarah');
});
