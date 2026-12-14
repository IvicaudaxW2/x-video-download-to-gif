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
const photoFixture=spawnSync(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=size=640x360','-frames:v','1','-c:v','png','-f','image2pipe','-'],{encoding:null});
if(photoFixture.status!==0)throw new Error('Could not generate test PNG. '+photoFixture.stderr);
const original=photoFixture.stdout;
const preview=fs.readFileSync(path.join(root,'extension/icons/32.png'));
const typesFor = id => [postId,delayedPost].includes(id) ? Array(4).fill('animated_gif') : id===mixedPost ? ['photo','video','animated_gif'] : id===oversizePost ? ['photo','video'] : ['video'];
const sampleName = (id,i) => id===deniedPost?'denied':id===oversizePost?`oversize${i}`:`example${i}`;
const poster = (type,i,id) => `https://pbs.twimg.com/${type==='photo'?'media':type==='video'?'ext_tw_video_thumb':'tweet_video_thumb'}/${sampleName(id,i)}.${type==='photo'?'png':'jpg'}`;
function fixture(id){return {data:{tweetResult:{result:{__typename:'Tweet',rest_id:id,core:{user_results:{result:{legacy:{screen_name:'example'}}}},legacy:{full_text:'Test media',extended_entities:{media:typesFor(id).map((type,i)=>({type,id_str:`item${i}`,original_info:{width:96,height:64},media_url_https:poster(type,i,id),video_info:{duration_millis:1250,variants:[{content_type:'video/mp4',bitrate:128000,url:`https://video.twimg.com/${type==='video'?'ext_tw_video':'tweet_video'}/${sampleName(id,i)}.mp4`}]}}))}}}}}};}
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
  const server=https.createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},(request,response)=>{
    if(request.url.includes('denied')){response.writeHead(403,{'access-control-allow-origin':'*'});response.end('expired');return;}
    if(request.url.includes('oversize') && !request.url.includes('name=small')){
      const bytes=Buffer.alloc(2*1024*1024);
      response.writeHead(200,{'content-type':request.url.startsWith('/media/')?'image/png':'video/mp4','content-length':bytes.length,'access-control-allow-origin':'*'});
      response.end(bytes);return;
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
    assert.equal(await worker.evaluate(()=>chrome.i18n.getMessage('extName')),'LoopPerch');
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
      const images = url.searchParams.get('player') === 'overlay'
        ? `<div role="group" aria-label="Video" data-type="video"><div style="width:240px;height:135px;position:relative">
             <video width="240" height="135" poster="${poster('video',0,current)}"></video>
             <div id="playback-overlay" style="position:absolute;inset:0"></div>
           </div></div>`
        : typesFor(current).map((type,i)=>`<div data-testid="${type==='photo'?'tweetPhoto':'videoPlayer'}" data-type="${type}"><img alt="Media ${i+1}" width="96" height="64" src="${poster(type,i,current)}?name=small"></div>`).join('');
      await route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>X fixture</title>
        <style>#site-menu { border-radius: 12px; overflow: hidden; font: 700 14px system-ui; }
        #site-menu > button { display: block; width: 100%; border: 0; padding: 12px 16px; text-align: start; background: transparent; color: inherit; font: inherit; }</style></head>
        <body><article data-testid="tweet"><a href="/example/status/${current}"><time>Today</time></a>${images}</article>
        <script>
          function closeMenu() { document.querySelector('#site-menu')?.remove(); }
          document.addEventListener('keydown', event => { if (event.key === 'Escape') closeMenu(); });
          document.addEventListener('pointerdown', event => { if (!event.target.closest('#site-menu')) closeMenu(); });
          window.addEventListener('contextmenu', event => {
            const player = event.target.closest('[data-testid="videoPlayer"], [role="group"][data-type]');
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
          if (${url.pathname !== '/home'}) window.loadTestMedia();
        </script></body></html>`});
    });
    await context.route('https://video.twimg.com/**',route=>route.request().url().includes('denied')?route.fulfill({status:403,body:'expired'}):route.fulfill({contentType:'video/mp4',headers:{'access-control-allow-origin':'*','content-length':String(media.length)},body:media}));
    const x=await context.newPage();await x.goto(`https://x.com/i/status/${postId}`);
    await control.goto(`${base}/app.html?panel=1&post=${postId}`);await control.locator('.media-row').nth(3).waitFor();
    assert.equal(await control.locator('.media-row').count(),4);pass('capture page responses and list all four GIFs');
    assert.equal(await x.locator('article button').count(),0);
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
    const layered = await context.newPage();
    await layered.goto(`https://x.com/i/status/${videoPost}?player=overlay`);
    await layered.locator('#playback-overlay').click({button:'right'});
    const layeredMenu = layered.getByRole('menu',{name:'Site media actions'});
    await layeredMenu.getByRole('menuitem',{name:'Copy video address',exact:true}).waitFor();
    await layeredMenu.getByRole('menuitem',{name:'Download MP4',exact:true}).waitFor({timeout:2000});
    assert.deepEqual(await layeredMenu.getByRole('menuitem').allTextContents(),['Copy video address','Copy link at current time','Post Video','Convert to GIF','Download MP4']);
    await layeredMenu.screenshot({path:path.join(out,'overlay-right-click.png')});
    await layeredMenu.getByRole('menuitem',{name:'Download MP4',exact:true}).click();
    const [layeredJob] = await waitDownloads(0,1);
    assert.deepEqual([layeredJob.postId,layeredJob.index,layeredJob.format],[videoPost,1,'mp4']);
    await worker.evaluate(()=>chrome.storage.session.set({jobs:[]}));
    await layered.close();
    pass('right-clicking the playback overlay exposes the original menu and downloads the correct MP4');

    await x.getByRole('img',{name:'Media 2',exact:true}).click({button:'right'});
    const gifMenu=x.getByRole('menu',{name:'Site media actions'});
    await gifMenu.getByRole('menuitem',{name:'Download GIF',exact:true}).waitFor();
    assert.deepEqual(await gifMenu.getByRole('menuitem').allTextContents(),['Copy Gif Address','Download GIF','Download all post media']);
    await gifMenu.screenshot({path:path.join(out,'integrated-gif-menu.png')});
    await gifMenu.getByRole('menuitem',{name:'Copy Gif Address'}).click();
    assert.equal(await x.locator('body').getAttribute('data-site-click'),'Copy Gif Address');
    await menu(x,x.getByRole('img',{name:'Media 2',exact:true}),'Download GIF');
    const [converted] = await waitDownloads(0,1);
    assert.equal(converted.index,2);assert.equal(converted.format,'gif');
    const [gif] = await worker.evaluate(id=>chrome.downloads.search({id}),converted.downloadId);
    decodeGif(gif.filename);
    pass('native X GIF menu retains Copy Gif Address and offers Download GIF only for the clicked item');
    await x.goto(`https://x.com/i/status/${mixedPost}`);
    await control.goto(`${base}/app.html?panel=1&post=${mixedPost}`);await control.locator('.media-row').nth(2).waitFor();
    await x.getByRole('img',{name:'Media 2',exact:true}).click({button:'right'});
    await gifMenu.getByRole('menuitem',{name:'Download MP4',exact:true}).waitFor();
    assert.deepEqual(await gifMenu.getByRole('menuitem').allTextContents(),['Copy video address','Copy link at current time','Post Video','Convert to GIF','Download MP4','Download all post media']);
    await x.setViewportSize({width:1280,height:800});
    await x.screenshot({path:path.join(out,'video-to-gif.png')});
    await gifMenu.getByRole('menuitem',{name:'Download MP4',exact:true}).click();
    const [single] = await waitDownloads(1,1);
    assert.equal(single.index,2);assert.equal(single.format,'mp4');
    await menu(x,x.getByRole('img',{name:'Media 2',exact:true}),'Convert to GIF');
    const [videoGif] = await waitDownloads(2,1);
    const [exported] = await worker.evaluate(id=>chrome.downloads.search({id}),videoGif.downloadId);
    decodeGif(exported.filename);
    pass('video adds Download MP4 and Convert to GIF alongside three original site items');
    await x.getByRole('img',{name:'Media 1',exact:true}).click({button:'right'});
    assert.equal(await x.locator('#site-menu').count(),0);
    const [xTab] = await worker.evaluate(url=>chrome.tabs.query({url}),x.url());
    await worker.evaluate(async tab=>handleContextMenu({menuItemId:'xgif-photo',mediaType:'image',srcUrl:'https://pbs.twimg.com/media/example0.png?name=small'},tab),xTab);
    const [photoJob] = await waitDownloads(3,1);
    assert.equal(photoJob.format,'image');assert.match(photoJob.filename,/_1\.png$/);
    const [image] = await worker.evaluate(id=>chrome.downloads.search({id}),photoJob.downloadId);
    assert.deepEqual(fs.readFileSync(image.filename),original);
    pass('Chrome image command requests original size and preserves unmodified PNG bytes');
    await menu(x,x.getByRole('img',{name:'Media 2',exact:true}),'Download all post media');
    const batch = await waitDownloads(4,3);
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
    await panel.locator('.media-row button').click();await panel.waitForFunction(()=>document.querySelectorAll('.job.done').length===5,{},{timeout:90000});
    pass('ordinary short video converts to GIF by default');
    await panel.locator('[data-field="start"]').fill('0.25');await panel.locator('[data-field="end"]').fill('0.75');await panel.locator('.media-row button').click();
    await panel.waitForFunction(()=>document.querySelectorAll('.job.done').length===6,{},{timeout:60000});
    const cropped=await panel.evaluate(async()=>{const{jobs}=await chrome.storage.session.get('jobs');return(await chrome.downloads.search({id:jobs.at(-1).downloadId}))[0].filename;});
    const croppedInfo=decodeGif(cropped,5);assert.ok(croppedInfo.frames<=7,croppedInfo);pass('time range exports only the selected short clip');
    const options=await context.newPage();await options.goto(`${base}/options.html`);await options.locator('input[value="mp4"]').check();await options.getByRole('button',{name:'Save settings',exact:true}).click();await options.getByText('Saved',{exact:true}).waitFor();
    await panel.reload();await panel.getByRole('button',{name:'Download MP4',exact:true}).waitFor();assert.equal(await panel.locator('input[type="radio"]').count(),0);
    await panel.getByRole('button',{name:'Download MP4',exact:true}).click();await panel.waitForFunction(()=>document.querySelectorAll('.job.done').length===7,{},{timeout:60000});
    const mp4=await panel.evaluate(async()=>{const {jobs}=await chrome.storage.session.get('jobs');const job=jobs.find(j=>j.format==='mp4');return(await chrome.downloads.search({id:job.downloadId}))[0].filename;});
    assert.deepEqual(fs.readFileSync(mp4),media);pass('MP4 option is only in settings, persists and saves unchanged MP4');
    await options.locator('input[value="gif"]').check();await options.getByRole('button',{name:'Save settings',exact:true}).click();await options.getByText('Saved',{exact:true}).waitFor();
    await video.goto(`https://x.com/i/status/${deniedPost}`);await panel.goto(`${base}/app.html?panel=1&post=${deniedPost}`);await panel.locator('.media-row').waitFor();await panel.locator('.media-row button').click();await panel.locator('.job.error').waitFor({timeout:60000});assert.match(await panel.locator('.job.error .job-detail').textContent(),/403/);pass('expired media produces a visible retryable error');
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

    await options.evaluate(() => { window.showDirectoryPicker=()=>navigator.storage.getDirectory(); });
    await options.locator('#save-mode').selectOption('folder');
    await options.getByRole('button',{name:'Choose folder…',exact:true}).click();
    await options.waitForFunction(async()=>!!(await LoopFolder.get()));
    await options.getByRole('button',{name:'Save settings',exact:true}).click();
    await options.getByText('Saved',{exact:true}).waitFor();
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
    const unavailableMessage = 'Network issue. Refresh the page or open the post to download.';
    const [timelineTab] = await worker.evaluate(url=>chrome.tabs.query({url}),timeline.url());
    await worker.evaluate(tab=>handleContextMenu({menuItemId:'xgif-save',pageUrl:tab.url},tab,{}),timelineTab);
    await status.getByText(unavailableMessage,{exact:true}).waitFor();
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

    await options.setViewportSize({width:1280,height:800});
    await options.evaluate(()=>window.scrollTo(0,0));
    await options.screenshot({path:path.join(out,'settings.png')});
    const popup=await context.newPage();await popup.setViewportSize({width:430,height:700});await popup.goto(`${base}/app.html?post=${postId}`);await popup.locator('.media-row').nth(3).waitFor();await popup.screenshot({path:path.join(out,'popup.png'),fullPage:true});
    assert.deepEqual(errors,[]);pass('no browser page errors');
    fs.writeFileSync(path.join(out,'browser-report.json'),JSON.stringify({checks:reports,gifOutputs:outputs,pageErrors:errors},null,2));
  }catch(error){console.log('Page errors:',errors);for(const p of context.pages()){console.log('Page:',p.url());if(p.url().includes('chrome-extension:')){await p.screenshot({path:path.join(out,'failure.png'),fullPage:true}).catch(()=>{});console.log('Failure UI:',await p.locator('body').innerText().catch(()=>''));}}throw error;}
  finally{await context.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
