import test from "node:test";
import assert from "node:assert/strict";
import { matchProjectReferences } from "../src/lib/reference-mentions.ts";
const refs = [{id:"room",name:"MiaRoom"},{id:"mia",name:"Mia"},{id:"kai",name:"Kai"},{id:"off",name:"Desk"}];
test("ordinary names and existing tags link once in scene order",()=>{
 assert.deepEqual(matchProjectReferences("In MiaRoom, mia watches @Kai. Mia waits.",refs,["room","mia","kai"]),{description:"In @MiaRoom, @Mia watches @Kai. @Mia waits.",referenceIds:["room","mia","kai"]});
});
test("does not attach unrelated or unattached references or partial names",()=>{
 assert.deepEqual(matchProjectReferences("A title card. Desk. Miami.",refs,["room","mia","kai"]).referenceIds,[]);
});
test("ambiguous duplicate names require explicit resolution",()=>{
 assert.deepEqual(matchProjectReferences("Mia",[...refs,{id:"mia2",name:"Mia"}],["mia","mia2"]).referenceIds,[]);
});

import { parseDirectorOutput, checkDirectorInput } from "../src/lib/director-contract.ts";
test("canonical scene order remaps picture labels without changing their identity",()=>{
 const input={action:"plan",project:{story:"Mia watches Kai.",kind:"scene",referenceIds:["mia","kai"],clips:[]},references:refs};
 const technicalPrompt="subject_definitions: Kai <Picture 1>; Mia <Picture 2>.\nsummary: Together.\nretention_analysis: Identity.\ndetailed_description: Both sit.\noverall_soundscape: Quiet.\nnon_diegetic_music: None.";
 const clip={title:"Scene",description:"Mia watches Kai.",duration:10,referenceIds:["kai","mia"],mode:"Ref2VA",technicalPrompt,endState:"Seated.",continuesPrevious:false};
 const result=parseDirectorOutput(JSON.stringify({clips:[clip]}),input).clips[0];
 assert.deepEqual(result.referenceIds,["mia","kai"]);
 assert.equal(result.description,"@Mia watches @Kai.");
 assert.match(result.technicalPrompt,/Kai <Picture 2>; Mia <Picture 1>/);
});

test("title lettering does not attach characters but room palette attaches its style source",()=>{
 const references=refs.map(ref=>ref.id==="room"?{...ref,category:"Location",description:"Mia's bedroom podcast corner."}:ref);
 const text="A vertical title card reads “@Mia & @Kai — FIRST EPISODE, LAST NERVE.” The title uses the bedroom’s approved charcoal, pink, lavender, and blue palette. There are no characters on screen.";
 const result=matchProjectReferences(text,references,["room","mia","kai"]);
 assert.deepEqual(result.referenceIds,["room"]);
 assert.match(result.description,/“Mia & Kai/);
 assert.match(result.description,/@MiaRoom’s approved charcoal, pink, lavender, and blue palette/);
});
test("visible subjects remain attached even when also named in lettering",()=>{
 const result=matchProjectReferences('Mia holds a sign reading "Mia & Kai".',refs,["mia","kai"]);
 assert.deepEqual(result.referenceIds,["mia"]);
});
test("ambiguous room style sources are not guessed",()=>{
 const references=[{id:"r1",name:"MiaRoom",category:"Location"},{id:"r2",name:"OtherRoom",category:"Location"}];
 assert.deepEqual(matchProjectReferences("The bedroom’s palette.",references,["r1","r2"]).referenceIds,[]);
});

import {referenceMentionParts,referenceMentionQuery,referenceMentionError} from '../src/lib/reference-mentions.ts';
const spaced=[{id:'street',name:'Quiet dusk street and apartment entrance'},{id:'lead',name:'Unsaid Truths lead'},{id:'short',name:'Quiet'}];
test('read-only and editable mentions keep complete spaced names and punctuation intact',()=>{
 const text='@Unsaid Truths lead stands near @Quiet dusk street and apartment entrance, then leaves.';
 const parts=referenceMentionParts(text,spaced);
 assert.equal(parts.map(part=>part.text).join(''),text);
 assert.deepEqual(parts.filter(part=>part.reference).map(part=>part.reference.id),['lead','street']);
 assert.deepEqual(parts.filter(part=>part.mention).map(part=>part.text),['@Unsaid Truths lead','@Quiet dusk street and apartment entrance']);
});
test('autocomplete supports spaces and does not reopen on a complete reference',()=>{
 assert.equal(referenceMentionQuery('@Unsaid Truths lead',19,spaced),null);
 const text='Use @Quiet dusk';
 assert.equal(referenceMentionQuery(text,text.length,spaced).value,'Quiet dusk');
 assert.equal(referenceMentionQuery('Use @Quiet dusk street and apartment entrance ',45,spaced),null);
});
test('choosing a suggestion inside an existing mention replaces its entire name',()=>{
 const text='Use @Quiet dusk street and apartment entrance, then leave.';
 const query=referenceMentionQuery(text,'Use @Quiet d'.length,spaced);
 const replaced=text.slice(0,query.start)+'@Quiet dusk street and apartment entrance'+text.slice(query.end);
 assert.equal(replaced,text);
});

