/** 针对 Taro H5 业务模板的轻量真实浏览器装配。复用库源代码与 Taro 官方 React 适配；不是 CLI 发行包构建。 */
import {createRequire} from 'node:module'
import {mkdirSync,writeFileSync,existsSync} from 'node:fs'
import {resolve,join} from 'node:path'
const [project,output]=process.argv.slice(2)
if(!project||!output)throw Error('node qa/business-template-render.mjs <生成的 tools/map/member 工程> <新的 QA 目录>')
if(existsSync(output))throw Error('QA 输出目录已存在，不覆盖。')
const root=resolve(project),out=resolve(output,'dist/h5')
const {build}=createRequire(new URL('../package.json',import.meta.url))('esbuild')
mkdirSync(out,{recursive:true})
const modules=['View','Text','Button','Input','Image']
await build({
 stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import Page from './examples/field-notes/pages/index/index.tsx';createRoot(document.querySelector('#app')).render(<Page/>);`,
  loader:'tsx',resolveDir:root,sourcefile:'tool-page.tsx'},
 tsconfig:join(root,'tsconfig.json'),loader:{'.png':'dataurl'},bundle:true,platform:'browser',jsx:'automatic',minify:true,outfile:join(out,'page.js'),
 define:{'process.env.NODE_ENV':'"production"','process.env.TARO_ENV':'"h5"','process.env.TARO_PLATFORM':'"web"','process.env.FRAMEWORK':'"react"','process.env.SUPPORT_TARO_POLYFILL':'"disabled"','process.env.SUPPORT_DINGTALK_NAVIGATE':'"disabled"','DEPRECATED_ADAPTER_COMPONENT':'false'},
 plugins:[{name:'official-taro-h5-components',setup(build){
  build.onResolve({filter:/^@tarojs\/components$/},()=>({path:'official-taro',namespace:'official-taro'}))
  build.onLoad({filter:/.*/,namespace:'official-taro'},()=>({resolveDir:root,contents:modules.map(n=>
   'export {default as '+n+"} from '@tarojs/components-react/dist/components/"+n.toLowerCase()+"/index.js';").join('\n')}))
 }}],logLevel:'warning',
})
writeFileSync(join(out,'index.html'),'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/page.css"><style>html,body{margin:0}</style><div id="app"></div><script src="/page.js"></script></html>')
console.log(out)
