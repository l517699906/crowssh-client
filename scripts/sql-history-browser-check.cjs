// Run Vite on 127.0.0.1:1429 first. External traffic is intercepted.
const { chromium } = require(process.env.CROWSSH_PLAYWRIGHT_MODULE || 'playwright');
(async () => {
 const browser = await chromium.launch({headless:true,executablePath:process.env.CROWSSH_BROWSER_EXECUTABLE || undefined});
 const context = await browser.newContext();
 await context.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.hostname === '127.0.0.1' && url.port === '1429') {
   if(url.pathname === '/history-qa') return route.fulfill({contentType:'text/html',body:'<!doctype html><title>History QA</title>'});
   return route.continue();
  }
  if(url.pathname === '/api/v1/auth/device/register') return route.fulfill({json:{code:'0000',data:{principalId:'isolated-test-owner',accessToken:'isolated-test-token'}}});
  return route.abort();
 });
 const page=await context.newPage(); await page.goto('http://127.0.0.1:1429/history-qa');
 const result=await page.evaluate(async () => {
  const h=await import('/src/lib/sqlHistory.ts');
  const entry=(id,time=Date.now())=>({executionId:id,time,sqlHash:'hash',status:'SUCCEEDED',durationMillis:1,sql:'SELECT id FROM app.t'});
  await Promise.all(Array.from({length:205},(_,i)=>h.recordSqlHistory('a',entry(String(i)))));
  let a=await h.readSqlHistory('a'); if(a.entries.length!==200||a.entries.some(e=>e.sql))throw Error('quota/default privacy');
  if((await h.readSqlHistory('b')).entries.length)throw Error('connection isolation');
  await h.setSqlHistoryText('a',true);await h.recordSqlHistory('a',entry('text'));
  if(!(await h.readSqlHistory('a')).entries.find(e=>e.executionId==='text').sql)throw Error('optin');
  await h.setSqlHistoryText('a',false);if((await h.readSqlHistory('a')).entries.some(e=>e.sql))throw Error('remove raw');
  await new Promise((resolve,reject)=>{const r=indexedDB.open('crowssh-sql-history',1);r.onsuccess=()=>{const db=r.result;const tx=db.transaction('history','readwrite');tx.objectStore('history').put({key:JSON.stringify(['other-owner','unopened']),keepSql:true,entries:[entry('old',Date.now()-8*86400000)]});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=reject}});
  await h.pruneSqlHistory();
  const expired=await new Promise((resolve,reject)=>{const r=indexedDB.open('crowssh-sql-history',1);r.onsuccess=()=>{const db=r.result;const tx=db.transaction('history');const q=tx.objectStore('history').get(JSON.stringify(['other-owner','unopened']));q.onsuccess=()=>resolve(q.result);tx.oncomplete=()=>db.close();tx.onerror=reject}});
  if(expired.entries.length||!expired.keepSql)throw Error('global prune or preference loss');
  await h.clearSqlHistory('a');if((await h.readSqlHistory('a')).entries.length)throw Error('clear');
  return {concurrentWrites:205,cap:200,defaultSqlOmitted:true,connectionIsolation:true,optInAndRemoval:true,unopenedScopePruned:true,clear:true};
 });
 const other=await context.newPage();await other.goto('http://127.0.0.1:1429/history-qa');
 await Promise.all([page,other].map((tab,index)=>tab.evaluate(async (prefix)=>{
  const h=await import('/src/lib/sqlHistory.ts');
  await Promise.all(Array.from({length:75},(_,i)=>h.recordSqlHistory('shared',{executionId:`${prefix}-${i}`,time:Date.now(),sqlHash:'hash',status:'SUCCEEDED',durationMillis:1})));
 },index)));
 const count=await page.evaluate(async()=>{const h=await import('/src/lib/sqlHistory.ts');return (await h.readSqlHistory('shared')).entries.length});
 if(count!==150)throw Error(`cross-window lost updates: ${count}`);
 await page.evaluate(async()=>{const h=await import('/src/lib/sqlHistory.ts');await h.setSqlHistoryText('shared',true)});
 await other.evaluate(async()=>{const h=await import('/src/lib/sqlHistory.ts');await h.setSqlHistoryText('shared',false)});
 await page.evaluate(async()=>{
  const h=await import('/src/lib/sqlHistory.ts');
  await h.recordSqlHistory('shared',{executionId:'after-disable',time:Date.now(),sqlHash:'hash',status:'SUCCEEDED',durationMillis:1,sql:'SELECT id FROM app.t'});
  if((await h.readSqlHistory('shared')).entries.some(e=>e.sql))throw Error('stale window ignored disabled preference');
 });
 console.log(JSON.stringify({...result,multiWindowWrites:count,preferenceAppliedAcrossWindows:true}));await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
