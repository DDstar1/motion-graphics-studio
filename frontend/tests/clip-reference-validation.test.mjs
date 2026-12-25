import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { clipReferenceMentionError } from '../src/lib/server/clip-reference-validation.ts';

test('server admission checks only active owned project images and returns actionable missing-reference errors',async()=>{
 const calls=[];
 const client=createClient('https://reference-validation.test','test',{global:{fetch:async(raw)=>{
  const url=new URL(raw); calls.push(url);
  assert.equal(url.searchParams.get('owner_id'),'eq.owner');
  if(url.pathname.endsWith('comfyTR_project_references')){
   assert.equal(url.searchParams.get('project_id'),'eq.project');
   return Response.json([{reference_image_id:'ref'}]);
  }
  assert.equal(url.searchParams.get('archived_at'),'is.null');
  assert.equal(url.searchParams.get('id'),'in.(ref)');
  return Response.json([{id:'ref',name:'Lead',slug:'lead'}]);
 }},auth:{persistSession:false,autoRefreshToken:false}});
 assert.equal(await clipReferenceMentionError(client,'owner','project','@lead waits.'),null);
 const error=await clipReferenceMentionError(client,'owner','project','@Whisprs stays below.');
 assert.match(error,/@Whisprs has no matching image/); assert.match(error,/quotation marks/);
 const before=calls.length;
 assert.equal(await clipReferenceMentionError(client,'owner','project','Caption: "@Whisprs".'),null);
 assert.equal(calls.length,before,'Literal text needs no database work');
 assert.match(await clipReferenceMentionError(client,'owner','project','Lead waits.',[]),/Update.*@lead/);
 assert.equal(await clipReferenceMentionError(client,'owner','project','Lead waits.',['ref']),null);
});

test('unavailable reference inventory fails closed before a render can be admitted',async()=>{
 const client=createClient('https://reference-validation.test','test',{global:{fetch:async()=>
  Response.json({message:'inventory unavailable'},{status:400})},auth:{persistSession:false,autoRefreshToken:false}});
 await assert.rejects(clipReferenceMentionError(client,'owner','project','@Missing enters.'),/could not be checked/);
});
