'use strict';
const Core=XGifCore, t=lpText, $=id=>document.getElementById(id);
const video=document.querySelector('video'),track=$('track');
const parts=['start','end'];
let duration,range,initial,config,previewId,port,drag,frame,jobId,loadingTimer;
let ready=false,playing=false,submitting=false,broken=false;
let invalidFields=null,companionId=null;
const finishedJobs=new Map(history.state?.finishedJobs||[]);
const samples=[];
function remember(){
  history.replaceState({range,jobId,companionId,invalidFields,finishedJobs:[...finishedJobs]},'');
}
const seconds=n=>t('duration',Number(n.toFixed(2)));
function clock(value){
  const n=Math.round(value*100);
  return Math.floor(n/6000)+':'+((n%6000)/100).toFixed(2).padStart(5,'0');
}
function status(text,error=false){
  $('status').textContent=text;
  $('status').classList.toggle('error',error);
}
async function request(payload){
  const result=await chrome.runtime.sendMessage(payload);
  if(!result?.ok)throw new Error(result?.error||t('connection'));
  return result;
}
function fail(text){
  if(broken || submitting)return;
  broken=true;
  clearTimeout(loadingTimer);
  pause();
  $('loading').textContent=text;
  $('loading').hidden=false;
  $('controls').inert=true;
  $('export').disabled=true;
  $('export').hidden=true;
  $('retry').hidden=false;
  status('');
  port?.disconnect();
}
function updateSummary(){
  const [a,b]=range;
  const [w,h]=Core.outputSize(video.videoWidth,video.videoHeight,config.width);
  const average=samples.filter(s=>s.time>=a&&s.time<b);
  const list=average.length?average:samples;
  let size='';
  if(list.length){
    const bytes=list.reduce((sum,s)=>sum+s.bytes,0)/list.length*Math.ceil((b-a)*config.fps-1e-8);
    size=' · ≈ '+(bytes<1e6?Math.ceil(bytes/1000)+' KB':(bytes/1e6).toFixed(1)+' MB');
  }
  if(config.targetKB)size=' · ≤ '+(config.targetKB<1000?config.targetKB+' KB':(config.targetKB/1000)+' MB');
  $('summary').textContent=w+'×'+h+' · '+config.fps+' fps'+size;
}
function drawTime(){
  const now=Math.max(range[0],Math.min(video.currentTime,range[1]));
  $('current').textContent=clock(now);
  $('needle').style.left=now/duration*100+'%';
}
function render(fill=true){
  invalidFields=null;
  const [a,b]=range;
  const min=Math.min(.1,duration);
  track.style.setProperty('--from',a/duration*100+'%');
  track.style.setProperty('--to',b/duration*100+'%');
  parts.forEach((part,i)=>{
    const handle=$(part+'-handle');
    handle.setAttribute('aria-valuemin',i?(a+min).toFixed(2):'0');
    handle.setAttribute('aria-valuemax',i?duration:(b-min).toFixed(2));
    handle.setAttribute('aria-valuenow',range[i]);
    handle.setAttribute('aria-valuetext',seconds(range[i]));
    $(part).max=duration;
    if(fill)$(part).value=range[i].toFixed(2);
    $(part).removeAttribute('aria-invalid');
  });
  $('selected').textContent=t('selectedTime',seconds(b-a));
  $('export').disabled=submitting;
  if(!drag)remember();
  if(!submitting)status(duration>30?t('selectClip'):t('loopClip'));
  drawTime();
  updateSummary();
}

// Preview only the selected interval. HTMLVideoElement.loop would replay the
// entire movie; timeupdate alone is too infrequent for short reaction clips.
function tick(){
  if(!playing)return;
  if(!video.seeking && (video.currentTime>=range[1] || video.ended)){
    video.currentTime=range[0];
    if(video.paused)startPlayback();
  }
  drawTime();
  frame=requestAnimationFrame(tick);
}
function pause(){
  cancelAnimationFrame(frame);
  playing=false;
  video.pause();
  $('play').classList.remove('playing');
  $('play').setAttribute('aria-label',t('playClip'));
}
function startPlayback(){
  video.play().catch(error=>{if(error.name!=='AbortError')pause();});
}
function play(restart=true){
  if(!ready||broken)return;
  cancelAnimationFrame(frame);
  if(restart||video.currentTime>=range[1]||video.currentTime<range[0])video.currentTime=range[0];
  playing=true;
  $('play').classList.add('playing');
  $('play').setAttribute('aria-label',t('pauseClip'));
  startPlayback();
  frame=requestAnimationFrame(tick);
}
function toggle(){if(playing)pause();else play(false);}
$('play').onclick=video.onclick=toggle;
video.addEventListener('seeked',()=>{if(ready)drawTime();});
function restart(resume,part){
  video.currentTime=!resume && part==='end'?lastFrame():range[0];
  if(resume) play(false);
  drawTime();
}
function lastFrame(){
  const plan=Core.clipPlan(video.duration,range[0],range[1],config);
  return plan.start+(plan.frames-1)/config.fps;
}
$('reset').onclick=()=>{range=initial.slice();render();restart(true);};
$('cancel').onclick=()=>window.close();
$('settings').onclick=()=>chrome.runtime.openOptionsPage();
$('retry').onclick=()=>location.reload();
document.addEventListener('keydown',event=>{
  if(event.key==='Escape')window.close();
  if(event.code==='Space'&&!event.repeat&&!event.target.closest('button,input')&&!$('controls').inert){
    event.preventDefault();toggle();
  }
});

