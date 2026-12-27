import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(path.join(root, 'package.json'));
export async function buildNarrationUploadFixture(worker) {
  const out = path.join(root, '.next', `narration-upload-fixture-${worker}`);
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, 'loader.cjs'), `const ts = require(${JSON.stringify(require.resolve('typescript'))}); module.exports = function(source) { return ts.transpileModule(source, {compilerOptions: {module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText; };`);
  await writeFile(path.join(out, 'image.cjs'), 'module.exports = () => null;');
  await writeFile(path.join(out, 'store.cjs'), 'exports.useStudioStore = () => () => {};');
  await writeFile(path.join(out, 'entry.tsx'), `import React from 'react'; import {createRoot} from 'react-dom/client'; import {MotionGraphicsProject} from '${path.join(root, 'src/components/motion-graphics-project.tsx')}';
const project = {id:'20000000-0000-4000-8000-000000000002',title:'Test campaign',story:'A product launch',referenceIds:[]};
const token = async () => 'test';
createRoot(document.getElementById('root')).render(<MotionGraphicsProject project={project} references={[]} accessToken={token} onBack={()=>{}} onOpenSettings={()=>{document.body.dataset.settingsOpened="true";}} onSaveBrief={async()=>{}} onDetach={async()=>{}}/>);`);
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  await new Promise((resolve,reject) => {
    const compiler = webpack({mode:'production',target:'web',entry:path.join(out,'entry.tsx'),output:{path:out,filename:'bundle.js'},
      resolve:{extensions:['.tsx','.ts','.js'],modules:[path.join(root,'node_modules'),'node_modules'],alias:{'@':path.join(root,'src'),'next/image$':path.join(out,'image.cjs'),'@/lib/studio-store$':path.join(out,'store.cjs')}},
      module:{rules:[{test:/\.tsx?$/,exclude:/node_modules/,use:path.join(out,'loader.cjs')},{test:/\.css$/,type:'asset/source'}]},optimization:{minimize:false},devtool:false});
    compiler.run((error,stats)=>compiler.close(()=>error?reject(error):stats.hasErrors()?reject(Error(stats.toString({all:false,errors:true}))):resolve()));
  });
  const styles = (await readFile(path.join(root,'src/app/studio.css'),'utf8')).replace(/@import[^;]+;/g,'') + await readFile(path.join(root,'src/app/editorial-theme.css'),'utf8');
  return {bundle:await readFile(path.join(out,'bundle.js'),'utf8'),html:`<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${styles}:root{--font-geist-sans:Arial;--font-geist-mono:monospace}body{padding:16px;font-family:Arial,sans-serif}</style><body><div id="root"></div><script src="bundle.js"></script></body></html>`};
}
