// Solo lectura de paquetes. No se necesita AudioDecoder ni recodificación.
import {Input,BlobSource,MP4,QTFF,WAVE,MP3,EncodedPacketSink,EncodedAudioPacketSource,
 Output,BufferTarget,Mp4OutputFormat,WavOutputFormat,Mp3OutputFormat} from './media.mjs'

export async function* split(file,abort){
 const input=new Input({source:new BlobSource(file,{maxCacheSize:4*1024*1024}),formats:[MP4,QTFF,WAVE,MP3]})
 try{
  const track=await input.getPrimaryAudioTrack()
  if(!track)throw Error('No se encontró una pista de audio.')
  const codec=await track.getCodec(), config=await track.getDecoderConfig()
  const wav=codec?.startsWith('pcm-'), mp3=codec==='mp3'
  if(!config||(!wav&&!mp3&&codec!=='aac')||config.numberOfChannels>2||config.sampleRate>96000)
    throw Error('Usá M4A AAC, WAV PCM o MP3 mono o estéreo, o pegá el texto de Apple.')
  const total=await track.computeDuration()
  if(!(total>0&&total<=7201))throw Error('Duración inválida o mayor a 120 minutos.')
  const ext=wav?'wav':mp3?'mp3':'m4a'
  let output,source,origin,end,size,first,count=0
  async function finish(){
    await output.finalize()
    const blob=new Blob([output.target.buffer],{type:wav?'audio/wav':mp3?'audio/mpeg':'audio/mp4'})
    const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
    return {blob,ext,hash:Array.from(new Uint8Array(hash)).join('.'),ms:Math.round((end-origin)*1000),total}
  }
  for await(const packet of new EncodedPacketSink(track).packets()){
    if(abort())throw Error('Importación interrumpida. Seleccioná el mismo archivo para continuar.')
    if(output&&packet.timestamp-origin>=24){
      yield await finish()
      output=null
    }
    if(!output){
      if(++count>302)throw Error('Demasiadas partes.')
      origin=packet.timestamp;size=0;first=true
      output=new Output({format:wav?new WavOutputFormat():mp3?new Mp3OutputFormat():new Mp4OutputFormat(),target:new BufferTarget()})
      source=new EncodedAudioPacketSource(codec)
      output.addAudioTrack(source)
      if(!wav&&!mp3)output.setMetadataTags({creationTime:new Date(0)})
      await output.start()
    }
    size+=packet.data.length
    if(size>24*1024**2)throw Error('Segmento demasiado grande.')
    end=packet.timestamp+packet.duration
    await source.add(packet.clone({timestamp:packet.timestamp-origin}),first?{decoderConfig:config}:undefined)
    first=false
  }
  if(!output)throw Error('El archivo está vacío.')
  yield await finish()
 }finally{input.dispose()}
}
