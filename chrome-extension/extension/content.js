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
  let clicked;
  let stopWatching;
  let controls;
  let status;
  let dismiss;

  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.source !== 'xgif-media-v1') return;
    const candidate = Core.cleanPost(event.data.post);
    if (!candidate) return;
    const post = Core.mergePost(posts.get(candidate.id), candidate);
    posts.delete(post.id);
    posts.set(post.id, post);
    if (posts.size > 100) posts.delete(posts.keys().next().value);
    chrome.runtime.sendMessage({type:'MEDIA_FOUND', post}).catch(() => {});
  });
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

  function mediaContext(target,x,y) {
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

  window.addEventListener('contextmenu', event => {
    stopWatching?.();
    controls?.remove();
    clicked = null;
    if (!event.isTrusted || !(event.target instanceof Element) || event.target.closest('input, textarea, [contenteditable="true"]')) return;
    clicked = mediaContext(event.target,event.clientX,event.clientY);
    if (!clicked?.type || event.shiftKey) return;
    watchSiteMenu(event, clicked);
  }, true);

  function watchSiteMenu(event, context) {
    const existing = new Map([...document.querySelectorAll(menuSelector)].map(node => [node,node.getBoundingClientRect()]));
    const anchor = event.target.getBoundingClientRect();
    const x = event.clientX ?? anchor.left;
    const y = event.clientY ?? anchor.bottom;
    const changed = new Set();
    let frame;
    function inspect() {
      frame = 0;
      if (location.href!==context.pageUrl) { stopWatching?.(); return; }
      if (controls?.isConnected) { changed.clear(); return; }
      const menus = new Set(document.querySelectorAll(menuSelector));
      // Some compact menus lack ARIA roles. Only accept known media actions
      // in newly rendered, nearby elements. Ignore unrelated popovers.
      const copy = /^(copy (video|gif) address|复制(视频|动图|GIF)(地址|链接)|複製(影片|動圖|GIF)(網址|連結|地址))$/i;
      for (const root of changed) {
        if (!root.isConnected || root.childElementCount>24 || root===document.body || root===document.documentElement) continue;
        const rows = [root,...root.querySelectorAll('button,[role="button"],[role="menuitem"],span,div:only-child')];
        for (const row of rows) {
          if (!copy.test(row.textContent.trim().replace(/\s+/g,' '))) continue;
          let parent=(row.closest('button,[role="button"],[role="menuitem"]')||row).parentElement;
          for (let i=0; parent && i<5 && parent!==document.body; i++,parent=parent.parentElement) {
            if (parent.matches(menuSelector) || parent.querySelectorAll('button,[role="button"],[role="menuitem"]').length>=2 ||
                /copy link at current time|post video|复制当前时间|複製目前時間/i.test(parent.innerText)) {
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
        if (before?.width && before.height && rect.left===before.left && rect.top===before.top) continue;
        if (!rect.width || !rect.height || rect.width>560 || rect.height>650 ||
            x<rect.left-48 || x>rect.right+48 || y<rect.top-48 || y>rect.bottom+48) continue;
        if ((!event.defaultPrevented || context.type==='photo') &&
            !/video|gif|视频|影片|动图|動圖|image|photo|图片|圖片/i.test(menu.innerText)) continue;
        menu.querySelector('.xgif-site-actions')?.remove();
        addCommands(menu,first,context,event.target,x,y);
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
    const timer=setTimeout(cancel,1800);
    stopWatching=()=>{window.removeEventListener('pointerdown',cancel,true);observer.disconnect();cancelAnimationFrame(frame);clearTimeout(timer);stopWatching=null;};
    frame=requestAnimationFrame(inspect);
  }

  function addCommands(menu, original, context, targetNode, xPos, yPos) {
    const commands = [];
    if (context.type === 'photo') commands.push(['xgif-photo','downloadImage']);
    else if (context.type === 'animated_gif') commands.push(['xgif-save','downloadGif']);
    else commands.push(['xgif-convert','convertGif'],['xgif-save','downloadMp4']);
    if (posts.get(context.postId)?.items.length > 1) commands.push(['xgif-batch','downloadAll']);

    const group = document.createElement('div');
    group.className = 'xgif-site-actions';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label',t('extensionActions'));
    const textStyle = getComputedStyle(original.querySelector('span') || original);
    group.style.fontFamily = textStyle.fontFamily;
    group.style.fontSize = textStyle.fontSize;
    group.style.fontWeight = textStyle.fontWeight;
    group.style.color = textStyle.color;
    for (const [command, label] of commands) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.textContent = t(label);
      button.addEventListener('click', async event => {
        if (!event.isTrusted) return;
        stopWatching?.();
        if (context.pageUrl !== location.href || !targetNode.isConnected) { showStatus(t('postChanged')); return; }
        if (!context.postId) {
          const refreshed=mediaContext(targetNode, xPos, yPos);
          if (!refreshed?.postId || refreshed.type!==context.type || refreshed.poster!==context.poster) {
            showStatus(t('missingPost')); return;
          }
          context=refreshed;
        }
        menu.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', code:'Escape', bubbles:true}));
        group.remove();
        try {
          const result = await chrome.runtime.sendMessage({type:'CONTEXT_ACTION', command, context});
          if (!result?.ok) showStatus(result?.error || t('connection'));
        } catch { showStatus(t('refreshPage')); }
      });
      group.append(button);
    }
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
        if (event.isTrusted) chrome.runtime.sendMessage({type:'OPEN_CONTEXT_SETTINGS'}).catch(() => {});
      });
      status.append(button);
    }
    dismiss = setTimeout(() => status.remove(), settings ? 15000 : 6500);
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === 'GET_CONTEXT') {
      const current = clicked;
      clicked = null;
      respond(current?.pageUrl === location.href && Date.now() - current.at < 120000 ? current : null);
    }
    if (message.type === 'READ_POST_MEDIA') {
      const post = posts.get(message.postId);
      if (!post) window.postMessage({source:'xgif-replay-v1', postId:message.postId}, location.origin);
      respond(post || null);
    }
    if (message.type === 'SHOW_CONTEXT_STATUS') {
      showStatus(String(message.text || '').slice(0, 300), message.settings === true);
      respond(true);
    }
  });
})();
