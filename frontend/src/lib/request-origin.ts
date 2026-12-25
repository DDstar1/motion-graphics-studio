/** Resolve the public origin only behind our configured, host-validating reverse proxy. */
export function requestOrigin(request:Request) {
  if(process.env.CLIPWEAVE_SELF_HOSTED!=="true") return new URL(request.url).origin;
  const host=request.headers.get("x-forwarded-host"), protocol=request.headers.get("x-forwarded-proto");
  const allowed=(process.env.CLIPWEAVE_ALLOWED_ORIGINS??"").split(",").map(value=>value.trim()).filter(Boolean);
  if(!host || protocol!=="https" || /[\s,/@\\]/.test(host)) throw new Error("Invalid public request origin.");
  const origin=new URL(`https://${host}`).origin;
  if(!allowed.includes(origin)) throw new Error("Invalid public request origin.");
  return origin;
}
