importScripts('i18n.js','core.js');
const Core=XGifCore;
const t=lpText;
const ACTIVE_STATES = new Set(['queued', 'fetching', 'encoding', 'saving']);
const MENU = Object.freeze({save:'xgif-save', batch:'xgif-batch', choose:'xgif-choose', gif:'xgif-convert', trim:'xgif-trim', photo:'xgif-photo'});
const pendingContextActions = new Set();
let storageChain=Promise.resolve(), creatingOffscreen;
function serial(work) { const result=storageChain.then(work,work); storageChain=result.catch(()=>{}); return result; }
function extensionSender(sender) { return sender.url?.startsWith(chrome.runtime.getURL('')); }
function xSender(sender) { try { return Boolean(sender.tab?.id)&&['x.com','twitter.com'].includes(new URL(sender.url||sender.tab.url).hostname); } catch { return false; } }
async function state() { const data=await chrome.storage.session.get(['posts','jobs']); return {posts:data.posts||{},jobs:data.jobs||[]}; }
async function updateJob(id,patch) {
  return serial(async()=> {
    const data=await state(), job=data.jobs.find(j=>j.id===id);
    if (!job || job.status==='done') return;
    if(job.status==='cancelled' && patch.status!=='done'){
      // Only a terminal acknowledgement may finish an in-flight cancellation.
      if(!job.cancelPending || !['cancelled','error'].includes(patch.status))return;
      patch={cancelPending:false};
    }
    Object.assign(job,patch,{updatedAt:Date.now()});
    await chrome.storage.session.set({jobs:data.jobs}); return job;
  });
}
async function ensureOffscreen() {
  const contexts=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[chrome.runtime.getURL('offscreen.html')]});
  if (contexts.length) return;
  if (!creatingOffscreen) creatingOffscreen=chrome.offscreen.createDocument({url:'offscreen.html',reasons:['BLOBS','WORKERS'],justification:'在本机解码短视频并编码 GIF，使关闭弹窗后转换仍能完成。'}).finally(()=>{creatingOffscreen=null;});
  await creatingOffscreen;
}
async function storedPost(id) { const data=await state(); return data.posts[id]||null; }
async function listMedia(id) {
  const post = await storedPost(id);
  if (post?.downloadDisabled && !post.items.length) throw new Error(t('downloadBlocked'));
  return post?.items.length ? post : null;
}

function waitForPostMedia(postId, tabId, matches, timeout=6500) {
  return new Promise((resolve, reject) => {
    function cleanup() {
      clearTimeout(timer);
      clearTimeout(recheck);
      clearTimeout(lastCheck);
      chrome.storage.onChanged.removeListener(onChanged);
    }
    function found(post) {
      if (post?.id !== postId || !matches(post)) return;
      cleanup();
      resolve(post);
    }
    function onChanged(changes, area) {
      if (area === 'session') found(changes.posts?.newValue?.[postId]);
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve(null);
    }, timeout);
    chrome.storage.onChanged.addListener(onChanged);
    // Subscribe before checking the two caches, so metadata arriving between reads is visible.
    storedPost(postId).then(found, error => {
      cleanup();
      reject(error);
    });
    function requestPage(rescan) {
      chrome.tabs.sendMessage(tabId, {type:'READ_POST_MEDIA', postId, rescan}, {frameId:0})
        .then(post => found(Core.cleanPost(post))).catch(()=>{});
    }
    // A JSON text node can change silently after the first lookup. Check locally
    // inside the existing deadline, stopping both timers on any successful match.
    const recheck=setTimeout(()=>requestPage(true),Math.min(1100,timeout/2));
    const lastCheck=setTimeout(()=>requestPage(true),timeout-Math.min(1000,timeout/4));
    requestPage(false);
  });
}

