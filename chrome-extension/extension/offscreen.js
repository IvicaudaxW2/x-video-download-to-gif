const Core=XGifCore;
const t=lpText;
const queue=[], cancelled=new Set(), blobs=new Map();
let running=false,active=null;
const notify=message=>chrome.runtime.sendMessage(message).catch(()=>null);
function abortError() { return new DOMException(t('canceled'),'AbortError'); }
function check(id) { if (cancelled.has(id)) throw abortError(); }
function progress(job,status,percent,detail) {
  if(job.preview) return job.preview(detail);
  return notify({type:'JOB_PROGRESS',id:job.id,status,progress:percent,detail});
}
function adjustable(message) { return Object.assign(new Error(message),{settings:true}); }
function sourceTooLarge(size,job,image) {
  const mib = (size/Core.MiB).toFixed(1);
  return size > 256*Core.MiB ? new Error(t('sourceHardLimit',mib))
    : adjustable(t(image?'sizeImage':'sizeVideo',mib,job.config.sourceMiB));
}
// Retry the read only. Encoding, saving and the job ID remain single-shot.
async function fetchMedia(job,signal) {
  for (let attempt=0; ; attempt++) {
    check(job.id);
    signal.throwIfAborted();
    try { return await readMedia(job,signal); }
    catch (error) {
      signal.throwIfAborted();
      if (!error.transient || attempt>=2) throw error;
      await progress(job,'fetching',0,t('retryFetch'));
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve();},attempt ? 1200 : 400);
        function cancel(){clearTimeout(timer);reject(abortError());}
        if (signal.aborted) cancel();
        else signal.addEventListener('abort',cancel,{once:true});
      });
    }
  }
}
function networkError(error) {
  if (!(error instanceof TypeError)) throw error;
  throw Object.assign(new Error(t('connectionFailed')),{transient:true});
}
// Skip media payloads and check top-level box boundaries. An HTTP success
// or a standalone ftyp box is not a complete movie. Accept either moov
// ordering and fragmented files, without decoding or copying the video.
// Box terminology: W3C, https://www.w3.org/TR/mse-byte-stream-format-isobmff/
async function looksLikeMp4(blob, signal) {
  let movie=false, media=false, pendingFragment=false;
  for (let offset=0; offset<blob.size;) {
    signal.throwIfAborted();
    const remaining=blob.size-offset;
    if (remaining<8) return false;
    const head=new DataView(await blob.slice(offset,offset+16).arrayBuffer());
    const type=String.fromCharCode(...new Uint8Array(head.buffer,4,4));
    let size=head.getUint32(0), header=8;
    if (size===1) {
      if (remaining<16) return false;
      header=16;
      size=Number(head.getBigUint64(8));
    } else if (size===0) size=remaining;
    if (size<header || size>remaining) return false;
    if (type==='moov' && size>=header+8) movie=true;
    if (type==='moof') pendingFragment=true;
    if (type==='mdat' && size>header) {
      media=true;
      pendingFragment=false;
    }
    offset+=size;
  }
  return movie && media && !pendingFragment;
}
async function readMedia(job,signal) {
  const image = job.config.format === 'image';
  const validate = image ? Core.photoURL : Core.mediaURL;
  const url=validate(job.item.url); if (!url) throw new Error(t('invalidMedia'));
  const response=await fetch(url,{credentials:'omit',signal,redirect:'follow'}).catch(networkError);
  if (!response.ok) {
    await response.body?.cancel().catch(()=>{});
    throw Object.assign(new Error(t('fetchError',response.status)),{transient:[408,500,502,503,504].includes(response.status)});
  }
  if (!validate(response.url)) throw new Error(t('invalidMedia'));
  const mime = image ? response.headers.get('content-type') : 'video/mp4';
  if (image && !Core.imageExtension(mime)) throw new Error(t('invalidMedia'));
  const total=Number(response.headers.get('content-length'))||0;
  const limit=job.config.sourceMiB * Core.MiB;
  if (total>limit) {
    await response.body?.cancel().catch(() => {});
    throw sourceTooLarge(total,job,image);
  }
  if (!response.body) throw new Error(t('invalidMedia'));
  const reader=response.body.getReader(),parts=[]; let received=0,last=0;
  try {
    while(true) {
      check(job.id);const {done,value}=await reader.read().catch(networkError);if(done)break;
      received+=value.byteLength;
      if(received>limit) {
        await reader.cancel().catch(() => {});
        throw sourceTooLarge(received,job,image);
      }
      parts.push(value);
      if(Date.now()-last>400) {last=Date.now();await progress(job,'fetching',total?received/total*100:0,t('readingSize',(received/Core.MiB).toFixed(1)));}
    }
  } finally { reader.releaseLock(); }
  if (!received) throw new Error(t('invalidMedia'));
  const blob = new Blob(parts,{type:mime});
  if (!image && !(await looksLikeMp4(blob,signal))) throw new Error(t('invalidVideo'));
  return blob;
}
async function resizeImage(blob,limit) {
  if (!limit || blob.type==='image/gif') return blob;
  const bitmap = await createImageBitmap(blob).catch(() => { throw new Error(t('decode')); });
  try {
    if (Math.max(bitmap.width,bitmap.height) <= limit) return blob;
    const [width,height] = Core.imageSize(bitmap.width,bitmap.height,limit);
    const canvas = new OffscreenCanvas(width,height);
    canvas.getContext('2d').drawImage(bitmap,0,0,width,height);
    return await canvas.convertToBlob({type:blob.type,quality:0.92});
  } finally { bitmap.close(); }
}
function waitEvent(target,success,error,signal,timeout=20000) {
  return new Promise((resolve,reject)=> {
    const timer=setTimeout(()=>finish(adjustable(t('timeout'))),timeout);
    function finish(reason) {clearTimeout(timer);target.removeEventListener(success,ok);target.removeEventListener(error,fail);signal?.removeEventListener('abort',aborted);reason?reject(reason):resolve();}
    function ok(){finish();} function fail(){finish(new Error(t('decode')));}function aborted(){finish(abortError());}
    target.addEventListener(success,ok,{once:true});target.addEventListener(error,fail,{once:true});signal?.addEventListener('abort',aborted,{once:true});
    if(signal?.aborted)aborted();
  });
}
function workerCall(worker,data,transfer,signal) {
  return new Promise((resolve,reject)=> {
    const timer=setTimeout(()=>finish(adjustable(t('timeout'))),30000);
    function finish(error,result){clearTimeout(timer);worker.removeEventListener('message',message);worker.removeEventListener('error',failed);signal.removeEventListener('abort',aborted);error?reject(error):resolve(result);}
    function message(event){event.data.type==='ERROR'?finish(new Error(event.data.error)):finish(null,event.data);}
    function failed(event){finish(new Error(event.message||t('decode')));}function aborted(){finish(abortError());}
    worker.addEventListener('message',message);worker.addEventListener('error',failed,{once:true});signal.addEventListener('abort',aborted,{once:true});
    if(signal.aborted)aborted();else worker.postMessage(data,transfer||[]);
  });
}
async function encode(job,blob,signal) {
  // Decimal KB matches common upload limits. Never truncate the requested time range.
  const target=job.config.targetKB*1000;
  let width=job.config.width||1280, fps=job.config.fps;
  for(let attempt=0;attempt<6;attempt++){
    signal.throwIfAborted();
    if(attempt) await progress(job,'encoding',0,t('optimizing',job.config.targetKB,attempt+1));
    const result=await encodePass(job,blob,signal,{width,fps,target,attempt});
    if(result.blob)return result.blob;
    if(!target)throw adjustable(t('overOutput'));
    const next=Core.smallerGif(result.width,fps,result.estimate,target);
    if(next.width===result.width && next.fps===fps)break;
    width=next.width;
    fps=next.fps;
  }
  throw adjustable(t('targetMissed',job.config.targetKB));
}
async function encodePass(job,blob,signal,options) {
  const video=document.createElement('video');video.muted=true;video.preload='auto';video.playsInline=true;
  const source=URL.createObjectURL(blob),worker=new Worker(chrome.runtime.getURL('encoder-worker.js'),{type:'module'});
  document.body.append(video);
  try {
    const loaded=waitEvent(video,'loadeddata','error',signal);video.src=source;video.load();await loaded;
    const plan=Core.clipPlan(video.duration,job.start,job.end,{...job.config,fps:options.fps});
    const [width,height]=Core.outputSize(video.videoWidth,video.videoHeight,options.width);
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    const context=canvas.getContext('2d',{willReadFrequently:true});
    await workerCall(worker,{type:'INIT'},[],signal);
    const started=Date.now();
    for(let frame=0;frame<plan.frames;frame++) {
      check(job.id);
      if(Date.now()-started>240000)throw adjustable(t('timeout'));
      const time=Math.min(plan.start+frame/options.fps,Math.max(0,video.duration-0.001));
      if(Math.abs(video.currentTime-time)>0.0001||video.readyState<2) {
        const seeked=waitEvent(video,'seeked','error',signal);video.currentTime=time;await seeked;
      }
      context.drawImage(video,0,0,width,height);
      const pixels=context.getImageData(0,0,width,height).data;
      const frameDelay=Core.gifFrameDelay(plan,frame,options.fps);
      const ack=await workerCall(worker,{type:'FRAME',width,height,delay:frameDelay,pixels:pixels.buffer},[pixels.buffer],signal);
      if(ack.bytes>100*Core.MiB && !options.target)throw adjustable(t('overOutput'));
      if(options.target && ack.bytes>options.target)
        return {width,estimate:ack.bytes*plan.frames/(frame+1)};
      if(frame%3===0||frame===plan.frames-1) await progress(job,'encoding',(frame+1)/plan.frames*100,options.attempt?t('optimizing',job.config.targetKB,options.attempt+1):t('downloadingGif'));
    }
    const result=await workerCall(worker,{type:'FINISH'},[],signal);
    if(options.target && result.bytes.byteLength>options.target)return {width,estimate:result.bytes.byteLength};
    if(result.bytes.byteLength>100*Core.MiB)throw adjustable(t('overOutput'));
    return {blob:new Blob([result.bytes],{type:'image/gif'})};
  } finally {worker.terminate();video.removeAttribute('src');video.load();video.remove();URL.revokeObjectURL(source);}
}
async function runQueue() {
  if(running)return;running=true;
  try {
    while(queue.length) {
      const job=queue.shift();if(cancelled.has(job.id)){cancelled.delete(job.id);continue;}
      const controller=new AbortController();active={id:job.id,controller};
      let deadline=setTimeout(()=>controller.abort(),90000);
      try {
        await lpSetLocale(job.locale);
        let folder;
        if (job.config.saveMode==='folder') {
          try { folder=await LoopFolder.get(job.config.folderKey); }
          catch { throw adjustable(LoopFolder.unavailable()); }
          if (!(await LoopFolder.permitted(folder))) throw adjustable(t('folderAccess'));
        }
        await progress(job,'fetching',0,t('readingMedia'));
        const original=job.shared?.blob || await fetchMedia(job,controller.signal);
        if(job.shared) job.shared.blob=original;
        clearTimeout(deadline);
        deadline=setTimeout(()=>controller.abort(),300000);
        check(job.id);
        let output=original;
        if (job.config.format==='gif') output=await encode(job,original,controller.signal);
        if (job.config.format==='image') output=await resizeImage(original,job.config.imageEdge);
        check(job.id);
        if (folder) {
          await progress(job,'saving',100,t('saving'));
          const base = job.filename.split('/').at(-1);
          const filename = job.config.format==='image' ? Core.withExtension(base,output.type) : base;
          const name = await LoopFolder.write(folder,filename,output,controller.signal).catch(error => {
            if (controller.signal.aborted) throw error;
            throw adjustable(t('folderFailure'));
          });
          await notify({type:'JOB_FILE_SAVED',id:job.id,filename:name,bytes:output.size});
          continue;
        }
        check(job.id);const url=URL.createObjectURL(output);blobs.set(job.id,url);
        const ack=await chrome.runtime.sendMessage({type:'JOB_READY',id:job.id,url,bytes:output.size,mime:output.type});
        if(!ack?.ok)throw new Error(ack?.error||t('interrupted'));
      } catch(error) {
        const url=blobs.get(job.id);if(url){URL.revokeObjectURL(url);blobs.delete(job.id);}
        await notify({type:'JOB_ERROR',id:job.id,error:cancelled.has(job.id)?t('canceled'):error.name==='AbortError'?t('timeout'):error.message,settings:!!error.settings,cancelled:cancelled.has(job.id)});
      } finally {clearTimeout(deadline);cancelled.delete(job.id);active=null;}
    }
  } finally {running=false;}
}
// Keep the verified source in the offscreen document. The editor gets a
// temporary URL only; an accepted export retains its Blob even after close.
const previews=new Map();
chrome.runtime.onConnect.addListener(port=>{
  if(port.name!=='trim' || !port.sender?.url?.startsWith(chrome.runtime.getURL('trim.html?'))) return;
  const id=crypto.randomUUID(), controller=new AbortController();
  let closed=false;
  const send=data=>{if(!closed)port.postMessage(data);};
  port.onDisconnect.addListener(()=>{
    closed=true;controller.abort();
    const source=previews.get(id);
    if(!source)return;
    URL.revokeObjectURL(source.url);
    // The editor may disappear while the service worker is registering a
    // save. Only hold an explicitly submitted Blob through this handoff.
    if(source.submitted)source.expiry=setTimeout(()=>previews.delete(id),15000);
    else previews.delete(id);
  });
  port.onMessage.addListener(message=>{
    const source=previews.get(id);
    if(source && message.submitting!==undefined)source.submitted=message.submitting;
  });
  port.onMessage.addListener(async function prepare({item,config,locale}){
    port.onMessage.removeListener(prepare);
    const timer=setTimeout(()=>controller.abort(),90000);
    try {
      await lpSetLocale(locale);
      const job={id,item,config:{...Core.settings(config),format:'gif'},preview:detail=>send({detail})};
      const blob=await fetchMedia(job,controller.signal);
      controller.signal.throwIfAborted();
      const url=URL.createObjectURL(blob);
      previews.set(id,{blob,url,source:item.url});
      send({id,url});
    }catch(error){
      send({error:controller.signal.aborted?t('timeout'):error.message});
    }finally{clearTimeout(timer);}
  });
});
chrome.runtime.onMessage.addListener((message,sender,respond)=> {
  if(message?.target!=='offscreen'||sender.id!==chrome.runtime.id)return false;
  if(message.type==='ENQUEUE'){
    const job=message.job;
    const preview=previews.get(job.previewId);
    if(job.previewId && (!preview || preview.source!==job.item.url)){
      respond({ok:false,error:t('chooseMissing')});return false;
    }
    if(preview && preview.blob.size>job.config.sourceMiB*Core.MiB){
      respond({ok:false,error:sourceTooLarge(preview.blob.size,job,false).message});return false;
    }
    const shared=preview?{blob:preview.blob}:{};
    if(preview){
      preview.submitted=false;
      if(preview.expiry){clearTimeout(preview.expiry);previews.delete(job.previewId);}
    }
    if(message.companion){
      // These objects live only in this queue. The MP4 uses the same source Blob.
      queue.push({...job,shared},{...message.companion,shared,item:job.item,locale:job.locale,
        config:{...job.config,format:'mp4',keepMp4:false}});
    }else queue.push({...job,shared});
    respond({ok:true});runQueue();return false;
  }
  if(message.type==='CANCEL'){
    if(active?.id===message.id || queue.some(j=>j.id===message.id))cancelled.add(message.id);
    if(active?.id===message.id)active.controller.abort();
  }
  // Revoke immediately even if Chrome's Save As dialog has not returned an ID.
  if(message.type==='RELEASE'||message.type==='CANCEL'){
    const url=blobs.get(message.id);
    if(url)URL.revokeObjectURL(url);
    blobs.delete(message.id);
  }
  respond({ok:true});return false;
});
