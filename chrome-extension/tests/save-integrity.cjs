// Regression coverage for the 0.5.1 save, clip and lookup paths.
// Uses this project's existing Playwright setup, temporary OPFS, and synthetic media.
// IvicaudaxW2, MIT: https://github.com/IvicaudaxW2/x-video-download-to-gif/tree/9d39521b7f83272adef46e7a460537c0f7138fd4/chrome-extension
const {chromium}=require('@playwright/test');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const ext=path.resolve(__dirname,'../extension');
const pass=label=>console.log('PASS:',label);

(async()=>{
  const context=await chromium.launchPersistentContext('',{
    channel:'chromium',headless:true,locale:'en-US',offline:true,
    args:['--lang=en-US','--disable-extensions-except='+ext,'--load-extension='+ext]
  });
  const errors=[];
  context.on('weberror',e=>errors.push(e.error().message));
  try {
    context.setDefaultTimeout(7500);
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
    const base=new URL('/',worker.url()).href;
    const page=await context.newPage();
    await page.goto(base+'options.html');
    const ready=()=>page.locator('#choose-folder:enabled').waitFor({state:'attached'});
    await ready();
    await page.evaluate(async()=>{
      const root=await navigator.storage.getDirectory();
      await LoopFolder.put(await root.getDirectoryHandle('A',{create:true}));
      await chrome.storage.local.set({settings:{saveMode:'folder',width:480}});
    });
    const chooseB=async()=>{
      await page.reload();await ready();
      await page.evaluate(()=>{
        window.showDirectoryPicker=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('B',{create:true});
      });
      await page.click('#choose-folder');
      await page.waitForFunction(()=>document.querySelector('#folder-name').textContent==='B');
    };
    const active=()=>page.evaluate(async()=>(await LoopFolder.get()).name);
    const save=async()=>{await page.click('button[type=submit]');await ready();};
    for (const reason of ['unsaved','invalid','storage','saved']) {
      await chooseB();
      assert.equal(await active(),'A');
      if(reason==='invalid')await page.fill('#width','100');
      if(reason==='storage')await page.evaluate(()=>{chrome.storage.local.set=async()=>{throw Error('test failure');};});
      if(reason!=='unsaved')await save();
      if(reason==='storage')assert.equal(await page.innerText('#saved'),await page.evaluate(()=>lpText('settingsNotSaved')));
      await page.reload();await ready();
      const expected=reason==='saved'?'B':'A';
      assert.equal(await active(),expected);
      assert.equal(await page.innerText('#folder-name'),expected);
      assert.equal(await page.inputValue('#width'),'480');
      pass('active custom directory after '+reason);
    }
    const result=await page.evaluate(async()=>{
      const dir=await LoopFolder.get();
      const info=async name=>{
        try {return (await (await dir.getFileHandle(name)).getFile()).size;}
        catch(e){if(e.name==='NotFoundError')return null;throw e;}
      };
      const stream=FileSystemWritableFileStream.prototype;
      const original=stream.write;
      const blob=new Blob(['original']);
      const cases=[];
      for(const reason of ['quota','cancel']){
        const controller=new AbortController();
        const name=reason+'.mp4';
        stream.write=async function(data){
          if(reason==='quota')throw new DOMException('test','QuotaExceededError');
          await original.call(this,data);controller.abort();
        };
        let failure;
        try {await LoopFolder.write(dir,name,blob,controller.signal);}
        catch(error){failure=error.name;}
        finally {stream.write=original;}
        cases.push([failure,await info(name),await LoopFolder.write(dir,name,blob,new AbortController().signal),await info(name)]);
      }
      await dir.getFileHandle('existing.mp4',{create:true});
      const saved=await LoopFolder.write(dir,'existing.mp4',blob,new AbortController().signal);
      return [cases,saved,await info('existing.mp4')];
    });
    assert.deepEqual(result,[[['QuotaExceededError',null,'quota.mp4',8],['AbortError',null,'cancel.mp4',8]],'existing (1).mp4',0]);
    pass('failed or cancelled writes leave no placeholder and preserve pre-existing files');

    const data=spawnSync(process.env.FFMPEG_PATH||'ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=96x64:rate=8:duration=1','-c:v','libx264','-movflags','frag_keyframe+empty_moov','-f','mp4','-']);
    assert.equal(data.status,0,String(data.stderr));
    const off=await context.newPage();
    await off.goto(base+'offscreen.html');
    const failed=await off.evaluate(async()=>{
      const open=indexedDB.open, send=chrome.runtime.sendMessage, events=[];
      try{
        indexedDB.open=()=>{throw new DOMException('Internal error opening backing store for indexedDB.open.','UnknownError');};
        chrome.runtime.sendMessage=async m=>{events.push(m);return {ok:true};};
        queue.push({id:'missing-db',locale:'en-US',config:{saveMode:'folder',format:'gif',folderKey:'unavailable'}});
        await runQueue();
        return events;
      }finally{indexedDB.open=open;chrome.runtime.sendMessage=send;}
    });
    assert.equal(failed.length,1);
    assert.equal(failed[0].type,'JOB_ERROR');
    assert.equal(failed[0].settings,true);
    assert.match(failed[0].error,/Chrome downloads/);
    assert.match(failed[0].error,/Ask where to save each file/);
    assert.doesNotMatch(failed[0].error,/indexedDB|backing store/i);
    pass('unreadable folder settings stop the job before fetching and offer the Settings action');
    const responses=await off.evaluate(async encoded=>{
      const valid=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
      const firstBox=new DataView(valid.buffer).getUint32(0);
      const outcomes=[];
      const events=[];
      chrome.runtime.sendMessage=async m=>{events.push(m);return {ok:true};};
      for(const [id,type,body] of [['html','text/html','<html>media unavailable</html>'],['plain','text/plain','offline error'],['wrong','video/mp4','not a valid mp4 file'],
        ['header','video/mp4',valid.slice(0,firstBox)],['truncated','video/mp4',valid.slice(0,-5)],
        ['binary','application/octet-stream',valid]]){
        window.fetch=async url=>{
          const response=new Response(body,{status:200,headers:{'content-type':type}});
          Object.defineProperty(response,'url',{value:url});
          return response;
        };
        events.length=0;
        queue.push({id,filename:id+'.mp4',locale:'en-US',item:{url:'https://video.twimg.com/test.mp4'},config:{saveMode:'folder',sourceMiB:80,format:'mp4'}});
        await runQueue();
        const dir=await LoopFolder.get();
        const file=await dir.getFileHandle(id+'.mp4').catch(()=>null);
        const event=events.at(-1);
        outcomes.push([id,event.type,file?(await file.getFile()).size:null,event.error||null]);
      }
      return {outcomes,expected:lpText('invalidVideo')};
    },data.stdout.toString('base64'));
    assert.deepEqual(responses.outcomes,[...['html','plain','wrong','header','truncated'].map(id=>[id,'JOB_ERROR',null,responses.expected]),['binary','JOB_FILE_SAVED',data.stdout.length,null]]);
    pass('reject error bodies and incomplete MP4 files, allow complete binary MP4');
    await off.close();

    await worker.evaluate(async()=>{
      globalThis.captured=[];
      chrome.runtime.getContexts=async()=>[{}];
      chrome.runtime.sendMessage=async m=>{if(m.type==='ENQUEUE')captured.push(m.job);return {ok:true};};
      const items=[1,2,3].map(index=>({type:'video',id:String(index),index,url:'https://video.twimg.com/'+index+'.mp4',duration:2}));
      const posts={'11':{id:'11',author:'demo',items},'22':{id:'22',author:'demo',items:[],downloadDisabled:true},
        '33':{id:'33',author:'demo',items:[{...items[0],id:'other'}]}};
      await chrome.storage.session.set({posts,jobs:[]});
    });
    const app=base+'app.html?panel=1&post=';
    await page.goto(app+'11');
    const bad=page.locator('[data-field=end]').first();
    await bad.pressSequentially('1e');
    assert.equal(await bad.evaluate(el=>el.validity.badInput),true);
    for(const button of [page.locator('[data-action=save]').first(),page.locator('#save-all')]){
      await button.click();
      assert.equal(await page.innerText('#notice'),await page.evaluate(()=>lpText('clipInvalid')));
      assert.equal(await bad.evaluate(el=>document.activeElement===el),true);
      assert.equal(await worker.evaluate(()=>captured.length),0);
    }
    await bad.fill('');
    await page.locator('[data-action=save]').first().click();
    await page.locator('.job').waitFor();
    assert.deepEqual(await worker.evaluate(()=>captured.map(job=>job.end)),['']);
    pass('incomplete numbers stop single and batch submissions, intentional blank remains valid');
    await page.goto(app+'11&format=gif&item=2');
    await page.locator('[data-item-id="2"]').waitFor();
    assert.equal(await page.locator('.media-row').count(),1);
    await page.fill('#post-url','https://x.com/demo/status/33');await page.click('#read-post');
    await page.locator('[data-item-id="other"]').waitFor();
    assert.equal(new URL(page.url()).searchParams.has('item'),false);
    await page.reload();await page.locator('[data-item-id="other"]').waitFor();
    pass('new lookup and reload discard the previous right-click filter');
    const blocked=await page.evaluate(()=>lpText('downloadBlocked'));
    await page.fill('#post-url','https://x.com/demo/status/22');await page.click('#read-post');
    await page.getByText(blocked,{exact:true}).waitFor();
    assert.equal(context.pages().some(p=>p.url().startsWith('https://x.com/')),false);
    await page.goto(app+'22');
    await page.getByText(blocked,{exact:true}).waitFor();
    assert.equal(await page.isVisible('#open-post'),false);
    assert.deepEqual(errors,[]);
    pass('known restrictions immediately stop both panel entry paths');
  } finally {await context.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