async function queueMedia(post, item, {format, start, end, tabId, previewId} = {}) {
  const {settings,folderKey} = await chrome.storage.local.get(['settings','folderKey']);
  const config = Core.settings(settings);
  if (config.saveMode==='folder') config.folderKey=folderKey || 'folder';
  if (item.type === 'photo' || format === 'auto') config.format = Core.naturalFormat(item);
  else if (format === 'gif' || format === 'mp4') config.format = format;
  if (config.format === 'gif') {
    const from = start === '' || start == null ? null : Number(start);
    const to = end === '' || end == null ? null : Number(end);
    if ((from !== null && (!Number.isFinite(from) || from < 0)) ||
        (to !== null && (!Number.isFinite(to) || to <= 0))) throw new Error(t('clipInvalid'));
    // The editor has decoded this exact source. The encoder checks its real
    // duration again, which can differ from X's rounded metadata.
    if (item.duration && !previewId) Core.clipPlan(item.duration, from, to, config);
  }
  const job = {
    id:crypto.randomUUID(), postId:post.id, itemId:item.id, index:item.index,
    format:config.format, filename:Core.filename(post,item,config.format),
    status:'queued', progress:0, detail:t('queued'), createdAt:Date.now(), updatedAt:Date.now(), tabId, saveMode:config.saveMode, folderKey:config.folderKey,
  };
  // One source, two independent jobs with their own download and cancel states.
  const pair = config.format==='gif' && config.keepMp4;
  const companion = pair ? {...job,id:crypto.randomUUID(),format:'mp4',filename:Core.filename(post,item,'mp4')} : null;
  if(companion)job.companionId=companion.id;
  const pending = pair ? [job,companion] : [job];
  await ensureOffscreen();
  await serial(async () => {
    const {jobs,posts} = await state();
    // Permission updates can arrive while settings or the encoder load.
    const latest=posts[post.id];
    if(latest?.downloadDisabled && !latest.items.some(i=>i.type===item.type && i.url===item.url))
      throw new Error(t('downloadBlocked'));
    const active = jobs.filter(entry => ACTIVE_STATES.has(entry.status)||entry.cancelPending);
    if (active.length+pending.length > 12) throw new Error(t('queueLimit'));
    if (active.some(entry => entry.postId === post.id && entry.itemId === item.id && pending.some(next=>next.format===entry.format))) {
      throw new Error(t('duplicate'));
    }
    const recent = jobs.filter(entry => !ACTIVE_STATES.has(entry.status)&&!entry.cancelPending).slice(-35);
    await chrome.storage.session.set({jobs:[...recent, ...active, ...pending]});
  });
  try {
    const ack = await chrome.runtime.sendMessage({target:'offscreen', type:'ENQUEUE', job:{...job,item,config,start,end,previewId,locale:chrome.i18n.getUILanguage()},companion});
    if (!ack?.ok) throw new Error(ack?.error || t('connection'));
  } catch (error) {
    for(const next of pending) await updateJob(next.id, {status:'error', detail:error.message});
    throw error;
  }
  return job;
}

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    if (chrome.runtime.lastError) return;
    const sites = ['https://x.com', 'https://twitter.com'];
    const scope = {documentUrlPatterns:sites.map(site => `${site}/*`)};
    const entries = [
      {...scope, id:MENU.gif, title:t('convertGif'), contexts:['video']},
      {...scope, id:MENU.save, title:t('downloadMedia'), contexts:['video']},
      {...scope, id:MENU.trim, title:t('trimVideo'), contexts:['video']},
      {...scope, id:MENU.photo, title:t('downloadImage'), contexts:['image','link'],
        targetUrlPatterns:['https://pbs.twimg.com/media/*', ...sites.map(site => `${site}/*/status/*/photo/*`)]},
      {id:MENU.batch, title:t('downloadAll'), contexts:['page','video','image'],
        documentUrlPatterns:sites.map(site => `${site}/*/status/*`)},
    ];
    for (const entry of entries) chrome.contextMenus.create(entry);
  });
}

async function showOnPage(tabId, text, settings=false) {
  try {
    await chrome.tabs.sendMessage(tabId, {type:'SHOW_CONTEXT_STATUS', text, settings}, {frameId:0});
    return true;
  } catch { return false; }
}

async function openPicker(tabId, postId, format, itemId, choose=false) {
  const params = new URLSearchParams({panel:'1', post:postId, source:String(tabId), format});
  if (choose) params.set('choose','1');
  if (itemId) params.set('item', itemId);
  await chrome.tabs.create({url:chrome.runtime.getURL(`app.html?${params}`)});
}

