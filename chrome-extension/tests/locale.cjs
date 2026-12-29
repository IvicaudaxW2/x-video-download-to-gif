const {chromium}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const ext=path.resolve(__dirname,'../extension'),out=path.resolve(__dirname,'../test-results');
fs.mkdirSync(out,{recursive:true});
(async()=>{
  const results=[];
  for(const lang of fs.readdirSync(path.join(ext,'_locales'))){
    const locale=lang==='en'?'en-US':lang.replace('_','-');
    const dict=JSON.parse(fs.readFileSync(path.join(ext,'_locales',lang,'messages.json'),'utf8'));
    const title=dict.extName.message,summary=dict.extDescription.message;
    assert.ok(title.length<=75 && summary.length<=132);
    const search=title+' '+summary;
    const terms=lang==='en'?['X GIF','video to gif','GIF Downloader','Twitter','MP4']:lang==='zh_CN'?['X GIF','推特视频转 GIF','动图','MP4','Twitter']:['GIF'];
    for(const term of terms)assert.ok(search.toLowerCase().includes(term.toLowerCase()),term);
    const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,locale,
      args:['--lang='+locale,'--disable-extensions-except='+ext,'--load-extension='+ext,'--host-resolver-rules=MAP * ~NOTFOUND']});
    try{
      const worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:9000});
      const base='chrome-extension://'+new URL(worker.url()).host;
      const actual=await worker.evaluate(()=>[chrome.i18n.getUILanguage(),chrome.runtime.getManifest().name,chrome.runtime.getManifest().description]);
      const page=await ctx.newPage();
      await page.setViewportSize({width:430,height:680});
      await page.goto(base+'/options.html');
      await page.locator('#target-preset').selectOption('custom');
      await page.locator('#keep-mp4').check();
      const validity=await page.evaluate(()=>[document.body.scrollWidth,document.querySelector('[data-i18n=gifSize]').textContent]);
      const loaded=actual[1]===title && actual[2]===summary;
      if(loaded){
        const warning=await page.evaluate(()=>LoopFolder.unavailable());
        assert.ok(warning.includes(dict.chromeFolder.message)&&warning.includes(dict.askFolder.message),locale+' folder alternatives');
        const labels=await worker.evaluate(()=>['awaitMedia','missingPost','downloadGif','convertGif','downloadBlocked'].map(k=>chrome.i18n.getMessage(k)));
        assert.deepEqual(labels,['awaitMedia','missingPost','downloadGif','convertGif','downloadBlocked'].map(k=>dict[k].message));
        assert.equal(validity[1],dict.gifSize.message);assert.ok(validity[0]<=430);}
      const info={locale,title,terms,actualUI:actual[0],loaded,width:validity[0],summaryChars:summary.length};
      results.push(info);console.log(JSON.stringify(info));
      if(loaded)await page.screenshot({path:path.join(out,'options-'+lang+'.png'),fullPage:true});
    }finally{await ctx.close();}
  }
  fs.writeFileSync(path.join(out,'store-fields.json'),JSON.stringify(results,null,2));
  assert.ok(results.every(item=>item.loaded),'Some browser profiles ignored the locale');
})().catch(e=>{console.error(e);process.exitCode=1;});
