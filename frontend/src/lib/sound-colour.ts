/** Stable identity colour shared by a saved sound's cards and timeline segments. */
export function soundColour(id: string) {
  let hash = 2166136261;
  for (const character of id) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  const hue = (hash >>> 0) / 4294967296 * 360;
  return { "--olive": `hsl(${hue} 48% 35%)`, "--olive-light": `hsl(${hue} 55% 91%)`, "--olive-dark": `hsl(${hue} 48% 23%)` };
}