// A token binds each editor to a snapshot, including GIFs that only have a
// verified player URL. Never put the media URL into browser history.
async function openTrim(post,item,range) {
  if (!item || item.type==='photo') throw new Error(t('chooseMissing'));
  const token=crypto.randomUUID();
  await serial(async()=>{
    const {editors={}}=await chrome.storage.session.get('editors');
    // Reclaim closed windows only. Live editors can stay open indefinitely.
    // Keep new records through window creation, reload and a pending handoff.
    if(Object.keys(editors).length>=20){
      const contexts=await chrome.runtime.getContexts({});
      const live=new Set(contexts.map(c=>c.documentUrl));
      for(const [key,record] of Object.entries(editors)){
        if(Date.now()-record.created>15000 && !live.has(chrome.runtime.getURL('trim.html?token='+key)))
          delete editors[key];
      }
    }
    editors[token]={postId:post.id,author:post.author,item,range,created:Date.now()};
    await chrome.storage.session.set({editors});
  });
  await chrome.windows.create({url:chrome.runtime.getURL('trim.html?token='+token),type:'popup',width:594,height:696});
}

async function trimSource(sender) {
  const url=new URL(sender.url);
  if (url.pathname!=='/trim.html') throw new Error(t('invalidMedia'));
  const {editors={}}=await chrome.storage.session.get('editors');
  const token=url.searchParams.get('token');
  const record=Object.hasOwn(editors,token) && editors[token];
  if(!record) throw new Error(t('chooseMissing'));
  const {postId,item,author,range}=record;
  if(record.blocked)throw new Error(t('downloadBlocked'));
  const post=await storedPost(postId);
  if(!post) return {post:{id:postId,author,items:[item]},item,range};
  const current=post?.items.find(i=>i.type===item.type && i.url===item.url);
  if(!current) throw new Error(t(post?.downloadDisabled?'downloadBlocked':'chooseMissing'));
  return {post,item:current,range};
}

