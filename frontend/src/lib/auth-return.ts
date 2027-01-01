/** Keep OAuth destinations on our own app, without carrying arbitrary query strings. */
export function authReturnPath(value: string | null | undefined) {
  if (
    !value ||
    /[\\\r\n]/.test(value) ||
    !/^\/(studio|admin)(\/|\?|$)/.test(value)
  )
    return "/studio";
  const url = new URL(value, "https://weavemotion.xyz");
  if (url.origin !== "https://weavemotion.xyz") return "/studio";
  const tab = url.searchParams.get("tab");
  return (
    url.pathname + (tab && /^[a-z-]{1,24}$/.test(tab) ? `?tab=${tab}` : "")
  );
}
