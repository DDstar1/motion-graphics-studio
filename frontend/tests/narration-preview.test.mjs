import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
import ffmpeg from 'ffmpeg-static';
import {trimNarrationPreview} from '../src/lib/server/narration-preview.ts';
const exec=promisify(execFile),require=createRequire(import.meta.url);

test('preview files end at the audio boundary and contain no samples from the following clip',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'narration-preview-test-'));
 try{
  const input=join(directory,'source.wav');
  await exec(ffmpeg,['-v','error','-f','lavfi','-i','sine=frequency=220:sample_rate=48000:duration=1','-f','lavfi','-i','sine=frequency=880:sample_rate=48000:duration=1','-filter_complex','[0:a][1:a]concat=n=2:v=0:a=1[a]','-map','[a]',input]);
  const bytes=await readFile(input);
  for(const [start,hz,other] of [[0,220,880],[1,880,220]]){
   const path=join(directory,`preview-${start}.m4a`);
   await writeFile(path,await trimNarrationPreview(bytes,start,1));
   const {stdout:pcm}=await exec(ffmpeg,['-v','error','-i',path,'-ac','1','-ar','48000','-f','f32le','pipe:1'],{encoding:'buffer',maxBuffer:1024*1024});
   assert.ok(pcm.length/4/48000>=1&&pcm.length/4/48000<1.03,'Only codec padding may follow the requested duration');
   const tone=frequency=>{let re=0,im=0;for(let i=4800;i<43200;i++){const sample=pcm.readFloatLE(i*4),phase=2*Math.PI*frequency*i/48000;re+=sample*Math.cos(phase);im+=sample*Math.sin(phase);}return Math.hypot(re,im);};
   assert.ok(tone(hz)>tone(other)*100,'The adjacent clip must not be audible in this file');
  }
 }finally{await rm(directory,{recursive:true,force:true});}
});

test('validated preview ranges cache separately and reuse bytes without another decode or source read',async()=>{
 const cached=new Set(),uploads=[],reads=[];
 const key='narration-preview-cache-test';
 globalThis[key]={
  downloadMediaBounded:async path=>{reads.push(path);return Buffer.from('source');},
  signedMediaUrl:async path=>'https://private.example/'+path,
  uploadMediaOnce:async path=>{uploads.push(path);cached.add(path);},
  videoSize:async path=>{if(!cached.has(path))throw Object.assign(Error('missing'),{$metadata:{httpStatusCode:404}});return 100;},
 };
 let code=ts.transpileModule(await readFile(new URL('../src/lib/server/narration-preview.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 code=code.replace(/import ["']server-only["'];\s*/g,'')
  .replace(/import \{([^}]+)\} from ["']\.\/video-storage\.ts["'];/,`const {$1}=globalThis[${JSON.stringify(key)}];`)
  .replace(/import ffmpeg from ["']ffmpeg-static["'];/,`import ffmpeg from ${JSON.stringify(pathToFileURL(require.resolve('ffmpeg-static')).href)};`)
  .replace('const bytes = await trimNarrationPreview(', 'const bytes = await globalThis.__previewTrim(');
 globalThis.__previewTrim=async()=>Buffer.from('bounded audio');
 const api=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
 const owner='owner',soundId='sound',source=`r2:audio/background-sounds/${owner}/${soundId}/recording.m4a`;
 const audio={soundId,sourceOffset:0,duration:1,text:'One.',voiceId:'voice'};
 const first=await api.narrationPreview(owner,source,audio);
 assert.equal(first.playbackOffset,0);assert.equal(reads.length,1);assert.equal(uploads.length,1);
 assert.deepEqual(await api.narrationPreview(owner,source,audio),first);
 assert.equal(reads.length,1);assert.equal(uploads.length,1);
 const second=await api.narrationPreview(owner,source,{...audio,sourceOffset:1});
 assert.notEqual(second.audioUrl,first.audioUrl);assert.equal(reads.length,2);
 await assert.rejects(api.narrationPreview('another-owner',source,audio),/Invalid narration source/);
 assert.equal(reads.length,2);
});
