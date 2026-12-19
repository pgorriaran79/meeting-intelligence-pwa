const $=id=>document.getElementById(id)
const say=s=>$('status').textContent=s
const fail=e=>say('Error · '+e.message+'\nRevisá los segmentos guardados antes de continuar.')
let db,s,mode='boot',url,verified,stream,rec,timer,tick,wake,worker,cancel
let elapsed=0,since=0,interrupt=false
function tx(write,fn){
  return new Promise((resolve,reject)=>{
    const t=db.transaction(['sessions','audio'],write?'readwrite':'readonly')
    let r
    t.oncomplete=()=>resolve(r?.result)
    t.onabort=()=>reject(t.error||Error('Sesión modificada. Recargá la página.'))
    try{r=fn(t.objectStore('sessions'),t.objectStore('audio'),t)}
    catch(e){t.abort();reject(e)}
  })
}
const get=async i=>{const row=await tx(false,(_,a)=>a.get([s.id,i]));if(!row)throw Error('Segmento ausente');return new Blob([row.bytes],{type:row.type})}
// La revisión evita que otra pestaña sobrescriba texto o borre audio nuevo.
async function commit(changes,blob,erase=false){
  const old=s,next={...old,...changes,rev:old.rev+1}
  const data=blob?{bytes:await blob.arrayBuffer(),type:blob.type}:null
  await tx(true,(m,a,t)=>{
    const read=m.get(old.id)
    read.onsuccess=()=>{
      if(read.result?.rev!==old.rev || (erase && read.result.text!==verified))return t.abort()
      if(blob)a.add(data,[old.id,old.n])
      if(erase)a.delete(IDBKeyRange.bound([old.id,0],[old.id,old.n]))
      m.put(next)
    }
  })
  s=next
}
const fields=['name','company','date','people','kind','time']
const localDay=ms=>{
 const d=new Date(ms)
 return new Date(ms-d.getTimezoneOffset()*60000).toISOString().slice(0,10)
}
const values=()=>Object.fromEntries(fields.map(k=>[k,$(k).value]))
let original=''
function remember(text){
 original=text
 $('original').textContent=text
 $('source').hidden=!text
 $('source').open=false
}
const localTime=ms=>new Date(ms).toTimeString().slice(0,5)
const saved=row=>({...Object.fromEntries(fields.map(k=>[k,row?.[k]||''])),date:row?.date||localDay(row?.id??Date.now()),time:row?.time||localTime(row?.id??Date.now())})
let initial=saved(null)
function populate(row){
 initial=saved(row)
 for(const k of fields)$(k).value=initial[k]
}
function exportText(row){
 const m=saved(row)
 return ['MI-1',...fields.slice(0,5).map(k=>k==='date'?m.date+'T'+m.time:m[k]||'-'),'---',row.text].join('\n')
}
function acceptText(raw){
 const text=raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
 if(!text.trim()||text.includes('\0')||new Blob([text]).size>4194304)throw Error('Se requiere texto de hasta 4 MiB.')
 const parts=text.split('\n')
 let body=text,meta
 if(parts[0]==='MI-1'&&parts[6]==='---'){
   meta=parts.slice(1,6).map(x=>x==='-'?'':x)
   const [day,clock]=meta[2].split('T')
   meta[2]=day
   meta.push(clock||localTime(Date.now()))
   if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(meta[5]))throw Error('Hora no válida')
   body=parts.slice(7).join('\n')
   const date=document.createElement('input');date.type='date';date.value=meta[2]
   if(!body.trim()||!date.value||fields.some((k,i)=>$(k).maxLength>0&&meta[i].length>$(k).maxLength))throw Error('Revisá los campos MI-1 y la fecha AAAA-MM-DD.')
 }
 if(($('text').value||meta&&fields.some(k=>$(k).value!==initial[k]))&&!confirm('¿Reemplazar el contenido del editor?'))return
 if(meta)fields.forEach((k,i)=>$(k).value=meta[i])
 if(!s?.original&&!s?.text)remember(body)
 if(!meta&&!s&&$('date').value===initial.date&&$('time').value===initial.time){
   $('date').value=localDay(Date.now());$('time').value=localTime(Date.now())
 }
 $('text').value=body;reset();say('Texto importado. Revisá los datos y tocá Guardar.')
}
$('paste').onclick=async()=>{
 state('load')
 try{acceptText(await navigator.clipboard.readText())}
 catch(e){say(e.name==='Error'?e.message:'Mantené pulsado el campo de texto y elegí Pegar, o importá un TXT.')}
 finally{state('')}
}
for(const k of fields)$(k).oninput=()=>{reset();say('Datos modificados. Guardá los cambios.')}
let tab='new'
function sync(){
  const free=!mode,recording=mode==='record',edited=$('text').value!==(s?.text||''),dirty=edited||fields.some(k=>$(k).value!==initial[k])
  const valid=free&&!!s&&!s.pending&&(s.done===s.n||s.manual)&&!dirty&&!!s.text.trim()
  for(const id of ['new','list','settings']){
    $(id+'Tab').disabled=!free||dirty
    $(id+'Tab').setAttribute('aria-pressed',String(tab===id))
  }
  $('editor').hidden=tab!=='new'
  $('settings').hidden=tab!=='settings'
  $('list').hidden=tab!=='list'
  $('controls').hidden=!recording&&mode!=='closing'
  $('capture').hidden=!!s&&!stream
  $('resume').hidden=!s?.pending
  $('retry').disabled=!free||dirty
  $('clips').hidden=!s?.n||!!stream
  $('validation').hidden=!s?.text||!!stream||!!s.pending
  $('remove').hidden=!s?.n
  $('sound').hidden=!!s&&!s.n&&!s.pending&&!stream
  for(const k of fields)$(k).disabled=!free
  $('paste').disabled=!free
  for(const id of ['start','file'])$(id).disabled=!free||!!s||edited
  $('txt').disabled=!free
  $('pause').disabled=!recording
  $('pause').textContent=rec?.state==='paused'?'Reanudar':'Pausar'
  $('stop').disabled=!recording
  $('part').disabled=$('backup').disabled=!free||!s?.n
  $('transcribe').disabled=!free||!s?.n||dirty||s.done===s.n||!!s.manual||!!s.pending
  $('transcribe').textContent=s?.done&&s.done<s.n?'Continuar':'Transcribir'
  $('progress').hidden=$('cancel').hidden=!['asr','import'].includes(mode)
  $('text').readOnly=!free
  $('undo').hidden=!dirty||!free
  $('persist').disabled=!free||!dirty||!$('text').value.trim()
  $('save').disabled=!free||!$('text').value.trim()||dirty
  $('check').disabled=!valid
  $('verified').disabled=!valid||verified!==s?.text
  $('remove').disabled=$('verified').disabled||!$('verified').checked
}
function state(v){mode=v;sync()}
function reset(){verified=null;$('verified').checked=false;sync()}
function clock(){
  const ms=elapsed+(since?Date.now()-since:0)
  $('clock').textContent=new Date(ms).toISOString().slice(11,19)
  if(ms>=7200000&&mode==='record')stop()
  return ms
}
async function player(){
  const p=$('player')
  p.pause();p.removeAttribute('src');p.load();p.hidden=true
  if(url)URL.revokeObjectURL(url)
  url=null
  if(s?.n){
    const b=await get(Number($('part').value))
    if(!b)throw Error('Falta el segmento')
    p.src=url=URL.createObjectURL(b);p.hidden=false
  }
}
async function show(id){
  state('load')
  tab='new'
  s=id?await tx(false,m=>m.get(id)):null
  remember(s?.original||s?.text||'');populate(s);$('fields').open=false
  $('text').value=s?.text||''
  $('part').replaceChildren(...Array.from({length:s?.n||0},(_,i)=>new Option(String(i+1),i)))
  elapsed=s?.ms||0;clock();reset()
  try{await player()
    say(!s?'Solo pruebas ficticias · almacenamiento local':s.pending?'Importación incompleta. Elegí el archivo original para continuar.':s.open?'Posible interrupción. Revisá el final.':s.n&&!s.manual?'Whisper · '+s.done+' de '+s.n+' partes procesadas':'Guardada en este dispositivo.')
  }finally{state('')}
}
async function create(extra={}){
  const row={id:Date.now(),...values(),name:$('name').value.trim()||'Reunión',n:0,open:true,done:0,text:'',ms:0,rev:0,...extra}
  await tx(true,m=>m.add(row))
  s=row
}
function consent(){
  if(!$('consent').checked)$('consent').checked=confirm('¿Tenés permiso para grabar o procesar este audio ficticio?')
  return $('consent').checked
}
$('newTab').onclick=()=>show().catch(fail)
$('settingsTab').onclick=()=>{tab='settings';say('Ajustes de este dispositivo');sync()}
$('listTab').onclick=async()=>{
 state('load')
 try{
  const rows=await tx(false,m=>m.getAll())
  tab='list'
  say(rows.length?rows.length+' reuniones locales':'Todavía no hay reuniones.')
  const normalize=x=>x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  rows.sort((x,y)=>(saved(y).date+saved(y).time).localeCompare(saved(x).date+saved(x).time)||y.id-x.id)
  $('query').value=''
  $('query').oninput=()=>{
   const terms=normalize($('query').value).trim().split(/\s+/)
   $('rows').replaceChildren()
   for(const row of rows){
   const m=saved(row)
   const hay=normalize([...Object.values(m),m.date.split('-').reverse().join('/'),row.text].join(' '))
   if(!terms.every(t=>hay.includes(t)))continue
   const btn=document.createElement('button'),info=document.createElement('small')
   btn.textContent=row.name
   info.textContent=[m.date,m.time,m.company,m.kind,m.people].filter(Boolean).join(' · ')+' · '+(row.pending?'Importación incompleta':row.open?'Revisar interrupción':row.n?row.n+' partes':'Texto')
   btn.append(info)
   btn.onclick=()=>{if(!mode)show(row.id).catch(fail)}
   $('rows').append(btn)
   }
   say($('rows').childElementCount+' de '+rows.length+' reuniones')
  }
  $('query').oninput()
 }catch(e){fail(e)}finally{state('')}
}
$('part').onchange=async()=>{state('load');try{await player()}catch(e){fail(e)}finally{state('')}}
function release(){
  clearTimeout(timer);clearInterval(tick)
  stream?.getTracks().forEach(t=>t.stop());stream=null
  wake?.release().catch(()=>{});wake=null;rec=null;since=0
}
function stop(problem=false){
  interrupt ||= problem
  if(mode!=='record')return
  state('closing')
  if(rec.state!=='inactive')rec.stop()
}
function segment(){
  const chunks=[]
  const r=rec=new MediaRecorder(stream,{audioBitsPerSecond:64000})
  r.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)}
  r.onerror=()=>stop(true)
  r.onstop=async()=>{
    clearTimeout(timer)
    const rotate=mode==='record'&&r.rotate&&!interrupt
    if(mode==='record'&&!r.rotate)interrupt=true
    state('closing')
    if(since)elapsed+=Date.now()-since
    since=0
    try{
      const b=new Blob(chunks,{type:r.mimeType||chunks[0]?.type})
      if(!b.size)throw Error('Segmento vacío')
      await commit({n:s.n+1,ms:elapsed,open:rotate||interrupt},b)
      if(rotate&&!interrupt&&elapsed<7200000){segment();return}
      release();await show(s.id)
      if(interrupt)say('Interrupción detectada. Comprobá el audio recuperado.')
    }catch(e){release();await show(s?.id).catch(()=>state(''));fail(e)}
  }
  r.start();since=Date.now()
  state('record');say('Grabando · '+s.n+' segmentos guardados');if(!s.n)$('controls').scrollIntoView({block:'center'})
  schedule()
}
let remaining,deadline
function schedule(ms=20000){
  deadline=Date.now()+ms
  timer=setTimeout(()=>{if(mode==='record'&&rec.state==='recording'){rec.rotate=true;rec.stop();$('pause').disabled=true}},ms)
}
$('start').onclick=async()=>{
  if(!consent())return
  state('opening');interrupt=false
  try{
    if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw Error('Se requiere HTTPS y MediaRecorder')
    stream=await navigator.mediaDevices.getUserMedia({audio:true})
    const track=stream.getAudioTracks()[0]
    track.onended=track.onmute=()=>stop(true)
    await create();elapsed=0
    if(interrupt||document.hidden)throw Error('Micrófono interrumpido')
    segment();tick=setInterval(clock,300)
    const active=stream
    navigator.wakeLock?.request('screen').then(w=>active===stream?wake=w:w.release()).catch(()=>{})
  }catch(e){release();s=null;state('');fail(e)}
}
$('pause').onclick=()=>{
  if(rec.state==='recording'){
    rec.pause();clearTimeout(timer);remaining=Math.max(1,deadline-Date.now())
    elapsed+=Date.now()-since;since=0;say('En pausa')
  }else if(rec.state==='paused'){
    rec.resume();since=Date.now();schedule(remaining);say('Grabando')
  }
  sync()
}
$('stop').onclick=()=>stop()
document.addEventListener('visibilitychange',()=>{if(document.hidden&&stream)stop(true)})
window.addEventListener('pagehide',()=>{if(stream)stop(true)})
async function metadata(file){
  if(!file.size||file.size>20*1024**2)throw Error('Archivo vacío o mayor a 20 MiB')
  const a=new Audio(),u=URL.createObjectURL(file)
  let timeout
  try{
    await new Promise((ok,bad)=>{
      timeout=setTimeout(()=>bad(Error('Sin metadatos')),15000)
      a.preload='metadata';a.onloadedmetadata=ok;a.onerror=()=>bad(Error('Formato incompatible'));a.src=u
    })
    if(!(a.duration>0&&a.duration<=300))throw Error('Duración desconocida o superior a 5 minutos')
    return Math.round(a.duration*1000)
  }finally{clearTimeout(timeout);a.removeAttribute('src');a.load();URL.revokeObjectURL(u)}
}
async function importAudio(e){
 const f=e.target.files[0];e.target.value=''
 if(!f||!consent())return
 state('import');halted=false;$('progress').value=0
 try{
  const key=f.name+'|'+f.size
  if(s&&s.pending!==key)throw Error('Seleccioná el mismo archivo, con su nombre original.')
  say('Preparando el audio…')
  if(/\.(webm|ogg)$/i.test(f.name)){
    const ms=await metadata(f)
    if(!s)await create({pending:key})
    await commit({n:1,ms,open:false,pending:null,extensions:[f.name.split('.').pop().toLowerCase()]},f)
  }else{
    const {split}=await import('./split.js')
    let i=0
    for await(const part of split(f,()=>halted)){
      if(!s)await create({pending:key,hashes:[],extensions:[]})
      if(i<s.n){
        if(s.hashes[i]!==part.hash)throw Error('El contenido del archivo cambió.')
      }else{
        await commit({n:i+1,ms:s.ms+part.ms,hashes:[...s.hashes,part.hash],extensions:[...s.extensions,part.ext]},part.blob)
      }
      i++
      $('progress').value=s.ms/(1000*part.total)
      say('Importando · '+i+' partes comprobadas')
      if(i%4===0)await new Promise(ok=>setTimeout(ok,0))
    }
    if(!s||i!==s.n||halted)throw Error('Importación incompleta.')
    await commit({open:false,pending:null,hashes:null})
  }
  await show(s.id)
 }catch(e){
   if(s)await show(s.id).catch(()=>{})
   fail(e)
 }finally{state('')}
}
$('file').onchange=$('retry').onchange=importAudio
function download(b,ext){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(b)
  a.download=s.name.replace(/[^\p{L}\p{N}_-]/gu,'_')+ext
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
$('backup').onclick=async()=>{
  state('load')
  try{
    const i=Number($('part').value),b=await get(i)
    const ext=/^(wav|mp3|m4a|mp4|webm|ogg|aac)$/.test(s.extensions?.[i])?s.extensions[i]:b.type.includes('webm')?'webm':b.type.includes('ogg')?'ogg':'m4a'
    download(b,'-'+(i+1)+'.'+ext)
  }catch(e){fail(e)}finally{state('')}
}
function infer(audio){
  return new Promise((ok,bad)=>{
    cancel=()=>bad(Error('Transcripción interrumpida'))
    worker.onmessage=({data})=>data.error?bad(Error(data.error)):ok(data.text)
    worker.onerror=e=>bad(Error(e.message||'No se pudo cargar Whisper'))
    worker.postMessage(audio,[audio.buffer])
  })
}
let halted
$('cancel').onclick=()=>{halted=true;cancel?.()}
$('transcribe').onclick=async()=>{
  if(!consent())return
  state('asr');reset();halted=false;$('player').pause()
  let ctx
  try{
    ctx=new OfflineAudioContext(1,1,16000)
    worker=new Worker('./worker.js',{type:'module'})
    while(s.done<s.n){
      const i=s.done
      $('progress').value=i/s.n
      say('Whisper local · segmento '+(i+1)+' de '+s.n)
      const b=await get(i)
      const decoded=await ctx.decodeAudioData(await b.arrayBuffer())
      if(decoded.sampleRate!==16000||decoded.duration>301||!decoded.length)throw Error('Audio no compatible')
      const lines=[]
      for(let start=0;start<decoded.length;start+=400000){
        if(halted)throw Error('Cancelada')
        const mono=new Float32Array(Math.min(400000,decoded.length-start))
        for(let c=0;c<decoded.numberOfChannels;c++){
          const ch=decoded.getChannelData(c)
          for(let j=0;j<mono.length;j++)mono[j]+=ch[j+start]/decoded.numberOfChannels
        }
        // Evitar inferencias sobre silencio digital.
        if(!mono.some(v=>Math.abs(v)>0.0001))continue
        const text=await infer(mono)
        if(text)lines.push(text)
      }
      const suspicious=lines.some(line=>/(.{10,80})\1\1/iu.test(line))
      await commit({warning:!!s.warning||suspicious,done:i+1,text:[s.text,...lines].filter(Boolean).join('\n')})
      $('text').value=s.text
    }
    say(s.warning?'Posible repetición inventada por Whisper. Compará con el audio antes de guardar.':s.text?'Procesamiento terminado. Revisá cada segmento antes de exportar.':'Sin texto detectado. Conservá el audio o pegá la transcripción de Apple.')
  }catch(e){fail(e)}finally{worker?.terminate();worker=cancel=null;state('')}
}
$('undo').onclick=()=>{
 if(confirm('¿Descartar los cambios de texto sin guardar?')){
   remember(s?.original||s?.text||'');populate(s);$('text').value=s?.text||'';reset();say('Se descartó la edición.')
 }
}
$('text').oninput=e=>{
 if(!original&&!s?.text&&e.inputType==='insertFromPaste')remember($('text').value)
 reset();say('Cambios sin guardar. Tocá Guardar antes de salir.')}
$('txt').onchange=async e=>{
 const f=e.target.files[0];e.target.value=''
 if(!f)return
 state('load')
 try{
  if(f.size>4*1024**2||!f.name.toLowerCase().endsWith('.txt'))throw Error('Elegí un TXT UTF-8 de hasta 4 MiB.')
  const text=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer())
  acceptText(text)
 }catch(e){fail(e)}finally{state('')}
}
$('persist').onclick=async()=>{
 const text=$('text').value
 const data={...values(),original:s?.original||s?.text||original||text,name:$('name').value.trim()||"Reunión"}
 if(!data.date||!data.time){$("fields").open=true;return say("Ingresá fecha y hora válidas.")}
 if(s?.n&&s.done<s.n&&!s.manual&&!confirm('¿Usar este texto en lugar de continuar con Whisper? El audio se conserva.'))return
 state('save')
 try{
   if(!s)await create({...data,text,manual:true,open:false})
   else await commit({...data,text,manual:true})
   const stored=await tx(false,m=>m.get(s.id))
   if(!stored||stored.rev!==s.rev||stored.text!==text||stored.original!==data.original||fields.some(k=>stored[k]!==data[k]))throw Error('No se pudo verificar el guardado. Conservá el original.')
   remember(s.original);populate(s)
   say('Guardado local verificado. Exportá y comprobá el TXT antes de borrar el original.')
 }catch(e){fail(e)}finally{state('')}
}
$('save').onclick=()=>download(new Blob([exportText(s)],{type:'text/plain;charset=utf-8'}),'.txt')
$('check').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';state('verify');reset()
  try{
    if(!f||f.size!==new Blob([exportText(s)]).size||await f.text()!==exportText(s))throw Error('El TXT no coincide')
    const row=await tx(false,m=>m.get(s.id))
    if(row.rev!==s.rev||exportText(row)!==exportText(s))throw Error('La copia local cambió')
    verified=s.text;say('TXT y copia local coinciden. Confirmá tu revisión.')
  }catch(e){fail(e)}finally{state('')}
}
$('verified').onchange=sync
$('remove').onclick=async()=>{
  sync()
  if(!s?.n||$('remove').disabled||!confirm('¿Eliminar todos los segmentos de esta sesión y conservar el texto?'))return
  state('erase')
  try{await commit({n:0,open:false,extensions:[],hashes:null},null,true);await show(s.id)}catch(e){fail(e);state('')}
}
async function init(){
  const r=indexedDB.open('meeting-v2',1)
  r.onupgradeneeded=()=>{
    r.result.createObjectStore('sessions',{keyPath:'id'})
    r.result.createObjectStore('audio')
  }
  db=await new Promise((ok,bad)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>bad(r.error)})
  const keys=await tx(false,m=>m.getAllKeys())
  await show()
  if(keys.length)say("Tus reuniones están en Guardadas.")
}
sync()
init().catch(fail)
async function checkCache(){
 try{
  const reg=await navigator.serviceWorker.getRegistration()
  if(!reg?.active)throw Error()
  const box=await caches.open('meeting-shell-v3.1-release')
  const urls=await box.keys()
  $('offline').textContent=urls.length===19?'19 recursos locales disponibles. Comprobá el modo avión.':'Caché parcial. Abrí con conexión y volvé a comprobar.'
 }catch{$('offline').textContent='Caché sin confirmar. Mantené la conexión.'}
}
$('audit').onclick=checkCache
$('offline').textContent='Preparando caché local…'
if(navigator.serviceWorker)navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(checkCache).catch(checkCache)
else checkCache()
