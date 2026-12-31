"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: Readonly<{
  error: Error & { digest?: string };
  reset: () => void;
}>) {
  useEffect(() => {
    console.error("[GlobalError]", error);
  }, [error]);
  const needsReload = /ChunkLoadError|Loading chunk|Failed to load chunk|Failed to fetch dynamically imported module/i
    .test(`${error.name} ${error.message}`);

  return (
    <html lang="en">
      <body>
        <main>
          <h1>Something went wrong</h1>
          <p>{needsReload ? "The page couldn't finish loading. Reload it to try again." : "We couldn't load this page. Please try again."}</p>
          <button type="button" onClick={() => needsReload ? window.location.reload() : reset()}>
            {needsReload ? "Reload page" : "Try again"}
          </button>
        </main>
      </body>
    </html>
  );
}
