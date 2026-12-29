import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import * as narrationPresets from '../src/lib/narration-presets.ts';
import * as planOptions from '../src/lib/motion-plan-options.ts';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/components/motion-graphics-project.tsx', import.meta.url), 'utf8');
const names = [...source.matchAll(/const \[(\w+),[^\n]*?= useState/g)].map(match => match[1]);
const code = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
}}).outputText;

function render(overrides = {}) {
  let hook = 0;
  const state = { prepared: true, narration: null, duration: 30,
    plan: { title: 'Ad', visualDirection: 'Bold', scenes: [], suggestedReferences: [] },
    versions: [{ id: 'old', revision: 1, status: 'completed', progress: 100, videoUrl: '/video.mp4' }],
    ...overrides.state };
  const values = { state, loading: false, ...overrides };
  values.state = state;
  const react = { ...React,
    useState: initial => { const name = names[hook++]; return [name in values ? values[name] : typeof initial === 'function' ? initial() : initial, () => {}]; },
    useEffect: () => {}, useMemo: fn => fn(), useCallback: fn => fn,
    useRef: value => ({ current: value }),
  };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => {
    if (name === 'react') return react;
    if (name === '@/lib/narration-presets') return narrationPresets;
    if (name === '@/lib/motion-plan-options') return planOptions;
    if (name === '@/lib/studio-store') return { useStudioStore: () => () => {} };
    if (name === '@/lib/sound-upload') return {};
    if (name === '@/lib/image-upload') return {};
    if (name === 'next/image') return { default: () => null, __esModule: true };
    if (name === './motion-scene-review') return { default: () => null, __esModule: true };
    if (name === './motion-version-player') return { default: props => props.renderEditor(), __esModule: true };
    if (name === './voice-preview-button') return { VoicePreviewButton: props => React.createElement('button', { disabled: props.disabled }, 'Preview voice') };
    return require(name);
  }, module, module.exports);
  return renderToStaticMarkup(module.exports.MotionGraphicsProject({
    project: { id: 'project', title: 'Ad', story: 'A brand campaign', referenceIds: [] }, references: [],
    onBack() {}, onOpenSettings() {}, accessToken: async () => 'test', onDetach: async () => {}, onSaveBrief: async () => {},
  }));
}

for (const phase of [
  { busy: 'render' }, { busy: 'revise' }, { state: { pipelineStep: 'images' } },
  ...['queued', 'rendering'].map(status => ({ state: { versions: [{ id: 'new', status, progress: 40 }] } })),
  ...['queued', 'running', 'submitted'].map(repairState => ({ state: { versions: [{ id: 'new', status: 'completed', repairState }] } })),
]) {
  test(`all visible form inputs are disabled during ${JSON.stringify(phase)}`, () => {
    for (const { spoken, narrationSource } of [{ spoken: false, narrationSource: "generated" }, { spoken: true, narrationSource: "generated" }, { spoken: true, narrationSource: "upload" }]) {
      const html = render({ ...phase, spoken, narrationSource, editingBrief: true, editingVersionId: 'old' });
      const inputs = html.match(/<(?:input|textarea|select)\b[^>]*>/g);
      assert.ok(inputs.length >= 2);
      for (const tag of inputs) assert.match(tag, /disabled=""/, tag);
      assert.match(html, /<button[^>]*disabled=""[^>]*>.*?Save brief/s);
    }
    const html = render(phase);
    assert.match(html, /class="text-button motion-brief-edit" disabled=""/);
  });
}
for (const status of ['completed', 'failed']) {
  test(`editing is available after ${status}`, () => {
    const html = render({ state: { versions: [{ id: 'old', revision: 1, status, progress: 100 }] } });
    assert.match(html, /class="text-button motion-brief-edit"(?! disabled)/);
    assert.match(html, /<input id="motion-duration"[^>]*>/);
    assert.doesNotMatch(html.match(/<input id="motion-duration"[^>]*>/)[0], /disabled/);
  });
}
