// Resolve the app's bundler aliases when testing server modules directly in Node.
import { existsSync } from 'node:fs';
const sourceRoot = new URL('../src/', import.meta.url);
export async function resolve(specifier, context, nextResolve) {
  const target = specifier.startsWith('@/') ? new URL(specifier.slice(2), sourceRoot).href : specifier;
  try { return await nextResolve(target, context); }
  catch (error) {
    if (!['ERR_MODULE_NOT_FOUND', 'ERR_UNSUPPORTED_DIR_IMPORT'].includes(error.code)) throw error;
    if (target.startsWith('.') || target.startsWith('file:')) {
      const url = new URL(target, context.parentURL);
      for (const suffix of ['.ts', '.tsx', '/index.ts']) {
        const candidate = new URL(url.href + suffix);
        if (existsSync(candidate)) return nextResolve(candidate.href, context);
      }
    }
    throw error;
  }
}
