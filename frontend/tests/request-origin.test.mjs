import test from 'node:test';
import assert from 'node:assert/strict';
import {requestOrigin} from '../src/lib/request-origin.ts';
function env(t,values){const old=Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]]));Object.assign(process.env,values);t.after(()=>{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});}
test('Vercel and local deployments retain the existing request URL behavior',t=>{
 env(t,{CLIPWEAVE_SELF_HOSTED:'false'});
 assert.equal(requestOrigin(new Request('https://www.clipweave.xyz/api/test',{headers:{'x-forwarded-host':'attacker.invalid'}})),'https://www.clipweave.xyz');
});
test('self-hosted requests use only explicitly allowed HTTPS proxy origins',t=>{
 env(t,{CLIPWEAVE_SELF_HOSTED:'true',CLIPWEAVE_ALLOWED_ORIGINS:'https://www.clipweave.xyz,https://web.216-158-233-6.sslip.io'});
 const req=host=>new Request('https://0.0.0.0:3000/api/test',{headers:{'x-forwarded-host':host,'x-forwarded-proto':'https'}});
 assert.equal(requestOrigin(req('www.clipweave.xyz')),'https://www.clipweave.xyz');
 assert.equal(requestOrigin(req('web.216-158-233-6.sslip.io')),'https://web.216-158-233-6.sslip.io');
 for(const host of ['attacker.invalid','www.clipweave.xyz,attacker.invalid','www.clipweave.xyz@attacker.invalid','www.clipweave.xyz:3000'])assert.throws(()=>requestOrigin(req(host)));
 assert.throws(()=>requestOrigin(new Request('http://localhost:3000/api/test')));
 assert.throws(()=>requestOrigin(new Request('http://localhost:3000/api/test',{headers:{'x-forwarded-host':'www.clipweave.xyz','x-forwarded-proto':'http'}})));
});