function applyDrag(event){
  const delta=(event.clientX-drag.x)*duration/drag.width;
  const value=drag.range[drag.part==='end'?1:0]+delta;
  range=Core.trimRange(duration,drag.range,drag.part,value);
  render();
  video.currentTime=drag.part==='end'?lastFrame():range[0];
}
track.addEventListener('pointerdown',event=>{
  if(event.button!==0||drag||!ready||submitting)return;
  const box=track.getBoundingClientRect();
  const part=event.target.id==='start-handle'?'start':event.target.id==='end-handle'?'end':'move';
  drag={part,range:range.slice(),x:event.clientX,width:box.width,id:event.pointerId,resume:playing};
  pause();
  track.setPointerCapture(event.pointerId);
  if(part==='move' && event.target!==$('window')){
    const middle=(range[0]+range[1])/2;
    drag.x=box.left+middle/duration*box.width;
    applyDrag(event);
  }
});
track.addEventListener('pointermove',event=>{if(drag?.id===event.pointerId)applyDrag(event);});
track.addEventListener('lostpointercapture',event=>{
  if(event.pointerId!==drag?.id)return;
  const {resume,part}=drag;
  drag=null;
  remember();
  restart(resume,part);
});
parts.forEach((part,i)=>{
  $(part+'-handle').addEventListener('keydown',event=>{
    const step=event.shiftKey?1:.01;
    const change={ArrowLeft:-step,ArrowDown:-step,ArrowRight:step,ArrowUp:step,Home:-duration,End:duration};
    if(!Object.hasOwn(change,event.key))return;
    event.preventDefault();
    range=Core.trimRange(duration,range,part,range[i]+change[event.key]);
    render();restart(playing,part);
  });
  $(part).addEventListener('input',()=>applyFields(part));
});
function applyFields(part){
  const [a,b]=parts.map(key=>$(key).valueAsNumber);
  const bad=parts.find(key=>!$(key).validity.valid);
  if(bad||b-a<Math.min(.1,duration)-1e-6||b-a>30.0001){
    invalidFields=parts.map(key=>$(key).value);
    $(bad||part||'end').setAttribute('aria-invalid','true');
    $('export').disabled=true;
    status(b-a>30?t('selectClip'):t('clipInvalid'),true);
    remember();
    return false;
  }
  range=[a,b];render(false);restart(playing,part);
  return true;
}

