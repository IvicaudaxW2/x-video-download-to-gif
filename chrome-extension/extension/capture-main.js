/* Page world: pass only public media metadata, never cookies or request headers. */
(() => {
  'use strict';
  if (window.__xgifCaptureInstalled) return;
  window.__xgifCaptureInstalled=true;
  const cache=new Map();
  function publish(data) {
    try {
      for (const post of XGifCore.collectPosts(data)) {
        cache.set(post.id,post);
        if (cache.size>100) cache.delete(cache.keys().next().value);
        window.postMessage({source:'xgif-media-v1',post},location.origin);
      }
    } catch { /* An unexpected X response must never break page playback. */ }
  }
  function eligible(value) {
    try { const u=new URL(value,location.href); return u.origin===location.origin && /\/i\/api\/(?:graphql\/|2\/)/.test(u.pathname); }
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
        const post = cache.get(event.data.postId);
        if (post) window.postMessage({source:'xgif-media-v1',post},location.origin);
        return;
      }
      for (const post of cache.values()) window.postMessage({source:'xgif-media-v1',post},location.origin);
    }
  });
})();
