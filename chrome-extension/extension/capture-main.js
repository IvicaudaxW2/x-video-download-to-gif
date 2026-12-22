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
