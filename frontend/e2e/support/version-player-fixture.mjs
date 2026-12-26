import { createRequire } from "node:module";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(path.join(root, "package.json"));

// Bundle the real component into a local browser fixture, without authentication,
// project APIs, external media, or a production-only testing route.
export async function buildVersionPlayerFixture(
  worker,
  { portrait = false } = {},
) {
  const out = path.join(root, ".next", `version-player-fixture-${worker}`);
  await mkdir(out, { recursive: true });
  const videoPath = path.join(out, "silent.webm");
  execFileSync(require("ffmpeg-static"), [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=0x17334c:s=${portrait ? "90x160" : "160x90"}:r=10:d=3`,
    "-an",
    "-c:v",
    "libvpx",
    "-deadline",
    "realtime",
    videoPath,
  ]);
  const src = `data:video/webm;base64,${(await readFile(videoPath)).toString("base64")}`;
  const ts = require("typescript");
  const source = await readFile(
    path.join(root, "src/components/motion-version-player.tsx"),
    "utf8",
  );
  await writeFile(
    path.join(out, "component.js"),
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText,
  );
  await writeFile(
    path.join(out, "entry.js"),
    `
const React = require('react');
const {createRoot} = require('react-dom/client');
const Player = require('./component.js').default;
function Harness() {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const editor = () => editing ? React.createElement(React.Fragment, null,
    React.createElement('textarea', { 'aria-label': 'Version changes', value: draft, onChange: e => setDraft(e.target.value), maxLength: 1200 }),
    React.createElement('button', { onClick: () => {setEditing(false);setDraft('');} }, 'Cancel edit')
  ) : React.createElement('button', {className: 'motion-version-edit-btn', onClick: () => {setEditing(true);setDraft('');}}, 'Edit this version');
  return React.createElement('main', {className:'motion-graphics-project'}, React.createElement('article', {className:'motion-version-card'}, React.createElement('div', {className:'motion-version-header'}, React.createElement('span', null, 'Completed'), React.createElement('span', {className:'motion-version-tag'}, 'V1')), React.createElement(Player, {src:${JSON.stringify(src)},revision:1,renderEditor:editor})));
}
createRoot(document.getElementById('root')).render(React.createElement(Harness));
`,
  );
  const { webpack } = require("next/dist/compiled/webpack/webpack");
  await new Promise((resolve, reject) => {
    const compiler = webpack({
      mode: "production",
      target: "web",
      entry: path.join(out, "entry.js"),
      output: { path: out, filename: "bundle.js" },
      resolve: { modules: [path.join(root, "node_modules"), "node_modules"] },
      optimization: { minimize: false },
      devtool: false,
    });
    compiler.run((error, stats) =>
      compiler.close(() => {
        if (error) reject(error);
        else if (stats.hasErrors())
          reject(new Error(stats.toString({ all: false, errors: true })));
        else resolve();
      }),
    );
  });
  const styles =
    (await readFile(path.join(root, "src/app/studio.css"), "utf8")).replace(
      /@import[^;]+;/g,
      "",
    ) +
    (await readFile(path.join(root, "src/app/editorial-theme.css"), "utf8"));
  return {
    bundle: await readFile(path.join(out, "bundle.js"), "utf8"),
    html: `<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${styles}:root{--font-geist-sans:Arial;--font-geist-mono:monospace}body{padding:24px}.motion-version-card{width:280px}</style><body><div id="root"></div><script src="bundle.js"></script></body></html>`,
  };
}
