import { videoSize } from "./video-storage.ts";
import { CHECK_UNAVAILABLE, INCOMPLETE_UPLOAD, MAX_VIDEO_BYTES } from "../describe-upload.ts";

/** A missing object needs a new upload. A storage outage should only prompt a retry. */
export async function describeSourceError(path: string, expectedBytes?: number) {
  try {
    const bytes = await videoSize(path);
    if (bytes > 0 && bytes <= MAX_VIDEO_BYTES && (expectedBytes === undefined || bytes === expectedBytes)) {
      return null;
    }
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
    if (status !== 404) return Response.json({ error: CHECK_UNAVAILABLE }, { status: 503 });
  }
  return Response.json({ error: INCOMPLETE_UPLOAD, code: "UPLOAD_INCOMPLETE" }, { status: 409 });
}
