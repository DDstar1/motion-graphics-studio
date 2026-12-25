/** Upload bytes with browser progress events, retaining the caller's cancellation. */
export function uploadSoundBytes(
  url: string,
  headers: Record<string, string>,
  body: Blob,
  signal: AbortSignal,
  onProgress: (loaded: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const cleanup = () => signal.removeEventListener("abort", abort);
    const fail = (error: Error) => { cleanup(); reject(error); };
    const abort = () => { xhr.abort(); fail(new DOMException("Upload cancelled", "AbortError")); };
    if (signal.aborted) { abort(); return; }
    xhr.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(Math.min(body.size, event.loaded));
    };
    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) { onProgress(body.size); resolve(); }
      else reject(new Error("The audio upload failed. Please try again."));
    };
    xhr.onerror = () => fail(new Error("The audio upload failed. Check your connection and try again."));
    xhr.onabort = () => fail(new DOMException("Upload cancelled", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    xhr.send(body);
  });
}
