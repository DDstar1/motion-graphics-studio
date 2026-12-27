/** Opt-in local evaluation. Never changes app defaults or creates a production project. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { motionSkillGuidance } from '../src/lib/server/motion-graphics-skills.ts';
const require = createRequire(import.meta.url), ts = require('typescript'), { z } = require('zod');
const index = process.argv.indexOf('--dir');
if (index < 0)
    throw Error('Pass --dir /absolute/evaluation-directory');
const dir = path.resolve(process.argv[index + 1]), project = path.join(dir, 'project'), repair = process.argv.includes('--repair'), direct = process.argv.includes('--no-reasoning'), extended = process.argv.includes('--extended-budget'), attempt = repair ? 'attempt-repair' : extended ? 'attempt-3-extended' : direct ? 'attempt-2-direct' : 'attempt-1';
await fs.mkdir(dir, { recursive: true });
const images = new Map();
for (const [id, name] of [['brand', 'ref-brand.webp'], ['scene-1', 'scene-1.webp']])
    images.set(id, 'data:image/webp;base64,' + (await fs.readFile(path.join(project, 'public/assets', name))).toString('base64'));
await fs.access(path.join(project, 'public/assets/background-music.mp3'));
const scenes = [
    { title: 'Worth watching', intent: 'Hook business owners with bold original kinetic typography.', startWord: 0, endWord: 3, onScreenText: 'Your business. Worth watching.', visual: 'Warm ivory with deep teal and orange. Large kinetic type, restrained moving particles, readable original logo.', durationSeconds: 4 },
    { title: 'A brand moment', intent: 'Demonstrate professional video output with the supplied AuraSound example.', startWord: 4, endWord: 9, onScreenText: 'Your idea. A brand moment.', visual: 'The supplied scene-1.webp is the full-bleed background. Slow cinematic zoom with legible typography. AuraSound is a showcase example, not the primary brand.', durationSeconds: 6 },
    { title: 'Your next move', intent: 'Clear free-trial call to action and readable website.', startWord: 10, endWord: 14, onScreenText: 'Make your next move. Try it free. weavemotion.xyz', visual: 'Return to ivory and orange. Strong type, logo and CTA panel. Hold the domain visibly through the end.', durationSeconds: 5 },
].map(s => ({ ...s, sceneImagePrompt: 'Use supplied assets only.', animate: false, animationPrompt: null }));
const input = { prompt: 'Create a premium 15-second portrait Weavemotion ad for business owners. Sell attention and brand recognition. Follow the approved timeline exactly. Use the actual supplied logo. Only scene 1 has a photograph; scenes 0 and 2 use code graphics. Essential content must stay inside x=80..940, y=180..1550. Use supplied music only, no narration, no invented statistics.', narration: null, duration: 15, words: [], plan: { title: 'Your business. Worth watching.', visualDirection: 'Bright editorial brand film: ivory #F7F3E9, teal #153C35, orange #F56935 and small blue #315DDC details. Expressive readable type, purposeful smooth transitions and subtle particles. Avoid generic slide decks, dashboards and excessive whitespace.', selectedSkills: ['motion-art-direction'], scenes, suggestedReferences: [] }, instruction: 'Initial generation. Follow the approved plan and exact local asset names.', references: [{ id: 'brand', name: 'Weavemotion mark', description: 'Use the original logo without distortion.', storagePath: 'brand' }], sceneImages: [{ sceneIndex: 1, id: 'example', storagePath: 'scene-1' }], sceneVideos: [], backgroundAudio: { musicPath: 'existing-owned-audio', sfxPaths: [] } };
if (repair) {
    input.previousFiles = JSON.parse(await fs.readFile(path.join(dir, 'generated-files.json'), 'utf8'));
    input.instruction = 'Fix the compilation/render failure below, preserving the brief, timeline, assets and wording. Return all corrected files.\n' + (await fs.readFile(path.join(dir, 'compile-errors.txt'), 'utf8')).slice(-10000);
}
const schema = z.object({ files: z.array(z.object({ path: z.string().min(1).max(160), content: z.string().max(50000) }).strict()).min(2).max(20) }).strict();
const source = await fs.readFile(new URL('../src/lib/server/motion-graphics.ts', import.meta.url), 'utf8');
const tree = ts.createSourceFile('motion.ts', source, ts.ScriptTarget.Latest, true);
const declaration = tree.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'generateRemotionFiles');
if (!declaration)
    throw Error('Source function not found');
const code = ts.transpileModule(declaration.getText(tree).replace(/^export /, ''), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const key = process.env.FAL_API_KEY;
if (!key)
    throw Error('FAL_API_KEY required');
const headers = { Authorization: `Key ${key}`, 'Content-Type': 'application/json' };
const model = 'moonshotai/kimi-k2.7-code', endpoint = 'openrouter/router/vision';
async function invoke(payload) {
    const request = { model, system_prompt: payload.instructions + '\nReturn strict JSON matching this schema: ' + JSON.stringify(z.toJSONSchema(schema)), prompt: payload.input[0].content.filter(x => x.type === 'input_text').map(x => x.text).join('\n'), image_urls: payload.input[0].content.filter(x => x.type === 'input_image').map(x => x.image_url), max_tokens: extended || repair ? 26000 : direct ? 10000 : 14000, reasoning: !direct, enable_web_search: false };
    const requestPath = path.join(dir, attempt + '-request.json');
    let prior;
    try {
        prior = JSON.parse(await fs.readFile(requestPath, 'utf8'));
    }
    catch { }
    if (prior && JSON.stringify(prior) !== JSON.stringify(request))
        throw Error('Evaluation inputs changed; use a new evaluation directory instead of reusing a paid job');
    await fs.writeFile(requestPath, JSON.stringify(request, null, 2));
    let result, job;
    try {
        result = JSON.parse(await fs.readFile(path.join(dir, attempt + '-result.json'), 'utf8'));
    }
    catch { }
    try {
        job = JSON.parse(await fs.readFile(path.join(dir, attempt + '-job.json'), 'utf8'));
    }
    catch { }
    const fromCache = Boolean(result), started = performance.now();
    if (!result && !job) {
        const claim = await fs.open(path.join(dir, attempt + '-submitting.json'), 'wx');
        await claim.writeFile(JSON.stringify({ model, endpoint, startedAt: new Date().toISOString() }));
        await claim.close();
        const r = await fetch('https://queue.fal.run/' + endpoint, { method: 'POST', headers, body: JSON.stringify(request), signal: AbortSignal.timeout(30000) });
        if (!r.ok)
            throw Error('Kimi submit HTTP ' + r.status);
        job = await r.json();
        await fs.writeFile(path.join(dir, attempt + '-job.json'), JSON.stringify(job));
        console.log('Submitted Kimi 2.7 Code evaluation; request ID saved.');
    }
    const deadline = Date.now() + 420000;
    while (!result && Date.now() < deadline) {
        const r = await fetch(job.status_url, { headers, signal: AbortSignal.timeout(15000) });
        const state = await r.json();
        if (state.status === 'COMPLETED') {
            const done = await fetch(job.response_url, { headers, signal: AbortSignal.timeout(30000) });
            if (!done.ok)
                throw Error('Kimi result HTTP ' + done.status);
            const d = await done.json();
            result = { output: d.output, usage: d.usage, error: d.error, partial: d.partial };
            await fs.writeFile(path.join(dir, attempt + '-result.json'), JSON.stringify(result, null, 2));
            break;
        }
        if (state.status === 'FAILED')
            throw Error('Kimi generation failed; saved job retained');
        await new Promise(r => setTimeout(r, 2000));
    }
    if (!result)
        throw Error('Still processing; rerun to resume the existing request');
    const stats = { model, endpoint, attempt, elapsedSeconds: Number(((performance.now() - started) / 1000).toFixed(2)), usage: result.usage ?? null, partial: result.partial ?? false, referenceImages: request.image_urls.length };
    if (fromCache) {
        try {
            Object.assign(stats, JSON.parse(await fs.readFile(path.join(dir, attempt + '-stats.json'), 'utf8')), { resultReused: true });
        }
        catch { }
    }
    await fs.writeFile(path.join(dir, attempt + '-stats.json'), JSON.stringify(stats, null, 2));
    if (result.error || result.partial || typeof result.output !== 'string')
        throw Error('Incomplete Kimi source response');
    let text = result.output.trim();
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(text);
    if (fenced)
        text = fenced[1];
    const parsed = schema.parse(JSON.parse(text));
    await fs.writeFile(path.join(dir, attempt + '-raw-files.json'), JSON.stringify(parsed.files, null, 2));
    console.log(JSON.stringify(stats));
    return { output_parsed: parsed };
}
const generate = new Function('sourceFilesSchema', 'motionSkillGuidance', 'signedMediaUrl', 'tracked', 'withRetry', 'client', 'zodTextFormat', 'aiCallOptions', 'flushAiObservability', 'MOTION_GRAPHICS_SOURCE_MODEL', 'SOURCE_TIMEOUT', code + ';return generateRemotionFiles;')(schema, motionSkillGuidance, async (id) => images.get(id), async (_ctx, _action, fn) => fn(() => { }), async (fn) => fn(), () => ({ responses: { parse: invoke } }), () => ({}), () => ({}), async () => { }, 'gpt-6.2-astra', 300000);
const files = await generate(input, { distinctId: 'evaluation-only', sessionId: 'evaluation-only', traceId: 'evaluation-only' });
const seen = new Set(files.map(f => f.path));
if (!seen.has('src/index.ts') || !seen.has('src/Root.tsx'))
    throw Error('Missing entrypoints');
const forbidden = new Set(['process', 'require', 'eval', 'Function', 'fetch', 'XMLHttpRequest', 'WebSocket', 'Worker', 'EventSource', 'globalThis', 'window', 'document', 'setTimeout', 'setInterval', 'Date']);
for (const file of files) {
    if (!/^src\/[A-Za-z0-9_/-]+\.(?:tsx?|css)$/.test(file.path) || file.path.includes('..'))
        throw Error('Unsafe source path');
    if (file.path.endsWith('.css'))
        continue;
    const ast = ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const scan = n => { if (ts.isImportDeclaration(n)) {
        const id = n.moduleSpecifier.text;
        if (!['react', 'remotion', 'react/jsx-runtime'].includes(id)) {
            const relative = id.startsWith('./') || id.startsWith('../');
            const target = path.posix.normalize(path.posix.join(path.posix.dirname(file.path), id));
            if (!relative || !target.startsWith('src/'))
                throw Error('Unsupported import ' + id);
        }
    } if (ts.isPropertyAccessExpression(n) && n.expression.getText(ast) === 'Math' && n.name.text === 'random')
        throw Error('Nondeterministic random source'); if (ts.isIdentifier(n) && forbidden.has(n.text))
        throw Error('Forbidden generated API ' + n.text); if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword)
        throw Error('Dynamic import'); ts.forEachChild(n, scan); };
    scan(ast);
}
await fs.writeFile(path.join(dir, 'generated-files.json'), JSON.stringify(files, null, 2));
await fs.rm(path.join(project, 'src'), { recursive: true, force: true });
for (const file of files) {
    const dest = path.join(project, file.path);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, file.content);
}
await fs.writeFile(path.join(project, 'render-input.json'), JSON.stringify({ durationInFrames: 450, fps: 30, width: 1080, height: 1920, words: [], scenes, narrationFile: null, references: [{ id: 'brand', file: 'assets/ref-brand.webp' }] }, null, 2));
await fs.writeFile(path.join(dir, 'brief-and-plan.json'), JSON.stringify(input, null, 2));
console.log('Schema and static checks passed. Render only in an isolated container.');