const slugged = spaced.map(ref => ({...ref, slug: ref.name.toLowerCase().replaceAll(' ', '_')}));
test('underscore handles and legacy spaced names resolve to the same stable IDs', () => {
 const result = matchProjectReferences('Use @Unsaid Truths lead near @quiet_dusk_street_and_apartment_entrance.', slugged, ['lead','street']);
 assert.deepEqual(result.referenceIds, ['lead','street']);
 assert.equal(result.description, 'Use @unsaid_truths_lead near @quiet_dusk_street_and_apartment_entrance.');
 assert.deepEqual(referenceMentionParts(result.description, slugged).filter(p=>p.reference).map(p=>p.reference.id), ['lead','street']);
});
test('stable handle survives a display name change and supports autocomplete', () => {
 const renamed = [{id:'lead',name:'New display name',slug:'unsaid_truths_lead'}];
 assert.deepEqual(matchProjectReferences('@unsaid_truths_lead',renamed,['lead']).referenceIds,['lead']);
 const text = 'Use @unsaid_tr';
 assert.equal(referenceMentionQuery(text,text.length,renamed).value,'unsaid_tr');
 assert.equal(referenceMentionQuery('@unsaid_truths_lead',19,renamed),null);
 assert.equal(referenceMentionParts('@ ',renamed)[0].mention,false);
});

test('canonical handles take priority when another display name equals that slug',()=>{
 const references=[{id:'one',name:'Foo Bar',slug:'foo_bar'},{id:'two',name:'foo_bar',slug:'foo_bar_2'}];
 assert.deepEqual(matchProjectReferences('@foo_bar and @foo_bar_2',references,['one','two']).referenceIds,['one','two']);
 assert.equal(referenceMentionParts('@foo_bar',references)[0].reference.id,'one');
});

test('a display name matching its own slug ignoring case remains unambiguous',()=>{
 assert.deepEqual(matchProjectReferences('Mia waits.',[{id:'mia',name:'Mia',slug:'mia'}],['mia']),{description:'@mia waits.',referenceIds:['mia']});
});

test('a nonexistent watermark handle remains unresolved until explicitly quoted as literal text',()=>{
 const text='Soft piano; @Whisprs stays at the bottom center.';
 const part=referenceMentionParts(text,refs).find(p=>p.mention);
 assert.equal(part.text,'@Whisprs'); assert.equal(part.reference,undefined);
 assert.match(referenceMentionError(text,refs,['mia']),/@Whisprs has no matching image/);
 assert.match(referenceMentionError(text,refs,['mia']),/quotation marks/);
 for(const quoted of ['"@Whisprs"','“@Whisprs”',"'@Whisprs'",'‘@Whisprs’']) {
  assert.equal(referenceMentionParts(`Watermark ${quoted} stays below.`,refs).some(p=>p.mention),false);
  assert.equal(referenceMentionError(`Watermark ${quoted} stays below.`,refs,['mia']),null);
 }
});

test('quoted dialogue and captions stay literal even when their handle matches a real image',()=>{
 const text='@Mia says "Follow @Kai" beside a sign reading “@Missing”.';
 const parts=referenceMentionParts(text,refs);
 assert.equal(parts.map(p=>p.text).join(''),text);
 assert.deepEqual(parts.filter(p=>p.mention).map(p=>p.reference?.id),['mia']);
 assert.equal(referenceMentionError(text,refs,['mia']),null);
});

test('ambiguous aliases cannot produce a found token and unattached images get a specific error',()=>{
 const duplicated=[...refs,{id:'mia2',name:'Mia'}];
 assert.equal(referenceMentionParts('@Mia',duplicated)[0].reference,undefined);
 assert.match(referenceMentionError('@Mia',duplicated,['mia','mia2']),/matches multiple images/);
 assert.match(referenceMentionError('@Kai',refs,['mia']),/not added to this project/);
 assert.equal(referenceMentionError('Email artist@example.com.',refs,[]),null);
});

test('compilation refuses unresolved handles before making an AI request',()=>{
 const clip={id:'clip',description:'@Missing waits.',referenceIds:[],technicalPrompt:'valid',continuesPrevious:false};
 const input={action:'revise',clipId:'clip',project:{referenceIds:[],clips:[clip]},references:[]};
 assert.throws(()=>checkDirectorInput(input),/@Missing has no matching image/);
 assert.doesNotThrow(()=>checkDirectorInput({...input,project:{...input.project,
  clips:[{...clip,pendingDescription:'A watermark reads "@Missing".'}]}}));
});
