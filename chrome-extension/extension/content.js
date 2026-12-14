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
    posts.set(post.id, post);
    if (posts.size > 100) posts.delete(posts.keys().next().value);
    chrome.runtime.sendMessage({type:'MEDIA_FOUND', post}).catch(() => {});
  });
  window.postMessage({source:'xgif-replay-v1'}, location.origin);

  function mediaContext(target) {
    const article = target.closest('article');
    const mediaLink = target.closest('a[href]')?.href;
    const permalink = article && [...article.querySelectorAll('a[href*="/status/"]')]
      .find(link => link.querySelector('time'))?.href;
    const pageUrl = location.href;
    const postId = Core.postId(mediaLink) || Core.postId(permalink) || Core.postId(pageUrl);
    if (!postId) return null;

    const slot = [mediaLink, pageUrl].find(url => Core.postId(url) === postId && /\/(?:video|photo)\/\d+(?:[/?#]|$)/.test(url))
      ?.match(/\/(video|photo)\/(\d+)(?:[/?#]|$)/);
    const player = target.closest(playerSelector);
    const video = target.closest('video') || player?.querySelector('video');
    const photoBox = target.closest('[data-testid="tweetPhoto"]');
    const photoLink = target.closest('a[href*="/photo/"]');
    // Some X photo tiles place the full-size link over a separate preview.
    const previews = Core.postId(photoLink?.href) === postId
      ? photoLink.previousElementSibling?.querySelectorAll('img[src^="https://pbs.twimg.com/media/"]')
      : null;
    const linkedPreview = previews?.length === 1 ? previews[0] : null;
    const img = target.closest('img') || photoBox?.querySelector('img') || photoLink?.querySelector('img') || linkedPreview;
    const poster = Core.imageURL(video?.poster || player?.querySelector('img')?.src || img?.src);
    const mediaUrl = Core.mediaURL(video?.currentSrc || video?.src || video?.querySelector('source')?.src);
    const photo = !player && !video && Core.photoURL(img?.currentSrc || img?.src);
    const isMedia = Boolean(player || video || photo || (slot && target.closest('a[href]')));
    const context = {postId, index:isMedia && slot ? Number(slot[2]) : null, mediaUrl, poster, photo:photo || '', pageUrl, at:Date.now()};
    const post = posts.get(postId);
    if (isMedia) {
      const item = post && Core.selectContextItem(post, context);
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
    clicked = mediaContext(event.target);
    if (!clicked?.type || event.shiftKey) return;
    watchSiteMenu(event, clicked);
  }, true);

  function watchSiteMenu(event, context) {
    const existing = new Map([...document.querySelectorAll(menuSelector)].map(node => [node,node.getBoundingClientRect()]));
    const anchor = event.target.getBoundingClientRect();
    const x = event.clientX || anchor.left;
    const y = event.clientY || anchor.bottom;
    const observer = new MutationObserver(() => {
      if (!event.defaultPrevented) return;
      for (const menu of document.querySelectorAll(menuSelector)) {
        const original = menu.querySelector('[role="menuitem"]');
        if (!original) continue;
        const rect = menu.getBoundingClientRect();
        const before = existing.get(menu);
        if (before?.width && before.height && rect.left === before.left && rect.top === before.top) continue;
        if (!rect.width || !rect.height || x < rect.left-32 || x > rect.right+32 || y < rect.top-32 || y > rect.bottom+32) continue;
        stopWatching();
        addCommands(menu, original, context);
        break;
      }
    });
    observer.observe(document.documentElement, {subtree:true, childList:true, attributes:true, attributeFilter:['style','hidden','aria-hidden']});
    const timer = setTimeout(() => stopWatching?.(), 350);
    stopWatching = () => { observer.disconnect(); clearTimeout(timer); stopWatching = null; };
  }

  function addCommands(menu, original, context) {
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
        if (!event.isTrusted || context.pageUrl !== location.href) return;
        menu.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', code:'Escape', bubbles:true}));
        group.remove();
        try {
          const result = await chrome.runtime.sendMessage({type:'CONTEXT_ACTION', command, context});
          if (!result?.ok) showStatus(result?.error || t('connection'));
        } catch { showStatus(t('refreshPage')); }
      });
      group.append(button);
    }
    const items = () => [...menu.querySelectorAll('[role="menuitem"]')];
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
