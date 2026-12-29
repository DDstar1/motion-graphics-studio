import {expect,test,type Page} from '@playwright/test';
import {NARRATION_PRESETS} from '../src/lib/narration-presets';
import {buildNarrationUploadFixture} from './support/narration-upload-fixture.mjs';
let fixture:{bundle:string;html:string};
test.beforeAll(async({},worker)=>{fixture=await buildNarrationUploadFixture(worker.workerIndex);});
const basePlan={title:'Campaign',visualDirection:'Bold',scenes:[{title:'Intro',intent:'Hook',startWord:0,endWord:1,onScreenText:'Hello',visual:'Logo'}],suggestedReferences:[]};
async function setup(page:Page,{prepared=false,legacy=false}={}){
 let options={backgroundAudioEnabled:false,animateScenes:false};let voiceId=legacy?'elevenlabs-turbo:Sarah':null;const requests:Record<string,unknown>[]=[];
 await page.route('http://localhost/__narration__/**',route=>route.fulfill({contentType:route.request().url().endsWith('bundle.js')?'application/javascript':'text/html',body:route.request().url().endsWith('bundle.js')?fixture.bundle:fixture.html}));
 await page.route('http://localhost/api/**',async route=>{
  const url=new URL(route.request().url());let data:unknown={};
  if(url.pathname.endsWith('/state'))data={prepared,narration:legacy?'Hello world':null,voiceId,duration:30,versions:[],plan:prepared?{...basePlan,...(legacy&&!requests.length?{}:{renderOptions:options})}:null,backgroundAudioEnabled:options.backgroundAudioEnabled,animateScenesEnabled:options.animateScenes,animatedScenesAvailable:true};
  else if(url.pathname.endsWith('/catalog'))data={available:true,voices:NARRATION_PRESETS};
  else if(url.pathname.endsWith('/extract-narration'))data={narration:''};
  else if(url.pathname.endsWith('/prepare')){
   const body=route.request().postDataJSON();requests.push(body);prepared=true;voiceId=body.voiceId??null;
   options={backgroundAudioEnabled:body.backgroundAudioEnabled,animateScenes:body.animateScenes};
   data={narration:legacy?'Hello world':null,voiceId,manifest:{duration:30,words:[]},plan:{...basePlan,renderOptions:options},renderOptions:options};
  }
  await route.fulfill({json:data});
 });
 await page.goto('http://localhost/__narration__/');return requests;
}
test('render options are available before the first plan and both choices are sent to the director',async({page})=>{
 const requests=await setup(page);const group=page.getByRole('group',{name:'Render options'});
 await expect(group).toBeVisible();await expect(page.getByRole('heading',{name:'Review your scenes'})).toHaveCount(0);
 await group.getByRole('checkbox',{name:'Music & effects'}).check();await group.getByRole('checkbox',{name:'Animated backgrounds'}).check();
 const action=page.getByRole('button',{name:'Create scene plan',exact:true});
 expect((await group.boundingBox())!.y).toBeLessThan((await action.boundingBox())!.y);
 await action.click();await expect.poll(()=>requests.length).toBe(1);
 expect(requests[0]).toMatchObject({backgroundAudioEnabled:true,animateScenes:true});
 await expect(page.getByRole('button',{name:'Create video',exact:true})).toBeEnabled();
 await expect(page.getByRole('checkbox',{name:'Music & effects'})).toHaveCount(1);
});
test('changing an approved option requires replanning; reverting it and reloading both preserve correct state',async({page})=>{
 const requests=await setup(page,{prepared:true});const music=page.getByRole('checkbox',{name:'Music & effects'});const render=page.getByRole('button',{name:'Create video',exact:true});
 await expect(render).toBeEnabled();await music.check();await expect(render).toBeDisabled();
 await expect(page.getByText('This plan uses your previous settings. Update it above before creating a video.')).toBeVisible();
 await music.uncheck();await expect(render).toBeEnabled();await music.check();
 await page.getByRole('button',{name:'Update scene plan',exact:true}).click();await expect.poll(()=>requests.length).toBe(1);
 expect(requests[0].backgroundAudioEnabled).toBe(true);await expect(render).toBeEnabled();
 await page.reload();await expect(music).toBeChecked();await expect(render).toBeEnabled();
});
test('options-only updates keep the prepared legacy narration while restoring its preset in the picker',async({page})=>{
 const requests=await setup(page,{prepared:true,legacy:true});await expect(page.getByLabel('Narrator',{exact:true})).toHaveValue('elevenlabs-v4-turbo:Sarah');
 await page.getByRole('checkbox',{name:'Music & effects'}).check();await expect(page.getByRole('button',{name:'Create video',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Update voice-over & plan',exact:true}).click();await expect.poll(()=>requests.length).toBe(1);
 expect(requests[0]).toMatchObject({voiceId:'elevenlabs-turbo:Sarah',narration:'Hello world',backgroundAudioEnabled:true});
 await expect(page.getByRole('button',{name:'Create video',exact:true})).toBeEnabled();
 await page.reload();await expect(page.getByLabel('Narrator',{exact:true})).toHaveValue('elevenlabs-v4-turbo:Sarah');await expect(page.getByRole('button',{name:'Create video',exact:true})).toBeEnabled();
});
