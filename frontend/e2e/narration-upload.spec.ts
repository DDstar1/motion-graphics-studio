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
