import { registerHooks } from 'node:module'
registerHooks({resolve(x,ctx,next){return x==='react-native'?{url:new URL('./rn.mjs',import.meta.url).href,shortCircuit:true}:next(x,ctx)}})
