import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {chromium} from "playwright";

const origin="http://127.0.0.1:8765";
const server=spawn("python3",["-m","http.server","8765","--bind","127.0.0.1"],{stdio:"ignore"});
let browser;
try {
  for(let i=0;i<30;i++){
    try {if((await fetch(origin+"/index.html")).ok)break;}catch{}
    await new Promise(r=>setTimeout(r,100));
  }
  browser=await chromium.launch({headless:true});
  for(const viewport of [{width:390,height:844},{width:1280,height:800}]){
    const page=await browser.newPage({viewport});
    // No production network effects. External sign-in/backend requests refused.
    await page.route("**/*",route=>route.request().url().startsWith(origin+"/")?route.continue():route.abort());
    await page.goto(origin+"/index.html#login");
    await page.locator("#recover-toggle").click();
    assert.equal(await page.locator("#recover-form").isVisible(),true);
    assert.equal(await page.locator("#recover-account").isDisabled(),true);
    assert.equal(await page.locator("#recover-transfer-step").isVisible(),false);
    await page.locator("#recover-prepare").click();
    assert.match(await page.locator("#recover-status").innerText(),/username and phone/);
    assert.equal(await page.locator("#recover-account").isDisabled(),true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.screenshot({path:"transfer-"+viewport.width+".png",fullPage:true});
    await page.close();
  }
  console.log("Local mobile/desktop recovery screens pass, production requests blocked");
}finally{if(browser)await browser.close();server.kill();}
