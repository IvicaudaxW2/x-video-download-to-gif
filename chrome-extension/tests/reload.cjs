// Local synthetic page, no X account or external media required.
// Playwright (Microsoft), https://playwright.dev/docs/chrome-extensions
// Chrome runtime lifecycle, https://developer.chrome.com/docs/extensions/reference/api/runtime#method-reload
const {chromium}=require('@playwright/test');
const assert=require('node:assert/strict');
const path=require('node:path');
const ext=path.resolve(__dirname,'../extension');
const rounds=Number(process.env.LOOPPERCH_RELOAD_ROUNDS||2);
const url='https://x.com/example/status/123456789';
const html=`<!DOCTYPE html><article><a href="/example/status/123456789"><time>Now</time></a>
  <div data-testid="videoPlayer"><video width="260" height="160"></video></div></article>
  <script>
    window.addEventListener('contextmenu',e=>{
      e.preventDefault();
      document.querySelector('#site')?.remove();
      document.body.insertAdjacentHTML('beforeend','<div id="site" role="menu" style="position:fixed;left:'+e.clientX+'px;top:'+e.clientY+'px"><button role="menuitem">Copy video address</button></div>');
    });
    window.announce=()=>window.postMessage({source:'xgif-media-v1',post:{id:'123456789',author:'example',
      items:[{id:'sample',type:'video',url:'https://video.twimg.com/ext_tw_video/sample.mp4'}]}},location.origin);
  </script>`;
// Unpacked command-line extensions can unload on runtime.reload in headless mode.
// Use a fresh browser for each cycle so that both the initial and stale menus are checked.
async function cycle(i) {
  const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,
    args:['--lang=en-US','--disable-extensions-except='+ext,'--load-extension='+ext,'--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    const worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:15000});
    const options=new URL('options.html',worker.url()).href;
    const page=await ctx.newPage();
    await ctx.route('https://x.com/**',r=>r.fulfill({contentType:'text/html',body:html}));
    const exceptions=[];
    const cdp=await ctx.newCDPSession(page);
    cdp.on('Runtime.exceptionThrown',({exceptionDetails:d})=>exceptions.push(d.exception?.description||d.text));
    await cdp.send('Runtime.enable');
    const actions=page.locator('.xgif-site-actions');
    const checkLive=async()=>{
      await page.goto(url);
      await page.evaluate(()=>window.announce());
      await page.locator('video').click({button:'right',timeout:3000});
      await actions.waitFor({timeout:4000});
      assert.equal(await actions.count(),1);
      assert.deepEqual(await actions.locator('button').allTextContents(),['Convert to GIF','Download MP4','Trim to GIF…']);
      assert.equal(await page.locator('#site > button').innerText(),'Copy video address');
    };
    await checkLive();
    {
      const trigger=await ctx.newPage();
      await trigger.goto(options);
      const closed=trigger.waitForEvent('close',{timeout:8000});
      await trigger.evaluate(()=>{setTimeout(()=>chrome.runtime.reload(),50);});
      await closed;
      await page.waitForTimeout(500);
      if(i%2===0)await page.evaluate(()=>{for(let n=0;n<12;n++)window.announce();});
      else await actions.locator('button').first().click({timeout:2000});
      await page.waitForTimeout(300);
      const old=await actions.count();
      await page.locator('#site').evaluate(el=>el.remove());
      await page.locator('video').click({button:'right',timeout:3000});
      await page.waitForTimeout(250);
      console.log(JSON.stringify({round:i+1,exceptions:exceptions.length,first:exceptions[0]?.slice(0,200),oldControls:old,staleMenu:await actions.count()}));
      assert.equal(exceptions.length,0);
      assert.equal(old,0);
      assert.equal(await actions.count(),0);
      assert.equal(await page.locator('#site > button').count(),1);
    }
    assert.equal(exceptions.length,0);
  }finally{await ctx.close();}
}
(async()=>{
  for(let i=0;i<rounds;i++) await cycle(i);
  console.log('PASS: live menu appears once and stale controls detach on extension reload');
})().catch(err=>{console.error(err);process.exitCode=1;});
