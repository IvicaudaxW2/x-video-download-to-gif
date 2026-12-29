(() => {
  'use strict';
  const Core = XGifCore;
  const t = lpText;
  const posts = new Map();
  const playerSelector = [
    '[data-testid="videoPlayer"]',
    '[data-testid="videoComponent"]',
    '[role="group"]:has(> video, > div > video)',
    'div:has(> video[poster^="https://pbs.twimg.com/tweet_video_thumb/"])',
  ].join(', ');
  const menuSelector = '[role="menu"]';
  const pendingActions = new Map();
  let clicked;
  let stopWatching;
  let controls;
  let refreshBatch;
  let status;
  let dismiss;

  // Reload can invalidate the extension while this tab's DOM listeners survive.
  // Stop only this script's work. A sleeping service worker still has a runtime ID.
  const lifetime = new AbortController();
  const {signal} = lifetime;
  function active(error) {
    if (signal.aborted) return false;
    if (chrome.runtime?.id && !/Extension context invalidated/i.test(error?.message || '')) return true;
    lifetime.abort();
    stopWatching?.();
    clearTimeout(dismiss);
    controls?.remove();
    status?.remove();
    posts.clear();
    pendingActions.clear();
    clicked = controls = status = refreshBatch = null;
    return false;
  }

  // sendMessage can throw synchronously before it returns a Promise.
  async function notify(message) {
    if (!active()) return;
    try {
      await chrome.runtime.sendMessage(message);
    } catch (error) {
      // A transient delivery failure must not disable later right-clicks.
      active(error);
    }
  }

  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.source !== 'xgif-media-v1' || !active()) return;
    const candidate = Core.cleanPost(event.data.post);
    if (!candidate) return;
    const post = Core.mergePost(posts.get(candidate.id), candidate);
    posts.delete(post.id);
    posts.set(post.id, post);
    if (posts.size > 100) posts.delete(posts.keys().next().value);
    void notify({type:'MEDIA_FOUND', post});
    if (controls?.isConnected && clicked?.postId===post.id) refreshBatch?.();
  }, {signal});
  window.postMessage({source:'xgif-replay-v1'}, location.origin);

  // A feed player can render controls in a sibling layer, outside the video wrapper.
  // Match by pointer position, never by the first video anywhere in the tweet.
  function hitVideo(target, x, y, article) {
    const direct = target.closest('video');
    if (direct) return direct;
    if (!Number.isFinite(x) || !Number.isFinite(y) || target.closest('a[href*="/photo/"]')) return null;
    const videos = article ? article.querySelectorAll('video') : document.elementsFromPoint(x,y).filter(e=>e.localName==='video');
    const hits = [...videos].filter(video=>{
      const r=video.getBoundingClientRect();
      return r.width && r.height && x>=r.left && x<r.right && y>=r.top && y<r.bottom &&
        (article ? video.closest('article,[data-testid="tweet"]')===article : true);
    });
    return hits.length===1 ? hits[0] : null;
  }

  function postFor(article, mediaLink, player, mediaUrl, poster) {
    const direct = Core.postId(mediaLink);
    if (direct) return direct;
    const links = [...(article?.querySelectorAll('a[href*="/status/"]') || [])]
      .filter(a=>a.closest('article,[data-testid="tweet"]')===article && Core.postId(a.href));
    const time = links.find(a=>a.querySelector('time'));
    // Correlate a quoted post or a recycled player only with a unique, exact media match.
    if (player && (mediaUrl || poster)) {
      const matches = [...posts.values()].filter(p=>Core.selectContextItem(p,{mediaUrl,poster},true));
      if (matches.length===1 && (!links.length || links.some(a=>Core.postId(a.href)===matches[0].id))) return matches[0].id;
    }
    if (time) return Core.postId(time.href);
    const ids = new Set(links.filter(a=>/\/status\/\d+(?:\/(?:analytics|video\/\d+|photo\/\d+))?\/?$/.test(a.pathname))
      .map(a=>Core.postId(a.href)));
    if (ids.size) return ids.size===1 ? [...ids][0] : null;
    return Core.postId(location.href);
  }

  const postSelector = 'article,[data-testid="tweet"]';
  function mediaContext(target,x,y,anchor) {
    const article = target.closest('article,[data-testid="tweet"]');
    const mediaLink = target.closest('a[href]')?.href;
    const pageUrl = location.href;
    const player = target.closest(playerSelector);
    const videos = player?.querySelectorAll('video');
    const video = hitVideo(target,x,y,article) || (videos?.length===1 ? videos[0] : null);
    const photoBox = target.closest('[data-testid="tweetPhoto"]');
    const photoLink = target.closest('a[href*="/photo/"]');
    // Some X photo tiles place the full-size link over a separate preview.
    const previews = photoLink && Core.postId(photoLink.href)
      ? photoLink.previousElementSibling?.querySelectorAll('img[src^="https://pbs.twimg.com/media/"]')
      : null;
    const linkedPreview = previews?.length === 1 ? previews[0] : null;
    const img = target.closest('img') || photoBox?.querySelector('img') || photoLink?.querySelector('img') || linkedPreview;
    const poster = Core.imageURL(video?.poster || player?.querySelector('img')?.src || img?.src);
    const mediaUrl = Core.mediaURL(video?.currentSrc || video?.src || video?.querySelector('source')?.src);
    const isVideoPoster = /^https:\/\/pbs\.twimg\.com\/(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(poster);
    const postId = postFor(article,mediaLink,video || player || isVideoPoster,mediaUrl,poster);
    const slot = [mediaLink,pageUrl].find(url => postId && Core.postId(url) === postId && /\/(?:video|photo)\/\d+(?:[/?#]|$)/.test(url))
      ?.match(/\/(video|photo)\/(\d+)(?:[/?#]|$)/);
    const photo = !player && !video && Core.photoURL(img?.currentSrc || img?.src);
    const isMedia = Boolean(player || video || isVideoPoster || photo || (slot && target.closest('a[href]')));
    const context = {postId, index:isMedia && slot ? Number(slot[2]) : null, mediaUrl, poster, photo:photo || '', pageUrl, at:Date.now()};
    if (anchor) {
      anchor.article = article;
      anchor.media = video || img || player || target;
    }
    const post = posts.get(postId);
    if (isMedia) {
      const item = post && Core.selectContextItem(post, context, !!(mediaUrl || poster));
      const gif = mediaUrl?.includes('/tweet_video/') || poster.includes('/tweet_video_thumb/');
      context.type = photo ? 'photo' : item?.type || (gif ? 'animated_gif' : slot?.[1] === 'photo' && !player && !video ? 'photo' : 'video');
      if (!context.index && article && context.type === 'animated_gif' && Core.nativeGifURL(mediaUrl)) {
        const videos = [...article.querySelectorAll('video')].filter(node => node.closest('article') === article);
        if (videos.every(node => Core.nativeGifURL(node.currentSrc || node.src))) context.gifIndex = videos.indexOf(video) + 1;
      }
    }
    return context;
  }

  // A hover layer can be destroyed as soon as the pointer moves into the menu.
  // Remember the media itself. Never look up the old screen coordinates after scrolling.
  function sameMedia(before, after) {
    if (before.type !== after.type || (before.postId && before.postId !== after.postId)) return false;
    if (before.index && after.index && before.index !== after.index) return false;
    const path = url => url && new URL(url).pathname.replace(/\.(?:jpg|jpeg|png|webp)$/i,'');
    let matched = false;
    for (const key of ['photo','mediaUrl','poster']) {
      if (!before[key] || !after[key]) continue;
      if (path(before[key]) !== path(after[key])) return false;
      matched = true;
    }
    return matched;
  }

  function verifySelection(selection, anchor) {
    if (selection.pageUrl !== location.href || Date.now()-selection.at >= 120000) return null;
    const {article,media} = anchor;
    const live = media.isConnected && media.closest(postSelector) === article;
    const hasSource = selection.photo || selection.poster || selection.mediaUrl;
    if (!live && (!hasSource || !selection.postId || !article)) return null;
    // A replacement article must identify the same post AND the exact attachment.
    const scope = article?.isConnected ? article : document;
    const nodes = live ? [media] : scope.querySelectorAll('video,img[src^="https://pbs.twimg.com/"]');
    let result;
    for (const node of nodes) {
      if (!live && article.isConnected && node.closest(postSelector) !== article) continue;
      const fresh = mediaContext(node);
      if (!fresh.type || (selection.postId && fresh.postId !== selection.postId)) continue;
      if (hasSource ? !sameMedia(selection,fresh) : !live || selection.type !== fresh.type) continue;
      if (result) return null;
      result = {...selection, postId:selection.postId || fresh.postId,
        poster:selection.poster || fresh.poster, mediaUrl:selection.mediaUrl || fresh.mediaUrl};
    }
    return result;
  }

  window.addEventListener('contextmenu', event => {
    if (!active()) return;
    stopWatching?.();
    controls?.remove();
    refreshBatch = null;
    clicked = null;
    if (!event.isTrusted || !(event.target instanceof Element) || event.target.closest('input, textarea, [contenteditable="true"]')) return;
    const anchor = {};
    clicked = mediaContext(event.target,event.clientX,event.clientY,anchor);
    if (event.shiftKey || (!clicked.type && !anchor.article?.querySelector('video'))) return;
    watchSiteMenu(event, clicked, anchor);
  }, {capture:true, signal});

  function watchSiteMenu(event, context, selectionAnchor) {
    const existing = new Map([...document.querySelectorAll(menuSelector)].map(node => [node,node.getBoundingClientRect()]));
    const anchor = event.target.getBoundingClientRect();
    const x = event.clientX ?? anchor.left;
    const y = event.clientY ?? anchor.bottom;
    const changed = new Set();
    const compact = new Set();
    const copy = /^(copy (video|gif) address|复制(视频|动图|GIF)(地址|链接)|複製(影片|動圖|GIF)(網址|連結|地址))$/i;
    const isCopy = row => copy.test(row.textContent.trim().replace(/\s+/g,' '));
    let frame;
    function inspect() {
      frame = 0;
      if (!active()) return;
      if (location.href!==context.pageUrl) { stopWatching?.(); return; }
      if (controls?.isConnected) { changed.clear(); refreshBatch?.(); return; }
      if (!context.type) {
        if (!event.defaultPrevented || !event.target.isConnected || !context.postId) return;
        const fresh = mediaContext(event.target,x,y,selectionAnchor);
        if (!fresh.type || fresh.postId!==context.postId) return;
        Object.assign(context,fresh);
      }
      const menus = new Set(document.querySelectorAll(menuSelector));
      // A menu can be mounted before layout or reused without any childList mutation.
      // Keep local candidates and retry only during this right-click's short lifetime.
      for (const menu of compact) {
        if (menu.isConnected) menus.add(menu);
        else compact.delete(menu);
      }
      for (const row of document.querySelectorAll('[role="menuitem"]')) {
        if (!row.closest(menuSelector) && isCopy(row)) changed.add(row);
      }
      // Some compact menus lack ARIA roles. Only accept known media actions
      // in newly rendered, nearby elements. Ignore unrelated popovers.
      for (const root of changed) {
        if (!root.isConnected || root.childElementCount>24 || root===document.body || root===document.documentElement) continue;
        const rows = [root,...root.querySelectorAll('button,[role="button"],[role="menuitem"],span,div:only-child')];
        for (const row of rows) {
          if (!isCopy(row)) continue;
          let parent=(row.closest('button,[role="button"],[role="menuitem"]')||row).parentElement;
          for (let i=0; parent && i<5 && parent!==document.body; i++,parent=parent.parentElement) {
            if (parent.matches(menuSelector) || parent.querySelectorAll('button,[role="button"],[role="menuitem"]').length>=2 ||
                /copy link at current time|post video|复制当前时间|複製目前時間/i.test(parent.innerText)) {
              compact.add(parent);
              menus.add(parent);
              break;
            }
          }
        }
      }
      changed.clear();
      for (const menu of menus) {
        if (menu.closest('[aria-hidden="true"],[hidden]')) continue;
        const first=menu.querySelector('[role="menuitem"],button,[role="button"]') || menu.firstElementChild;
        if (!first || first.closest('.xgif-site-actions')) continue;
        if (menu.matches(menuSelector) && !menu.querySelector('[role="menuitem"]') &&
            !/video|gif|视频|影片|动图|動圖/i.test(menu.innerText)) continue;
        const rect=menu.getBoundingClientRect(), before=existing.get(menu);
        if (before?.width && before.height && rect.left===before.left && rect.top===before.top &&
            ![...menu.querySelectorAll('[role="menuitem"],button')].some(isCopy)) continue;
        if (!rect.width || !rect.height || rect.width>560 || rect.height>650 ||
            x<rect.left-48 || x>rect.right+48 || y<rect.top-48 || y>rect.bottom+48) continue;
        if ((!event.defaultPrevented || context.type==='photo') &&
            !/video|gif|视频|影片|动图|動圖|image|photo|图片|圖片/i.test(menu.innerText)) continue;
        menu.querySelector('.xgif-site-actions')?.remove();
        addCommands(menu,first,context,selectionAnchor);
        break;
      }
    }
    const observer = new MutationObserver(records=>{
      if (controls?.isConnected) return;
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element && changed.size<40) changed.add(node);
        }
      }
      if (!frame) frame=requestAnimationFrame(inspect);
    });
    observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['style','hidden','aria-hidden','role']});
    const cancel=()=>stopWatching?.();
    window.addEventListener('pointerdown',cancel,true);
    const retries = [60,180,450,950,1600].map(delay=>setTimeout(()=>{
      // Native GIF players can acquire their source after the X menu appears.
      if (!frame && (!controls?.isConnected || context.type==='animated_gif')) frame=requestAnimationFrame(inspect);
    },delay));
    const timer=setTimeout(cancel,1800);
    stopWatching=()=>{
      window.removeEventListener('pointerdown',cancel,true);
      observer.disconnect();
      cancelAnimationFrame(frame);
      retries.forEach(clearTimeout);
      clearTimeout(timer);
      stopWatching=null;
    };
    frame=requestAnimationFrame(inspect);
  }

  // A fresh tab may only have the individual native GIF players. Never combine
  // separate articles, quotes, mixed grids or duplicate/recycled player URLs.
  function gifGrid(context, article) {
    if (!article?.isConnected || !context.postId || context.type !== 'animated_gif') return null;
    const videos = [...article.querySelectorAll('video')].filter(v=>v.closest(postSelector)===article);
    if (videos.length<2 || videos.length>4) return null;
    if ([...article.querySelectorAll('a[href*="/photo/"]')].some(a=>a.closest(postSelector)===article)) return null;
    const paths = new Set(), items = [];
    for (const video of videos) {
      const owner = video.closest('a[href*="/status/"]');
      const url = Core.nativeGifURL(video.currentSrc || video.src || video.querySelector('source')?.src);
      const poster = Core.imageURL(video.poster);
      if (!url || !poster.startsWith('https://pbs.twimg.com/tweet_video_thumb/') ||
          (owner && Core.postId(owner.href)!==context.postId) ||
          video.closest('[data-testid="quoteTweet"]')) return null;
      const path = new URL(url).pathname;
      if (paths.has(path)) return null;
      paths.add(path);
      items.push({url,poster});
    }
    // Search cards can have a plain permalink or only an analytics link, with no time element.
    const links = [...article.querySelectorAll('a[href*="/status/"]')].filter(a=>
      a.closest(postSelector)===article && Core.postId(a.href));
    if (links.some(a=>Core.postId(a.href)!==context.postId)) return null;
    const link = links.find(a=>a.querySelector('time')) || links[0];
    if (!link && Core.postId(location.href)!==context.postId) return null;
    if (!items.some(item=>item.url===context.mediaUrl || item.poster===context.poster)) return null;
    const author = link?.pathname.split('/')[1];
    return {author:author && author!=='i' ? author : 'x',items};
  }

  function addCommands(menu, original, context, selectionAnchor) {
    const commands = [];
    if (context.type === 'photo') commands.push(['xgif-photo','downloadImage']);
    else if (context.type === 'animated_gif') commands.push(['xgif-save','downloadGif'],['xgif-trim','trimGif']);
    else {
      commands.push(['xgif-convert','convertGif'],['xgif-save','downloadMp4']);
      const post=posts.get(context.postId);
      const item=post && Core.selectContextItem(post,context);
      if (!item || item.duration<=Core.DEFAULTS.maxSeconds) commands.push(['xgif-trim','trimVideo']);
    }
    let batch, choose, grid;

    const group = document.createElement('div');
    group.className = 'xgif-site-actions';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label',t('extensionActions'));
    const textStyle = getComputedStyle(original.querySelector('span') || original);
    group.style.fontFamily = textStyle.fontFamily;
    group.style.fontSize = textStyle.fontSize;
    group.style.fontWeight = textStyle.fontWeight;
    group.style.color = textStyle.color;
    function appendCommand(command,label) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.textContent = t(label);
      button.addEventListener('click', async event => {
        if (!event.isTrusted || !active()) return;
        stopWatching?.();
        const verified = verifySelection(context,selectionAnchor);
        if (!verified) { showStatus(t('postChanged')); return; }
        if (!verified.postId) { showStatus(t('missingPost')); return; }
        if ((command==='xgif-batch'||command==='xgif-choose') && grid && !posts.has(verified.postId)) {
          const fresh = gifGrid(verified,selectionAnchor.article);
          if (!fresh || JSON.stringify(fresh.items)!==JSON.stringify(grid.items)) {
            showStatus(t('postChanged'));
            return;
          }
          verified.gifGrid = fresh;
        }
        menu.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', code:'Escape', bubbles:true}));
        group.remove();
        const actionId = crypto.randomUUID();
        pendingActions.set(actionId,verified);
        try {
          const result = await chrome.runtime.sendMessage({type:'CONTEXT_ACTION', command, context:{...verified,actionId}});
          if (active() && !result?.ok) showStatus(result?.error || t('connection'));
        } catch (error) { if (active(error)) showStatus(t('refreshPage')); }
        finally { pendingActions.delete(actionId); }
      });
      group.append(button);
      return button;
    }
    for (const [command,label] of commands) appendCommand(command,label);
    refreshBatch = () => {
      const post = posts.get(context.postId);
      // Keep the original snapshot until the click; a swapped tile must cancel the action.
      if (!post && !grid) grid = gifGrid(context,selectionAnchor.article);
      const available = post ? post.items.length > 1 : !!grid;
      if (available && !batch) batch = appendCommand('xgif-batch','downloadAll');
      if (available && !choose) choose = appendCommand('xgif-choose','chooseMedia');
      if (!available && choose) { choose.remove(); choose=null; }
      if (!available && batch) { batch.remove(); batch = null; }
    };
    refreshBatch();
    const items = () => [...menu.querySelectorAll('[role="menuitem"],button,[role="button"]')];
    group.addEventListener('keydown', event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const rows = items();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      rows[(rows.indexOf(event.target)+direction+rows.length)%rows.length]?.focus();
      event.preventDefault();
      event.stopPropagation();
    });
    menu.append(group);
    controls = group;
  }

  function showStatus(message, settings=false) {
    clearTimeout(dismiss);
    if (!status?.isConnected) {
      status = document.createElement('div');
      status.className = 'xgif-status';
      status.setAttribute('role', 'status');
      document.documentElement.append(status);
    }
    status.textContent = message;
    if (settings) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = t('settings');
      button.addEventListener('click', event => {
        if (event.isTrusted) void notify({type:'OPEN_CONTEXT_SETTINGS'});
      });
      status.append(button);
    }
    dismiss = setTimeout(() => status.remove(), settings ? 15000 : 6500);
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (!active() || sender.id !== chrome.runtime.id) return;
    if (message.type === 'VERIFY_ACTION') {
      const selection = pendingActions.get(message.actionId);
      respond(selection?.pageUrl === location.href ? {pageUrl:location.href,postId:selection.postId} : null);
      return;
    }
    if (message.type === 'GET_CONTEXT') {
      const current = clicked;
      clicked = null;
      respond(current?.pageUrl === location.href && Date.now() - current.at < 120000 ? current : null);
    }
    if (message.type === 'READ_POST_MEDIA') {
      const post = posts.get(message.postId);
      // A partial post can be present without the clicked attachment.
      window.postMessage({source:'xgif-replay-v1', postId:message.postId, rescan:message.rescan===true}, location.origin);
      respond(post || null);
    }
    if (message.type === 'SHOW_CONTEXT_STATUS') {
      showStatus(String(message.text || '').slice(0, 300), message.settings === true);
      respond(true);
    }
  });
})();
