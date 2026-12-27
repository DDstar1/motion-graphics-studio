import test from'node:test';import assert from'node:assert/strict';import{loadAudioModule,owner}from'./helpers/load-audio-module.mjs';
const path=`r2:motion-graphics/${owner}/project/background-audio/track.mp3`;
function fixture(rows){let filters=[];const options=[];const db={from(){filters=[];const q={select(){return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},gte(k,v){filters.push(r=>r[k]>=v);return q;},lte(k,v){filters.push(r=>r[k]<=v);return q;},order(){return q;},limit(){return Promise.resolve({data:rows.filter(r=>filters.every(f=>f(r)))});},async upsert(row,opt){options.push(opt);rows.push(row);return {};}};return q;}};
 const api=loadAudioModule('audio-catalogue.ts',{'./admin.ts':{adminClient:()=>db},'./eleven-receipts.ts':{ownedAudioPath:(o,p)=>p.startsWith(`r2:motion-graphics/${o}/`)},'./video-storage.ts':{videoSize:async p=>{if(p.includes('missing'))throw Error('missing');return 10;}}});return{api,options};}
const music={owner_id:owner,kind:'music',instrumental:true,duration:32,r2_path:path,name:'Calm piano',brief:'Soft calm piano',original_prompt:'Soft calm piano'};
test('music selection uses the brief rather than duration alone',async()=>{const f=fixture([{...music,brief:'Loud aggressive metal',original_prompt:'Loud aggressive metal'},music]);assert.equal((await f.api.findReusableMusic(owner,30,'Soft calm piano')).name,'Calm piano');assert.equal(await f.api.findReusableMusic(owner,30,'Dark industrial drums'),null);assert.equal(await f.api.findReusableMusic(owner,30),null);});
test('short, missing and foreign-owner music is not reused',async()=>{for(const change of [{duration:29},{r2_path:path+'missing'},{owner_id:'another-owner'}]){const f=fixture([{...music,...change}]);assert.equal(await f.api.findReusableMusic(owner,30,'Soft calm piano'),null);}});
test('generic SFX words cannot match unrelated sounds',async()=>{const f=fixture([{...music,kind:'sfx',duration:1.5,brief:'Paper shuffling',original_prompt:'Office paper shuffling. Short transition sound effect, cinematic.'}]);assert.equal(await f.api.findReusableSfx(owner,'Glass breaking. Short transition sound effect, cinematic.'),null);assert.ok(await f.api.findReusableSfx(owner,'Office paper shuffling. Short transition sound effect, cinematic.'));});
test('catalogue writes are deterministic and preserve existing user edits',async()=>{const f=fixture([]);await f.api.catalogueAudio({ownerId:owner,kind:'music',name:'A'.repeat(150),brief:'B'.repeat(600),r2Path:path});assert.deepEqual(f.options[0],{onConflict:'id',ignoreDuplicates:true});});
test('an edited brief controls reuse rather than a contradictory original prompt',async()=>{
 const f=fixture([{...music,brief:'Loud aggressive metal',original_prompt:'Soft calm piano'}]);assert.equal(await f.api.findReusableMusic(owner,30,'Soft calm piano'),null);
});test('the background-audio workflow reuses stored audio with no provider request or key',async t=>{
 const {readFileSync}=await import('node:fs');const ts=(await import('typescript')).default;
 const source=readFileSync(new URL('../src/lib/server/motion-graphics.ts',import.meta.url),'utf8');
 const ast=ts.createSourceFile('motion.ts',source,ts.ScriptTarget.Latest,true);
 const declaration=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='generateBackgroundAudio');
 const code=ts.transpileModule(declaration.getText(ast).replace(/^export /,''),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 const never=()=>{throw Error('Must reuse without buying or uploading audio');};
 const run=new Function('findReusableMusic','findReusableSfx','stageReceipt','insertReceipt','catalogueAudio','r2MediaPath','uploadMedia','providerResponseMetadata',code+';return generateBackgroundAudio;')(
  async(o,d,p)=>{assert.equal(o,owner);assert.equal(d,32);assert.match(p,/Soft calm piano/);return {r2Path:path};},async()=>({r2Path:path+'-effect'}),never,never,never,never,never,never);
 const old=process.env.ELEVENLABS_API_KEY;delete process.env.ELEVENLABS_API_KEY;t.after(()=>{if(old!==undefined)process.env.ELEVENLABS_API_KEY=old;});t.mock.method(globalThis,'fetch',never);
 const result=await run({visualDirection:'Soft calm piano',scenes:[{intent:'Intro'},{intent:'Office paper shuffling'}]},30,owner,'project');
 assert.deepEqual(result,{musicPath:path,sfxPaths:[{sceneIndex:1,path:path+'-effect'}]});
});
