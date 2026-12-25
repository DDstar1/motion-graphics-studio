import { readFile, writeFile } from 'node:fs/promises';

const source = (await readFile(new URL('../../workers/video-render/vast_handler.py', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
const target = new URL('../src/lib/server/managed-vast-handler-source.ts', import.meta.url);
const content = '// Private managed-worker bootstrap; keep identical to workers/video-render/vast_handler.py.\n'
  + `export const MANAGED_VAST_HANDLER_SOURCE = ${JSON.stringify(source)};\n`;
if (process.argv.includes('--check')) {
  if ((await readFile(target, 'utf8')).replaceAll('\r\n', '\n') !== content) {
    throw new Error('Managed worker bundle is stale; run node frontend/scripts/generate-managed-vast-source.mjs');
  }
} else {
  await writeFile(target, content);
}
