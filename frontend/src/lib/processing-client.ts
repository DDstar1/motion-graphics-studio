type ProcessingResponse = {processing?:{id:string;status:string};error?:string;[key:string]:unknown};
export async function waitForVideoProcessing<T extends ProcessingResponse>(initial:T, token:string):Promise<T> {
  let result=initial;
  const deadline=Date.now()+30*60*1000;
  while(result.processing) {
    if(["failed","cancelled","stale"].includes(result.processing.status)) throw new Error(result.error??"The video changed or processing failed. Reopen the editor.");
    if(result.processing.status==="completed") return result;
    if(Date.now()>deadline) throw new Error("Processing is still queued. You can reopen the editor to check again.");
    await new Promise(resolve=>setTimeout(resolve,5000));
    try {
      const response=await fetch(`/api/processing/${result.processing.id}`,{headers:{Authorization:`Bearer ${token}`},cache:"no-store"});
      const next=await response.json();
      if(response.status===401 || response.status===404) throw new Error(next.error??"Processing job is unavailable.");
      if(response.ok) result=next;
    } catch(error) {
      if(error instanceof Error && /Sign in|not found|unavailable/.test(error.message)) throw error;
      // A network outage does not mean the durable job stopped, and must not cause a second submission.
    }
  }
  return result;
}

const intents=new Map<string,{request:string;id:string}>();
/** Reuse a save intent after a lost response; a confirmed terminal result allows an explicit new retry. */
export function processingIntent(scope:string,input:unknown) {
  const key=`clipweave-processing:${scope}`,request=JSON.stringify(input);
  let prior=intents.get(key);
  try { const raw=localStorage.getItem(key);if(raw) prior=JSON.parse(raw); } catch {}
  const value=prior?.request===request?prior:{request,id:crypto.randomUUID()};
  intents.set(key,value);
  try {localStorage.setItem(key,JSON.stringify(value));} catch {}
  return {id:value.id,finish(){intents.delete(key);try{localStorage.removeItem(key);}catch{}}};
}
