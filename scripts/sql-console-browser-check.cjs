// Requires local Vite on port1429; external API calls are mocked.
const {chromium}=require(process.env.CROWSSH_PLAYWRIGHT_MODULE || 'playwright');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CROWSSH_BROWSER_EXECUTABLE || undefined});
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 const sent=[]; let polls=0; let closing=false; let closed=false; const errors=[];const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 const connection={connectionId:'test-db',connectionName:'Local validation',dbType:'MYSQL',host:'db.test',port:3306,username:'reader',defaultDatabase:'app',sslMode:'VERIFY_IDENTITY',tlsServerName:'db.test',configVersion:1,aiDataMode:'METADATA_ONLY',aiAllowedColumns:[],connectTimeout:10,queryTimeout:60,maxRows:1000,hasPassword:true,hasCaCertificate:false};
 const session={dbSessionId:'test-session',sessionGeneration:1,connectionId:'test-db',configVersion:1,currentDatabase:'app',targetContextVersion:1,lifecycleStatus:'READY',consoleLaneStatus:'READY',aiLaneStatus:'NOT_OPEN',autoCommit:true,transactionState:'IDLE',sessionTimeZone:'UTC',serverVersion:'8.4.9',tlsEncrypted:true,tlsIdentityVerified:true};
 await context.route('**/*',route=>{
  const url=new URL(route.request().url());if(url.hostname==='127.0.0.1'&&url.port==='1429')return route.continue();
  let data=[]; if(url.pathname.includes('/session/'))sent.push({path:url.pathname,body:route.request().postDataJSON()});
  if(url.pathname.includes('auth/device/register'))data={principalId:'ui-test',accessToken:'test-token'};
  else if(url.pathname.endsWith('connection_list')&&url.pathname.includes('/db/'))data=[connection];
  else if(url.pathname.endsWith('/session/open'))data=session;
  else if(url.pathname.endsWith('/session/list'))data=closed?[]:[session];
  else if(url.pathname.endsWith('/session/close')){closing=true;data={dbSessionId:session.dbSessionId,lifecycleStatus:'CLOSING'};}
  else if(url.pathname.endsWith('/session/prepare'))data={executionId:'exec-1',state:'PREPARED',kind:'QUERY',riskLevel:'LOW',reasons:[],sqlHash:'test-hash',targetDatabase:'app',configVersion:1,targetContextVersion:1,expiresAt:new Date(Date.now()+60000).toISOString()};
  else if(url.pathname.endsWith('/session/execute'))data={executionId:'exec-1',source:'CONSOLE',state:'RUNNING'};
  else if(url.pathname.endsWith('/session/execution')){polls++;data={executionId:'exec-1',source:'CONSOLE',state:'FINISHED',outcome:'SUCCEEDED',resultAvailable:true,result:{columns:[{ordinal:1,label:'id',typeName:'BIGINT'}],rows:[['18446744073709551615']],rowCount:1,affectedRows:null,truncated:false,truncationReasons:[],executionMillis:12,totalMillis:12,transactionState:'IDLE',autoCommit:true,sessionReusable:true}};}
  else if(url.pathname.endsWith('/metadata/databases'))data=['app'];
  else if(url.pathname.endsWith('query_ai_agent_config_list'))data=[{agentId:'db',agentName:'DB Agent',agentDesc:'test',resourceKind:'DB'}];
  return route.fulfill({json:{code:'0000',data}});
 });
 await page.goto('http://127.0.0.1:1429/');await page.getByTitle('数据库',{exact:true}).click();
 await page.getByRole('button',{name:'Local validation db.test:3306'}).click();
 await page.getByText('MySQL 8.4.9 · TLS 已加密，服务器身份已验证 · 会话时区：UTC',{exact:true}).waitFor();
 const splitter=page.getByRole('separator',{name:'调整 SQL 编辑区高度'});
 await splitter.focus();await splitter.press('ArrowDown');
 if(await splitter.getAttribute('aria-valuenow')!=='260')throw Error('keyboard resize');
 const bounds=await splitter.boundingBox();
 await page.mouse.move(bounds.x+20,bounds.y+3);await page.mouse.down();await page.mouse.move(bounds.x+20,bounds.y+63);await page.mouse.up();
 if(await splitter.getAttribute('aria-valuenow')!=='320')throw Error('pointer resize');
 await page.locator('.cm-content').fill('SELECT id FROM app.t;');
 await page.getByRole('button',{name:/准备执行/}).click();
 await page.getByRole('button',{name:'执行这条 SQL',exact:true}).click();
 await page.getByText('18446744073709551615',{exact:true}).waitFor();
 if(sent.filter(x=>x.path.endsWith('/prepare')).length!==1||sent.filter(x=>x.path.endsWith('/execute')).length!==1)throw Error('duplicate execute');
 if(sent.find(x=>x.path.endsWith('/execute')).body.executionId!=='exec-1')throw Error('wrong frozen id');
 if(!polls||errors.length)throw Error(JSON.stringify({polls,errors}));
 await page.screenshot({path:'/tmp/crowssh-db-result.png',fullPage:true});
 await page.getByRole('button',{name:'关闭 Local validation',exact:true}).click();
 await page.getByText('会话正在清理，请刷新状态确认是否已关闭。',{exact:true}).waitFor();
 if(!closing)throw Error('close was not sent');
 closed=true;await page.getByRole('button',{name:'刷新会话状态',exact:true}).click();
 await page.getByText('会话已不可执行，编辑器草稿仍保留；请重新打开数据库工作台。',{exact:true}).waitFor();
 await page.getByRole('button',{name:'关闭 Local validation',exact:true}).click();
 await page.getByRole('button',{name:'关闭 Local validation',exact:true}).waitFor({state:'detached'});
 if(sent.filter(x=>x.path.endsWith('/close')).length!==1)throw Error('closed tab called server again');
 console.log(JSON.stringify({errors,prepareExecutePoll:true,exactBigint:true,closingLifecycle:true,polls}));await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
