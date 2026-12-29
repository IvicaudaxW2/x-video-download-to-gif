/* Shared by the isolated content script, page bridge and extension pages. */
(() => {
  'use strict';
  const MiB = 1024 * 1024;
  const DEFAULTS = Object.freeze({format:'gif', keepMp4:false, targetKB:0, width:480, fps:12, maxSeconds:30, imageEdge:0, sourceMiB:80, saveMode:'downloads'});
  const message = (key,fallback) => globalThis.lpText?.(key) || fallback;
  function postId(value) {
    try {
      const url = new URL(String(value));
      if (url.protocol !== 'https:' || !['x.com','www.x.com','twitter.com','www.twitter.com'].includes(url.hostname)) return null;
      return url.pathname.match(/^\/(?:[^/]+\/status|i\/web\/status)\/(\d+)(?:\/|$)/)?.[1] || null;
    } catch { return null; }
  }
  function mediaURL(value) {
    try {
      const u = new URL(value);
      if (u.protocol !== 'https:' || u.hostname !== 'video.twimg.com' || u.username || u.password || u.port) return null;
      return /\.mp4$/i.test(u.pathname) ? u.href : null;
    } catch { return null; }
  }
  function nativeGifURL(value) {
    const url = mediaURL(value);
    return url?.startsWith('https://video.twimg.com/tweet_video/') ? url : null;
  }
  function imageURL(value) {
    try { const u=new URL(value); return u.protocol==='https:' && u.hostname==='pbs.twimg.com' && !u.username && !u.password && !u.port ? u.href : ''; }
    catch { return ''; }
  }
  const IMAGE_EXTENSIONS = Object.freeze({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/avif':'avif','image/gif':'gif'});
  function photoURL(value) {
    const valid = imageURL(value);
    if (!valid) return '';
    const url = new URL(valid);
    const match = url.pathname.match(/^\/media\/([\w-]+)(?:\.(jpe?g|png|webp|avif|gif))?(?::[\w-]+)?$/i);
    if (!match) return '';
    const format = match[2]?.toLowerCase() || url.searchParams.get('format')?.toLowerCase() || 'jpg';
    const ext = format === 'jpeg' ? 'jpg' : format;
    if (!Object.values(IMAGE_EXTENSIONS).includes(ext)) return '';
    return `${url.origin}/media/${match[1]}?format=${ext}&name=orig`;
  }
  function imageExtension(mime) {
    const type = mime?.split(';')[0].trim().toLowerCase();
    return Object.hasOwn(IMAGE_EXTENSIONS,type) ? IMAGE_EXTENSIONS[type] : '';
  }
  function naturalFormat(item) { return item.type === 'photo' ? 'image' : item.type === 'animated_gif' ? 'gif' : 'mp4'; }
  function dimension(value,min,max,fallback,allowOriginal=false) {
    if (value === '' || value == null) return fallback;
    const number = Number(value);
    return (allowOriginal && number === 0) || (Number.isInteger(number) && number >= min && number <= max) ? number : fallback;
  }
  function settings(value={}) {
    value ||= {};
    return {format:value.format==='mp4'?'mp4':'gif',
      width:dimension(value.width,128,1280,DEFAULTS.width,true),
      fps:[8,10,12,15,20].includes(Number(value.fps))?Number(value.fps):DEFAULTS.fps,
      imageEdge:dimension(value.imageEdge,256,4096,DEFAULTS.imageEdge,true),
      sourceMiB:dimension(value.sourceMiB,1,256,DEFAULTS.sourceMiB),
      saveMode:['folder','ask'].includes(value.saveMode)?value.saveMode:DEFAULTS.saveMode,
      keepMp4:value.keepMp4===true,
      targetKB:dimension(value.targetKB,50,100000,0,true),
      maxSeconds:30};
  }
  function cleanItem(item, index=0) {
    const url=item?.type==='photo'?photoURL(item.url):mediaURL(item?.url);
    if (!url) return null;
    const id=String(item.id || index+1).replace(/[^a-zA-Z0-9_-]/g,'').slice(0,80) || String(index+1);
    return {id,url,index:Number.isInteger(item.index)&&item.index>=1&&item.index<=20?item.index:index+1,
      type:item.type==='photo'?'photo':item.type==='animated_gif'||new URL(url).pathname.includes('/tweet_video/')?'animated_gif':'video',
      poster:imageURL(item.poster)||(item.type==='photo'?url:''), width:Math.max(0,Math.min(8192,Number(item.width)||0)),
      height:Math.max(0,Math.min(8192,Number(item.height)||0)),
      duration:Math.max(0,Math.min(86400,Number(item.duration)||0))};
  }
  function cleanPost(raw) {
    if (!raw || !/^\d{1,25}$/.test(String(raw.id))) return null;
    const items=(Array.isArray(raw.items)?raw.items:[]).slice(0,20).map(cleanItem).filter(Boolean);
    const unique=[...new Map(items.map(item=>[item.url,item])).values()];
    const downloadDisabled = raw.downloadDisabled === true;
    const denied=downloadDisabled && Array.isArray(raw.denied)
      ? raw.denied.filter(k=>typeof k==='string' && /^(id:[\w-]{1,80}|pos:\d{1,2})$/.test(k)).slice(0,40) : [];
    if (!unique.length && !downloadDisabled) return null;
    return {id:String(raw.id),author:String(raw.author||'x').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,30)||'x',
      text:String(raw.text||'').slice(0,180),items:unique,...(downloadDisabled ? {downloadDisabled} : {}),
      ...(denied.length?{denied}:{})};
  }
  function mergePost(previous, next) {
    if (!previous || (next.downloadDisabled && !previous.downloadDisabled)) return next;
    if (previous.downloadDisabled && !next.downloadDisabled) return previous;
    if (previous.downloadDisabled && next.downloadDisabled) {
      // Remember explicit denials, not missing variants. A permitted item
      // may acquire its first MP4 in a later response.
      if(previous.denied?.length && next.denied?.length){
        const denied=new Set([...previous.denied,...next.denied]);
        const allowed=new Map();
        for(const item of [...previous.items,...next.items]){
          if(!denied.has('id:'+item.id) && !denied.has('pos:'+item.index))allowed.set(item.id,item);
        }
        return {...next,denied:[...denied],items:[...allowed.values()].sort((a,b)=>a.index-b.index)};
      }
      // Legacy snapshots with no per-item information must stay restrictive.
      const items=next.items.filter(item=>previous.items.some(old=>
        old.type===item.type && urlPath(old.url)===urlPath(item.url)));
      return {...next,items,denied:[]};
    }
    return next.items.length >= previous.items.length ? next : previous;
  }
  function collectPosts(payload) {
    const found=new Map(), seen=new WeakSet(), stack=[payload]; let count=0;
    while (stack.length && count++<50000) {
      const node=stack.pop(); if (!node||typeof node!=='object'||seen.has(node)) continue;
      seen.add(node);
      if (Array.isArray(node)) { stack.push(...node.slice(0,3000)); continue; }
      const legacy=node.legacy||node;
      const media=[node.media_entities2,legacy.extended_entities?.media,node.mediaDetails,legacy.entities?.media,node.entities?.media]
        .find(list=>Array.isArray(list) && list.length);
      const id=node.rest_id||legacy.id_str||node.id_str;
      if (id && Array.isArray(media)) {
        const user=node.core?.user_results?.result;
        const author=user?.legacy?.screen_name||user?.core?.screen_name||node.user?.screen_name||'x';
        const denied=[];
        const items=media.map((m,index)=> {
          if (!['animated_gif','video','photo'].includes(m?.type)) return null;
          if (m.allow_download===false || m.allow_download_status?.allow_download===false ||
              m.is_downloadable===false || m.video_info?.allow_download===false) {
            const id=String(m.id_str||m.media_key||'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,80);
            if(id)denied.push('id:'+id);
            denied.push('pos:'+(index+1));
            return null;
          }
          const sources=[m.video_info?.variants,m.variants].find(v=>Array.isArray(v) && v.length) || [];
          const variants=sources.filter(v=>mediaURL(v?.url))
            .sort((a,b)=>(Number(b.bitrate||b.bit_rate)||0)-(Number(a.bitrate||a.bit_rate)||0));
          const poster=m.media_url_https||m.media_url||m.preview_image_url;
          return cleanItem({id:m.id_str||m.media_key||index+1,index:index+1,url:m.type==='photo'?poster:variants[0]?.url,type:m.type,
            poster,
            width:m.original_info?.width||m.sizes?.large?.w||m.width,
            height:m.original_info?.height||m.sizes?.large?.h||m.height,
            duration:(m.video_info?.duration_millis||m.duration_ms||0)/1000},index);
        }).filter(Boolean);
        const post=cleanPost({id,author,text:legacy.full_text||legacy.text||node.text,items,downloadDisabled:denied.length>0,denied});
        if (post) found.set(post.id,mergePost(found.get(post.id),post));
      }
      for (const value of Object.values(node)) if (value && typeof value==='object') stack.push(value);
    }
    return [...found.values()];
  }
  // Use integer centiseconds, as in the GIF file. Cross the 30s limit by
  // sliding the other endpoint along, never by silently cutting on export.
  function trimRange(duration, range, part, value) {
    const ticks=n=>Math.round(n*100);
    const total=Math.max(1,ticks(duration)), min=Math.min(total,10), max=DEFAULTS.maxSeconds*100;
    const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
    let [a,b]=range.map(ticks);
    const next=ticks(value);
    if(part==='move'){
      const span=b-a;
      a=clamp(next,0,total-span); b=a+span;
    }else if(part==='start'){
      a=clamp(next,0,b-min); b=Math.min(b,a+max);
    }else{
      b=clamp(next,a+min,total); a=Math.max(a,b-max);
    }
    return [a/100,b/100];
  }
  function clipPlan(duration, start, end, config) {
    if (!Number.isFinite(duration)||duration<=0) throw new Error(message('clipDuration','Could not read the video duration.'));
    const from=start==null||start===''?0:Number(start);
    const to=end==null||end===''?duration:Number(end);
    if (!Number.isFinite(from)||!Number.isFinite(to)||from<0||from>=duration||to>duration+0.08||to<=from) throw new Error(message('clipInvalid','Enter a valid start and end time.'));
    if (to-from>config.maxSeconds+0.01) throw new Error(message('selectClip','Select a clip of up to 30 seconds.'));
    const clipEnd=Math.min(to,duration);
    // Avoid an extra frame at a decimal boundary such as (0.4 - 0.1) * 10.
    const frames=Math.max(1,Math.ceil((clipEnd-from)*config.fps-1e-8));
    if (frames>600) throw new Error(message('tooManyFrames','Reduce the frame rate or use a shorter clip.'));
    return {start:from,end:clipEnd,frames};
  }
  function gifFrameDelay(plan,frame,fps) {
    // Chromium displays delays <= 1 centisecond for 100 ms. Reserve two ticks
    // for the last sample, borrowing only from its neighbour (at most 20 fps).
    // https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/platform/graphics/deferred_image_decoder.cc#L271-L285
    // Subtract in integer microseconds so 5.145 - 3.64 rounds to 151 ticks.
    const spanUs=Math.round(plan.end*1e6)-Math.round(plan.start*1e6);
    const total=Math.max(2,Math.round(spanUs/10000));
    const boundary=i=>i===plan.frames ? total : Math.min(Math.round(100*i/fps),total-2);
    return 10*(boundary(frame+1)-boundary(frame));
  }
  function outputSize(width,height,limit) {
    if (!width||!height) throw new Error(message('sourceDimensions','Could not read the source dimensions.'));
    const factor=Math.min(1,(limit||1280)/width,1280/height);
    return [Math.max(1,Math.round(width*factor)),Math.max(1,Math.round(height*factor))];
  }
  function imageSize(width,height,limit) {
    const scale = Math.min(1,(limit || Infinity)/Math.max(width,height));
    return [Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale))];
  }
  function filename(post,item,format) {
    const ext = format === 'image' ? new URL(item.url).searchParams.get('format') : format === 'mp4' ? 'mp4' : 'gif';
    return `LoopPerch/${post.author}_${post.id}_${item.index}.${ext}`;
  }
  function withExtension(filename,mime) {
    const ext = imageExtension(mime);
    return ext ? filename.replace(/\.[^.]+$/, `.${ext}`) : filename;
  }
  function urlPath(value) {
    const valid = mediaURL(value) || photoURL(value) || imageURL(value);
    return valid ? new URL(valid).pathname : null;
  }
  function selectContextItem(post, context, requireMatch = false) {
    const items = context.type ? post.items.filter(item => item.type === context.type) : post.items;
    for (const value of [context.mediaUrl, context.photo, context.poster]) {
      const path = urlPath(value);
      if (!path) continue;
      const matches = items.filter(item => urlPath(item.url) === path || urlPath(item.poster) === path);
      if (matches.length === 1) return matches[0];
      // Video variants may have different paths, but share a media ID in the URL.
      const mediaId = path.match(/^\/(?:ext_tw_video|amplify_video)(?:_thumb)?\/(\d+)\//)?.[1];
      if (mediaId) {
        const exact = items.filter(item => item.id === mediaId || item.id.endsWith('_'+mediaId) ||
          [item.url,item.poster].some(url=>urlPath(url)?.match(/^\/(?:ext_tw_video|amplify_video)(?:_thumb)?\/(\d+)\//)?.[1]===mediaId));
        if (exact.length===1) return exact[0];
      }
    }
    if (photoURL(context.photo)) return null;
    if (context.index) return items.find(item => item.index === context.index) || null;
    return !requireMatch && post.items.length === 1 ? items[0] || null : null;
  }
  function smallerGif(width,fps,estimate,target) {
    // Approximate encoded bytes by pixel area, then verify every actual output.
    const ratio=Math.max(0.35,Math.min(0.88,0.93*Math.sqrt(target/estimate)));
    const nextWidth=Math.min(width,Math.max(64,Math.floor(width*ratio)));
    const nextFps=nextWidth<160 || ratio<0.6 ? Math.max(5,Math.floor(fps*0.8)) : fps;
    return {width:nextWidth,fps:nextFps};
  }
  const api={trimRange,smallerGif,DEFAULTS,MiB,postId,mediaURL,nativeGifURL,imageURL,photoURL,imageExtension,naturalFormat,settings,cleanItem,cleanPost,mergePost,collectPosts,clipPlan,gifFrameDelay,outputSize,imageSize,filename,withExtension,selectContextItem};
  globalThis.XGifCore=Object.freeze(api);
  if (typeof module!=='undefined') module.exports=api;
})();

/* Page world: pass only public media metadata, never cookies or request headers. */
(() => {
  'use strict';
  if (window.__xgifCaptureInstalled) return;
  window.__xgifCaptureInstalled=true;
  const cache=new Map();
  function remember(post) {
    cache.delete(post.id);
    cache.set(post.id,post);
    if (cache.size>100) cache.delete(cache.keys().next().value);
    window.postMessage({source:'xgif-media-v1',post},location.origin);
  }
  function publish(data,scan=null) {
    try {
      for (const candidate of XGifCore.collectPosts(data)) {
        if (scan && !scan.has(candidate.id)) continue;
        const post = XGifCore.mergePost(scan?.get(candidate.id) || cache.get(candidate.id),candidate);
        // Merge all matches, including restrictions, before notifying the waiting job.
        if (scan) scan.set(candidate.id,post);
        else remember(post);
      }
    } catch { /* An unexpected X response must never break page playback. */ }
  }
  // X may send the first post in a self-removing inline data script, before any fetch runs.
  const inspectedScripts = new WeakSet();
  function readEmbedded(node, scan=null) {
    if (node.localName !== 'script' || node.hasAttribute('src') || (!scan && inspectedScripts.has(node))) return;
    const source = node.textContent;
    if (!source) return;
    if(!scan) inspectedScripts.add(node);
    if (source.length > 8 * 1024 * 1024) return;
    if (node.type==='application/json' && /"(rest_id|id_str)"/.test(source)) {
      try { publish(JSON.parse(source),scan); } catch { /* malformed inline data */ }
      return;
    }
    // Some first-page timelines are hydrated directly, with no later API response.
    // Parse only the JSON assignment, never execute page script. Keep only tweet entities.
    const initial = source.match(/(?:^|[;\s])(?:window\.)?__INITIAL_STATE__\s*=\s*(\{[^\r\n]*?\})\s*;(?=\s*(?:window\.|$))/);
    if (initial) {
      try {
        const tweets = JSON.parse(initial[1])?.entities?.tweets?.entities;
        if (tweets) publish(tweets,scan);
      } catch { /* Invalid, non-JSON or incomplete state. */ }
    }
    if (!source.includes('requestId') || !(source.includes('\\"rest_id\\"') || source.includes('\\"id_str\\"'))) return;
    for (const [, literal] of source.matchAll(/\bvalue"?\s*:\s*("(?:[^"\\\r\n]|\\[^\r\n])*")/g)) {
      if (!literal.includes('\\"media_entities2\\"') && !literal.includes('\\"media\\"') && !literal.includes('\\"mediaDetails\\"')) continue;
      try { publish(JSON.parse(JSON.parse(literal)),scan); } catch { /* An incomplete embedded response can be ignored. */ }
    }
  }
  new MutationObserver(records => {
    for (const record of records) {
      readEmbedded(record.target);
      for (const node of record.addedNodes) readEmbedded(node);
      for (const node of record.removedNodes) readEmbedded(node);
    }
  }).observe(document, {childList:true, subtree:true});
  document.querySelectorAll('script:not([src])').forEach(node=>readEmbedded(node));

  // Some pages insert a subtree or finish a JSON text node after its first inspection.
  // Read only matching data, never execute page code or request other documents.
  let lastScan=-Infinity, timer;
  const pending=new Set();
  function recoverEmbedded(postId) {
    if(typeof postId!=='string' || !/^\d{1,25}$/.test(postId) || pending.size>=12) return;
    pending.add(postId);
    // Two quick clicks on different posts must not suppress the second lookup.
    if(timer===undefined) timer=setTimeout(scanEmbedded,Math.max(0,350-(performance.now()-lastScan)));
  }
  function scanEmbedded() {
    timer=undefined;
    lastScan=performance.now();
    const scan=new Map(Array.from(pending,id=>[id,null]));
    pending.clear();
    const nodes=document.querySelectorAll('script:not([src])');
    let budget=8*1024*1024;
    for(let i=nodes.length-1;i>=Math.max(0,nodes.length-120) && budget>0;i--){
      const node=nodes[i];
      const text=node.textContent;
      if(!text || text.length>budget) continue;
      budget-=text.length;
      for(const id of scan.keys()) {
        if(text.includes(id)) { readEmbedded(node,scan); break; }
      }
    }
    for(const post of scan.values()) if(post) remember(post);
  }

  function eligible(value) {
    try {
      const u=new URL(value,location.href);
      // X can send the same post data through its API origin. Only observe
      // responses the page already reads. Never initiate an API request here.
      if (u.origin==='https://api.x.com') return /^\/(?:graphql|2)\//.test(u.pathname);
      return u.origin===location.origin && /^\/i\/api\/(?:graphql\/|2\/)/.test(u.pathname);
    }
    catch { return false; }
  }
  const nativeFetch=window.fetch;
  window.fetch=function(...args) {
    const result=Reflect.apply(nativeFetch,this,args);
    if (eligible(typeof args[0]==='string'||args[0] instanceof URL?args[0]:args[0]?.url)) {
      result.then(response=> { if (response.ok) response.clone().json().then(publish).catch(()=>{}); }).catch(()=>{});
    }
    return result;
  };
  const nativeOpen=XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open=function(...args) {
    if (eligible(args[1])) this.addEventListener('load',()=> {
      try { publish(this.responseType==='json'?this.response:JSON.parse(this.responseText)); } catch {}
    },{once:true});
    return Reflect.apply(nativeOpen,this,args);
  };
  window.addEventListener('message',event=> {
    if (event.source===window && event.origin===location.origin && event.data?.source==='xgif-replay-v1') {
      if (event.data.postId) {
        if(event.data.rescan===true && !cache.get(event.data.postId)?.downloadDisabled) {
          recoverEmbedded(event.data.postId);
          return;
        }
        const post = cache.get(event.data.postId);
        if (post) window.postMessage({source:'xgif-media-v1',post},location.origin);
        return;
      }
      for (const post of cache.values()) window.postMessage({source:'xgif-media-v1',post},location.origin);
    }
  });
})();
