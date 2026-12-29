const {chromium}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const https=require('node:https');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results');
fs.mkdirSync(out,{recursive:true});
const ffmpeg=process.env.FFMPEG_PATH||'ffmpeg';
const clip=path.join(out,'sample.mp4');
const made=spawnSync(ffmpeg,['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=96x64:rate=8','-t','1.25','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',clip],{encoding:'utf8'});
if(made.status!==0)throw new Error('Set FFMPEG_PATH to a working FFmpeg executable. '+made.stderr);
const media=fs.readFileSync(clip),postId='1234567890123456789',videoPost='1234567890123456790',deniedPost='1234567890123456791',mixedPost='1234567890123456792',oversizePost='1234567890123456793';
const delayedPost='1234567890123456794',detailOnlyPost='1234567890123456795';
const directGifPost='1234567890123456796', blockedGifPost='1234567890123456797';
const embeddedVideoPost='1234567890123456798', embeddedBlockedPost='1234567890123456799';
const photoFixture=spawnSync(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=size=640x360','-frames:v','1','-c:v','png','-f','image2pipe','-'],{encoding:null});
if(photoFixture.status!==0)throw new Error('Could not generate test PNG. '+photoFixture.stderr);
const original=photoFixture.stdout;
const preview=fs.readFileSync(path.join(root,'extension/icons/32.png'));
const typesFor = id => [postId,delayedPost,directGifPost].includes(id) ? Array(4).fill('animated_gif') : id===blockedGifPost ? ['animated_gif'] : id===mixedPost ? ['photo','video','animated_gif'] : id===oversizePost ? ['photo','video'] : ['video'];
const sampleName = (id,i) => id===deniedPost?'denied':id===oversizePost?`oversize${i}`:`example${i}`;
const poster = (type,i,id) => `https://pbs.twimg.com/${type==='photo'?'media':type==='video'?'ext_tw_video_thumb':'tweet_video_thumb'}/${sampleName(id,i)}.${type==='photo'?'png':'jpg'}`;
function fixture(id){return {data:{tweetResult:{result:{__typename:'Tweet',rest_id:id,core:{user_results:{result:{legacy:{screen_name:'example'}}}},legacy:{full_text:'Test media',extended_entities:{media:typesFor(id).map((type,i)=>({type,id_str:`item${i}`,original_info:{width:96,height:64},media_url_https:poster(type,i,id),...(id===blockedGifPost?{allow_download:false}:{}),video_info:{duration_millis:1250,variants:[{content_type:'video/mp4',bitrate:128000,url:`https://video.twimg.com/${type==='video'?'ext_tw_video':'tweet_video'}/${sampleName(id,i)}.mp4`}]}}))}}}}}};}
function embeddedFixture(id) {
  const {rest_id,core,legacy} = fixture(id).data.tweetResult.result;
  const media = legacy.extended_entities.media.map(item=>({
    ...item, allow_download_status:{allow_download:id!==embeddedBlockedPost},
  }));
  return {data:{tweet_result_by_rest_id:{result:{__typename:'Tweet',rest_id,core,text:'Test media',media_entities2:media}}}};
}
const reports=[];
function pass(name){reports.push(name);console.log('PASS:',name);}
function decodeGif(filename,minFrames=10){
  const bytes=fs.readFileSync(filename);assert.ok(['GIF87a','GIF89a'].includes(bytes.subarray(0,6).toString()));assert.equal(bytes.readUInt16LE(6),96);assert.equal(bytes.readUInt16LE(8),64);
  const result=spawnSync(ffmpeg,['-v','error','-i',filename,'-f','framemd5','-'],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);
  const frames=result.stdout.split('\n').filter(line=>line&&!line.startsWith('#'));assert.ok(frames.length>=minFrames,frames.length);
  const hashes=frames.map(line=>line.split(',').at(-1).trim());assert.ok(new Set(hashes).size>1,'GIF must contain actual moving decoded frames');
  return {bytes:bytes.length,frames:frames.length};
}
(async()=>{
  const key=path.join(out,'test-key.pem'),cert=path.join(out,'test-cert.pem');
  if(!fs.existsSync(cert)){
    const openssl=process.env.OPENSSL_PATH||'C:/software/Git/usr/bin/openssl.exe';
    const generated=spawnSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=video.twimg.com','-days','2'],{encoding:'utf8',env:{...process.env,MSYS_NO_PATHCONV:'1'}});
    if(generated.status!==0)throw new Error('Set OPENSSL_PATH to generate the local HTTPS test certificate. '+generated.stderr);
  }
  let flakyRequests=0, deniedRequests=0, pairReads=0;
  const big=spawnSync(ffmpeg,['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=480x320:rate=15','-t','2.4','-c:v','libx264','-pix_fmt','yuv420p','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']);
  assert.equal(big.status,0);
  const server=https.createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},(request,response)=>{
    if(request.url.includes('/paired.mp4')){
      pairReads++;
      response.writeHead(200,{'content-type':'video/mp4','content-length':big.stdout.length,'access-control-allow-origin':'*'});
      response.end(big.stdout);return;
    }
    if(request.url.includes('flaky.mp4') && ++flakyRequests===1){response.writeHead(503,{'access-control-allow-origin':'*'});response.end();return;}
    if(request.url.includes('denied')){if(request.url.includes('denied.mp4'))deniedRequests++;response.writeHead(403,{'access-control-allow-origin':'*'});response.end('expired');return;}
    if(request.url.includes('oversize') && !request.url.includes('name=small')){
      const bytes=Buffer.alloc(2*1024*1024);
      response.writeHead(200,{'content-type':request.url.startsWith('/media/')?'image/png':'video/mp4','content-length':bytes.length,'access-control-allow-origin':'*'});
      response.end(bytes);return;
    }
    if(request.url.includes('_thumb/')){
      response.writeHead(200,{'content-type':'image/png','content-length':original.length,'access-control-allow-origin':'*'});
      response.end(original);return;
    }
    if(request.url.startsWith('/media/')){
      const bytes=new URL(request.url,'https://pbs.twimg.com').searchParams.get('name')==='orig'?original:preview;
      response.writeHead(200,{'content-type':'image/png','content-length':bytes.length,'access-control-allow-origin':'*'});response.end(bytes);return;
    }
    response.writeHead(200,{'content-type':'video/mp4','content-length':media.length,'access-control-allow-origin':'*'});response.end(media);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const context=await chromium.launchPersistentContext(fs.mkdtempSync(path.join(out,'profile-')),{channel:'chromium',headless:true,acceptDownloads:true,
    args:[`--disable-extensions-except=${path.join(root,'extension')}`,`--load-extension=${path.join(root,'extension')}`,'--lang=en-US','--ignore-certificate-errors','--no-proxy-server',`--host-resolver-rules=MAP video.twimg.com 127.0.0.1:${server.address().port}, MAP pbs.twimg.com 127.0.0.1:${server.address().port}`]});
  const errors=[];context.on('weberror',error=>{errors.push(error.error().message);console.log('Browser error:',error.error().stack);});
  try{
    let worker=context.serviceWorkers()[0];if(!worker)worker=await context.waitForEvent('serviceworker');
    const id=new URL(worker.url()).host,base=`chrome-extension://${id}`;
    assert.equal(await worker.evaluate(()=>chrome.i18n.getMessage('extName')),'LoopPerch - X GIF Downloader & Video to GIF');
    assert.equal(await worker.evaluate(()=>chrome.i18n.getMessage('queuedCount',['3'])),'Queued 3 item(s).');
    const control=await context.newPage();await control.goto(`${base}/app.html?panel=1`);
    const keeper=await context.newPage();
    const cdp=await context.newCDPSession(keeper);await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:path.join(out,'downloads'),eventsEnabled:true});
    await context.route('https://x.com/**',async route=>{
      const url=new URL(route.request().url());
      if(url.pathname.includes('/i/api/graphql/')){await route.fulfill({json:fixture(url.searchParams.get('post')||postId)});return;}
      const current=url.pathname.match(/\/status\/(\d+)/)?.[1]||url.searchParams.get('post')||postId;
      // Synthetic media models the player structure observed on X in @thumbsupdotfun's post.
      // https://x.com/thumbsupdotfun/status/2131947233675256262 (observed 2026-12-14).
      const layout = url.searchParams.get('layout');
      const images = ['video-overlay','embedded-video'].includes(layout)
        ? `<div role="group" aria-label="Video" data-type="video"><div style="width:240px;height:135px;position:relative">
             <video width="240" height="135" poster="${poster('video',0,current)}"></video>
             <div id="playback-overlay" style="position:absolute;inset:0"></div>
           </div></div>`
        : typesFor(current).map((type,i) => {
          const previewUrl = poster(type,i,current);
          // GIF tile structure from @liutx0312, observed on X on 2026-12-14.
          // https://x.com/liutx0312/status/2127814617355448481
          if (layout === 'gif-grid' && type === 'animated_gif') {
            const source = [directGifPost,blockedGifPost].includes(current)
              ? `src="https://video.twimg.com/tweet_video/${sampleName(current,i)}.mp4" preload="none"`
              : '';
            return `<div data-type="${type}" style="display:inline-block;position:relative">
              <video width="96" height="64" poster="${previewUrl}" ${source}></video>
              <div style="position:absolute;inset:0"><button aria-label="GIF controls ${i+1}">GIF</button></div>
            </div>`;
          }
          // Photo preview and separate link from NASA Webb Telescope on X, observed on 2026-12-14.
          // https://x.com/NASAWebb/status/1546621080298835970
          if (layout === 'photo-link' && type === 'photo') {
            return `<div style="width:96px;height:64px;position:relative">
              <div><img alt="Media ${i+1}" width="96" height="64" src="${previewUrl}?name=small"></div>
              <a aria-label="Open media ${i+1}" href="/example/status/${current}/photo/${i+1}" style="position:absolute;inset:0"></a>
            </div>`;
          }
          return `<div data-testid="${type==='photo'?'tweetPhoto':'videoPlayer'}" data-type="${type}"><img alt="Media ${i+1}" width="96" height="64" src="${previewUrl}?name=small"></div>`;
        }).join('');
      // Self-removing inline payload format observed in @thumbsupdotfun's public post, 2026-12-14.
      // https://x.com/thumbsupdotfun/status/2131947233675256262
      const embedded = layout === 'embedded-video'
        ? `<script>(() => {
            const messagesBeforeDehydration = [{requestId:0,value:${JSON.stringify(JSON.stringify(embeddedFixture(current)))}}];
            document.currentScript.remove();
          })();</script>`
        : '';
      await route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>X fixture</title>
        ${embedded}<style>#site-menu { border-radius: 12px; overflow: hidden; font: 700 14px system-ui; }
        #site-menu > button { display: block; width: 100%; border: 0; padding: 12px 16px; text-align: start; background: transparent; color: inherit; font: inherit; }</style></head>
        <body><article data-testid="tweet"><a href="/example/status/${current}"><time>Today</time></a>${images}</article>
        <script>
          function closeMenu() { document.querySelector('#site-menu')?.remove(); }
          document.addEventListener('keydown', event => { if (event.key === 'Escape') closeMenu(); });
          document.addEventListener('pointerdown', event => { if (!event.target.closest('#site-menu')) closeMenu(); });
          window.addEventListener('contextmenu', event => {
            const player = event.target.closest('[data-type="video"], [data-type="animated_gif"]');
            if (!player) return;
            event.preventDefault();
            closeMenu();
            const menu = document.createElement('div');
            menu.id = 'site-menu'; menu.setAttribute('role','menu'); menu.setAttribute('aria-label','Site media actions');
            menu.style.cssText = 'position:fixed;background:#15202b;color:#f7f9f9;z-index:1;left:'+event.clientX+'px;top:'+event.clientY+'px';
            const labels = player.dataset.type === 'animated_gif' ? ['Copy Gif Address'] : ['Copy video address','Copy link at current time','Post Video'];
            for (const label of labels) {
              const button = document.createElement('button'); button.setAttribute('role','menuitem'); button.textContent = label;
              button.addEventListener('click', () => { document.body.dataset.siteClick = label; closeMenu(); }); menu.append(button);
            }
            document.body.append(menu);
          }, true);
          window.loadTestMedia = () => fetch('/i/api/graphql/test/TweetDetail?post=${current}').then(r=>r.json());
          if (${url.pathname !== '/home' && current !== directGifPost && layout !== 'embedded-video'}) window.loadTestMedia();
        </script></body></html>`});
    });
    await context.route('https://video.twimg.com/**',route=>route.request().url().includes('denied')?route.fulfill({status:403,body:'expired'}):route.fulfill({contentType:'video/mp4',headers:{'access-control-allow-origin':'*','content-length':String(media.length)},body:media}));
    const x=await context.newPage();await x.goto(`https://x.com/i/status/${postId}?layout=gif-grid`);
    await control.goto(`${base}/app.html?panel=1&post=${postId}`);await control.locator('.media-row').nth(3).waitFor();
    assert.equal(await control.locator('.media-row').count(),4);pass('capture page responses and list all four GIFs');
    assert.equal(await x.locator('article button').count(),4);
    async function menu(page, locator, label) {
      await locator.click({button:'right'});
      await page.getByRole('menu',{name:'Site media actions'}).getByRole('menuitem',{name:label,exact:true}).click();
    }
    async function waitDownloads(after, count) {
      const limit = Date.now()+60000;
      while (Date.now()<limit) {
        const jobs = await worker.evaluate(async ({after}) => {
          const {jobs = []} = await chrome.storage.session.get('jobs');
          return jobs.slice(after);
        }, {after});
        assert.ok(!jobs.some(job=>job.status==='error'),JSON.stringify(jobs));
        if (jobs.length===count && jobs.every(job=>job.status==='done')) return jobs;
        await new Promise(resolve=>setTimeout(resolve,200));
      }
      throw new Error('Timed out waiting for right-click downloads');
    }
    // Regression based on the user's timeline screenshot: three native actions on a portrait clip.
    // The overlay, timing and markup are simulated, not copied from a live X response.
    const feed = await context.newPage();
    const feedId='1234567890123456900';
    await feed.goto(`https://x.com/home?post=${feedId}&layout=video-overlay`);
    await feed.evaluate(id=>{
      const article=document.querySelector('article');
      article.querySelector('a').remove();
      article.insertAdjacentHTML('beforeend','<a href="/example/status/'+id+'/analytics">Views</a>');
      const player=article.querySelector('[data-type]');
      player.removeAttribute('role');
      const video=player.querySelector('video');
      const wrapper=document.createElement('div');
      video.replaceWith(wrapper);wrapper.append(video);
      video.poster='https://pbs.twimg.com/ext_tw_video_thumb/'+id+'/pu/img/portrait.jpg';
      const original=Element.prototype.append;
      document.body.append=function(node){
        if(node.id!=='site-menu')return original.call(this,node);
        node.removeAttribute('role');
        node.querySelectorAll('button').forEach(button=>button.removeAttribute('role'));
        node.style.left='12px';
        setTimeout(()=>{original.call(this,node);setTimeout(()=>node.replaceWith(node.cloneNode(true)),90)},500);
      };
    },feedId);
    await feed.locator('#playback-overlay').click({button:'right'});
    const actions=feed.locator('#site-menu .xgif-site-actions');
    await feed.locator('#site-menu').waitFor();
    await feed.waitForTimeout(300);
    await feed.screenshot({path:path.join(out,'timeline-menu.png')});
    assert.equal(await actions.count(),1,'timeline overlay should have exactly one group after menu remount');
    assert.deepEqual(await feed.locator('#site-menu button').allTextContents(),['Copy video address','Copy link at current time','Post Video','Convert to GIF','Download MP4','Trim to GIF…']);
    await actions.getByText('Convert to GIF').click();
    await feed.waitForTimeout(2450);
    await feed.evaluate(id=>{
      const item={type:'video',id_str:id,media_url_https:'https://pbs.twimg.com/ext_tw_video_thumb/'+id+'/pu/img/portrait.jpg',
        video_info:{duration_millis:1250,variants:[{url:'https://video.twimg.com/ext_tw_video/flaky.mp4'}]}};
      window.postMessage({source:'xgif-media-v1',post:{id,items:[{...item,id,url:item.video_info.variants[0].url,poster:item.media_url_https}]}},location.origin);
    },feedId);
    const [feedJob]=await waitDownloads(0,1);
    assert.deepEqual([feedJob.postId,feedJob.format],[feedId,'gif']);
    const [feedFile]=await worker.evaluate(id=>chrome.downloads.search({id}),feedJob.downloadId);
    decodeGif(feedFile.filename);
    assert.equal(flakyRequests,2);
    pass('feed menu remount, delayed media and transient HTTP 503 recover to one playable GIF');
    // No timestamp, no permalink. Only the exact clicked poster should identify this post.
    await feed.goto(`https://x.com/home?post=${feedId}&layout=video-overlay`);
    await feed.evaluate(({id,media})=>{
      const article=document.querySelector('article');
      article.querySelector('a').remove();
      article.querySelector('video').poster=media.data.tweetResult.result.legacy.extended_entities.media[0].media_url_https;
      const script=document.createElement('script');
      script.type='application/json'; script.textContent=JSON.stringify(media); document.head.append(script);
      const other=article.cloneNode(true);
      other.querySelector('video').poster='https://pbs.twimg.com/ext_tw_video_thumb/999/pu/img/other.jpg';
      other.querySelector('#playback-overlay').id='other-overlay';
      article.before(other);
    },{id:feedId,media:(()=>{
      const data=fixture('1234567890123456901');
      data.data.tweetResult.result.legacy.extended_entities.media[0].media_url_https='https://pbs.twimg.com/ext_tw_video_thumb/111/pu/img/unique.jpg';
      return data;
    })()});
    const exactPosterId='1234567890123456901';
    await worker.evaluate(async id=>{
      for(let i=0;i<60;i++){
        if((await chrome.storage.session.get('posts')).posts?.[id]) return;
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      throw new Error('Inline JSON post not detected');
    },exactPosterId);
    await menu(feed,feed.locator('#playback-overlay'),'Download MP4');
    const [feedMP4]=await waitDownloads(1,1);
    assert.deepEqual([feedMP4.postId,feedMP4.format],[exactPosterId,'mp4']);
    await menu(feed,feed.locator('#other-overlay'),'Download MP4');
    await feed.getByText('Could not identify this post. Open the original post and right-click the media again.').waitFor({timeout:3000});
    assert.equal(await worker.evaluate(async()=>(await chrome.storage.session.get('jobs')).jobs.length),2);
    pass('inline JSON and a unique poster recover a linkless feed video without selecting its neighbor');
    // Simulate the alternate origin seen on X. A lookalike origin and
    // unrelated API paths must not populate the session cache.
    const probes=['991010','991011','991012','991013'];
    const sendProbe=route=>route.fulfill({headers:{'access-control-allow-origin':'https://x.com'},json:fixture(new URL(route.request().url()).searchParams.get('post'))});
    await context.route('https://api.x.com/**',sendProbe);
    await context.route('https://api.x.com.example.invalid/**',sendProbe);
    await feed.evaluate(async ids=>{
      await fetch('https://api.x.com/graphql/sample/UserOriginalsTimeline?post='+ids[0]);
      await new Promise((resolve,reject)=>{
        const req=new XMLHttpRequest();
        req.open('GET','https://api.x.com/graphql/sample/TweetDetail?post='+ids[1]);
        req.onload=resolve;req.onerror=reject;req.send();
      });
      await fetch('https://api.x.com.example.invalid/graphql/sample/TweetDetail?post='+ids[2]);
      await fetch('https://api.x.com/1.1/help/settings.json?post='+ids[3]);
    },probes);
    await feed.waitForTimeout(500);
    assert.deepEqual(await worker.evaluate(async ids=>{
      const {posts}=await chrome.storage.session.get('posts');
      return ids.map(id=>posts[id]?.items.length||0);
    },probes),[1,1,0,0]);
    pass('X API origin supports feed fetch and detail XHR while excluding unrelated paths and hosts');
    const seededId='1234567890123456910';
    await feed.evaluate(({id,media})=>{
      const tweet=media.data.tweetResult.result.legacy;
      const script=document.createElement('script');
      script.type='text/plain';
      script.textContent='window.__INITIAL_STATE__='+JSON.stringify({entities:{tweets:{entities:{[id]:{...tweet,id_str:id}}}}})+';window.unrelated=1;';
      document.head.append(script);
      script.remove();
    },{id:seededId,media:fixture(seededId)});
    await control.waitForFunction(async id=>(await chrome.storage.session.get('posts')).posts?.[id]?.items?.length===1,seededId,{timeout:3500});
    pass('initial timeline media is captured from a self-removing JSON assignment without running script');
    await feed.close();
    await worker.evaluate(()=>chrome.storage.session.set({jobs:[]}));
    // Exercise the real menu handler across a virtualized feed, without any live requests.
    await worker.evaluate(()=>{
      self.routeChecks = [];
      chrome.runtime.onMessage.addListener((message,sender)=>{
        if (message.type==='CONTEXT_ACTION') self.routeChecks.push([sender.url,message.context.pageUrl]);
      });
    });
    const scrolling = await context.newPage();
    await scrolling.goto(`https://x.com/home?post=${videoPost}&layout=video-overlay`);
    await scrolling.evaluate(async () => {
      document.body.style.cssText='padding:1600px 0';
      window.scrollTo(0,1480);
      history.pushState({},'', '/home');
      await window.loadTestMedia();
    });
    const row = scrolling.locator('#playback-overlay');
    const save = scrolling.getByRole('menuitem',{name:'Download MP4',exact:true});
    const replaceNode = el => el.replaceWith(el.cloneNode(true));
    const resetJobs = () => worker.evaluate(()=>chrome.storage.session.set({jobs:[]}));
    const replacements = ['#playback-overlay','[data-type="video"]','article'];
    const rounds = process.env.LOOPPERCH_STRESS==='1' ? 50 : replacements.length;
    for (let i=0;i<rounds;i++) {
      const replace=replacements[i%replacements.length];
      await scrolling.evaluate(i=>{
        window.scrollTo(0,i%2 ? 600 : 2400);
        history.replaceState({},'', '/home?pass='+i);
        document.querySelector('.xgif-status')?.remove();
      },i);
      await row.click({button:'right'});
      await save.waitFor();
      await scrolling.locator(replace).evaluate(replaceNode);
      await save.click();
      await scrolling.waitForFunction(()=>document.querySelector('.xgif-status')?.textContent);
      if (i===0) console.log('Synthetic initial and current routes:',await worker.evaluate(()=>self.routeChecks?.at(-1)));
      assert.doesNotMatch(await scrolling.locator('.xgif-status').innerText(),/page changed/i);
      const [job]=await waitDownloads(0,1);
      assert.deepEqual([job.postId,job.format],[videoPost,'mp4']);
      const [file]=await worker.evaluate(id=>chrome.downloads.search({id}),job.downloadId);
      assert.ok(fs.readFileSync(file.filename).equals(media));
      await resetJobs();
    }
    pass(rounds+' scroll + SPA navigation + remount downloads match the source MP4 byte for byte');
    // A compact menu is inserted before layout and only becomes visible via a class.
    // No second right-click or DOM insertion should be necessary.
    await scrolling.evaluate(()=>{
      const append = document.body.append;
      document.body.append=function(node){
        if (node.id==='site-menu') {
          node.removeAttribute('role');
          for (const button of node.querySelectorAll('button')) button.removeAttribute('role');
          const style=document.createElement('style');
          style.textContent='#site-menu.before-layout { display:none }';
          document.head.append(style);
          node.className='before-layout';
          setTimeout(()=>node.classList.remove('before-layout'),130);
        }
        append.call(this,node);
        document.body.append=append;
      };
    });
    await row.click({button:'right'});
    await save.waitFor({timeout:2600});
    assert.equal(await scrolling.locator('#site-menu .xgif-site-actions').count(),1);
    await scrolling.keyboard.press('Escape');
    pass('compact X menu revealed after layout shows the commands on the first attempt');
    for (const change of ['id','poster','route']) {
      await row.click({button:'right'});
      await save.waitFor();
      await scrolling.evaluate(change=>{
        document.querySelector('.xgif-status')?.remove();
        if (change==='id') document.querySelector('article a').href='/example/status/88888';
        if (change==='poster') document.querySelector('video').poster='https://pbs.twimg.com/ext_tw_video_thumb/999999/different.jpg';
        if (change==='route') history.pushState({},'', '/example/status/777');
      },change);
      await save.click();
      await scrolling.locator('.xgif-status').filter({hasText:'The page changed'}).waitFor({timeout:3000});
      assert.deepEqual(await worker.evaluate(async()=> (await chrome.storage.session.get('jobs')).jobs),[]);
      await scrolling.keyboard.press('Escape');
      await scrolling.evaluate(({videoPost,src})=>{
        document.querySelector('article a').href='/example/status/'+videoPost;
        document.querySelector('video').poster=src;
        history.replaceState({},'', '/home');
      },{videoPost,src:poster('video',0,videoPost)});
    }
    pass('recycled post ID, different media and route changes cannot save the wrong item');
    await scrolling.goto(`https://x.com/home?post=${postId}&layout=gif-grid`);
    await scrolling.evaluate(()=>window.loadTestMedia());
    for (const index of [4,1,3,2]) {
      await scrolling.getByRole('button',{name:'GIF controls '+index}).click({button:'right'});
      const gifButton=scrolling.getByRole('menuitem',{name:'Download GIF',exact:true});
      await gifButton.waitFor();
      await scrolling.locator('article').evaluate(replaceNode);
      await gifButton.click();
      const [job]=await waitDownloads(0,1);
      assert.deepEqual([job.postId,job.index,job.format],[postId,index,'gif']);
      const [file]=await worker.evaluate(id=>chrome.downloads.search({id}),job.downloadId);
      decodeGif(file.filename);
      await resetJobs();
    }
    await scrolling.close();
    pass('four remounted feed GIFs save individually with the original index and decoded animation');
    const layered = await context.newPage();
    await layered.goto(`https://x.com/i/status/${videoPost}?layout=video-overlay`);
    await layered.locator('#playback-overlay').click({button:'right'});
    const layeredMenu = layered.getByRole('menu',{name:'Site media actions'});
    await layeredMenu.getByRole('menuitem',{name:'Copy video address',exact:true}).waitFor();
    await layeredMenu.getByRole('menuitem',{name:'Download MP4',exact:true}).waitFor({timeout:2000});
    assert.deepEqual(await layeredMenu.getByRole('menuitem').allTextContents(),['Copy video address','Copy link at current time','Post Video','Convert to GIF','Download MP4','Trim to GIF…']);
    await layeredMenu.screenshot({path:path.join(out,'overlay-right-click.png')});
    await layeredMenu.getByRole('menuitem',{name:'Download MP4',exact:true}).click();
    const [layeredJob] = await waitDownloads(0,1);
    assert.deepEqual([layeredJob.postId,layeredJob.index,layeredJob.format],[videoPost,1,'mp4']);
    await worker.evaluate(()=>chrome.storage.session.set({jobs:[]}));
    await layered.close();
    pass('right-clicking the playback overlay exposes the original menu and downloads the correct MP4');

    const secondGifOverlay=x.getByRole('button',{name:'GIF controls 2',exact:true});
    await secondGifOverlay.click({button:'right'});
    const gifMenu=x.getByRole('menu',{name:'Site media actions'});
    await gifMenu.getByRole('menuitem',{name:'Download GIF',exact:true}).waitFor();
    assert.deepEqual(await gifMenu.getByRole('menuitem').allTextContents(),['Copy Gif Address','Download GIF','Trim GIF…','Download all post media','Choose media…']);
    await gifMenu.screenshot({path:path.join(out,'integrated-gif-menu.png')});
    await gifMenu.getByRole('menuitem',{name:'Copy Gif Address'}).click();
    assert.equal(await x.locator('body').getAttribute('data-site-click'),'Copy Gif Address');
    const gifCount = 4;
    for (let index = 1; index <= gifCount; index++) {
      const overlay=x.getByRole('button',{name:`GIF controls ${index}`,exact:true});
      await menu(x,overlay,'Download GIF');
      const [converted] = await waitDownloads(index-1,1);
      assert.deepEqual([converted.postId,converted.index,converted.format],[postId,index,'gif']);
      const [gif] = await worker.evaluate(id=>chrome.downloads.search({id}),converted.downloadId);
      decodeGif(gif.filename);
    }
    pass('GIF overlays retain Copy Gif Address and download each of the four animations individually');
    async function openTrim(page, locator, command){
      const created=context.waitForEvent('page',{timeout:12000});
      await menu(page,locator,command);
      const editor=await created;
      await editor.waitForURL(base+'/trim.html**');
      await editor.waitForSelector('#export:enabled',{timeout:12000});
      return editor;
    }
    const trim=await openTrim(x,secondGifOverlay,'Trim GIF…');
    const rail=await trim.locator('#track').boundingBox();
    for (const [id,delta] of [['start',0.2],['end',-0.4]]) {
      const h=await trim.locator('#'+id+'-handle').boundingBox();
      const x0=h.x+h.width/2,y=h.y+h.height/2;
      await trim.mouse.move(x0,y);await trim.mouse.down();
      await trim.mouse.move(x0+rail.width*delta,y,{steps:5});await trim.mouse.up();
    }
    await trim.waitForFunction(()=>document.querySelector('video').currentTime>0.3);
    await trim.waitForFunction(()=>document.querySelector('video').currentTime>0.57);
    await trim.waitForFunction(()=>document.querySelector('video').currentTime<0.44);
    await trim.screenshot({path:path.join(out,'trim-range.png')});
    await trim.click('#export');
    const [cut]=await waitDownloads(4,1);
    assert.deepEqual([cut.index,cut.format],[2,'gif']);
    const [cutFile]=await worker.evaluate(id=>chrome.downloads.search({id}),cut.downloadId);
    assert.equal(decodeGif(cutFile.filename,6).frames,6);
    await trim.close();
    await worker.evaluate(async()=>{const {jobs}=await chrome.storage.session.get('jobs');await chrome.storage.session.set({jobs:jobs.slice(0,4)});});
    pass('GIF 2 opens in the editor, both handles drag, the selection loops and only six frames export');
    await x.goto(`https://x.com/i/status/${mixedPost}?layout=photo-link`);
    await control.goto(`${base}/app.html?panel=1&post=${mixedPost}`);await control.locator('.media-row').nth(2).waitFor();
    await x.getByRole('img',{name:'Media 2',exact:true}).click({button:'right'});
    await gifMenu.getByRole('menuitem',{name:'Download MP4',exact:true}).waitFor();
    assert.deepEqual(await gifMenu.getByRole('menuitem').allTextContents(),['Copy video address','Copy link at current time','Post Video','Convert to GIF','Download MP4','Trim to GIF…','Download all post media','Choose media…']);
    await x.setViewportSize({width:1280,height:800});
    await x.screenshot({path:path.join(out,'video-to-gif.png')});
    await gifMenu.getByRole('menuitem',{name:'Download MP4',exact:true}).click();
    const [single] = await waitDownloads(gifCount,1);
    assert.equal(single.index,2);assert.equal(single.format,'mp4');
    await menu(x,x.getByRole('img',{name:'Media 2',exact:true}),'Convert to GIF');
    const [videoGif] = await waitDownloads(gifCount+1,1);
    const [exported] = await worker.evaluate(id=>chrome.downloads.search({id}),videoGif.downloadId);
    decodeGif(exported.filename);
    pass('video adds Download MP4 and Convert to GIF alongside three original site items');
    const clipWindow=await openTrim(x,x.getByRole('img',{name:'Media 2',exact:true}),'Trim to GIF…');
    await clipWindow.fill('#start','0.25');
    await clipWindow.fill('#end','0.75');
    await clipWindow.reload();
    await clipWindow.waitForSelector('#export:enabled');
    assert.equal(await clipWindow.inputValue('#start'),'0.25');
    assert.equal(await clipWindow.inputValue('#end'),'0.75');
    await clipWindow.click('#play');
    await clipWindow.fill('#start','0');
    await clipWindow.fill('#end','0.29');
    await clipWindow.locator('#end-handle').press('ArrowLeft');
    await clipWindow.waitForFunction(()=>Math.abs(document.querySelector('video').currentTime-0.25)<.002);
    await clipWindow.click('#cancel');
    assert.equal(await worker.evaluate(async()=>(await chrome.storage.session.get('jobs')).jobs.length),gifCount+2);
    pass('video opens the same editor and cancel does not enqueue a download');
    const immediate=await openTrim(x,x.getByRole('img',{name:'Media 2',exact:true}),'Trim to GIF…');
    await immediate.fill('#start','0.25');await immediate.fill('#end','0.75');
    // Hold the queue through the click. Closing the window must not release
    // a source that is being handed off to the background encoder.
    await worker.evaluate(()=>{storageChain=new Promise(resolve=>{globalThis.unblockTrim=resolve;});});
    try{
      await immediate.click('#export');
      await immediate.close();
    }finally{await worker.evaluate(()=>{globalThis.unblockTrim();delete globalThis.unblockTrim;});}
    const [closedClip]=await waitDownloads(gifCount+2,1);
    assert.deepEqual([closedClip.index,closedClip.format],[2,'gif']);
    const [savedClip]=await worker.evaluate(id=>chrome.downloads.search({id}),closedClip.downloadId);
    assert.equal(decodeGif(savedClip.filename,6).frames,6);
    await worker.evaluate(async()=>{const {jobs}=await chrome.storage.session.get('jobs');await chrome.storage.session.set({jobs:jobs.slice(0,-1)});});
    pass('an immediate close during video submission still exports only the chosen clip');
    const photoOverlay=x.getByRole('link',{name:'Open media 1',exact:true});
    await photoOverlay.click({button:'right'});
    assert.equal(await x.locator('#site-menu').count(),0);
    const [xTab] = await worker.evaluate(url=>chrome.tabs.query({url}),x.url());
    const photoContext=await worker.evaluate(tabId=>chrome.tabs.sendMessage(tabId,{type:'GET_CONTEXT'}),xTab.id);
    assert.deepEqual([photoContext.index,photoContext.type,photoContext.photo], [1,'photo','https://pbs.twimg.com/media/example0?format=png&name=orig']);
    const linkUrl=new URL(await photoOverlay.getAttribute('href'),x.url()).href;
    await worker.evaluate(async ({tab, linkUrl})=>handleContextMenu({menuItemId:'xgif-photo',linkUrl},tab),{tab:xTab,linkUrl});
    const [photoJob] = await waitDownloads(gifCount+2,1);
    assert.equal(photoJob.format,'image');assert.match(photoJob.filename,/_1\.png$/);
    const [image] = await worker.evaluate(id=>chrome.downloads.search({id}),photoJob.downloadId);
    assert.deepEqual(fs.readFileSync(image.filename),original);
    pass('Chrome image command identifies the original photo behind its separate link and preserves PNG bytes');
    await menu(x,x.getByRole('img',{name:'Media 2',exact:true}),'Download all post media');
    const batch = await waitDownloads(gifCount+3,3);
    assert.deepEqual(batch.map(job=>[job.index,job.format]),[[1,'image'],[2,'mp4'],[3,'gif']]);
    pass('batch uses original image, MP4, and GIF for their respective media types');
    await x.locator('time').click({button:'right'});
    assert.equal(await x.locator('#site-menu').count(),0);
    assert.equal(await x.locator('.xgif-site-actions').count(),0);
    await control.goto(`${base}/app.html?panel=1&post=${postId}`);await control.locator('.media-row').nth(3).waitFor();
    await worker.evaluate(async()=>chrome.storage.session.set({jobs:[]}));
    await control.getByRole('button',{name:'Download all'}).click();await control.locator('.job').first().waitFor();await control.close();
    const panel=await context.newPage();await panel.goto(`${base}/app.html?panel=1&post=${postId}`);
    await panel.waitForFunction(()=>{const failure=document.querySelector('.job.error');if(failure)throw new Error(failure.innerText);return document.querySelectorAll('.job.done').length===4;},{},{timeout:120000});
    const saved=await panel.evaluate(async()=>{const {jobs}=await chrome.storage.session.get('jobs');return Promise.all(jobs.filter(j=>j.status==='done').map(async j=>({job:j,download:(await chrome.downloads.search({id:j.downloadId}))[0]})));});
    assert.equal(saved.length,4);const outputs=[];
    for(const item of saved){outputs.push({index:item.job.index,...decodeGif(item.download.filename)});}
    assert.deepEqual(saved.map(s=>s.job.index).sort(),[1,2,3,4]);pass('four real moving GIFs saved; queue survives closing the panel');
    await panel.screenshot({path:path.join(out,'panel-gifs.png'),fullPage:true});
    const video=await context.newPage();await video.goto(`https://x.com/i/status/${videoPost}`);
    await panel.goto(`${base}/app.html?panel=1&post=${videoPost}`);await panel.locator('.media-row').waitFor();
    await panel.locator('.media-row [data-action=save]').click();await panel.waitForFunction(()=>document.querySelectorAll('.job.done').length===5,{},{timeout:90000});
    const fullClip=await panel.evaluate(async()=>{const{jobs}=await chrome.storage.session.get('jobs');return(await chrome.downloads.search({id:jobs.at(-1).downloadId}))[0].filename;});
    const decodedClip=spawnSync(ffmpeg,['-hide_banner','-i',fullClip,'-f','null','-'],{encoding:'utf8'});
    assert.equal(decodedClip.status,0,decodedClip.stderr);
    assert.match(decodedClip.stderr,/Duration: 00:00:01\.25/);
    pass('ordinary short video converts to GIF by default and preserves duration');
    await panel.locator('[data-field="start"]').fill('0.25');await panel.locator('[data-field="end"]').fill('0.75');await panel.locator('.media-row [data-action=save]').click();
    await panel.waitForFunction(()=>document.querySelectorAll('.job.done').length===6,{},{timeout:60000});
    const cropped=await panel.evaluate(async()=>{const{jobs}=await chrome.storage.session.get('jobs');return(await chrome.downloads.search({id:jobs.at(-1).downloadId}))[0].filename;});
    const croppedInfo=decodeGif(cropped,5);assert.ok(croppedInfo.frames<=7,croppedInfo);pass('time range exports only the selected short clip');
    const options=await context.newPage();await options.goto(`${base}/options.html`);await options.locator('input[value="mp4"]').check();await options.getByRole('button',{name:'Save settings',exact:true}).click();await options.getByText('Saved',{exact:true}).waitFor();
    await panel.reload();await panel.getByRole('button',{name:'Download MP4',exact:true}).waitFor();assert.equal(await panel.locator('input[type="radio"]').count(),0);
    await panel.getByRole('button',{name:'Download MP4',exact:true}).click();await panel.waitForFunction(()=>document.querySelectorAll('.job.done').length===7,{},{timeout:60000});
    const mp4=await panel.evaluate(async()=>{const {jobs}=await chrome.storage.session.get('jobs');const job=jobs.find(j=>j.format==='mp4');return(await chrome.downloads.search({id:job.downloadId}))[0].filename;});
    assert.deepEqual(fs.readFileSync(mp4),media);pass('MP4 option is only in settings, persists and saves unchanged MP4');
    await options.locator('input[value="gif"]').check();await options.getByRole('button',{name:'Save settings',exact:true}).click();await options.getByText('Saved',{exact:true}).waitFor();
    await video.goto(`https://x.com/i/status/${deniedPost}`);await panel.goto(`${base}/app.html?panel=1&post=${deniedPost}`);await panel.locator('.media-row').waitFor();await panel.locator('.media-row [data-action=save]').click();await panel.locator('.job.error').waitFor({timeout:60000});assert.match(await panel.locator('.job.error .job-detail').textContent(),/403/);assert.equal(deniedRequests,1);pass('HTTP 403 is surfaced once without retrying');
    await panel.goto(`${base}/app.html?panel=1&post=${videoPost}`);await panel.locator('.media-row').waitFor();
    await panel.evaluate(async(postId)=>{const {posts}=await chrome.storage.session.get('posts');const result=await chrome.runtime.sendMessage({type:'START_JOB',postId,itemId:posts[postId].items[0].id});await chrome.runtime.sendMessage({type:'CANCEL_JOB',id:result.job.id});},videoPost);
    await panel.locator('.job.cancelled').waitFor();await panel.getByRole('button',{name:'Clear finished'}).click();pass('queued or running export can be cancelled');
    await worker.evaluate(()=>chrome.storage.session.set({jobs:[]}));
    await panel.goto(`${base}/app.html?panel=1&post=${mixedPost}`);
    const imageButton=panel.getByRole('button',{name:'Download image',exact:true});
    await options.locator('#image-edge').fill('320');
    await options.getByRole('button',{name:'Save settings',exact:true}).click();
    await imageButton.click();
    const [resized] = await waitDownloads(0,1);
    const [resizedFile] = await worker.evaluate(id=>chrome.downloads.search({id}),resized.downloadId);
    const imageBytes=fs.readFileSync(resizedFile.filename);
    assert.deepEqual([imageBytes.readUInt32BE(16),imageBytes.readUInt32BE(20)],[320,180]);
    pass('resizing preserves aspect ratio and writes a valid image with the selected dimensions');

    // A real picker returns a named directory. The private storage root has no name.
    await options.evaluate(() => {
      window.showDirectoryPicker=async()=>(await navigator.storage.getDirectory())
        .getDirectoryHandle('LoopPerch Test',{create:true});
    });
    await options.locator('#save-mode').selectOption('folder');
    await options.getByRole('button',{name:'Choose folder…',exact:true}).click();
    // A selected handle must not be live until Save succeeds.
    await options.waitForFunction(()=>document.querySelector('#folder-name').textContent==='LoopPerch Test');
    assert.equal(await options.evaluate(async()=>(await LoopFolder.get())?.name),undefined);
    await options.getByRole('button',{name:'Save settings',exact:true}).click();
    await options.getByText('Saved',{exact:true}).waitFor();
    assert.equal(await options.evaluate(async()=>(await chrome.storage.local.get('settings')).settings.saveMode),'folder');
    for(let i=1;i<=2;i++){
      await imageButton.click();
      const [savedJob] = await waitDownloads(i,1);
      assert.equal(savedJob.status,'done');
      assert.equal(savedJob.downloadId,undefined);
    }
    const folderFiles=await options.evaluate(async()=>{
      const folder=await LoopFolder.get();
      const saved=[];
      for await(const [name,handle] of folder.entries()) saved.push({name,size:(await handle.getFile()).size});
      return saved;
    });
    assert.equal(folderFiles.length,2); assert.equal(folderFiles[0].size,folderFiles[1].size);
    assert.ok(folderFiles.some(file=>file.name.endsWith(' (1).png')));
    pass('selected folder flow persists a directory handle, then saves two copies without overwriting');
    await options.locator('#save-mode').selectOption('downloads');
    await options.locator('#image-edge').fill('0');
    await options.locator('#source-mib').fill('1');
    await options.getByRole('button',{name:'Save settings',exact:true}).click();
    await panel.goto(`${base}/app.html?panel=1&post=${oversizePost}`);
    await video.goto(`https://x.com/i/status/${oversizePost}`);
    await panel.locator('.media-row').nth(1).waitFor();
    await panel.getByRole('button',{name:'Download image',exact:true}).click();
    await panel.getByText('This image is 2.0 MiB.',{exact:false}).waitFor();
    await menu(video,video.getByRole('img',{name:'Media 2',exact:true}),'Download MP4');
    await video.getByText('This video is 2.0 MiB.',{exact:false}).waitFor();
    await video.locator('.xgif-status').getByRole('button',{name:'Settings',exact:true}).waitFor();
    pass('oversize video and image errors show file size, configured limit, and a Settings action');
    await options.locator('#source-mib').fill('80');
    await options.getByRole('button',{name:'Save settings',exact:true}).click();

    await worker.evaluate(()=>chrome.storage.session.set({jobs:[]}));
    const timeline = await context.newPage();
    await timeline.goto(`https://x.com/home?post=${delayedPost}`);
    const secondGif = timeline.getByRole('img',{name:'Media 2',exact:true});
    await menu(timeline,secondGif,'Download GIF');
    await menu(timeline,secondGif,'Download GIF');
    await timeline.evaluate(()=>window.loadTestMedia());
    const [delayed] = await waitDownloads(0,1);
    assert.deepEqual([delayed.postId,delayed.index,delayed.format],[delayedPost,2,'gif']);
    assert.equal(new URL(timeline.url()).pathname,'/home');
    pass('one pending action saves the right timeline GIF when metadata arrives');

    await worker.evaluate(async id => {
      const {posts} = await chrome.storage.session.get('posts');
      delete posts[id];
      await chrome.storage.session.set({posts});
    }, delayedPost);
    await menu(timeline,timeline.getByRole('img',{name:'Media 3',exact:true}),'Download GIF');
    const [recovered] = await waitDownloads(1,1);
    assert.deepEqual([recovered.postId,recovered.index,recovered.format],[delayedPost,3,'gif']);
    pass('right-click recovers metadata from the current page after the session cache misses');

    await timeline.goto(`https://x.com/home?post=${detailOnlyPost}`);
    const status = timeline.locator('.xgif-status');
    const unavailableMessage = 'Media unavailable. Open the post, let it load, then right-click again.';
    const [timelineTab] = await worker.evaluate(url=>chrome.tabs.query({url}),timeline.url());
    await worker.evaluate(tab=>handleContextMenu({menuItemId:'xgif-save',pageUrl:tab.url},tab,{}),timelineTab);
    await status.getByText('Could not identify this post. Open the original post and right-click the media again.',{exact:true}).waitFor();
    pass('right-click with no identifiable post shows the media-unavailable message');

    await timeline.reload();
    await menu(timeline,timeline.getByRole('img',{name:'Media 1',exact:true}),'Convert to GIF');
    await status.getByText(unavailableMessage,{exact:true}).waitFor();
    assert.equal(await status.getByRole('button').count(),0);
    assert.equal(new URL(timeline.url()).pathname,'/home');
    await timeline.goto(`https://x.com/i/status/${detailOnlyPost}`);
    await menu(timeline,timeline.getByRole('img',{name:'Media 1',exact:true}),'Convert to GIF');
    const [continued] = await waitDownloads(2,1);
    assert.deepEqual([continued.postId,continued.index,continued.format],[detailOnlyPost,1,'gif']);
    const [continuedFile] = await worker.evaluate(id=>chrome.downloads.search({id}),continued.downloadId);
    decodeGif(continuedFile.filename);
    pass('timeline timeout shows text only and the original right-click works in post detail');

    const withoutMetadata=await context.newPage();
    await withoutMetadata.goto(`https://x.com/i/status/${directGifPost}?layout=gif-grid`);
    for (const index of [4,2]) {
      await menu(withoutMetadata,withoutMetadata.getByRole('button',{name:`GIF controls ${index}`,exact:true}),'Download GIF');
      const message = withoutMetadata.locator('.xgif-status');
      await message.waitFor({timeout:5000});
      assert.notEqual(await message.textContent(),unavailableMessage);
      const [job] = await waitDownloads(index===4?3:4,1);
      assert.deepEqual([job.postId,job.index,job.format],[directGifPost,index,'gif']);
      const [download] = await worker.evaluate(id=>chrome.downloads.search({id}),job.downloadId);
      decodeGif(download.filename);
    }
    pass('GIFs with direct X media URLs save individually when no post metadata was captured');

    const blocked=await context.newPage();
    await blocked.goto(`https://x.com/i/status/${blockedGifPost}?layout=gif-grid`);
    await menu(blocked,blocked.getByRole('button',{name:'GIF controls 1',exact:true}),'Download GIF');
    await blocked.locator('.xgif-status').getByText('Downloads are disabled for this media.',{exact:true}).waitFor();
    assert.equal(await worker.evaluate(async id=>(await chrome.storage.session.get('jobs')).jobs.some(job=>job.postId===id),blockedGifPost),false);
    pass('a direct GIF URL does not bypass X download-disabled metadata');

    const embeddedVideo=await context.newPage();
    await embeddedVideo.goto(`https://x.com/i/status/${embeddedVideoPost}?layout=embedded-video`);
    await menu(embeddedVideo,embeddedVideo.locator('#playback-overlay'),'Convert to GIF');
    const inlineStatus=embeddedVideo.locator('.xgif-status');
    await inlineStatus.waitFor({timeout:5000});
    assert.notEqual(await inlineStatus.textContent(),unavailableMessage);
    const [inlineJob] = await waitDownloads(5,1);
    assert.deepEqual([inlineJob.postId,inlineJob.index,inlineJob.format],[embeddedVideoPost,1,'gif']);
    const [inlineFile] = await worker.evaluate(id=>chrome.downloads.search({id}),inlineJob.downloadId);
    decodeGif(inlineFile.filename);
    pass('initial inline X post data makes a video convertible even without a media API request');

    await embeddedVideo.goto(`https://x.com/i/status/${embeddedBlockedPost}?layout=embedded-video`);
    await menu(embeddedVideo,embeddedVideo.locator('#playback-overlay'),'Download MP4');
    await inlineStatus.getByText('Downloads are disabled for this media.',{exact:true}).waitFor();
    assert.equal(await worker.evaluate(async id=>(await chrome.storage.session.get('jobs')).jobs.some(job=>job.postId===id),embeddedBlockedPost),false);
    pass('explicit download opt-outs in inline X metadata are respected');

    // A cold four-GIF page can have real players before X sends any post metadata.
    const allLabel = 'Download all post media';
    const batchButton = page => page.getByRole('menuitem',{name:allLabel,exact:true});
    const rightGif = (page,index=2) => page.getByRole('button',{name:`GIF controls ${index}`,exact:true}).click({button:'right'});
    await resetJobs();
    await rightGif(withoutMetadata);
    await batchButton(withoutMetadata).waitFor({timeout:3000});
    assert.equal(await batchButton(withoutMetadata).count(),1);
    await batchButton(withoutMetadata).click();
    const directJobs=await waitDownloads(0,4);
    assert.deepEqual(directJobs.map(j=>[j.postId,j.index,j.format]),[1,2,3,4].map(i=>[directGifPost,i,'gif']));
    for(const job of directJobs){
      const [file]=await worker.evaluate(id=>chrome.downloads.search({id}),job.downloadId);
      decodeGif(file.filename);
    }
    pass('cold native GIF grid offers batch on first click and saves all four in order');

    await resetJobs();
    await rightGif(withoutMetadata);
    await batchButton(withoutMetadata).waitFor();
    await withoutMetadata.evaluate(()=>document.querySelectorAll('video')[3].src='https://video.twimg.com/tweet_video/replaced.mp4');
    await batchButton(withoutMetadata).click({timeout:3000});
    await withoutMetadata.waitForTimeout(2300);
    assert.equal(await worker.evaluate(async()=> (await chrome.storage.session.get('jobs')).jobs.length),0);
    pass('switching a different tile after the menu opens cancels the entire stale batch');

    await withoutMetadata.goto(`https://x.com/i/status/${directGifPost}?layout=gif-grid`);
    await withoutMetadata.evaluate(()=>{
      const row=document.querySelector('article');
      const nested=document.createElement('article');
      for(const tile of [...row.querySelectorAll('[data-type]')].slice(1))nested.append(tile);
      row.append(nested);
    });
    await rightGif(withoutMetadata,1);
    await withoutMetadata.getByRole('menuitem',{name:'Download GIF',exact:true}).waitFor();
    assert.equal(await batchButton(withoutMetadata).count(),0);
    pass('a single GIF cannot pick up extra players from a nested post');

    const lateGrid=await context.newPage();
    await lateGrid.goto(`https://x.com/home?post=${postId}&layout=gif-grid`);
    await rightGif(lateGrid);
    await lateGrid.getByRole('menuitem',{name:'Download GIF',exact:true}).waitFor();
    assert.equal(await batchButton(lateGrid).count(),0);
    await lateGrid.waitForTimeout(1900);
    await lateGrid.evaluate(async()=>{await window.loadTestMedia();await window.loadTestMedia();});
    await batchButton(lateGrid).waitFor({timeout:3000});
    assert.equal(await batchButton(lateGrid).count(),1);
    assert.deepEqual(await lateGrid.getByRole('menuitem').allTextContents(),['Copy Gif Address','Download GIF','Trim GIF…',allLabel,'Choose media…']);
    pass('late metadata appends one batch action to an already open menu without a second click');
    await lateGrid.close();

    // Search cards sometimes use a status or analytics link with no <time> element.
    await withoutMetadata.goto(`https://x.com/search?post=${directGifPost}&layout=gif-grid`);
    await withoutMetadata.evaluate(()=>{
      const a=document.querySelector('article a');
      a.textContent='Views';
      a.href+='/analytics';
    });
    await rightGif(withoutMetadata,1);
    await batchButton(withoutMetadata).waitFor({timeout:3000});
    await batchButton(withoutMetadata).click();
    const searchJobs=await waitDownloads(0,4);
    assert.deepEqual(searchJobs.map(j=>[j.postId,j.index]),[1,2,3,4].map(i=>[directGifPost,i]));
    pass('cold search grid without a timestamp uses the unique post link and queues four GIFs');
    await resetJobs();
    await withoutMetadata.evaluate(()=>document.querySelector('article').insertAdjacentHTML(
      'beforeend','<a href="/other/status/987654321">Other post</a>'));
    await rightGif(withoutMetadata);
    await withoutMetadata.getByRole('menuitem',{name:'Download GIF',exact:true}).waitFor();
    assert.equal(await batchButton(withoutMetadata).count(),0);
    pass('conflicting post links prevent cross-post batches');

    await withoutMetadata.goto(`https://x.com/i/status/${directGifPost}?layout=gif-grid`);
    await rightGif(withoutMetadata);
    await batchButton(withoutMetadata).waitFor();
    await batchButton(withoutMetadata).click();
    await withoutMetadata.evaluate(id=>window.postMessage({source:'xgif-media-v1',post:{id,items:[],downloadDisabled:true}},location.origin),directGifPost);
    await withoutMetadata.locator('.xgif-status').getByText('Downloads are disabled for this media.',{exact:true}).waitFor({timeout:5000});
    assert.equal(await worker.evaluate(async()=> (await chrome.storage.session.get('jobs')).jobs.length),0);
    pass('a restriction arriving after a batch click prevents queued direct downloads');

    await withoutMetadata.goto(`https://x.com/i/status/${directGifPost}?layout=gif-grid`);
    await rightGif(withoutMetadata);
    await batchButton(withoutMetadata).waitFor();
    await withoutMetadata.evaluate(id=>window.postMessage({source:'xgif-media-v1',post:{id,items:[],downloadDisabled:true}},location.origin),directGifPost);
    await batchButton(withoutMetadata).waitFor({state:'detached',timeout:3000});
    assert.equal(await worker.evaluate(async()=> (await chrome.storage.session.get('jobs')).jobs.length),0);
    pass('late download restrictions take precedence over a direct GIF grid');

    await worker.evaluate(async()=>{ await chrome.storage.local.remove('settings');await chrome.storage.session.set({jobs:[]}); });
    const coldSelect=await context.newPage();
    await worker.evaluate(async id=>{
      const {posts}=await chrome.storage.session.get('posts');delete posts[id];
      await chrome.storage.session.set({posts});
    },directGifPost);
    await coldSelect.goto('https://x.com/i/status/'+directGifPost+'?layout=gif-grid');
    await rightGif(coldSelect);
    const coldOpen=context.waitForEvent('page',{timeout:8500});
    await coldSelect.getByRole('menuitem',{name:'Choose media…'}).click();
    const coldPanel=await coldOpen;
    await coldPanel.locator('.pick').nth(3).waitFor({timeout:5000});
    await coldPanel.locator('#toggle-all').click();
    assert.equal(await coldPanel.locator('.pick:checked').count(),4);
    await coldPanel.locator('#toggle-all').click();
    assert.equal(await coldPanel.locator('.pick:checked').count(),0);
    await coldPanel.close();await coldSelect.close();
    pass('cold four-GIF grid opens selector, select all and clear without downloading');
    // A JSON block already seen by the observer is completed without a childList mutation.
    const fallback=await context.newPage();
    const replayId='850010001001001';
    const unrelatedId='850010001001002';
    await fallback.goto('https://x.com/home?post='+replayId);
    await fallback.evaluate(()=>{
      const script=document.createElement('script');
      script.type='application/json'; script.id='late-embed';script.textContent='{}';
      document.head.append(script);
      window.retryCount=0;
      window.addEventListener('message',e=>{if(e.data?.source==='xgif-replay-v1'&&e.data.rescan)window.retryCount++});
    });
    const pageCount=context.pages().length;
    const originUrl=fallback.url();
    await menu(fallback,fallback.getByRole('img',{name:'Media 1',exact:true}),'Convert to GIF');
    await fallback.evaluate(data=>{
      document.querySelector('#late-embed').firstChild.data=JSON.stringify(data);
    },[fixture(unrelatedId),fixture(replayId)]);
    const [silent]=await waitDownloads(0,1);
    assert.deepEqual([silent.postId,silent.index,silent.format],[replayId,1,'gif']);
    assert.equal(await fallback.evaluate(()=>window.retryCount),1);
    assert.equal(await worker.evaluate(async id=>!!(await chrome.storage.session.get('posts')).posts[id],unrelatedId),false);
    assert.equal(context.pages().length,pageCount);
    assert.equal(fallback.url(),originUrl);
    const [silentFile]=await worker.evaluate(id=>chrome.downloads.search({id}),silent.downloadId);
    decodeGif(silentFile.filename);
    pass('one silent local retry recovers late embedded JSON for the clicked post only without navigation');
    if(process.env.LOOPPERCH_STRESS==='1'){
      for(let i=0;i<10;i++){
        const id=String(851001000100010+i);
        const url='https://x.com/home?post='+id;
        await fallback.goto(url);
        await fallback.evaluate(()=>{
          const node=document.createElement('script');
          node.type='application/json';node.textContent='{}'; node.id='retry-json';document.head.append(node);
        });
        await menu(fallback,fallback.getByRole('img',{name:'Media 1',exact:true}),'Convert to GIF');
        if(i===4 || i===9) await fallback.waitForTimeout(2700);
        await fallback.evaluate(data=>{document.getElementById('retry-json').firstChild.data=JSON.stringify(data);},fixture(id));
        const [job]=await waitDownloads(i+1,1);
        assert.deepEqual([job.postId,job.index,job.format],[id,1,'gif']);
        assert.equal(context.pages().length,pageCount);
        assert.equal(fallback.url(),url);
        const [file]=await worker.evaluate(id=>chrome.downloads.search({id}),job.downloadId);
        decodeGif(file.filename);
      }
      assert.equal(await worker.evaluate(async()=> (await chrome.storage.session.get('jobs')).jobs.length),11);
      pass('10 consecutive timeline conversions with late metadata produce exactly 10 more decoded GIFs without navigation');
    }
    await fallback.goto('https://x.com/home?post='+blockedGifPost+'&layout=gif-grid');
    await worker.evaluate(async id=>{
      const {posts}=await chrome.storage.session.get('posts');delete posts[id];
      await chrome.storage.session.set({posts,jobs:[]});
    },blockedGifPost);
    await fallback.evaluate(data=>{
      const wrapper=document.createElement('div'), node=document.createElement('script');
      node.type='application/json';node.textContent=JSON.stringify(data);wrapper.append(node);
      const conflicting=node.cloneNode(true);
      conflicting.textContent=node.textContent.replace('"allow_download":false','"allow_download":true');
      wrapper.append(conflicting);document.body.append(wrapper);
    },fixture(blockedGifPost));
    await rightGif(fallback,1);
    await fallback.getByRole('menuitem',{name:'Download GIF',exact:true}).click();
    await fallback.locator('.xgif-status').getByText('Downloads are disabled for this media.',{exact:true}).waitFor({timeout:6000});
    assert.equal(await worker.evaluate(async()=> (await chrome.storage.session.get('jobs')).jobs.length),0);
    pass('quiet recovery respects late restrictions and queues no files');
    await fallback.close();

    const gone=await context.newPage();
    const gonePost='861010101010101';
    await gone.goto('https://x.com/home?post='+gonePost);
    const [goneTab]=await worker.evaluate(url=>chrome.tabs.query({url}),gone.url());
    const waiting=worker.evaluate(({tab,id})=>handleContextMenu(
      {menuItemId:'xgif-convert',pageUrl:tab.url},tab,{postId:id,type:'video',index:1}),{tab:goneTab,id:gonePost});
    await gone.locator('.xgif-status').waitFor({timeout:4000});
    await gone.close();
    const openTabs=context.pages().map(p=>p.url()).sort();
    await waiting;
    assert.deepEqual(context.pages().map(p=>p.url()).sort(),openTabs);
    assert.equal(await worker.evaluate(async()=> (await chrome.storage.session.get('jobs')).jobs.length),0);
    pass('closing the original tab while metadata is missing opens no empty picker or job');
    const newFeed=await context.newPage();
    await newFeed.goto(base+'/app.html');
    newFeed.setDefaultTimeout(7500);
    await newFeed.goto('https://x.com/i/status/'+postId+'?layout=gif-grid');
    await newFeed.getByRole('button',{name:'GIF controls 2',exact:true}).click({button:'right'});
    const openSelect=context.waitForEvent('page');
    await newFeed.getByRole('menuitem',{name:'Choose media…'}).click();
    const picker=await openSelect;
    await picker.locator('.pick').nth(3).waitFor();
    assert.equal(await picker.locator('#save-all').isDisabled(),true);
    await picker.locator('.pick').nth(0).check();
    await picker.locator('.pick').nth(2).check();
    await picker.setViewportSize({width:650,height:900});
    await picker.waitForFunction(()=>[...document.images].every(img=>img.complete));
    await picker.screenshot({path:path.join(out,'choose-preview.png'),fullPage:true});
    await picker.getByRole('button',{name:'Download selected (2)'}).click();
    const selected=await waitDownloads(0,2);
    assert.deepEqual(selected.map(i=>i.index),[1,3]);
    pass('choose from a right-click: only GIFs 1 and 3 saved');
    const bad=await picker.evaluate(id=>chrome.runtime.sendMessage({type:'START_BATCH',postId:id,clips:[{itemId:'stale'}]}),postId);
    assert.equal(bad.ok,false);
    assert.equal(await worker.evaluate(async()=> (await chrome.storage.session.get('jobs')).jobs.length),2);
    pass('stale selection cannot download unrelated items');
    await picker.close();
    await options.reload();
    await options.locator('#keep-mp4').check();
    await options.locator('#target-preset').selectOption('custom');
    await options.locator('#target-kb').fill('140');
    await options.locator('[type=submit]').click();
    await options.getByText('Saved',{exact:true}).waitFor();
    await options.reload();
    await options.waitForFunction(()=>document.querySelector('#keep-mp4').checked);
    assert.equal(await options.locator('#target-kb').inputValue(),'140');
    await options.setViewportSize({width:680,height:960});
    await options.screenshot({path:path.join(out,'settings-preview.png'),fullPage:true});
    pass('original MP4 option and custom target survive reload');
    const customId='1234500000000055555';
    await worker.evaluate(async id=>{
      const {posts}=await chrome.storage.session.get('posts');
      posts[id]={id,author:'fixture',items:[{id:'one',type:'video',index:1,duration:2.4,url:'https://video.twimg.com/ext_tw_video/paired.mp4'}]};
      await chrome.storage.session.set({posts,jobs:[]});
    },customId);
    await panel.goto(base+'/app.html?panel=1&post='+customId);
    await panel.locator('[data-field=start]').fill('0.2');
    await panel.locator('[data-field=end]').fill('2');
    await panel.locator('.media-row [data-action=save]').click();
    const duo=await waitDownloads(0,2);
    assert.equal(pairReads,1);
    assert.deepEqual(duo.map(job=>job.format),['gif','mp4']);
    const paths=await panel.evaluate(list=>Promise.all(list.map(async j=>(await chrome.downloads.search({id:j.downloadId}))[0].filename)),duo);
    assert.equal(Buffer.compare(fs.readFileSync(paths[1]),big.stdout),0);
    pass('GIF and byte-identical full MP4 share one source request');
    const bytes=fs.readFileSync(paths[0]);
    assert.ok(bytes.length<=140000);
    assert.ok(bytes.readUInt16LE(6)<480);
    const decoded=spawnSync(ffmpeg,['-v','error','-i',paths[0],'-f','framemd5','-'],{encoding:'utf8'});
    assert.equal(decoded.status,0);
    const count=decoded.stdout.split('\n').filter(l=>l.startsWith('0,')).length;
    assert.ok(count>=8);
    pass('optimized GIF decodes under 140 KB: '+bytes.length+' bytes, '+bytes.readUInt16LE(6)+' px, '+count+' frames');
    await options.setViewportSize({width:1280,height:800});
    await options.evaluate(()=>window.scrollTo(0,0));
    await options.screenshot({path:path.join(out,'settings.png')});
    const popup=await context.newPage();await popup.setViewportSize({width:430,height:700});await popup.goto(`${base}/app.html?post=${postId}`);await popup.locator('.media-row').nth(3).waitFor();await popup.screenshot({path:path.join(out,'popup.png'),fullPage:true});
    assert.deepEqual(errors,[]);pass('no browser page errors');
    fs.writeFileSync(path.join(out,'browser-report.json'),JSON.stringify({checks:reports,gifOutputs:outputs,pageErrors:errors},null,2));
  }catch(error){console.log('Page errors:',errors);for(const p of context.pages()){console.log('Page:',p.url());if(p.url().includes('chrome-extension:')){await p.screenshot({path:path.join(out,'failure.png'),fullPage:true}).catch(()=>{});console.log('Failure UI:',await p.locator('body').innerText().catch(()=>''));}}throw error;}
  finally{await context.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
