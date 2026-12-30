/** Paid, opt-in evaluation only. Does not change app defaults or create production jobs. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {motionSkillGuidance,motionSkillCatalogForPlanner,motionSkillIds} from '../src/lib/server/motion-graphics-skills.ts';
import {approveMotionPlan} from '../src/lib/motion-plan-options.ts';
import {whisperResponseSchema,whisperWordsToNarration} from '../src/lib/server/narration-timing.ts';

const require=createRequire(import.meta.url),ts=require('typescript'),{z}=require('zod');
const arg=process.argv.indexOf('--dir');
if(arg<0)throw Error('Pass --dir /absolute/evaluation-directory');
const threeD=process.argv.includes('--3d');
function modelOption(flag,fallback){const i=process.argv.indexOf(flag);const model=i<0?fallback:process.argv[i+1];if(!['anthropic/claude-haiku-5.5','anthropic/claude-sonnet-5.6','openai/gpt-6.3-astra'].includes(model))throw Error('Unsupported evaluation model for '+flag);return model;}
const plannerModel=modelOption('--planner-model','anthropic/claude-haiku-5.5');
const sourceModel=modelOption('--source-model','anthropic/claude-sonnet-5.6');
const dir=path.resolve(process.argv[arg+1]),project=path.join(dir,'project');
const input=JSON.parse(await fs.readFile(path.join(dir,'fixture.json'),'utf8'));
const apiKey=process.env.FAL_API_KEY;if(!apiKey)throw Error('FAL_API_KEY is required');
const headers={Authorization:`Key ${apiKey}`,'Content-Type':'application/json'};
const router='openrouter/router/vision';
function queueUrl(value){const u=new URL(value);if(u.origin!=='https://queue.fal.run')throw Error('Unexpected queue location');return u.href;}
async function jsonResponse(response,label){if(!response.ok)throw Error(`${label}: HTTP ${response.status}`);return response.json();}
async function paidJob(phase,endpoint,request){
 const prefix=path.join(dir,phase),requestPath=prefix+'-request.json';
 let old;try{old=JSON.parse(await fs.readFile(requestPath,'utf8'));}catch{}
 if(old&&JSON.stringify(old)!==JSON.stringify(request))throw Error('Inputs changed; use a new evaluation directory');
 await fs.writeFile(requestPath,JSON.stringify(request,null,2));
 let job,result;try{job=JSON.parse(await fs.readFile(prefix+'-job.json','utf8'));}catch{}
 try{result=JSON.parse(await fs.readFile(prefix+'-result.json','utf8'));}catch{}
 if(!result&&!job){
  const claim=await fs.open(prefix+'-submitting.json','wx');await claim.writeFile(JSON.stringify({endpoint,startedAt:new Date().toISOString()}));await claim.close();
  job=await jsonResponse(await fetch('https://queue.fal.run/'+endpoint,{method:'POST',headers,body:JSON.stringify(request),signal:AbortSignal.timeout(30000)}),phase+' submission');
  await fs.writeFile(prefix+'-job.json',JSON.stringify(job));console.log(`${phase}: accepted; saved request ID.`);
 }
 const deadline=Date.now()+420000;
 while(!result&&Date.now()<deadline){
  const state=await jsonResponse(await fetch(queueUrl(job.status_url),{headers,signal:AbortSignal.timeout(15000)}),phase+' status');
  if(state.status==='COMPLETED'){
   const data=await jsonResponse(await fetch(queueUrl(job.response_url),{headers,signal:AbortSignal.timeout(30000)}),phase+' result');
   // Do not retain provider reasoning; only the requested public output and billing metadata.
   result=endpoint===router?{output:data.output,usage:data.usage,error:data.error,partial:data.partial}:data;
   await fs.writeFile(prefix+'-result.json',JSON.stringify(result,null,2));break;
  }
  if(state.status==='FAILED')throw Error(`${phase}: provider failed; saved request retained`);
  await new Promise(resolve=>setTimeout(resolve,2000));
 }
 if(!result)throw Error(`${phase}: still processing; rerun to resume this existing paid job`);
 const marker=JSON.parse(await fs.readFile(prefix+'-submitting.json','utf8'));
 const stats={endpoint,model:request.model??endpoint,elapsedSeconds:Number((((await fs.stat(prefix+'-result.json')).mtimeMs-Date.parse(marker.startedAt))/1000).toFixed(2)),usage:result.usage??null,partial:result.partial??false};
 await fs.writeFile(prefix+'-stats.json',JSON.stringify(stats,null,2));console.log(phase+': '+JSON.stringify(stats));
 return result;
}
const source=await fs.readFile(new URL('../src/lib/server/motion-graphics.ts',import.meta.url),'utf8');
const tree=ts.createSourceFile('motion.ts',source,ts.ScriptTarget.Latest,true);
function transpile(text){return ts.transpileModule(text.replace(/^export /,''),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;}
function functionCode(name){const node=tree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);if(!node)throw Error('Missing trusted function '+name);return transpile(node.getText(tree));}
const planDeclaration=tree.statements.find(n=>ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>d.name.getText(tree)==='creativePlanSchema'));
const planSchema=new Function('z','motionSkillIds',transpile(planDeclaration.getText(tree))+';return creativePlanSchema;')(z,motionSkillIds);
const filesSchema=z.object({files:z.array(z.object({path:z.string().min(1).max(160),content:z.string().max(50000)}).strict()).min(2).max(20)}).strict();
const images=new Map();
for(const ref of input.references){if(!/^[A-Za-z0-9_-]+$/.test(ref.id))throw Error('Invalid reference ID');images.set(ref.storagePath,'data:image/webp;base64,'+(await fs.readFile(path.join(project,'public/assets',`ref-${ref.id}.webp`))).toString('base64'));}
function bridge(phase,model,schema,maxTokens,reasoning=false){let calls=0;return async payload=>{
 const textOf=message=>typeof message.content==='string'?message.content:message.content.filter(c=>c.type==='input_text').map(c=>c.text).join('\n');
 const prompt=payload.input.length===1?textOf(payload.input[0]):payload.input.map(message=>message.role.toUpperCase()+':\n'+textOf(message)).join('\n\n');
 const attempt=calls++;
 const result=await paidJob(attempt?`${phase}-retry-${attempt}`:phase,router,{model,system_prompt:payload.instructions+'\nReturn strict JSON matching this schema: '+JSON.stringify(z.toJSONSchema(schema)),prompt,image_urls:payload.input.flatMap(message=>Array.isArray(message.content)?message.content.filter(c=>c.type==='input_image').map(c=>c.image_url):[]),reasoning,max_tokens:maxTokens,enable_web_search:false});
 if(result.error||result.partial||typeof result.output!=='string')throw Error(phase+': incomplete response');
 let text=result.output.trim();const fence=/^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(text);if(fence)text=fence[1];
 let parsed;try{parsed=JSON.parse(text);}catch{throw Error(phase+': invalid/truncated JSON; saved response retained');}
 return{output_parsed:schema.parse(parsed),output_text:text};
};}
const timing=await paidJob('timing','fal-ai/whisper',{audio_url:input.audioUrl,task:'transcribe',chunk_level:'word',diarize:false});
input.words=whisperWordsToNarration(whisperResponseSchema.parse(timing),input.narration,input.narrationDuration??input.duration);
const shared={signedMediaUrl:async id=>images.get(id)};
function structuredBridge(phase){let calls=0;return async payload=>{
 const run=bridge(calls++?`${phase}-timing-retry-${calls-1}`:phase,payload.model,payload.schema,payload.maxTokens,payload.model!=='anthropic/claude-haiku-5.5');
 const instructions=threeD&&phase==='source-3d'?payload.instructions.replace('Use only React and Remotion exports already provided by Remotion 4.0.550.','This isolated Three.js test renderer additionally provides three 0.180.0, @react-three/fiber 9.4.0, and @remotion/three 4.0.550. Use ThreeCanvas from @remotion/three for real Three.js geometry with perspective lighting and frame-driven transforms. No external assets, no useFrame, no clock, no requestAnimationFrame. Use ThreeCanvas with width=1080 and height=1920, camera position [0,0,9], fov=40. Use simple standard mesh geometries, materials and lights. Remotion useCurrentFrame is the only animation clock. Keep key content and type in safe areas. No SVG or CSS pretending to be the principal 3D object.'):payload.instructions;
 return run({instructions,input:payload.messages});
};}
const plannerDeps={...shared,approveMotionPlan,motionSkillCatalogForPlanner,creativePlanSchema:planSchema,MOTION_GRAPHICS_PLAN_MODEL:plannerModel,PLAN_TIMEOUT:120000,falStructured:structuredBridge(threeD?'plan-3d':'plan')};
const planner=new Function(...Object.keys(plannerDeps),functionCode('makeCreativePlan')+';return makeCreativePlan;')(...Object.values(plannerDeps));
input.plan=await planner(input,{distinctId:'evaluation-only',sessionId:'evaluation-only'});
await fs.writeFile(path.join(dir,'approved-plan.json'),JSON.stringify(input.plan,null,2));
const generatorDeps={...shared,sourceFilesSchema:filesSchema,motionSkillGuidance,MOTION_GRAPHICS_SOURCE_MODEL:sourceModel,SOURCE_TIMEOUT:300000,falStructured:structuredBridge(threeD?'source-3d':'source-reasoning')};
const generator=new Function(...Object.keys(generatorDeps),functionCode('generateRemotionFiles')+';return generateRemotionFiles;')(...Object.values(generatorDeps));
const files=await generator(input,{distinctId:'evaluation-only',sessionId:'evaluation-only'});
await fs.writeFile(path.join(dir,'generated-files.json'),JSON.stringify(files,null,2));
const names=new Set(files.map(f=>f.path));if(!names.has('src/index.ts')||!names.has('src/Root.tsx'))throw Error('Missing entrypoints');
const forbidden=new Set(['process','require','eval','Function','fetch','XMLHttpRequest','WebSocket','Worker','EventSource','globalThis','window','document','setTimeout','setInterval','Date']);
for(const file of files){
 if(!/^src\/[A-Za-z0-9_/-]+\.(?:tsx?|css)$/.test(file.path)||file.path.includes('..'))throw Error('Unsafe path');
 if(file.path.endsWith('.css'))continue;
 const ast=ts.createSourceFile(file.path,file.content,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const visit=node=>{
  if(ts.isImportDeclaration(node)){const id=node.moduleSpecifier.text,target=path.posix.normalize(path.posix.join(path.posix.dirname(file.path),id));if(!['react','remotion','react/jsx-runtime',...(threeD?['three','@react-three/fiber','@remotion/three','three/examples/jsm/geometries/RoundedBoxGeometry.js']:[])].includes(id)&&(!(id.startsWith('./')||id.startsWith('../'))||!target.startsWith('src/')))throw Error('Unsupported generated import '+id);}
  if(ts.isIdentifier(node)&&forbidden.has(node.text))throw Error('Forbidden generated API '+node.text);
  if(ts.isPropertyAccessExpression(node)&&node.expression.getText(ast)==='Math'&&node.name.text==='random')throw Error('Nondeterministic source');
  if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword)throw Error('Dynamic import');
  ts.forEachChild(node,visit);
 };visit(ast);
}
await fs.rm(path.join(project,'src'),{recursive:true,force:true});
for(const file of files){const target=path.join(project,file.path);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,file.content);}
await fs.writeFile(path.join(project,'render-input.json'),JSON.stringify({durationInFrames:Math.round(input.duration*30),fps:30,width:1080,height:1920,words:input.words,scenes:input.plan.scenes,narrationFile:'assets/narration.m4a',references:input.references.map(r=>({id:r.id,name:r.name,description:r.description,file:`assets/ref-${r.id}.webp`,assetPath:`assets/ref-${r.id}.webp`}))},null,2));
await fs.writeFile(path.join(dir,'brief-and-plan.json'),JSON.stringify(input,null,2));
console.log('Plan timing, source schema and static guards passed. Render only in an isolated container.');