// Sample the same local Blob with a separate decoder. The strip and size
// estimate never seek the visible player or block an export.
async function filmstrip(url){
  const film=document.createElement('video');
  film.muted=true;
  const ctx=$('frames').getContext('2d');
  const tmp=document.createElement('canvas');
  [tmp.width,tmp.height]=Core.outputSize(video.videoWidth,video.videoHeight,config.width);
  const pixels=tmp.getContext('2d',{willReadFrequently:true});
  const encoder=new Worker('encoder-worker.js',{type:'module'});
  const send=(data,transfer=[])=>new Promise((resolve,reject)=>{
    encoder.onerror=reject;
    encoder.onmessage=e=>e.data.type==='ERROR'?reject(Error(e.data.error)):resolve(e.data);
    encoder.postMessage(data,transfer);
  });
  function once(event){
    return new Promise((resolve,reject)=>{
      film['on'+event]=resolve;film.onerror=reject;
    });
  }
  try{
    const loaded=once('loadeddata');film.src=url;await loaded;
    const scale=Math.max(100/film.videoWidth,88/film.videoHeight);
    const w=100/scale,h=88/scale;
    for(let i=0;i<10 && !broken;i++){
      const time=duration*(i+.5)/10;
      const seeked=once('seeked');film.currentTime=time;await seeked;
      ctx.drawImage(film,(film.videoWidth-w)/2,(film.videoHeight-h)/2,w,h,i*100,0,100,88);
      if(submitting||i%2)continue;
      pixels.drawImage(film,0,0,tmp.width,tmp.height);
      const buffer=pixels.getImageData(0,0,tmp.width,tmp.height).data.buffer;
      await send({type:'INIT'});
      const {bytes}=await send({type:'FRAME',width:tmp.width,height:tmp.height,pixels:buffer,delay:100},[buffer]);
      samples.push({time,bytes});
      updateSummary();
    }
  }finally{encoder.terminate();film.removeAttribute('src');film.load();}
}
function showJobs(jobs){
  if(!jobId)return;
  const ids=companionId?[jobId,companionId]:[jobId];
  const terminal=j=>!j.cancelPending && ['done','error','cancelled'].includes(j.status);
  const results=ids.map(id=>{
    const job=jobs.find(j=>j.id===id) || finishedJobs.get(id) || {status:'error',detail:t('interrupted')};
    // The other file may still be saving when the panel clears finished jobs.
    if(terminal(job))finishedJobs.set(id,{status:job.status,detail:job.detail,bytes:job.bytes});
    return job;
  });
  const failed=results.some(j=>j.status==='error'||j.status==='cancelled');
  const detail=results.map((j,i)=>{
    const prefix=companionId?(i?'MP4 · ':'GIF · '):'';
    return prefix+j.detail+(j.status==='encoding'?' · '+Math.floor(j.progress)+'%':'');
  });
  status(detail.join(' / '),failed);
  if(!results.every(terminal)){
    if(finishedJobs.size)remember();
  }else{
    $('cancel').textContent=t('closeClip');
    submitting=false;jobId=null;companionId=null;
    finishedJobs.clear();
    remember();
    $('controls').inert=false;
    $('export').disabled=false;
    if(results[0].status==='done')$('summary').textContent=Math.ceil(results[0].bytes/1000)+' KB';
  }
}
chrome.storage.onChanged.addListener((changes,area)=>{
  if(jobId && area==='session' && changes.jobs)showJobs(changes.jobs.newValue||[]);
  if(config && area==='local' && changes.settings){
    const next=Core.settings(changes.settings.newValue);
    if(next.width!==config.width)samples.length=0;
    config=next;
    if(ready)updateSummary();
  }
});
$('export').onclick=async()=>{
  if(!ready||broken||submitting||drag||$('export').disabled)return;
  submitting=true;pause();
  $('export').disabled=true;$('controls').inert=true;
  $('cancel').disabled=true;
  status(t('saving'));
  try{
    port.postMessage({submitting:true});
    const {job}=await request({type:'SAVE_TRIM',previewId,start:range[0],end:range[1]});
    jobId=job.id;companionId=job.companionId;
    remember();
    $('cancel').textContent=t('closeClip');
    const {jobs=[]}=await chrome.storage.session.get('jobs');
    if(jobId===job.id)showJobs(jobs);
  }catch(error){
    submitting=false;$('controls').inert=false;$('export').disabled=false;
    try{port.postMessage({submitting:false});}catch{fail(t('connection'));}
    status(error.message,true);
  }finally{$('cancel').disabled=false;}
};
async function init(){
  const result=await request({type:'GET_TRIM'});
  config=result.config;
  const item=result.item;
  $('title').textContent=t(item.type==='animated_gif'?'trimGif':'trimVideo').replace(/…$/,'');
  document.title=$('title').textContent+' · LoopPerch';
  port=chrome.runtime.connect({name:'trim'});
  port.onDisconnect.addListener(()=>{void chrome.runtime.lastError;fail(t('connection'));});
  port.onMessage.addListener(data=>{
    if(data.error)return fail(data.error);
    if(data.detail){$('loading').textContent=data.detail;return;}
    previewId=data.id;
    video.onloadeddata=async()=>{
      if(ready||broken)return;
      clearTimeout(loadingTimer);
      if(!Number.isFinite(video.duration)||video.duration<=0)return fail(t('clipDuration'));
      duration=Math.max(.01,Math.round(video.duration*100)/100);
      initial=[0,duration>30?15:duration];
      range=initial.slice();
      const state=history.state;
      const previous=state?.range || result.range;
      ready=true;
      video.currentTime=range[0];
      $('duration').textContent=clock(duration);
      $('loading').hidden=true;
      $('controls').inert=false;
      render();
      // Restore invalid input as well. Never silently replace a user's clip
      // with the initial selection. Match clipPlan's tolerance for rounded ends.
      if(state?.invalidFields || previous?.length===2){
        if(state?.invalidFields){
          parts.forEach((key,i)=>$(key).value=state.invalidFields[i]);
        }else{
          const [a,b]=[previous[0]??0,previous[1]??duration];
          const field=n=>Number(n.toFixed(2))===n?n.toFixed(2):String(n);
          $('start').value=field(a);
          $('end').value=field(b>duration && b<=video.duration+0.08 ? duration : b);
        }
        applyFields();
      }
      if(state?.jobId){
        jobId=state.jobId;companionId=state.companionId;submitting=true;$('controls').inert=true;$('export').disabled=true;
        $('cancel').textContent=t('closeClip');
        remember();
        const {jobs=[]}=await chrome.storage.session.get('jobs');
        if(jobId===state.jobId)showJobs(jobs);
      }else if(!invalidFields&&!matchMedia('(prefers-reduced-motion: reduce)').matches)play();
      filmstrip(data.url).catch(()=>{}); // Optional, keep manual selection available.
    };
    video.onerror=()=>fail(t('decode'));
    video.src=data.url;
  });
  port.postMessage({item,config,locale:chrome.i18n.getUILanguage()});
}
loadingTimer=setTimeout(()=>fail(t('timeout')),110000);
init().catch(error=>fail(error.message));
