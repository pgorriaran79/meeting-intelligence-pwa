import {env,pipeline} from './transformers.min.js'
env.allowLocalModels=true
env.allowRemoteModels=false
env.localModelPath=new URL('./models/',location.href).href
env.useBrowserCache=false
Object.assign(env.backends.onnx.wasm,{numThreads:1,wasmPaths:new URL('./',location.href).href})
let model
self.onmessage=async ({data})=>{
  try{
    model ??= await pipeline('automatic-speech-recognition','whisper-tiny',{device:'wasm',dtype:'q8'})
    const result=await model(data,{language:'spanish',task:'transcribe',max_new_tokens:160,do_sample:false})
    postMessage({text:result.text.trim()})
  }catch(e){postMessage({error:String(e)})}
}
