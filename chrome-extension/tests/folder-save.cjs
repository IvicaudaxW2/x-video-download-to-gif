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
    // Both Chrome-managed modes must work without the folder database.
    const isolated=await context.newPage();
    await isolated.addInitScript(()=>{
      window.folderOpens=0;
      const open=indexedDB.open.bind(indexedDB);
      indexedDB.open=(name,...args)=>{
        if(name!=='loopperch-files')return open(name,...args);
        window.folderOpens++;
        throw new DOMException('Internal error opening backing store for indexedDB.open.','UnknownError');
      };
    });
    for(const saveMode of ['downloads','ask']){
      await page.evaluate(saveMode=>chrome.storage.local.set({settings:{saveMode},folderKey:'remembered'}),saveMode);
      await isolated.goto(url+'?mode='+saveMode);
      await isolated.locator('#settings-fields:enabled').waitFor();
      assert.equal(await isolated.innerText('#saved'),'');
      await isolated.click('button[type=submit]');
      await isolated.locator('#settings-fields:enabled').waitFor();
      assert.equal(await isolated.innerText('#saved'),'Saved');
      assert.equal(await isolated.evaluate(()=>window.folderOpens),0);
    }
    await isolated.selectOption('#save-mode','folder');
    await isolated.locator('#choose-folder:enabled').waitFor();
    await isolated.click('button[type=submit]');
    await isolated.locator('#settings-fields:enabled').waitFor();
    const warning=await isolated.innerText('#saved');
    assert.match(warning,/Chrome downloads/);
    assert.match(warning,/Ask where to save each file/);
    assert.doesNotMatch(warning,/indexedDB|backing store/i);
    assert.deepEqual(await isolated.evaluate(async()=>{
      const {settings,folderKey}=await chrome.storage.local.get(['settings','folderKey']);
      return [settings.saveMode,folderKey];
    }),['ask','remembered']);
    await isolated.selectOption('#save-mode','downloads');
    assert.equal(await isolated.innerText('#saved'),'');
    // A previous lookup may finish after the user has left the folder mode.
    await isolated.evaluate(()=>{
      LoopFolder.get=()=>new Promise((resolve,reject)=>{
        window.failLookup=()=>reject(new DOMException('late database failure','UnknownError'));
      });
    });
    await isolated.selectOption('#save-mode','folder');
    await isolated.selectOption('#save-mode','ask');
    await isolated.click('button[type=submit]');
    await isolated.locator('#settings-fields:enabled').waitFor();
    await isolated.evaluate(()=>window.failLookup());
    await isolated.locator('#choose-folder:enabled').waitFor({state:'attached'});
    assert.equal(await isolated.innerText('#saved'),'Saved');
    assert.equal(await isolated.isVisible('#folder-controls'),false);
    await isolated.selectOption('#save-mode','folder');
    await isolated.click('button[type=submit]');
    assert.equal(await isolated.locator('button[type=submit]').isEnabled(),false);
    await isolated.evaluate(()=>window.failLookup());
    await isolated.locator('#settings-fields:enabled').waitFor();
    assert.equal(await isolated.innerText('#saved'),warning);
    assert.equal(await isolated.evaluate(async()=>(await chrome.storage.local.get('settings')).settings.saveMode),'ask');
    await isolated.close();
    console.log('PASS: Chrome-managed modes skip IndexedDB and a folder error preserves the previous choice');
    console.log('PASS: late lookup cannot overwrite another mode and fast Save waits for the active folder');
    // Pause only the key lookup. Keep the actual IndexedDB and permission
    // methods live so we catch work started after leaving folder mode.
    for (const target of ['downloads','ask']) {
      await page.reload();await ready();
      await page.evaluate(()=>{
        const get=chrome.storage.local.get.bind(chrome.storage.local);
        const open=indexedDB.open.bind(indexedDB);
        window.folderOpens=0;
        indexedDB.open=(name,...args)=>{
          if(name==='loopperch-files')window.folderOpens++;
          return open(name,...args);
        };
        chrome.storage.local.get=async key=>{
          if(key==='folderKey')await new Promise(resolve=>{window.releaseKey=resolve;});
          return get(key);
        };
        const read=LoopFolder.get;
        LoopFolder.get=(...args)=>window.lookup=read(...args);
      });
      await mode.selectOption('folder');
      await mode.selectOption(target);
      const opens=await page.evaluate(async()=>{
        window.releaseKey();
        await window.lookup.catch(()=>{});
        return window.folderOpens;
      });
      assert.equal(opens,0,target);
    }
    console.log('PASS: leaving folder mode during the key lookup skips the database open');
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
      assert.equal(state.message,action==='write-error'?warning:action==='no-save'?'':await page.evaluate(key=>lpText(key),messageKey),action);
      await page.reload();
      await ready();
      assert.equal(await mode.inputValue(),success?'folder':'downloads',action);
      assert.equal(await page.locator('#width').inputValue(),success?'320':'480',action);
      if(!success) await mode.selectOption('folder');
      await page.locator('#choose-folder:enabled').waitFor();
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
