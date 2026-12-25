import { existsSync } from 'node:fs';
export const runtime="nodejs";
export const dynamic="force-dynamic";
export function GET() {
  return Response.json({status:"ok",service:"weavemotion-web",revision:process.env.APP_REVISION??"unknown",environmentRevision:process.env.CLIPWEAVE_ENV_REVISION??null,environmentEditor:existsSync("/app/environment-control/control.sock")},
    {headers:{"Cache-Control":"no-store"}});
}
