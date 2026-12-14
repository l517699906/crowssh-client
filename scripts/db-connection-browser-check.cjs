// Run Vite on 127.0.0.1:1431 first. All external requests are mocked.
const {chromium}=require(process.env.CROWSSH_PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CROWSSH_BROWSER_EXECUTABLE || undefined});
 const context=await browser.newContext({viewport:{width:1000,height:850}});
 let mode='404',calls=0;
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.hostname==='127.0.0.1'&&url.port==='1431'){
   if(url.pathname==='/form-qa')return route.fulfill({contentType:'text/html',body:`<html><div id="root"></div><script type="module">
import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$=()=>{}; window.$RefreshSig$=()=>type=>type; window.__vite_plugin_react_preamble_installed__=true;
await import('/qa-entry');</script></html>`});
   if(url.pathname==='/qa-entry')return route.fulfill({contentType:'application/javascript',body:`import React from '/node_modules/.vite/deps/react.js'; import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js'; import {DbConnectionFormDialog} from '/src/components/database/DbConnectionFormDialog.tsx'; import {createConnection} from '/src/api/dbConnection.ts'; import {applyTokens,islandsDark} from '/src/theme/themes.ts'; import '/src/theme.css'; import '/src/components/servers/servers.css'; import '/src/components/database/database.css'; applyTokens(islandsDark); ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(DbConnectionFormDialog,{servers:[],onClose:()=>{window.closedForm=true},onSave:async p=>{const r=await createConnection(p);return r.code==='0000'?null:r.info}}));`});
   return route.continue();
  }
  if(url.pathname.includes('auth/device/register'))return route.fulfill({json:{code:'0000',data:{principalId:'isolated-form-test',accessToken:'fake-token'}}});
  calls++;
  await new Promise(r=>setTimeout(r,150));
  if(mode==='404')return route.fulfill({status:404,body:''});
  if(mode==='business')return route.fulfill({status:400,json:{code:'DB_TLS_VERIFICATION_FAILED',info:'证书校验失败'}});
  return route.fulfill({json:{code:'0000',data:{serverVersion:'8.4',tlsEncrypted:true,tlsIdentityVerified:true}}});
 });
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log('PAGEERROR',e.message)});page.on('console',m=>{if(m.type()==='error')console.log(m.text())});
 await page.goto('http://127.0.0.1:1431/form-qa');
 await page.getByRole('button',{name:'测试连接',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'请检查'}).waitFor(); assert.equal(calls,0);
 await page.getByLabel('连接名称',{exact:true}).fill('开发数据库');await page.getByLabel('主机',{exact:true}).fill('db.example.test');await page.getByLabel('账号',{exact:true}).fill('reader');
 const pwd=page.locator('input[autocomplete="new-password"]');await pwd.fill('fake-password');
 await page.getByRole('button',{name:'显示密码',exact:true}).click();assert.equal(await pwd.getAttribute('type'),'text');await page.getByRole('button',{name:'隐藏密码',exact:true}).click();assert.equal(await pwd.getAttribute('type'),'password');
 await page.getByRole('button',{name:'增加端口',exact:true}).click();assert.equal(await page.getByRole('spinbutton').inputValue(),'3307');
 const heights=await page.locator('#db-panel-basic input, #db-panel-basic select').evaluateAll(es=>es.map(e=>e.getBoundingClientRect().height));assert(heights.every(h=>h===36));
 await page.screenshot({path:'/tmp/crowssh-db-form-basic-new.png'});
 await page.getByRole('tab',{name:'基础设置'}).focus();await page.keyboard.press('ArrowRight');assert.equal(await page.getByRole('tab',{name:'高级设置'}).getAttribute('aria-selected'),'true');
 await page.getByRole('spinbutton',{name:'建连超时'}).fill('31');await page.getByRole('tab',{name:'基础设置'}).click();await page.getByRole('button',{name:'测试连接',exact:true}).click();assert.equal(await page.getByRole('tab',{name:'高级设置'}).getAttribute('aria-selected'),'true');assert.equal(calls,0);
 await page.getByRole('spinbutton',{name:'建连超时'}).fill('10');await page.screenshot({path:'/tmp/crowssh-db-form-advanced-new.png'});
 await page.getByRole('button',{name:'测试连接',exact:true}).click();await page.getByRole('button',{name:'测试中…'}).waitFor();await page.getByRole('alert').filter({hasText:'HTTP 404'}).waitFor();
 await page.getByRole('button',{name:'保存连接',exact:true}).click();await page.getByRole('button',{name:'保存中…'}).waitFor();await page.getByRole('alert').filter({hasText:'HTTP 404'}).waitFor();
 mode='business';await page.getByRole('button',{name:'测试连接',exact:true}).click();await page.getByRole('alert').filter({hasText:'证书校验失败'}).waitFor();
 mode='success';await page.getByRole('button',{name:'测试连接',exact:true}).click();await page.getByRole('status').filter({hasText:'MySQL 8.4'}).waitFor();
 await page.getByRole('button',{name:'保存连接',exact:true}).click();await page.waitForFunction(()=>window.closedForm===true);
 await page.setViewportSize({width:390,height:760});await page.getByRole('tab',{name:'基础设置'}).click();assert(await page.locator('.db-form').evaluate(e=>e.getBoundingClientRect().right<=innerWidth));
 await page.evaluate(async () => {
  const {post}=await import('/src/api/request.ts');
  const original=window.fetch;
  window.fetch=async()=>new Response('',{status:500,statusText:''});
  try { const result=await post('/api/v1/db/test_connection',{}); if(result.info!=='请求失败（HTTP 500）')throw Error('Missing empty-statusText fallback'); }
  finally { window.fetch=original; }
 });
 assert.deepEqual(errors,[]);console.log(JSON.stringify({height:36,validation:true,hiddenPanelValidation:true,passwordVisibility:true,stepper:true,http404:true,businessError:true,testSuccess:true,saveSuccess:true,mobile:true}));await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
