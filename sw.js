const cache='meeting-shell-v3.1-release'
const assets=['./','index.html','manifest.json','icon.png','style.css','split.js','media.mjs','app.js','worker.js',
 'transformers.min.js','ort-wasm-simd-threaded.jsep.mjs','ort-wasm-simd-threaded.jsep.wasm',
 ...['config.json','generation_config.json','preprocessor_config.json','tokenizer.json','tokenizer_config.json',
 'onnx/encoder_model_quantized.onnx','onnx/decoder_model_merged_quantized.onnx'].map(f=>'models/whisper-tiny/'+f)]
self.oninstall=e=>e.waitUntil(caches.open(cache).then(c=>c.addAll(assets)))
self.onactivate=e=>e.waitUntil(self.clients.claim())
self.onfetch=e=>{
 const requestURL=new URL(e.request.url)
 if(requestURL.protocol==='blob:')return
 if(e.request.method!=='GET'||requestURL.origin!==self.location.origin){
   e.respondWith(Response.error())
   return
 }
 if(e.request.method==='GET' && assets.some(a=>new URL(a,self.registration.scope).href===e.request.url))
 e.respondWith(caches.open(cache).then(async c=>await c.match(e.request)||fetch(e.request)))
}