async function handleContextMenu(info, tab, context) {
  if (!Object.values(MENU).includes(info.menuItemId) || !tab?.id) return;
  try { context ??= await chrome.tabs.sendMessage(tab.id, {type:'GET_CONTEXT'}, {frameId:info.frameId ?? 0}); }
  catch { /* A page opened before extension install may need a refresh. */ }
  const postId = Core.postId(info.linkUrl) || context?.postId || Core.postId(info.pageUrl || tab.url);
  const command = info.menuItemId;
  const wantsPhoto = command === MENU.photo;
  const photo = wantsPhoto && (Core.photoURL(info.srcUrl) || Core.photoURL(context?.photo));
  const click = context?.postId === postId ? context : {};
  const index = click.index || Number(info.linkUrl?.match(/\/photo\/(\d+)(?:[/?#]|$)/)?.[1]) || null;
  const selection = {
    index,
    gifIndex:click.gifIndex,
    gifGrid:[MENU.batch,MENU.choose].includes(command) ? click.gifGrid : null,
    type:wantsPhoto ? 'photo' : click.type,
    mediaUrl:Core.mediaURL(info.srcUrl) || click.mediaUrl,
    poster:Core.imageURL(info.srcUrl) || click.poster,
    photo:photo || click.photo,
  };
  const target = command === MENU.batch ? null : index || selection.mediaUrl || selection.photo || selection.poster;
  const key = JSON.stringify([tab.id, postId, command, target]);
  if (pendingContextActions.has(key)) return;
  pendingContextActions.add(key);
  try {
    await downloadContextMedia(tab.id, postId, command, selection, photo);
  } finally {
    pendingContextActions.delete(key);
  }
}

// Treat the content script's DOM snapshot as untrusted. Apply the same origin
// checks as single GIF saves and only use it if X supplied no post metadata.
function directGifBatch(postId, selection) {
  const grid = selection.gifGrid;
  if (selection.type!=='animated_gif' || !Array.isArray(grid?.items) ||
      grid.items.length<2 || grid.items.length>4) return null;
  const items = [];
  const paths = new Set();
  for (const tile of grid.items) {
    const url = Core.nativeGifURL(tile?.url);
    const poster = Core.imageURL(tile?.poster);
    if (!url || !poster.startsWith('https://pbs.twimg.com/tweet_video_thumb/')) return null;
    const path = new URL(url).pathname;
    if (paths.has(path)) return null;
    paths.add(path);
    items.push({id:path.split('/').pop(),type:'animated_gif',url,poster,index:items.length+1});
  }
  if (!items.some(item=>item.url===selection.mediaUrl || item.poster===selection.poster)) return null;
  const author = /^[a-zA-Z0-9_]{1,15}$/.test(grid.author) ? grid.author : 'x';
  return Core.cleanPost({id:postId,author,items});
}

async function downloadContextMedia(tabId, postId, command, selection, photo) {
  const format = command === MENU.gif ? 'gif' : 'auto';
  if (!postId) { await showOnPage(tabId,t('missingPost')); return; }
  if (command===MENU.choose) {
    let found=await storedPost(postId);
    if (!found || (!found.downloadDisabled && found.items.length<2)) {
      found=await waitForPostMedia(postId,tabId,p=>p.downloadDisabled || p.items.length>1,selection.gifGrid?2000:6500);
    }
    // A cold grid can arrive before post metadata. Never replace a restriction
    // or a newer post while passing the verified grid to the picker.
    if (!found && selection.gifGrid) {
      const grid=directGifBatch(postId,selection);
      if (grid) found=await serial(async()=>{
        const {posts}=await state();
        if(posts[postId])return posts[postId];
        const entries=Object.entries(posts).sort((a,b)=>b[1].seenAt-a[1].seenAt).slice(0,99);
        await chrome.storage.session.set({posts:{...Object.fromEntries(entries),[postId]:{...grid,tabId,seenAt:Date.now()}}});
        return grid;
      });
    }
    if (found?.downloadDisabled && !found.items.length) return showOnPage(tabId,t('downloadBlocked'));
    if (!found?.items.length) return showOnPage(tabId,t('awaitMedia'));
    return openPicker(tabId,postId,'auto',null,true);
  }
  const cached = await storedPost(postId);
  let post = cached;
  const match = candidate => Core.selectContextItem(candidate, selection,
    !!(candidate.downloadDisabled || selection.mediaUrl || selection.poster || selection.photo));
  if (!photo && !post?.downloadDisabled && (!post || (command!==MENU.batch && !match(post)))) {
    const notice = setTimeout(()=>showOnPage(tabId,t('findingMedia')),450);
    try {
      post = await waitForPostMedia(postId, tabId, candidate =>
        candidate.downloadDisabled || command === MENU.batch || match(candidate),
        Core.nativeGifURL(selection.mediaUrl) ? 2000 : 6500);
    } finally { clearTimeout(notice); }
    // Keep an observed restriction even if no downloadable attachment matched the clicked player.
    post ||= await storedPost(postId);
  }
  if (!post && command===MENU.batch && selection.gifGrid) post = directGifBatch(postId,selection);
  let item = post && match(post);
  if (!post && (command===MENU.save || command===MENU.trim) && selection.type === 'animated_gif') {
    const url = Core.nativeGifURL(selection.mediaUrl);
    if (url && Core.imageURL(selection.poster).startsWith('https://pbs.twimg.com/tweet_video_thumb/')) {
      const index = selection.index || selection.gifIndex || 1;
      const id = new URL(url).pathname.split('/').pop();
      item = Core.cleanItem({id,index,type:'animated_gif',url,poster:selection.poster});
      post = Core.cleanPost({id:postId,items:[item]});
    }
  }
  if (post?.downloadDisabled && !item && (command!==MENU.batch || !post.items.length)) {
    await showOnPage(tabId,t('downloadBlocked')); return;
  }
  if (photo && !item) {
    const index = selection.index || 1;
    item = Core.cleanItem({type:'photo', url:photo, index, id:`photo-${index}`});
    post ||= Core.cleanPost({id:postId, items:[item]});
  }
  if (!post?.items.length) {
    // A closed or detached source tab cannot receive a status message.
    // Do not open an empty picker in a different tab.
    await showOnPage(tabId, t('awaitMedia'));
    return;
  }

  if (command === MENU.batch) {
    const failures = [];
    let queued = 0;
    for (const item of post.items) {
      try { await queueMedia(post, item, {format:'auto', tabId}); queued++; }
      catch (error) { failures.push(t('itemError',item.index,error.message)); }
    }
    await showOnPage(tabId, [t('queuedCount',queued), ...failures].join(' '));
    return;
  }

  const output = format === 'auto' && item ? Core.naturalFormat(item) : format;
  if (item && (command===MENU.trim || (output==='gif' && item.duration>Core.DEFAULTS.maxSeconds))) {
    await openTrim(post,item);
    return;
  }
  if (!item) {
    if (command===MENU.trim) return showOnPage(tabId,t('chooseMissing'));
    await openPicker(tabId, postId, output, item?.id);
    return;
  }
  await queueMedia(post, item, {format:output, tabId});
  await showOnPage(tabId,t(output==='gif'?'downloadingGif':output==='image'?'downloadingImage':'downloadingMp4'));
}

chrome.runtime.onInstalled.addListener(createMenus);
chrome.contextMenus.onClicked.addListener((info, tab) => {
  handleContextMenu(info, tab).catch(error => showOnPage(tab.id, error.message));
});
async function handle(message,sender) {
  const {type}=message;
  if (type === 'CONTEXT_ACTION') {
    const selection = message.context;
    if (!xSender(sender) || sender.frameId !== 0 || !/^\d{1,25}$/.test(selection?.postId)) {
      throw new Error(t('missingPost'));
    }
    // Same-document navigation can leave MessageSender.url at the original route.
    // Ask only that exact document to confirm its current URL and the pending click.
    if (selection.pageUrl !== sender.url) {
      const confirmed = sender.documentId && selection.actionId &&
        new URL(selection.pageUrl).origin === new URL(sender.url).origin &&
        await chrome.tabs.sendMessage(sender.tab.id, {type:'VERIFY_ACTION', actionId:selection.actionId},
          {documentId:sender.documentId}).catch(()=>null);
      if (!confirmed || confirmed.pageUrl !== selection.pageUrl || confirmed.postId !== selection.postId)
        throw new Error(t('postChanged'));
    }
    await handleContextMenu({menuItemId:message.command, pageUrl:selection.pageUrl}, sender.tab, selection);
    return {ok:true};
  }
  if (type === 'OPEN_CONTEXT_SETTINGS' && xSender(sender)) {
    await chrome.runtime.openOptionsPage();
    return {ok:true};
  }
  if (type==='MEDIA_FOUND') {
    if (!xSender(sender)) throw new Error(t('invalidMedia'));
    const post=Core.cleanPost(message.post); if (!post) return {ok:true};
    await serial(async()=> {
      const data=await state(), old=data.posts[post.id];
      const merged = Core.mergePost(old,post);
      // Remember restrictions in open editors even when the 100-post cache
      // later evicts the source. Never resurrect a previously blocked tile.
      if(merged.downloadDisabled){
        const {editors={}}=await chrome.storage.session.get('editors');
        let changed=false;
        for(const entry of Object.values(editors)){
          if(entry.postId!==post.id || entry.blocked)continue;
          if(!merged.items.some(i=>i.type===entry.item.type && i.url===entry.item.url)){
            entry.blocked=true;changed=true;
          }
        }
        if(changed)await chrome.storage.session.set({editors});
      }
      if (merged !== old) data.posts[post.id]={...merged,tabId:sender.tab.id,seenAt:Date.now()};
      const entries=Object.entries(data.posts).sort((a,b)=>b[1].seenAt-a[1].seenAt).slice(0,100);
      await chrome.storage.session.set({posts:Object.fromEntries(entries)});
    }); return {ok:true};
  }
  if (sender.url===chrome.runtime.getURL('offscreen.html')) {
    if (type==='JOB_PROGRESS') { await updateJob(message.id,{status:message.status,progress:Math.max(0,Math.min(100,Number(message.progress)||0)),detail:String(message.detail||'').slice(0,200)}); return {ok:true}; }
    if (type==='JOB_ERROR') {
      const job = await updateJob(message.id,{status:message.cancelled?'cancelled':'error',detail:String(message.error||t('interrupted')).slice(0,300),settings:!!message.settings});
      if (job?.tabId && !message.cancelled) await showOnPage(job.tabId,job.detail,job.settings);
      return {ok:true};
    }
    if (type==='JOB_FILE_SAVED') {
      await updateJob(message.id,{status:'done',progress:100,detail:t('finished'),filename:message.filename,bytes:Number(message.bytes)||0});
      return {ok:true};
    }
    if (type==='JOB_READY') {
      if (!String(message.url).startsWith(`blob:${chrome.runtime.getURL('')}`)) throw new Error(t('invalidMedia'));
      const data=await state(), job=data.jobs.find(j=>j.id===message.id);
      if (!job) throw new Error(t('interrupted'));
      if (job.status==='cancelled') return {ok:false,error:t('canceled')};
      try {
        if (job.format === 'image' && !Core.imageExtension(message.mime)) throw new Error(t('invalidMedia'));
        const filename = job.format === 'image' ? Core.withExtension(job.filename,message.mime) : job.filename;
        const pending=await updateJob(job.id,{status:'saving',chromeSaving:true,detail:t('saving'),filename,bytes:Number(message.bytes)||0});
        if(!pending)return {ok:false,error:t('canceled')};
        const downloadId=await chrome.downloads.download({url:message.url,filename,conflictAction:'uniquify',saveAs:job.saveMode==='ask'})
          .catch(()=>{throw new Error(t('interrupted'));});
        const saved=await updateJob(job.id,{status:'saving',progress:100,detail:t('saving'),filename,downloadId,bytes:Number(message.bytes)||0});
        if(!saved){
          // A cancellation (possibly followed by Clear) won the race before
          // Chrome assigned an ID. Do not start tracking this as a new save.
          await cancelDownload(job.id,downloadId);
          return {ok:true};
        }
        // Download completion can race the session write for very small files.
        const [download]=await chrome.downloads.search({id:downloadId});
        if (download?.state==='complete') await finishDownload(downloadId,'complete');
        else if (download?.state==='interrupted') await finishDownload(downloadId,'interrupted');
        return {ok:true};
      } catch (error) { await updateJob(job.id,{status:'error',detail:error.message}); throw error; }
    }
  }
  if (!extensionSender(sender)) throw new Error(t('connection'));
  if (type==='OPEN_TRIM') {
    const post=await listMedia(String(message.postId));
    const matches=post?.items.filter(i=>i.id===message.itemId && i.url===message.url && i.type===message.mediaType);
    if(matches?.length!==1)throw new Error(t('chooseMissing'));
    await openTrim(post,matches[0],message.range);
    return {ok:true};
  }
  if (type==='GET_TRIM' || type==='SAVE_TRIM') {
    const {post,item,range}=await serial(()=>trimSource(sender));
    if (type==='GET_TRIM') {
      await ensureOffscreen();
      const {settings}=await chrome.storage.local.get('settings');
      return {ok:true,item,range,config:Core.settings(settings)};
    }
    const {start,end,previewId}=message;
    if(!previewId||!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>Core.DEFAULTS.maxSeconds+0.001)
      throw new Error(t('clipInvalid'));
    const job=await queueMedia(post,item,{format:'gif',start,end,previewId});
    return {ok:true,job};
  }
  if (type==='GET_STATE') { const data=await state(); const {settings}=await chrome.storage.local.get('settings'); return {ok:true,jobs:data.jobs,settings:Core.settings(settings)}; }
  if (type==='GET_MEDIA') return {ok:true,post:await listMedia(String(message.postId))};
  if (type==='LOCATE_POST') {
    const id=Core.postId(message.url); if (!id) throw new Error(t('invalidLink'));
    const post=await listMedia(id); if (post) return {ok:true,post};
    const tabs=await chrome.tabs.query({url:['https://x.com/*','https://twitter.com/*']});
    let tab=tabs.find(tab=>Core.postId(tab.url)===id);
    if (!tab) tab=await chrome.tabs.create({url:`https://x.com/i/status/${id}`,active:false});
    return {ok:true,pending:true,postId:id,tabId:tab.id};
  }
  if (type==='OPEN_TAB') {
    const tab=await chrome.tabs.get(Number(message.tabId));
    if (!Core.postId(tab.url)) throw new Error(t('noMedia'));
    await chrome.tabs.update(tab.id,{active:true}); return {ok:true};
  }
  if (type==='START_BATCH') {
    const post=await listMedia(String(message.postId));if(!post)throw new Error(t('noMedia'));
    const results=[];
    // Never queue an unselected item, including one that arrived after render.
    const clips=Array.isArray(message.clips)?message.clips:[];
    const byId=new Map(clips.map(c=>[c?.itemId,c]));
    if (!clips.length || byId.size!==clips.length ||
        clips.some(c=>post.items.filter(item=>item.id===c?.itemId).length!==1)) throw new Error(t('chooseMissing'));
    for(const item of post.items){
      const clip=byId.get(item.id);
      if(!clip) continue;
      try{const job=await queueMedia(post,item,{format:message.format,start:clip?.start,end:clip?.end});results.push({index:item.index,ok:true,id:job.id});}
      catch(error){results.push({index:item.index,ok:false,error:error.message});}
    }
    return {ok:true,results};
  }
  if (type==='START_JOB') {
    const post=await listMedia(String(message.postId)), item=post?.items.find(item=>item.id===message.itemId);
    if (!post||!item) throw new Error(t('chooseMissing'));
    const job = await queueMedia(post, item, message);
    return {ok:true,job};
  }
  if (type==='CANCEL_JOB') {
    const job=await serial(async()=>{
      const {jobs}=await state(),current=jobs.find(j=>j.id===message.id);
      if(!current||!ACTIVE_STATES.has(current.status))return;
      Object.assign(current,{status:'cancelled',cancelPending:!!current.chromeSaving,detail:t('canceled'),updatedAt:Date.now()});
      await chrome.storage.session.set({jobs});
      return current;
    });
    if(job){
      await Promise.all([
        chrome.runtime.sendMessage({target:'offscreen',type:'CANCEL',id:job.id}).catch(()=>{}),
        job.downloadId!=null && cancelDownload(job.id,job.downloadId)
      ]);
    } return {ok:true};
  }
  if (type==='CLEAR_JOBS') { await serial(async()=> {const data=await state();await chrome.storage.session.set({jobs:data.jobs.filter(j=>j.cancelPending||ACTIVE_STATES.has(j.status))});}); return {ok:true}; }
  throw new Error(t('connection'));
}
async function cancelDownload(jobId,id){
  await chrome.downloads.cancel(id).catch(()=>{});
  await chrome.runtime.sendMessage({target:'offscreen',type:'RELEASE',id:jobId}).catch(()=>{});
  const [file]=await chrome.downloads.search({id}).catch(()=>[]);
  // Chrome can finish before cancellation. Never delete an already saved file.
  await updateJob(jobId,file?.state==='complete'
    ? {downloadId:id,status:'done',cancelPending:false,progress:100,detail:t('finished')}
    : {status:'cancelled',cancelPending:false,detail:t('canceled')});
}
async function finishDownload(id,status) {
  const data=await state(), job=data.jobs.find(j=>j.downloadId===id);
  if (!job) return;
  await updateJob(job.id,{status:status==='complete'?'done':'error',cancelPending:false,detail:t(status==='complete'?'finished':'interrupted')});
  await chrome.runtime.sendMessage({target:'offscreen',type:'RELEASE',id:job.id}).catch(()=>{});
}
chrome.downloads.onChanged.addListener(delta=> { if (delta.state?.current==='complete'||delta.state?.current==='interrupted') finishDownload(delta.id,delta.state.current).catch(()=>{}); });
chrome.runtime.onMessage.addListener((message,sender,respond)=> {
  if (message?.target==='offscreen') return false;
  handle(message||{},sender).then(respond,error=>respond({ok:false,error:error.message||String(error)})); return true;
});
chrome.runtime.onStartup.addListener(()=> {
  serial(async()=> {const data=await state();for (const job of data.jobs) if (ACTIVE_STATES.has(job.status)) Object.assign(job,{status:'error',detail:t('restart')});await chrome.storage.session.set({jobs:data.jobs});}).catch(()=>{});
});
