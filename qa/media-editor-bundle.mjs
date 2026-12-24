// 独立、低内存开发构建；复用项目锁定的 Vite 所带 esbuild，不引入新的运行库。
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {createRequire} from 'node:module'
const {build}=createRequire(import.meta.resolve('vite'))('esbuild')
const [variant,outDir]=process.argv.slice(2),root=fileURLToPath(new URL('../',import.meta.url))
if (!['web','live'].includes(variant)||!outDir) throw Error('用法：media-editor-bundle.mjs web|live 输出目录')
await build({entryPoints:[join(root,'src/media/editor/'+variant+'.ts')],outfile:join(outDir,variant==='web'?'editor.js':'live.js'),
  bundle:true,platform:'browser',format:'esm',target:'es2022',minify:false,logLevel:'error'})
