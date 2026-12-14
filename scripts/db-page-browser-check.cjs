// Run Vite on 127.0.0.1:1429 first. All external requests are mocked.
const {chromium}=require(process.env.CROWSSH_PLAYWRIGHT_MODULE || 'playwright');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CROWSSH_BROWSER_EXECUTABLE || undefined});
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 let opens=0; const errors=[];const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 const connection={connectionId:'test-db',connectionName:'开发数据库',dbType:'MYSQL',host:'db.test',port:3306,username:'reader',defaultDatabase:'app',sslMode:'VERIFY_IDENTITY',tlsServerName:'db.test',configVersion:1,aiDataMode:'METADATA_ONLY',aiAllowedColumns:[],connectTimeout:10,queryTimeout:60,maxRows:1000,hasPassword:true,hasCaCertificate:false};
 const session={dbSessionId:'test-session',sessionGeneration:1,connectionId:'test-db',configVersion:1,currentDatabase:'app',targetContextVersion:1,lifecycleStatus:'READY',consoleLaneStatus:'READY',aiLaneStatus:'NOT_OPEN',autoCommit:true,transactionState:'IDLE',sessionTimeZone:'UTC',serverVersion:'8.4',tlsEncrypted:true,tlsIdentityVerified:true,capabilityStates:{INSTANCE:'AVAILABLE',PROCESSES:'AVAILABLE',LOCKS:'PERMISSION_DENIED'}};
 await context.route('**/*',route=>{
  const url=new URL(route.request().url());if(url.hostname==='127.0.0.1'&&url.port==='1429')return route.continue();
  let data=[];
  if(url.pathname.includes('auth/device/register'))data={principalId:'ui-test',accessToken:'test-token'};
  else if(url.pathname.endsWith('connection_list')&&url.pathname.includes('/db/'))data=[connection,{...connection,connectionId:'report-db',connectionName:'报表数据库',host:'report.internal',tunnelSshConnectionId:'ssh-1'}];
  else if(url.pathname.endsWith('/session/open')){opens++;data=session;}
  else if(url.pathname.endsWith('/session/list'))data=[session];
  else if(url.pathname.endsWith('/metadata/databases'))data=['app','analytics'];
  else if(url.pathname.endsWith('/metadata/tables'))data=[{name:'users',kind:'TABLE'},{name:'orders',kind:'TABLE'}];
  else if(url.pathname.endsWith('/metadata/table'))data={columns:[{name:'id',ordinal:1,typeName:'BIGINT',keyType:'PRI',nullable:false},{name:'name',ordinal:2,typeName:'VARCHAR',nullable:true}]};
  else if(url.pathname.endsWith('query_ai_agent_config_list'))data=[{agentId:'db',agentName:'DB Agent',agentDesc:'test',resourceKind:'DB'}];
  return route.fulfill({json:{code:'0000',data}});
 });
 await page.goto('http://127.0.0.1:1429/');await page.getByTitle('数据库',{exact:true}).click();
 await page.getByRole('button',{name:'选择连接 开发数据库',exact:true}).click();
 if(opens!==0)throw Error('Selection opened a session');
 const listStyle=await page.locator('.db-connection-row').first().evaluate(e=>({padding:getComputedStyle(e).padding,gap:getComputedStyle(e).gap,height:e.getBoundingClientRect().height}));
 if(listStyle.padding!=='8px'||listStyle.gap!=='10px')throw Error('SSH row spacing mismatch');
 if(await page.getByText('当前会话',{exact:true}).count()||await page.getByText('已保存的连接',{exact:true}).count()||await page.getByText('双击打开',{exact:true}).count())throw Error('Unwanted headings remain');
 await page.getByRole('button',{name:'选择连接 开发数据库',exact:true}).dblclick();
 await page.getByText('查询结果将在这里显示').waitFor();
 await page.getByRole('button',{name:'选择连接 开发数据库',exact:true}).dblclick();
 if(opens!==1)throw Error('Existing session was duplicated');
 await page.locator('.db-schema > details').first().locator('summary').first().click();
 await page.getByText('users',{exact:true}).waitFor();
 await page.locator('.db-schema-table').first().locator('summary').click();
 await page.getByRole('button',{name:'插入表名',exact:true}).first().click();
 if(!(await page.locator('.cm-content').innerText()).includes('`app`.`users`'))throw Error('Insert table failed');
 if(await page.locator('.db-capabilities').getAttribute('open')!==null)throw Error('Diagnostics should start collapsed');
 await page.locator('.db-capabilities > summary').click();
 await page.getByText('权限不足',{exact:true}).waitFor();
 await page.screenshot({path:'/tmp/crowssh-db-page-new.png',fullPage:true});
 await page.getByRole('button',{name:'编辑连接 开发数据库',exact:true}).click();
 await page.getByRole('dialog').waitFor();await page.getByRole('button',{name:'取消',exact:true}).click();
 await page.getByRole('button',{name:'删除连接 开发数据库',exact:true}).click();
 await page.getByRole('alertdialog').waitFor();await page.getByRole('button',{name:'取消',exact:true}).click();
 await page.setViewportSize({width:1000,height:760});await page.screenshot({path:'/tmp/crowssh-db-page-compact.png',fullPage:true});
 const overflow=await page.locator('.db-view').evaluate(e=>e.scrollWidth>e.clientWidth);if(overflow)throw Error('Sidebar overflow');
 if(errors.length)throw Error(errors.join(';'));console.log(JSON.stringify({selection:true,open:true,reuse:true,schema:true,insert:true,diagnostics:true,edit:true,deleteConfirmation:true,sidebarFits:true}));await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
