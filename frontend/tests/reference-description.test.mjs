import test from 'node:test';
import assert from 'node:assert/strict';
import {describeSavedReference,generateReferenceDescription} from '../src/lib/server/reference-description.ts';
import {DIRECTOR_MODEL} from '../src/lib/server/director.ts';

const owner='owner',id='reference';
function database(description='') {
  const state={row:{id,owner_id:owner,name:'Mia',category:'Character',description,storage_path:`r2:references/${owner}/${id}/original.webp`},writes:0};
  const client={from(table){assert.equal(table,'comfyTR_reference_images');const filters=[];let patch;
    const q={select(){return q;},eq(k,v){filters.push([k,v]);return q;},is(k,v){filters.push([k,v]);return q;},
      update(value){patch=value;return q;},async maybeSingle(){
        if(!state.row||filters.some(([k,v])=>state.row[k]!==v))return {data:null,error:null};
        if(patch){Object.assign(state.row,patch);state.writes++;}return {data:{...state.row},error:null};
      }};return q;}};return {state,client};
}

test('blank and whitespace-only saved descriptions are generated and persisted once',async()=>{
 for(const blank of ['',null,'  ']){
  const {state,client}=database(blank);let calls=0;
  const generate=async()=>{calls++;return 'A dark-haired character in a black hoodie.';};
  assert.equal(await describeSavedReference(client,owner,id,generate),await describeSavedReference(client,owner,id,generate));
  assert.equal(calls,1);assert.equal(state.writes,1);
 }
});
test('creator-written text is preserved without a model call',async()=>{
 const {state,client}=database('  My exact description.  ');
 assert.equal(await describeSavedReference(client,owner,id,()=>{throw Error('Must not generate');}),'  My exact description.  ');
 assert.equal(state.writes,0);
});
test('foreign records and image paths are rejected before a model call',async()=>{
 const {state,client}=database();const generate=()=>{throw Error('Must not generate');};
 await assert.rejects(describeSavedReference(client,'another-owner',id,generate),/REFERENCE_NOT_FOUND/);
 state.row.storage_path='r2:references/another-owner/reference/original.webp';
 await assert.rejects(describeSavedReference(client,owner,id,generate),/REFERENCE_IMAGE_UNAVAILABLE/);
 assert.equal(state.writes,0);
});
test('a concurrent creator edit wins over the generated description',async()=>{
 const {state,client}=database();
 const result=await describeSavedReference(client,owner,id,async()=>{state.row.description='Creator edit.';return 'AI text.';});
 assert.equal(result,'Creator edit.');assert.equal(state.writes,0);
});
test('a provider failure leaves the saved reference and blank description intact',async()=>{
 const {state,client}=database();
 await assert.rejects(describeSavedReference(client,owner,id,async()=>{throw Error('Provider unavailable');}),/Provider unavailable/);
 assert.equal(state.row.description,'');assert.equal(state.writes,0);
});
test('descriptions use the Director model without reasoning, tools, or a long output',async()=>{
 const previousFetch=globalThis.fetch;const names=['CHATGPT_KEY','NEXT_PUBLIC_MEDIA_R2_PUBLIC_URL','NEXT_PUBLIC_SUPABASE_URL','SUPABASE_SERVICE_KEY','SUPABASE_SERVICE_ROLE_KEY'];
 const prior=Object.fromEntries(names.map(k=>[k,process.env[k]]));
 process.env.CHATGPT_KEY='test-only';process.env.NEXT_PUBLIC_MEDIA_R2_PUBLIC_URL='https://media.example.test';
 delete process.env.SUPABASE_SERVICE_KEY;delete process.env.SUPABASE_SERVICE_ROLE_KEY;
 globalThis.fetch=async(url,options)=>{
  assert.equal(String(url),'https://api.openai.com/v1/responses');const body=JSON.parse(options.body);
  assert.equal(body.model,DIRECTOR_MODEL);assert.deepEqual(body.reasoning,{effort:'none'});
  assert.equal(body.max_output_tokens,250);assert.equal(body.store,false);assert.equal(body.tools,undefined);
  assert.equal(body.input[1].content[1].image_url,'https://media.example.test/references/owner/reference/original.webp');
  return Response.json({id:'resp_test',model:DIRECTOR_MODEL,status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'A character in a black hoodie.'}]}],usage:{input_tokens:1200,output_tokens:15}});
 };
 try {assert.equal(await generateReferenceDescription(database().state.row,owner),'A character in a black hoodie.');}
 finally {globalThis.fetch=previousFetch;for(const k of names){if(prior[k]===undefined)delete process.env[k];else process.env[k]=prior[k];}}
});
