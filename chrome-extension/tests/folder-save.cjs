// LoopPerch / Ivicaudax, MIT. Follows the isolated Chromium setup in tests/browser.cjs.
// https://github.com/IvicaudaxW2/x-video-download-to-gif/tree/2dde19a953ee7e1853aea495e09295cf74251899/chrome-extension
const {chromium}=require('@playwright/test');
const path=require('node:path'), assert=require('node:assert/strict');
const extension=path.resolve(__dirname,'../extension');

(async()=>{
  const context=await chromium.launchPersistentContext('',{
    channel:'chromium',headless:true,locale:'en-US',
    args:['--lang=en-US','--disable-extensions-except='+extension,'--load-extension='+extension]
  });
  try {
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror', e=>errors.push(e.message));
    page.setDefaultTimeout(6000);
    const url=new URL('/options.html', worker.url()).href;
    const save=page.locator('button[type=submit]');
    const mode=page.locator('#save-mode');
    const ready=async()=>page.waitForFunction(()=>!document.querySelector('[type=submit]').matches(':disabled'));
    await page.goto(url);
    await ready();
    // Hold each asynchronous result until after the first real click. No sleeps or CPU timing assumptions.
    for(const action of ['first','replace','cancel','deny','write-error','restore','restore-deny','no-save','storage-error']){
      const initial=action==='first'?null:'Previous';
      await page.evaluate(async initial=>{
        const root=await navigator.storage.getDirectory();
        await chrome.storage.local.remove('folderKey');
        await LoopFolder.put(initial?await root.getDirectoryHandle(initial,{create:true}):null);
        await chrome.storage.local.set({settings:{width:480,saveMode:'downloads'}});
      },initial);
      await page.reload();
      await ready();
      await mode.selectOption('folder');
      await page.locator('#width').fill('320');
      await page.evaluate(async action=>{
        const root=await navigator.storage.getDirectory();
        const handle=await root.getDirectoryHandle('Selected',{create:true});
        const gate=new Promise(resolve=>{window.finishChoice=resolve;});
        const set=chrome.storage.local.set.bind(chrome.storage.local);
        window.writeCalls=0;
        chrome.storage.local.set=async value=>{
          window.writeCalls++;
          if(action==='storage-error' && window.writeCalls===1)throw new Error('test storage failure');
          return set(value);
        };
        window.showDirectoryPicker=async()=>{
          await gate;
          if(action==='cancel')throw new DOMException('Canceled','AbortError');
          if(action==='deny')return {queryPermission:async()=>'denied'};
          // A non-cloneable handle makes the actual IDB put() fail.
          if(action==='write-error')return {queryPermission:async()=>'granted'};
          return handle;
        };
        if(action.startsWith('restore')){
          FileSystemHandle.prototype.queryPermission=async()=>window.testGranted?'granted':'prompt';
          FileSystemHandle.prototype.requestPermission=async()=>{
            await gate;
            window.testGranted=action==='restore';
            return window.testGranted?'granted':'denied';
          };
        }
      },action);
      if(action.startsWith('restore')){
        await save.click();
        await page.locator('#restore-folder').waitFor();
        await page.locator('#restore-folder').click();
      }else{
        await page.locator('#choose-folder').click();
      }
      assert.equal(await mode.isEnabled(),false);
      if(action!=='no-save'){
        if(action==='replace')await page.locator('#width').press('Enter');
        else await save.click();
        assert.equal(await save.isEnabled(),false);
        // Programmatic duplicate submissions must be ignored, even when bypassing button activation.
        await page.evaluate(()=>document.querySelector('form').requestSubmit());
        assert.equal(await page.locator('#saved').textContent(),'Saving settings…');
      }
      assert.equal(await page.evaluate(()=>window.writeCalls),0);
      await page.evaluate(()=>window.finishChoice());
      await page.waitForFunction(()=>!document.querySelector('#save-mode').matches(':disabled'));
      const read=()=>page.evaluate(async()=>({
        writes:window.writeCalls, message:document.querySelector('#saved').textContent,
        folder:(await LoopFolder.get())?.name, mode:(await chrome.storage.local.get('settings')).settings.saveMode
      }));
      let state=await read();
      if(action==='storage-error'){
        assert.equal(state.writes,1);
        assert.equal(state.mode,'downloads');
        assert.equal(state.folder,initial);
        assert.equal(state.message,await page.evaluate(()=>lpText('settingsNotSaved')));
        await save.click();
        await ready();
        state=await read();
      }
      const success=['first','replace','restore','storage-error'].includes(action);
      const expectedFolder=action==='restore'?initial:(success?'Selected':initial);
      assert.equal(state.folder,expectedFolder,action);
      assert.equal(state.writes,success?(action==='storage-error'?2:1):0,action);
      const messageKey=success?'saved':action==='cancel'?'saveCancelled':'folderAccess';
      assert.equal(state.message,action==='no-save'?'':await page.evaluate(key=>lpText(key),messageKey),action);
      await page.reload();
      await ready();
      assert.equal(await mode.inputValue(),success?'folder':'downloads',action);
      assert.equal(await page.locator('#width').inputValue(),success?'320':'480',action);
      assert.equal(await page.locator('#folder-name').textContent(),expectedFolder,action);
      console.log('PASS:',action);
    }
    for(const target of ['ask','downloads']){
      await mode.selectOption(target);
      await save.click();
      await ready();
      await page.reload();
      await ready();
      assert.equal(await mode.inputValue(),target);
      console.log('PASS:',target);
    }
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
