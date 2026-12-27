import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
export function loadAudioModule(file,deps){
 const code=ts.transpileModule(readFileSync(new URL('../../src/lib/server/'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const localRequire=createRequire(new URL("../../src/lib/server/"+file,import.meta.url));
 const module={exports:{}};
 new Function('require','module','exports',code)(name=>name==='server-only'?{}:Object.hasOwn(deps,name)?deps[name]:localRequire(name),module,module.exports);
 return module.exports;
}
export const owner='10000000-0000-4000-8000-000000000001';
export const sound='20000000-0000-4000-8000-000000000002';
export const audioPath=`r2:audio/background-sounds/${owner}/${sound}/audio.m4a`;
export function audioFixture(){
 const objects=new Map([[audioPath,Buffer.from('verified audio')]]),rows=[],catalogued=[];
 let failDatabase=false;
 const db={from(table){let patch,filters=[],limit=100;
  const chain={select(){return chain;},eq(k,v){filters.push(r=>r[k]===v);return chain;},not(k,op,v){filters.push(r=>r[k]!==v);return chain;},in(k,v){filters.push(r=>v.includes(r[k]));return chain;},lt(k,v){filters.push(r=>r[k]<v);return chain;},gte(k,v){filters.push(r=>r[k]>=v);return chain;},lte(k,v){filters.push(r=>r[k]<=v);return chain;},order(){return chain;},limit(n){limit=n;return chain;},update(value){patch=value;return chain;},
    async upsert(row,options){if(failDatabase)return {error:Error('database offline')};if(table==='comfyTR_eleven_receipts'&&options.onConflict!=='id')throw Error('42P10');const existing=rows.find(r=>r.id===row.id);if(existing)Object.assign(existing,row);else rows.push({provider_deleted:false,provider_delete_attempts:0,created_at:'2026-01-01T00:00:00Z',...row});return {};},
    maybeSingle:async()=>{const result=resolve();return {...result,data:result.data?.[0]??null};},then(a,b){return Promise.resolve(resolve()).then(a,b);}};
  function resolve(){if(failDatabase)return {error:Error('database offline'),data:null};const candidates=table==='comfyTR_background_sounds'?[{id:sound,owner_id:owner,status:'ready',storage_path:audioPath}]:rows;const data=candidates.filter(row=>filters.every(f=>f(row))).slice(0,limit);if(patch)data.forEach(row=>Object.assign(row,patch));return {data,error:null};}
  return chain;
 }};
 const storage={async downloadMediaBounded(path,max){if(!objects.has(path)){const e=Error('missing');e.name='NoSuchKey';throw e;}const bytes=objects.get(path);if(bytes.length>max)throw Error('oversize');return bytes;},uploadMedia:async(path,bytes)=>{objects.set(path,bytes);},listElevenReceiptPaths:async()=>({paths:[...objects.keys()].filter(p=>p.includes('/eleven-receipts/'))}),readMediaJsonVersion:async()=>null,writeMediaJsonVersion:async()=>true};
 const receipts=loadAudioModule('eleven-receipts.ts',{'./admin.ts':{adminClient:()=>db},'./video-storage.ts':storage});
 const cleanup=loadAudioModule('eleven-cleanup.ts',{'./admin.ts':{adminClient:()=>db},'./video-storage.ts':storage,'./eleven-receipts.ts':receipts,'./audio-catalogue.ts':{catalogueAudio:async entry=>{catalogued.push(entry);}}  });
 return {objects,rows,catalogued,db,storage,receipts,cleanup,set failDatabase(value){failDatabase=value;}};
}
