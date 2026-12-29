const Core=XGifCore;
const t=lpText;
const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
let contextFormat=['gif','mp4','auto'].includes(params.get('format')) ? params.get('format') : null;
let contextItem=params.get('item'), savedSettings, lookupRevision=0;
let currentPost=null,config=Core.DEFAULTS,sourceTab=Number(params.get('source'))||null,poll=null;
if(params.has('panel'))document.body.className='panel';
async function request(message) { const result=await chrome.runtime.sendMessage(message);if(!result?.ok)throw new Error(result?.error||t('connection'));return result; }
function notice(text,error=false){$('notice').textContent=text;$('notice').classList.toggle('error',error);}
function element(tag,className,text){const e=document.createElement(tag);if(className)e.className=className;if(text!==undefined)e.textContent=text;return e;}
function seconds(value){return value?t('duration',Number(value.toFixed(2))):t('unknownTime');}
function selectedRows(){
  return [...document.querySelectorAll('.media-row')].filter(row=>row.querySelector('.pick')?.checked);
}
function syncSelection(){
  const total=$('media-list').children.length;
  const count=selectedRows().length;
  $('toggle-all').classList.toggle('hidden',total<2);
  $('toggle-all').textContent=t(count===total?'clearPick':'pickAll');
  $('save-all').disabled=!count;
  $('save-all').textContent=count===total?t('saveAll'):t('savePicked',count);
}
$('toggle-all').addEventListener('click',()=>{
  const boxes=document.querySelectorAll('.media-row .pick');
  const next=selectedRows().length!==boxes.length;
  for(const box of boxes) box.checked=next;
  syncSelection();
});
function renderPost(post,preserve=false){
  const kept=preserve?new Set(selectedRows().map(r=>r.dataset.itemId)):null;
  const ranges=preserve?new Map([...$('media-list').children].map(r=>[r.dataset.itemId,[...r.querySelectorAll('.clip input')].map(i=>i.value)])):null;
  currentPost=post;$('post-heading').classList.remove('hidden');
  const items=contextItem ? post.items.filter(item=>item.id===contextItem) : post.items;
  $('save-all').classList.toggle('hidden',items.length<2);
  $('post-title').textContent=t('mediaCount',items.length);$('media-list').replaceChildren();
  for(const item of items){
    const format=item.type==='photo'?'image':contextFormat==='auto'?Core.naturalFormat(item):config.format;
    const row=element('article','media-row');row.dataset.itemId=item.id;
    const preview=item.poster?element('img','preview'):element('div','preview',format.toUpperCase());
    if(item.poster){
      preview.addEventListener('error',()=>preview.replaceWith(element('div','preview',format.toUpperCase())),{once:true});
      preview.src=item.poster;preview.alt=t('mediaPreview',item.index);preview.referrerPolicy='no-referrer';}
    const content=element('div');content.append(element('p','media-title',`${item.index}. ${t(item.type==='photo'?'image':item.type==='animated_gif'?'animation':'video')}`));
    const details = [item.width&&item.height ? `${item.width}×${item.height}` : '', item.type==='photo' ? '' : seconds(item.duration)].filter(Boolean);
    if(details.length)content.append(element('p','meta',details.join(' · ')));
    if(format==='gif'){
      const clip=element('div','clip');
      const start=element('input');start.type='number';start.min=0;start.step='0.1';start.value='0';start.dataset.field='start';start.setAttribute('aria-label',t('start',item.index));
      const end=element('input');end.type='number';end.min='0.1';end.step='0.1';end.placeholder=t('full');end.dataset.field='end';end.setAttribute('aria-label',t('end',item.index));
      if(item.duration>30)end.value='15';
      clip.append(start,element('span',null,t('to')),end,element('span','meta',t('seconds')));content.append(clip);
    }
    const action=element('div','media-action'),save=element('button','primary',t(format==='image'?'downloadImage':format==='mp4'?'downloadMp4':'downloadGif'));save.type='button';save.dataset.action='save';
    save.addEventListener('click',()=>enqueue(item,row,save));action.append(save);content.append(action);
    if(item.type!=='photo'){
      const trim=element('button','text-button',t(item.type==='animated_gif'?'trimGif':'trimVideo'));
      trim.type='button';
      trim.addEventListener('click',async()=>{
        if(!clipsValid([row]))return;
        trim.disabled=true;
        const fields=[...row.querySelectorAll('.clip input')];
        const range=fields.map(input=>input.value===''?null:input.valueAsNumber);
        try{await request({type:'OPEN_TRIM',postId:post.id,itemId:item.id,url:item.url,mediaType:item.type,range});}
        catch(error){notice(error.message,true);}
        finally{trim.disabled=false;}
      });
      action.append(trim);
    }
    if(items.length>1){
      const check=element('input','pick');
      check.type='checkbox'; check.checked=kept?kept.has(item.id):!params.has('choose');
      check.setAttribute('aria-label',t('pickItem',item.index));
      check.addEventListener('change',syncSelection);
      const tile=element('label','pick-tile');
      tile.append(preview,check);
      row.append(tile);
    }else row.append(preview);
    const values=ranges?.get(item.id);
    if(values?.length) content.querySelectorAll('.clip input').forEach((input,i)=>input.value=values[i]);
    row.append(content);$('media-list').append(row);
  }
  syncSelection();
  if (contextItem) notice(t(items.length?'selectClip':'chooseMissing'));
  else notice(t('selectItem'));
}
// For a number field Chrome exposes both an empty field and unfinished
// input (e.g. "1e") as ''. Only a deliberately empty field means default.
function clipsValid(rows){
  for(const row of rows){
    const invalid=[...row.querySelectorAll('.clip input')].find(input=>input.validity.badInput);
    if(invalid){notice(t('clipInvalid'),true);invalid.focus();return false;}
  }
  return true;
}
async function enqueue(item,row,button){
  if(!clipsValid([row]))return;
  button.disabled=true;
  try{await request({type:'START_JOB',postId:currentPost.id,itemId:item.id,format:contextFormat,start:row.querySelector('[data-field="start"]')?.value,end:row.querySelector('[data-field="end"]')?.value});notice(t('queuedItem',item.index));await refreshJobs();}
  catch(error){notice(error.message,true);}
  finally{button.disabled=false;}
}
function renderJobs(jobs){
  $('jobs-section').classList.toggle('hidden',!jobs.length);$('jobs').replaceChildren();
  for(const job of [...jobs].reverse().slice(0,12)){
    const row=element('div',`job ${job.status}`);row.dataset.jobId=job.id;
    const top=element('div','job-top');top.append(element('span','job-title',`${t('mediaNumber',job.index)} · ${job.format==='image'?t('image'):job.format.toUpperCase()}`));
    if(job.status==='done'&&job.bytes)top.firstChild.textContent+=' · '+Math.ceil(job.bytes/1000)+' KB';
    if(['queued','fetching','encoding','saving'].includes(job.status)){
      const cancel=element('button','text-button',t('cancel'));cancel.addEventListener('click',()=>request({type:'CANCEL_JOB',id:job.id}).then(refreshJobs).catch(e=>notice(e.message,true)));top.append(cancel);
    }
    row.append(top,element('p','job-detail',job.detail||t('queued')));
    if(job.settings){const settings=element('button','text-button',t('settings'));settings.addEventListener('click',()=>chrome.runtime.openOptionsPage());row.append(settings);}
    const progress=element('div','progress'),bar=element('span');bar.style.width=`${job.status==='done'?100:job.progress||0}%`;progress.append(bar);row.append(progress);$('jobs').append(row);
  }
}
async function refreshJobs(){try{const result=await request({type:'GET_STATE'});renderJobs(result.jobs);}catch(error){notice(error.message,true);}}
async function waitForPost(id,tabId){
  sourceTab=tabId;$('open-post').classList.remove('hidden');let attempts=0;
  if(poll)clearInterval(poll);
  const timer=poll=setInterval(async()=>{
    try{
      const result=await request({type:'GET_MEDIA',postId:id});
      if(poll!==timer)return;
      if(result.post){clearInterval(poll);poll=null;renderPost(result.post);$('open-post').classList.add('hidden');}
      else if(++attempts>=25){clearInterval(poll);poll=null;notice(t('noMedia'),true);}
    }catch(error){if(poll!==timer)return;clearInterval(poll);poll=null;$('open-post').classList.add('hidden');notice(error.message,true);}
  },1000);
}
$('lookup').addEventListener('submit',async event=>{
  event.preventDefault();const input=$('post-url').value.trim();if(!Core.postId(input)){notice(t('invalidLink'),true);return;}
  const revision=++lookupRevision;
  if(poll){clearInterval(poll);poll=null;}
  const postId=Core.postId(input);
  if(postId!==params.get('post')){
    // The right-click selection belongs to its original post only.
    for(const key of ['item','format','source','choose'])params.delete(key);
    params.set('post',postId);
    contextItem=null;contextFormat=null;sourceTab=null;
    config=withContextFormat(savedSettings);updateMode();
    history.replaceState(null,'','?'+params.toString());
  }
  $('open-post').classList.add('hidden');
  $('media-list').replaceChildren();$('post-heading').classList.add('hidden'); currentPost=null;
  $('read-post').disabled=true;
  try{
    const result=await request({type:'LOCATE_POST',url:input});
    if(revision!==lookupRevision)return;
    if(result.post)renderPost(result.post);
    else{notice(t('waitPost'));await waitForPost(result.postId,result.tabId);}
  }catch(error){if(revision===lookupRevision)notice(error.message,true);}
  finally{if(revision===lookupRevision)$('read-post').disabled=false;}
});
$('settings').addEventListener('click',()=>chrome.runtime.openOptionsPage());
$('expand').addEventListener('click',()=>{const query=new URLSearchParams(params);query.set('panel','1');if(currentPost)query.set('post',currentPost.id);if(sourceTab)query.set('source',sourceTab);chrome.tabs.create({url:chrome.runtime.getURL(`app.html?${query}`)});});
$('open-post').addEventListener('click',()=>request({type:'OPEN_TAB',tabId:sourceTab}).catch(e=>notice(e.message,true)));
$('save-all').addEventListener('click',async()=>{
  const rows=selectedRows();
  if(!currentPost||!rows.length||!clipsValid(rows))return;
  $('save-all').disabled=true;
  const clips=rows.map(row=>({itemId:row.dataset.itemId,start:row.querySelector('[data-field="start"]')?.value,end:row.querySelector('[data-field="end"]')?.value}));
  try{const result=await request({type:'START_BATCH',postId:currentPost.id,format:contextFormat,clips});const failed=result.results.filter(item=>!item.ok);notice(failed.length?failed.map(item=>t('itemError',item.index,item.error)).join(' '):t('queuedCount',result.results.length),Boolean(failed.length));await refreshJobs();}
  catch(error){notice(error.message,true);}finally{syncSelection();}
});
$('clear-jobs').addEventListener('click',()=>request({type:'CLEAR_JOBS'}).then(refreshJobs).catch(e=>notice(e.message,true)));
chrome.storage.onChanged.addListener(async(changes,area)=>{
  if(area==='session'&&changes.jobs)renderJobs(changes.jobs.newValue||[]);
  if(area==='local'&&changes.settings){savedSettings=changes.settings.newValue;config=withContextFormat(savedSettings);updateMode();if(currentPost)renderPost(currentPost,true);}
});
function withContextFormat(settings){const config=Core.settings(settings);return contextFormat?{...config,format:contextFormat}:config;}
function updateMode(){$('mode').textContent=config.format==='auto'?t('byType'):config.format==='gif'?t('gifMode',config.width?`${config.width} px`:t('originalGif'),config.fps):t('mp4Mode');}
(async()=>{
  try{
    notice(t('initialNotice'));
    const result=await request({type:'GET_STATE'});savedSettings=result.settings;config=withContextFormat(savedSettings);updateMode();renderJobs(result.jobs);
    if(lookupRevision)return;
    let id=params.get('post');
    if(!id){const [tab]=await chrome.tabs.query({active:true,currentWindow:true});if(lookupRevision)return;id=Core.postId(tab?.url);sourceTab=tab?.id;}
    if(id){$('post-url').value=`https://x.com/i/status/${id}`;const data=await request({type:'GET_MEDIA',postId:id});if(lookupRevision)return;if(data.post)renderPost(data.post);else{notice(t('waitPost'));waitForPost(id,sourceTab);}}
  }catch(error){if(!lookupRevision)notice(error.message,true);}
})();
