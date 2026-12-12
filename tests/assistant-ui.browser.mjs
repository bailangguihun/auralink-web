// Run only against a loopback Next preview. Every API response is isolated and synthetic.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {newState,responseFor,id,png} from './fixtures/assistant-ui-runtime.mjs';
import {checkAssistantDialog} from './fixtures/assistant-dialog.mjs';
import {checkCommunityDialog, communityDialogResponse} from './fixtures/community-dialog.mjs';
const origin=key=>{const u=new URL(process.env[key]);assert.equal(u.protocol,'http:');assert.equal(u.hostname,'127.0.0.1');return u.origin;};
const web=origin('ASSISTANT_WEB_URL'),api=origin('ASSISTANT_API_URL'),out=process.env.ASSISTANT_BROWSER_OUTPUT;assert(out);await mkdir(out,{recursive:true});
const buildId=await readFile(new URL('../.next/BUILD_ID',import.meta.url),'utf8').then(s=>s.trim()).catch(()=>null);
const requestedCases=process.env.ASSISTANT_CASES?.split(',').map(name=>name.trim())??null;
const result={
 boundary:'Real Assistant and Community UI; loopback-only intercepted fixtures. No paid model, production write or provider call.',
 browser:null,buildId,registeredCases:[],requestedCases,missingCases:[],cases:[],blocked:[],pageErrors:[],console:[],
 status:'RUNNING',complete:false,errors:[],
};
const save=()=>writeFile(`${out}/BROWSER_RESULT.json`,JSON.stringify(result,null,2));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let i=0;i<120;i++){if(await fn())return;await sleep(50);}throw Error(label);}
const chatKey=page=>page.evaluate(sessionId=>{
 const value=sessionStorage.getItem(`assistant.operation:900001:CHAT_EXECUTION:${sessionId}`);
 return value?JSON.parse(value).key:null;
},id(1));
function assertChatRequests(state,...checks){
 const [submit,...resolutions]=state.writes;
 assert.equal(submit.method,'POST');
 assert.equal(submit.path,`/api/v1/assistant/sessions/${id(1)}/runs`);
 const {requestKey}=submit.body;
 assert.ok(requestKey);
 assert.deepEqual(resolutions,checks.map(check=>({
  method:'POST',path:'/api/v1/assistant/requests/resolve',
  body:{operation:'CHAT_EXECUTION',sessionId:id(1),requestKey,...(check==='manual'?{closeIfMissing:true}:{})},
 })),'Only resolve the original request. Never resubmit, and close only on explicit recovery.');
 return requestKey;
}
async function runScenario(browser,{name,fn,options}) {
 const viewport={width:options.mobile?390:1440,height:options.height||1000};
 const state=newState(options),record={name,viewport};result.cases.push(record);
 const nativeUploadServer = options.nativeUpload ? createServer((req, res) => {
  res.setHeader('access-control-allow-origin', web);
  if (req.method === 'OPTIONS') {
   res.writeHead(204, { 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'authorization,content-type' });
   res.end();
   return;
  }
  req.resume();
  req.on('end', async () => {
   const response = responseFor(state, req.method, new URL(req.url, api), null);
   await state.uploadGate;
   res.writeHead(response.status, { 'content-type': response.contentType });
   res.end(JSON.stringify(response.body));
  });
 }) : null;
 if (nativeUploadServer) await new Promise((resolve, reject) => {
  nativeUploadServer.once('error', reject).listen(Number(new URL(api).port), '127.0.0.1', resolve);
 });
 const context=await browser.newContext({viewport,serviceWorkers:'block',reducedMotion:'reduce'});
 // Intercepted documents lack a network address space in Chromium. The upload
 // progress test alone needs a real XHR to its own loopback fixture.
 if(nativeUploadServer)await context.grantPermissions(['local-network-access'],{origin:web});
 await context.addInitScript(web=>{if(location.origin===web)localStorage.setItem('artlive.session.token.v1','ISOLATED_ASSISTANT_NOT_A_JWT');},web);
 if(options.communityDialog)record.communityRequests=[];
 if(options.communityImport){
  state.attachment.sha256=createHash('sha256').update(png).digest('hex');
  await context.addInitScript(({postId,imageId})=>sessionStorage.setItem('artlive.community.handoff.v1:900001',JSON.stringify({
   actorId:'900001',savedAt:Date.now(),handoff:{target:'assistant',title:'隔离社区作品',text:'请点评这幅隔离作品。',postId,imageIds:[imageId]},
  })),{postId:id(91),imageId:id(92)});
 }
 if(options.speech)await context.addInitScript(()=>{window.SpeechRecognition=class {start(){setTimeout(()=>{this.onresult?.({results:[[{transcript:'语音转写待编辑'}]]});this.onend?.();},20);}abort(){this.onend?.();}};});
 if(options.completeVoice)await context.addInitScript(()=>{window.spokenReplies=[];window.speechSynthesis.speak=utterance=>window.spokenReplies.push(utterance.text);});
 await context.routeWebSocket('**/*',async ws=>{
  result.blocked.push({case:name,method:'WebSocket',url:ws.url()});
  await ws.close();
 });
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),method=req.method();
  if(options.communityDialog&&u.origin===web&&u.pathname.startsWith('/api/community/')){
   const json=communityDialogResponse(method,u);
   if(json!==undefined){
    record.communityRequests.push({method,path:u.pathname});
    return route.fulfill({json});
   }
   result.blocked.push({case:name,method,url:req.url()});return route.abort();
  }
  if(options.communityImport&&u.origin===web&&u.pathname===`/api/community/posts/${id(91)}`){
   const contentUrl=`/api/community/media/${id(92)}`;
   return route.fulfill({json:{id:id(91),content:'隔离作品',createdAt:'2026-10-25T06:30:00Z',author:{id:'fixture',displayName:'隔离作者'},
    likeCount:0,commentCount:0,liked:false,favorited:false,galleryReference:null,images:[{id:id(92),filename:'隔离.png',mimeType:'image/png',
     bytes:png.length,width:1,height:1,sha256:state.attachment.sha256,contentUrl,previewUrl:contentUrl+'?variant=preview'}]}});
  }
  if(options.communityImport&&u.origin===web&&u.pathname===`/api/community/media/${id(92)}`){
   state.communityMediaReads=(state.communityMediaReads||0)+1;
   if(state.communityMediaReads===1){
    await state.communityImageGate;
    return route.fulfill({status:503,json:{message:'隔离图片读取失败'}});
   }
   return route.fulfill({status:200,contentType:'image/png',body:png});
  }
  if(u.origin===api){
   if(method==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':web,'access-control-allow-methods':'GET,POST,PATCH,DELETE,OPTIONS','access-control-allow-headers':'authorization,content-type'}});
   if (nativeUploadServer && method === 'POST' && u.pathname.endsWith('/attachments')) return route.continue();
   const response=responseFor(state,method,u,req.postData()?.startsWith('{')?req.postDataJSON():null);
   if(method==='POST'&&u.pathname.endsWith('/attachments'))await state.uploadGate;
   if(state.lookupGate&&u.pathname.endsWith('/requests/resolve')&&!req.postDataJSON().closeIfMissing)await state.lookupGate;
   if(response.delayMs)await sleep(response.delayMs);
   try {if(response.abort)await route.abort('failed');else await route.fulfill({status:response.status,contentType:response.contentType,headers:{'access-control-allow-origin':web,'cache-control':'no-store'},body:Buffer.isBuffer(response.body)||typeof response.body==='string'?response.body:JSON.stringify(response.body)});}catch{/* Deliberate page close may cancel a fixture read. */}return;
  }
  // Playwright routing does not intercept a redirect's next hop.
  if(u.origin===web&&method==='GET'&&!/^\/api(?:\/|$)/.test(u.pathname)){
   try{
    const response=await route.fetch({maxRedirects:0});
    if(response.status()<300||response.status()>=400)return await route.fulfill({response});
   }catch(error){
    if(!req.failure())result.errors.push(`${name} preview read: ${error}`);
    return route.abort().catch(()=>{});
   }
  }
  // Account replacement clears the same-origin community media session.
  if(u.origin===web&&method==='DELETE'&&u.pathname==='/api/community/v2/api/media-session')return route.fulfill({status:204});
  // The shared shell's optional WeChat script is inert in this fixture, not loaded remotely.
  if(u.hostname==='res.wx.qq.com')return route.fulfill({status:200,contentType:'application/javascript',body:'/* isolated shell */'});
  result.blocked.push({case:name,method,url:req.url()});return route.abort();
 });
 const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>result.pageErrors.push({case:name,message:e.message}));page.on('console',e=>{if(['error','warning'].includes(e.type()))result.console.push({case:name,type:e.type(),message:e.text()});});
 const shot=async suffix=>page.screenshot({path:`${out}/${name}${suffix?'-'+suffix:''}.png`,fullPage:true});
 const dialog=title=>page.getByRole('dialog',{name:title,exact:true});
 const open=async(title,label=title)=>{await page.getByRole('button',{name:label,exact:true}).click();await dialog(title).waitFor();};
 const close=async()=>{await page.keyboard.press('Escape');await until(()=>page.locator('dialog:modal').count().then(n=>n===0),'Dialog dismissed');};
 const noOverflow=async()=>{const x=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,height:innerHeight,body:document.documentElement.scrollHeight}));assert(x.scroll<=x.width,JSON.stringify(x));assert(x.body<=x.height+2,JSON.stringify(x));};
 try {
  const path=options.communityDialog?'/community?post=7':'/assistant'+(options.noSelection?'':`?session=${id(1)}`);
  await page.goto(web+path,{waitUntil:options.active||options.statusDelay?'domcontentloaded':'networkidle'});
  if(!options.communityDialog&&!options.unavailable&&!options.noSelection)await page.getByRole('heading',{name:state.session.title,exact:true}).waitFor();
  await fn({page,state,record,context,shot,dialog,open,close,noOverflow});
  assert.equal(result.blocked.filter(e=>e.case===name).length,0,'No blocked requests');
  assert.equal(result.pageErrors.filter(e=>e.case===name).length,0,'No runtime errors');
  assert.equal(state.unknown.length,0,JSON.stringify(state.unknown));
  await shot();record.status='PASS';
 }catch(e){record.status='FAIL';record.error=String(e.stack);await shot('failure').catch(()=>{});}
 finally {
  await context.close();
  if(nativeUploadServer)await new Promise(resolve=>nativeUploadServer.close(resolve));
  record.writes=state.writes;
  record.requests=state.requests.map(({method,path,query})=>({method,path,query}));
  record.unknown=state.unknown;
  await save();
  console.log(`${record.status} ${name}${record.error?' '+record.error.split('\n')[0]:''}`);
 }
}

// Register all names, including parameterized cases, before opening a browser.
function scenarios() {
 const cases=[];
 const scenario=(name,fn,options={})=>cases.push({name,fn,options});
 scenario('history-execution-details-read-once-in-batch',async({page,state})=>{
  await page.getByTestId('choice-card').last().waitFor();
  assert.equal(await page.getByTestId('choice-card').count(),2);
  const batches=state.requests.filter(request=>request.path.endsWith('/run-details'));
  assert.equal(batches.length,1);
  assert.equal(new URLSearchParams(batches[0].query).get('runIds'),[id(110),id(112)].join(','));
  assert(!state.requests.some(request=>/\/runs\/[^/]+(?:\/choices)?$/.test(request.path)&&!request.path.endsWith('/page')));
  const activeReads=()=>state.requests.filter(request=>request.query.includes('activeOnly=true')).length;
  const initial=activeReads();
  await sleep(3000);
  assert.equal(activeReads(),initial,'An idle conversation skips the former 2.5s polling tick');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await until(()=>activeReads()===initial+1,'Refocusing checks for new activity');
 },{workspace:true,choices:true});
 scenario('legacy-execution-details-load-when-visible',async({page,state})=>{
  await page.getByTestId('choice-card').last().waitFor();
  assert(state.requests.some(request=>request.path.endsWith('/run-details')));
  assert(state.requests.some(request=>request.path.endsWith('/choices')));
 },{legacyRunDetails:true,choices:true});
 scenario('private-history-images-wait-for-viewport-and-share-download',async({page,state})=>{
  await page.getByTestId(`attachment-${id(80)}`).last().getByRole('img').first().waitFor();
  const contentReads=attachmentId=>state.requests.filter(request=>request.path.endsWith(`/attachments/${attachmentId}/content`)).length;
  assert.equal(contentReads(id(80)),1);
  assert.equal(contentReads(id(81)),0);
  const history=page.getByRole('region',{name:'对话历史'});
  await history.evaluate(element=>{element.scrollTop=0;});
  await page.getByTestId(`attachment-${id(81)}`).getByRole('img').first().waitFor();
  assert.equal(contentReads(id(81)),1);
 },{workspace:true,historyImages:true});
 scenario('community-import-keeps-edits-and-blocks-partial-send',async({page,state})=>{
  let releaseImage;
  state.communityImageGate=new Promise(resolve=>{releaseImage=resolve;});
  const draft=page.getByRole('textbox',{name:'消息',exact:true});
  const send=page.getByRole('button',{name:'发送消息',exact:true});
  await page.getByRole('button',{name:'导入作品与问题',exact:true}).click();
  try {
   await page.getByText(/正在准备图片/).waitFor();
   assert((await draft.inputValue()).includes('请点评这幅隔离作品。'));
   assert(await send.isDisabled());
   await draft.fill('保留我在图片加载期间的编辑。');
  } finally { releaseImage(); }
  await page.getByText('隔离图片读取失败',{exact:true}).waitFor();
  assert(await send.isDisabled());
  await page.getByRole('button',{name:'导入作品与问题',exact:true}).click();
  await page.getByRole('region',{name:'社区作品导入'}).waitFor({state:'detached'});
  await until(()=>send.isEnabled(),'Sending becomes available after the attachment is confirmed');
  assert.equal(await draft.inputValue(),'保留我在图片加载期间的编辑。');
  assert.equal(state.attachments.length,1);
 },{workspace:true,communityImport:true});
 scenario('assistant-shell-before-status',async({page,state})=>{
  await page.getByRole('heading',{name:'落笔之前，一起想想'}).waitFor();
  await until(()=>state.requests.some(request=>request.path.endsWith('/assistant/status')),'Assistant status request started');
  await page.locator('.route-content[data-route-phase="ready"]').waitFor();
  assert.equal(await page.locator('.route-content').evaluate(el=>getComputedStyle(el).opacity),'1');
  assert(await page.getByRole('button',{name:'开始新的对话',exact:true}).isDisabled());
  assert(!state.requests.some(request=>request.path.endsWith('/sessions/page')));
  await page.getByTestId('assistant-session').waitFor();
  assert(await page.getByRole('button',{name:'开始新的对话',exact:true}).isEnabled());
 },{noSelection:true,statusDelay:1800});
 scenario('workspace-bundle-and-independent-session-refresh',async({page,state,dialog,open})=>{
  await page.getByTestId('assistant-message').first().waitFor();
  await page.getByTestId(`attachment-${id(80)}`).waitFor();
  assert.equal(state.requests.filter(request=>request.query.includes('includeWorkspace=true')).length,1);
  assert(!state.requests.some(request=>/\/(messages\/page|attachments\/draft|branches\/(page|[^/]+))$/.test(request.path)));
  await page.getByRole('button',{name:'加载更早消息',exact:true}).click();
  await page.getByText('更早的真实用户输入（隔离记录）',{exact:true}).waitFor();
  const sessionReads=state.requests.filter(request=>request.path.endsWith('/sessions/page')).length;
  const statusReads=state.requests.filter(request=>request.path.endsWith('/assistant/status')).length;
  const modelReads=state.requests.filter(request=>request.path.endsWith('/assistant/models')).length;
  await open('会话与分支');
  await dialog('会话与分支').getByRole('button',{name:'重命名',exact:true}).click();
  await dialog('重命名会话').getByRole('textbox').fill('重命名后的会话');
  await dialog('重命名会话').getByRole('button',{name:'保存名称',exact:true}).click();
  await page.getByRole('heading',{name:'重命名后的会话',exact:true}).waitFor();
  await until(()=>state.requests.filter(request=>request.path.endsWith('/sessions/page')).length===sessionReads+1,'Session list refreshed');
  assert.equal(state.requests.filter(request=>request.path.endsWith('/assistant/status')).length,statusReads);
  assert.equal(state.requests.filter(request=>request.path.endsWith('/assistant/models')).length,modelReads);
 },{workspace:true,draft:true,paginate:true});
 scenario('workspace-bundle-falls-back-to-independent-reads',async({page,state})=>{
  await page.getByTestId('assistant-message').first().waitFor();
  assert(state.requests.some(request=>request.query.includes('includeWorkspace=true')));
  assert(state.requests.some(request=>request.path.endsWith('/messages/page')));
  assert(state.requests.some(request=>request.path.endsWith('/attachments/draft')));
 },{workspace:true,failWorkspace:true});
 scenario('desktop-reference-states',async({page,state,shot,dialog,open,close,noOverflow})=>{
  await noOverflow();assert(await page.getByRole('textbox',{name:'消息',exact:true}).isVisible());
  await page.getByRole('region',{name:'对话历史'}).evaluate(el=>el.scrollTop=0);await shot('conversation');
  await open('会话纪要','☷ 会话纪要');await dialog('会话纪要').getByRole('heading',{name:'当前创作方向'}).waitFor();await shot('summary');await dialog('会话纪要').getByText('自动摘要与调用说明',{exact:true}).click();assert(!(await dialog('会话纪要').getByRole('checkbox',{name:'自动摘要'}).isChecked()));await close();assert.equal(await page.getByRole('button',{name:'☷ 会话纪要',exact:true}).evaluate(e=>e===document.activeElement),true);
  await open('输入历史','↳ 输入历史');assert.equal(await dialog('输入历史').locator('article').count(),2);assert(!await dialog('输入历史').getByText('让色彩成为墨的回声',{exact:true}).count());await shot('history');await close();
  await open('资料来源','▤ 资料来源');await dialog('资料来源').getByRole('button',{name:/我想画一幅雨后山水/}).click();await dialog('资料来源').getByText(/隔离山水作品/).first().waitFor();for(const title of ['知识库结果','文献结果','网络结果'])await dialog('资料来源').getByRole('heading',{name:title,exact:true}).waitFor();await dialog('资料来源').getByRole('link',{name:/在线阅读/}).waitFor();await shot('sources');await close();
  await page.getByRole('button',{name:'视觉对话模型',exact:true}).click();await dialog('选择模型').waitFor();assert(await dialog('选择模型').getByRole('radio').last().isDisabled());await shot('model-picker');await close();assert.equal(state.writes.length,0,'Opening panels never generates or updates preferences');
 },{paginate:true});
 scenario('mobile-reference-states',async({page,shot,dialog,open,close,noOverflow})=>{
  await noOverflow();await shot('conversation');
  for(const [title,label] of [['会话纪要','☷ 会话纪要'],['输入历史','↳ 输入历史'],['资料来源','▤ 资料来源']]){await open(title,label);await noOverflow();await shot(title);await page.keyboard.press('Tab');assert(await dialog(title).evaluate(el=>el.contains(document.activeElement)));await close();}
  await open('我的对话','☰ 我的对话');await shot('sessions');await close();
  await page.getByRole('button',{name:'视觉对话模型'}).click();await dialog('选择模型').waitFor();await shot('model-picker');await close();
 },{mobile:true});
 scenario('long-composer-attachments-refresh',async({page,state,shot,noOverflow})=>{
  const input=page.getByRole('textbox',{name:'消息',exact:true});await input.fill(Array(12).fill('多行输入仍可编辑').join('\n'));await input.press('Shift+Enter');assert.equal(state.writes.length,0);
  await page.getByLabel('添加图片',{exact:true}).setInputFiles({name:'隔离山水草稿.png',mimeType:'image/png',buffer:png});await page.getByTestId(`attachment-${id(80)}`).getByRole('img').first().waitFor();
  await noOverflow();await shot('expanded');const composer=await page.getByRole('form',{name:'发送消息'}).boundingBox();assert(composer.y+composer.height<=1000);
  await page.reload({waitUntil:'networkidle'});await page.getByTestId(`attachment-${id(80)}`).getByRole('img').first().waitFor();assert.equal(state.writes.length,1,'Refresh does not upload or generate again');
  await page.setViewportSize({width:390,height:540});await page.getByRole('textbox',{name:'消息',exact:true}).fill('键盘收起前\n保留编辑内容\n第三行\n第四行');await noOverflow();const b=await page.getByRole('button',{name:'发送消息',exact:true}).boundingBox();assert(b.y+b.height<=540);await shot('keyboard-height');
 },{long:true});
 scenario('paste-image-into-message-composer',async({page,state})=>{
  const input=page.getByRole('textbox',{name:'消息',exact:true});
  await input.fill('已有的输入文字');
  const textPastePrevented=await input.evaluate(el=>{
   const clipboardData=new DataTransfer();clipboardData.setData('text/plain','复制的文字');
   return !el.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
  });
  assert.equal(textPastePrevented,false);
  assert.equal(state.writes.length,0);
  const imagePastePrevented=await input.evaluate((el,bytes)=>{
   const clipboardData=new DataTransfer();
   clipboardData.items.add(new File([new Uint8Array(bytes)],'image.png',{type:'image/png'}));
   return !el.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
  },[...png]);
  assert.equal(imagePastePrevented,true);
  await page.getByTestId(`attachment-${id(80)}`).getByRole('img').first().waitFor();
  assert.equal(await input.inputValue(),'已有的输入文字');
  assert.equal(state.writes.length,1);
  assert.match(state.writes[0].path,/\/attachments$/);
 });
 scenario('upload-previews-locally-and-uses-confirmed-receipt',async({page,state})=>{
  let releaseUpload;
  state.uploadGate=new Promise(resolve=>{releaseUpload=resolve;});
  const form=page.getByRole('form',{name:'发送消息'});
  const send=page.getByRole('button',{name:'发送消息',exact:true});
  const input=page.getByRole('textbox',{name:'消息',exact:true});
  const picker=page.getByLabel('添加图片',{exact:true});
  const draftReads=()=>state.requests.filter(request=>request.path.endsWith('/attachments/draft')).length;
  await picker.waitFor();
  await until(()=>picker.isEnabled(),'Draft is ready before the upload starts');
  const initialDraftReads=draftReads();
  try {
   await picker.setInputFiles({name:'本地预览.png',mimeType:'image/png',buffer:png});
   const progress = form.getByRole('progressbar', { name: '本地预览.png 上传进度' });
   await progress.waitFor();
   await form.getByText('已传输，等待服务器确认…', { exact: true }).waitFor();
   assert.equal(await progress.getAttribute('value'), '100');
   const local=form.getByRole('img',{name:'本地预览.png',exact:true});
   await local.waitFor();
   assert.match(await local.getAttribute('src'),/^blob:/);
   await input.fill('上传时可以继续输入');
   assert.equal(await input.inputValue(),'上传时可以继续输入');
   const online = form.getByRole('button', { name: '联网搜索', exact: true });
   await online.click();
   assert.equal(await online.getAttribute('aria-pressed'), 'true');
   assert(await send.isDisabled());
   await input.press('Enter');
   assert.equal(state.writes.filter(write=>write.path.endsWith('/runs')).length,0);
  } finally {
   releaseUpload();
  }

  const attachment=form.getByTestId(`attachment-${id(80)}`).getByRole('img').first();
  await attachment.waitFor();
  assert.equal(await form.getByRole('progressbar').count(), 0);
  assert.match(await attachment.getAttribute('src'),/^blob:/);
  await until(()=>send.isEnabled(),'Server acknowledgement enables sending');
  assert.equal(draftReads(),initialDraftReads);
  assert.equal(state.requests.filter(request=>request.method==='GET'&&request.path.includes(`/attachments/${id(80)}`)).length,0);
  assert.equal(state.writes.filter(write=>write.path.endsWith('/attachments')).length,1);
  await send.click();
  await until(() => state.writes.some(write => write.path.endsWith('/runs')), 'Message reached the Assistant API');
  assert.equal(state.writes.find(write => write.path.endsWith('/runs')).body.retrieval.web, true);
 },{uploadReceiptWithoutExpiry:true,nativeUpload:true});
 scenario('send-immediately-moves-draft-into-conversation',async({page,state})=>{
  const input=page.getByRole('textbox',{name:'消息',exact:true});
  await input.fill('分析这张画');
  await page.getByRole('button',{name:'发送消息',exact:true}).click();
  const outgoing=page.getByTestId('outgoing-message');
  await outgoing.waitFor();
  assert.equal(await input.inputValue(),'');
  await outgoing.getByRole('img').waitFor();
  assert.equal(await outgoing.getByRole('img').count(),1);
  assert.equal(await page.getByRole('form',{name:'发送消息'}).getByRole('img').count(),0);
  await page.getByText('正在发送，等待确认…',{exact:true}).waitFor();
  await input.fill('准备追问');
  await page.getByTestId('assistant-live').waitFor();
  await until(()=>outgoing.count().then(n=>n===0),'Persisted user message replaces optimistic message');
  assert.equal(await page.getByTestId('assistant-message').filter({hasText:'分析这张画'}).count(),1);
  assert.equal(await input.inputValue(),'准备追问');
  assert.equal(state.writes.filter(x=>x.path.endsWith('/runs')).length,1);
 },{draft:true,submitDelay:2000,persistSubmittedMessage:true});
 scenario('failed-send-restores-draft-and-keeps-new-typing',async({page})=>{
  const input=page.getByRole('textbox',{name:'消息',exact:true});
  await input.fill('原问题');
  await page.getByRole('button',{name:'发送消息',exact:true}).click();
  await page.getByTestId('outgoing-message').waitFor();
  await input.fill('新输入');
  await until(()=>input.inputValue().then(s=>s==='原问题\n新输入'),'Failed question and new typing retained');
  assert.equal(await page.getByTestId('outgoing-message').count(),0);
  // Restoring the message remounts its private image. Wait for the authenticated read as well.
  const restored=page.getByRole('form',{name:'发送消息'}).getByRole('img');
  await restored.waitFor();
  assert.equal(await restored.count(),1);
 },{draft:true,submitDelay:2000,rejectNextChat:true});
 for (const mobile of [false,true]) scenario(`illustrated-analysis-uses-the-question-image${mobile?'-mobile':''}`,async({page,state,noOverflow,shot})=>{
  const rows=state.messages[id(2)];
  if(process.env.ASSISTANT_CROP_TEST_PNG){
   const image=await readFile(process.env.ASSISTANT_CROP_TEST_PNG);
   assert.equal(image.toString('ascii',12,16),'IHDR');
   state.attachmentPng=image;
   Object.assign(state.attachment,{filename:'赏析原图.png',byteSize:image.length,width:image.readUInt32BE(16),height:image.readUInt32BE(20)});
   state.session.title='国画意象赏析';
   rows[0].body='分析一下这幅国画的意象';
   rows.splice(2);
  }
  rows[0].attachmentIds=[id(80)];
  rows[1].parentMessageId=rows[0].id;
  rows[1].body='右下的树石稳住了画面，斜向的鸟群把视线带进大幅留白。枝干与飞鸟一静一动，让画面在清寂中仍有生气。\n\n### 1. 古树与岁月\n![古树](assistant-crop:1,bbox_2d,280,495,999,999)\n枝干从右下的石间向上伸展。细枝疏落，树干仍有曲折向上的力道，让人联想到岁月的痕迹和生命的延续。\n\n### 2. 飞鸟与留白\n![飞鸟](assistant-crop:1,bbox_2d,40,235,565,502)\n鸟影沿着斜线疏密相间地排开，把视线从树石的浓重处引向疏空处，也让画面有了远近和流动感。\n\n\`\`\`assistant-choices\n[{"id":"one","title":"继续","options":[]}]\n\`\`\`';
  await page.reload({waitUntil:'networkidle'});
  const reply=page.getByTestId('assistant-message').filter({hasText:'古树与岁月'});
  const crop=reply.getByRole('img',{name:'古树（原图局部）',exact:true});
  const figures=reply.getByTestId(`attachment-${id(80)}`);
  await figures.first().scrollIntoViewIfNeeded();
  await crop.waitFor();
  await figures.last().scrollIntoViewIfNeeded();
  await reply.getByRole('img',{name:'飞鸟（原图局部）',exact:true}).waitFor();
  await reply.scrollIntoViewIfNeeded();
  assert.doesNotMatch(await reply.innerText(),/assistant-crop|assistant-choices|"options"/);
  const imageBox=await crop.boundingBox();
  const titleBox=await reply.getByRole('heading',{name:'1. 古树与岁月',exact:true}).boundingBox();
  assert(imageBox.x<titleBox.x,'Crop is placed to the left of the analysis');
  await noOverflow();
  await shot('cards');
  await crop.locator('..').click();
  await page.getByRole('dialog',{name:/原图/}).waitFor();
 },{mobile});
 scenario('branch-pagination-and-source-association',async({page,state,dialog,open,close})=>{
  await open('输入历史','↳ 输入历史');await dialog('输入历史').getByRole('button',{name:'加载更早输入记录'}).click();await dialog('输入历史').getByText('更早的真实用户输入（隔离记录）',{exact:true}).waitFor();await close();
  await open('会话与分支');await dialog('会话与分支').getByLabel('分支',{exact:true}).selectOption(id(3));await close();await page.getByText('这是保留的历史分支回复。',{exact:true}).waitFor();
  await open('输入历史','↳ 输入历史');await dialog('输入历史').getByText('历史分支中的梅花问题',{exact:true}).waitFor();assert(!await dialog('输入历史').getByText(/雨后山水/).count());await close();
  await open('资料来源','▤ 资料来源');await dialog('资料来源').getByRole('button',{name:/历史分支中的梅花问题/}).click();await dialog('资料来源').getByText(/本次检索暂无知识库结果/).waitFor();assert.deepEqual([...new Set(state.sourceReads)],[id(120)]);assert.equal(state.writes.length,1);assert.equal(state.writes[0].method,'PATCH');
 },{paginate:true});
 scenario('markdown-safety-and-server-choices',async({page,state})=>{
  await page.getByRole('heading',{name:'安全标题'}).waitFor();assert.equal(await page.evaluate(()=>window.markdownExecuted),undefined);assert.equal(await page.locator('a[href^="javascript:"]').count(),0);assert.equal(await page.locator('img[src^="https:"]').count(),0);assert.equal(await page.getByRole('link',{name:'999',exact:true}).count(),0);assert.equal(await page.getByText(/reference_data/).count(),0);assert.equal(await page.getByText(/想了解哪个版本|您更倾向哪种解读/).count(),0);assert.equal(await page.getByTestId('choice-card').count(),2);assert.equal(state.writes.length,0);
 },{security:true,choices:true});
 scenario('stream-cancel-refresh-recovery',async({page,state,shot})=>{
  await page.getByTestId('assistant-live').getByRole('heading',{name:'正在展开思路'}).waitFor();await shot('streaming');await page.reload({waitUntil:'domcontentloaded'});await page.getByTestId('assistant-live').waitFor();assert.equal(state.writes.length,0);
  await page.getByRole('button',{name:'取消生成',exact:true}).click();await until(()=>state.runs.at(-1).status==='CANCELLED','Cancel persisted');await page.getByTestId('assistant-live').getByText('已取消',{exact:true}).waitFor();
  assert.deepEqual(state.writes,[{method:'POST',path:`/api/v1/assistant/runs/${id(150)}/cancel`,body:null}]);
 },{active:true});
 scenario('unconfirmed-chat-can-be-closed-after-refresh',async({page,state})=>{
  state.rejectNextChat=true;
  const input=page.getByRole('textbox',{name:'消息',exact:true});
  const send=page.getByRole('button',{name:'发送消息',exact:true});
  await input.fill('原问题');await send.click();
  const recover=page.getByRole('button',{name:'核对并恢复发送',exact:true});
  await recover.waitFor();
  await page.reload({waitUntil:'domcontentloaded'});await recover.waitFor();
  await until(()=>state.writes.length>=2,'Automatic lookup after refresh');
  await page.getByRole('status').filter({hasText:'暂未查到上次发送记录'}).waitFor();
  assert.equal(await chatKey(page),assertChatRequests(state,'auto'));
  await input.fill('修改后的问题');await send.click();
  await page.getByText(/上一请求的结果尚未确认/).waitFor();
  const submissions=()=>state.writes.filter(x=>x.path.endsWith('/runs'));
  assert.equal(submissions().length,1);
  await recover.click();
  await page.getByText(/上次发送的请求键已关闭/).waitFor();
  assertChatRequests(state,'auto','manual');
  assert.equal(await chatKey(page),null);
  assert.equal(await input.inputValue(),'修改后的问题');
  await send.click();await page.getByTestId('assistant-live').waitFor();
  assert.equal(submissions().length,2);
  assert.notEqual(submissions()[0].body.requestKey,submissions()[1].body.requestKey);
  assert.equal(submissions()[1].body.text,'修改后的问题');
 });
 scenario('uncertain-submit-resolves-without-replay',async({page,state})=>{
  await page.getByRole('textbox',{name:'消息',exact:true}).fill('隔离请求');
  await page.getByRole('button',{name:'发送消息',exact:true}).click();
  await page.getByRole('button',{name:'核对并恢复发送',exact:true}).waitFor();
  await page.reload({waitUntil:'domcontentloaded'});
  await page.getByTestId('assistant-live').waitFor();
  await page.getByRole('status').filter({hasText:'已找回上次'}).waitFor();
  assertChatRequests(state,'auto');
  assert.equal(await chatKey(page),null);
 },{uncertainSubmit:true});
 for(const [fault,options] of [
  ['missing-id-rejected',{rejectNextChat:true,chatResolution:{status:'FOUND',resultId:undefined}}],
  ['missing-id-admitted',{uncertainSubmit:true,chatResolution:{resultId:undefined}}],
  ['wrong-type',{uncertainSubmit:true,chatResolution:{resultType:'MESSAGE'}}],
  ['wrong-run-session',{uncertainSubmit:true,runOverride:{sessionId:id(999)}}],
  ['missing-run-input',{uncertainSubmit:true,runOverride:{inputMessageId:undefined}}],
  ['wrong-run-id',{uncertainSubmit:true,runOverride:{id:id(999)}}],
  ['wrong-run-kind',{uncertainSubmit:true,runOverride:{kind:'SUMMARY'}}],
  ['run-unavailable',{uncertainSubmit:true,failRunRead:true}],
 ]){
  for(const mobile of fault.startsWith('missing-id')?[false,true]:[false]){
   scenario(`chat-resolution-${fault}${mobile?'-mobile':''}`,async({page,state,shot,noOverflow})=>{
    const input=page.getByRole('textbox',{name:'消息',exact:true});
    const recover=page.getByRole('button',{name:'核对并恢复发送',exact:true});
    const success=page.getByRole('status').filter({hasText:/已找回上次|上次发送的请求键已关闭/});
    const warning=page.getByRole('alert').filter({hasText:'暂时无法确认上次发送结果'});
    const detailReads=()=>state.requests.filter(x=>x.path.endsWith(`/runs/${id(150)}`)).length;
    await input.fill('上次发送的问题');
    await page.getByRole('button',{name:'发送消息',exact:true}).click();
    await recover.waitFor();
    const originalKey=assertChatRequests(state);
    assert.equal(await chatKey(page),originalKey);
    // Keep active-run polling separate from request reconciliation.
    if(state.uncertainSubmit)state.runs.at(-1).status='COMPLETED';
    const checkPending=async(...checks)=>{
     assertChatRequests(state,...checks);
     assert.equal(await chatKey(page),originalKey);
     assert.equal(await success.count(),0);
     assert.ok(await warning.isVisible(),'Unresolved chat shows an actionable warning');
     assert.ok(await recover.isVisible()&&await recover.isEnabled());
     assert.equal(detailReads(),options.chatResolution?0:checks.length,'Only valid resolution IDs allow detail reads');
    };
    await page.reload({waitUntil:'domcontentloaded'});
    await page.getByRole('heading',{name:state.session.title,exact:true}).waitFor();
    await success.or(page.getByRole('alert')).first().waitFor();
    await checkPending('auto');
    await noOverflow();
    await shot('pending');
    await input.fill('尚未发送的新问题');
    await recover.click();
    await until(async()=>state.writes.length>=3&&(!await recover.isVisible()||await recover.isEnabled()),'Manual resolution finished');
    await checkPending('auto','manual');
    assert.equal(await input.inputValue(),'尚未发送的新问题');
    // After the service recovers, only this explicit action retires the key.
    const priorReads=detailReads();
    state.chatResolution=undefined;
    state.runOverride=undefined;
    state.failRunRead=false;
    await recover.click();
    await success.filter({hasText:state.uncertainSubmit?'已找回上次':'上次发送的请求键已关闭'}).waitFor();
    assertChatRequests(state,'auto','manual','manual');
    assert.equal(detailReads(),priorReads+(state.uncertainSubmit?1:0));
    assert.equal(await chatKey(page),null);
    assert.equal(await recover.count(),0);
    assert.equal(await warning.count(),0);
    assert.equal(await input.inputValue(),'尚未发送的新问题');
   },{...options,mobile,height:mobile?844:1000});
  }
 }
 scenario('chat-resolution-recheck-without-close',async({page,state})=>{
  await page.getByRole('textbox',{name:'消息',exact:true}).fill('查询上一次发送');
  await page.getByRole('button',{name:'发送消息',exact:true}).click();
  await page.getByRole('button',{name:'核对并恢复发送',exact:true}).waitFor();
  state.runs.at(-1).status='COMPLETED';
  await page.reload({waitUntil:'domcontentloaded'});
  await page.getByRole('alert').filter({hasText:'暂时无法确认上次发送结果'}).waitFor();
  assert.equal(await chatKey(page),assertChatRequests(state,'auto'));
  state.failRunRead=false;
  const lookup=page.getByRole('button',{name:'仅查询结果',exact:true});
  assert.ok(await lookup.isVisible());
  await lookup.click();
  await page.getByRole('status').filter({hasText:'已找回上次'}).waitFor();
  assertChatRequests(state,'auto','auto');
  assert.equal(await chatKey(page),null);
  assert.equal(await lookup.count(),0);
 },{uncertainSubmit:true,failRunRead:true});
 scenario('chat-resolution-other-branch-keeps-draft',async({page,state})=>{
  const input=page.getByRole('textbox',{name:'消息',exact:true});
  await input.fill('原分支的问题');
  await page.getByRole('button',{name:'发送消息',exact:true}).click();
  await page.getByRole('button',{name:'核对并恢复发送',exact:true}).waitFor();
  state.runs.at(-1).status='COMPLETED';
  state.session.activeBranchId=id(3);
  await page.reload({waitUntil:'domcontentloaded'});
  await page.getByRole('alert').filter({hasText:'暂时无法确认上次发送结果'}).waitFor();
  await input.fill('新分支的草稿');
  state.failRunRead=false;
  await page.getByRole('button',{name:'仅查询结果',exact:true}).click();
  await until(async()=>!await chatKey(page),'Matching result confirmed on original branch');
  await page.waitForLoadState('networkidle');
  assert.equal(await input.inputValue(),'新分支的草稿');
  assert.ok(await page.getByRole('status').filter({hasText:/其他分支/}).isVisible());
  assertChatRequests(state,'auto','auto');
 },{uncertainSubmit:true,failRunRead:true});
 scenario('chat-resolution-late-lookup-keeps-manual-error',async({page,state})=>{
  const recover=page.getByRole('button',{name:'核对并恢复发送',exact:true});
  const warning=page.getByRole('alert').filter({hasText:'暂时无法确认上次发送结果'});
  await page.getByRole('textbox',{name:'消息',exact:true}).fill('问山');
  await page.getByRole('button',{name:'发送消息',exact:true}).click();
  await recover.waitFor();
  const originalKey=assertChatRequests(state);
  // The automatic NOT_FOUND was produced first but arrives after a failed manual check for the same key.
  const lookup=Promise.withResolvers();
  state.lookupGate=lookup.promise;
  try {
   await page.reload({waitUntil:'domcontentloaded'});
   await recover.waitFor();
   await until(()=>state.writes.length>=2,'Automatic lookup in flight');
   state.chatResolution={status:'FOUND',resultId:undefined};
   await recover.click();
   await warning.waitFor();
   const late=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/requests/resolve'));
   lookup.resolve();
   await (await late).finished();
   await page.waitForLoadState('networkidle');
   assertChatRequests(state,'auto','manual');
   assert.equal(await chatKey(page),originalKey);
   assert.ok(await warning.isVisible(),'An older lookup must not hide the failed manual check');
   assert.equal(await page.getByText(/暂未查到上次发送记录/).count(),0);
   assert.ok(await recover.isEnabled());
  }finally{lookup.resolve();}
 },{rejectNextChat:true});
 scenario('chat-resolution-late-lookup-keeps-new-request',async({page,state})=>{
  const input=page.getByRole('textbox',{name:'消息',exact:true});
  const send=page.getByRole('button',{name:'发送消息',exact:true});
  const recover=page.getByRole('button',{name:'核对并恢复发送',exact:true});
  await input.fill('问山');await send.click();await recover.waitFor();
  const originalKey=assertChatRequests(state);
  // Hold an old FOUND reply until a different request is awaiting confirmation.
  const lookup=Promise.withResolvers();
  state.lookupGate=lookup.promise;
  state.chatResolution={status:'FOUND',resultId:id(110)};
  try {
   await page.reload({waitUntil:'domcontentloaded'});
   await recover.waitFor();
   await until(()=>state.writes.length>=2,'Original lookup in flight');
   state.chatResolution=undefined;
   await recover.click();
   await page.getByText(/上次发送的请求键已关闭/).waitFor();
   assertChatRequests(state,'auto','manual');
   state.rejectNextChat=true;
   await input.fill('问水');await send.click();await recover.waitFor();
   const newKey=await chatKey(page);
   assert.ok(newKey&&newKey!==originalKey);
   const late=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/requests/resolve'));
   lookup.resolve();
   await (await late).finished();
   await page.waitForLoadState('networkidle');
   assert.equal(await chatKey(page),newKey);
   assert.ok(await recover.isVisible()&&await recover.isEnabled());
   assert.equal(await input.inputValue(),'问水');
   assert.equal(await page.getByText(/已找回上次|上次发送的请求键已关闭/).count(),0);
   assert.equal(state.writes.length,4);
   assert.equal(state.writes[3].body.requestKey,newKey);
   assert.equal(state.writes[3].body.text,'问水');
  }finally{lookup.resolve();}
 },{rejectNextChat:true});
 scenario('honest-loading-empty-errors',async({page,state,dialog,open,close})=>{
  await open('会话纪要','☷ 会话纪要');await dialog('会话纪要').getByRole('status').filter({hasText:'正在读取已保存摘要'}).waitFor();await dialog('会话纪要').getByText('当前分支暂无摘要。',{exact:true}).waitFor();await close();
  state.failSummary=true;await open('会话纪要','☷ 会话纪要');await dialog('会话纪要').getByRole('alert').filter({hasText:'隔离：摘要读取失败'}).waitFor();assert(!await dialog('会话纪要').getByText('当前分支暂无摘要。',{exact:true}).count());state.failSummary=false;await dialog('会话纪要').getByRole('button',{name:'重新读取',exact:true}).click();await dialog('会话纪要').getByText('当前分支暂无摘要。',{exact:true}).waitFor();await close();
  state.failSources=true;await open('资料来源','▤ 资料来源');await dialog('资料来源').getByRole('button',{name:/我想画一幅雨后山水/}).click();await dialog('资料来源').getByRole('alert').filter({hasText:'隔离：来源读取失败'}).waitFor();state.failSources=false;await dialog('资料来源').getByRole('button',{name:'重新读取本条来源'}).click();await dialog('资料来源').getByText(/隔离山水作品/).first().waitFor();assert.equal(state.writes.length,0);
 },{emptySummary:true,summaryDelay:400});
 scenario('suspended-history-account-isolation',async({page,state,context,dialog,open,close})=>{
  assert(await page.getByRole('button',{name:'发送消息',exact:true}).isDisabled());await open('输入历史','↳ 输入历史');await close();
  state.otherAccount=true;await page.evaluate(()=>{localStorage.setItem('artlive.session.token.v1','OTHER_ISOLATED_ACCOUNT');window.dispatchEvent(new StorageEvent('storage',{key:'artlive.session.token.v1'}));});await until(()=>page.getByTestId('assistant-message').count().then(n=>n===0),'Old account history cleared');assert.equal(state.writes.length,0);assert(await context.pages().length===1);
 },{suspended:true});
 scenario('keyboard-picker-speech-artwork-selection',async({page,state,dialog,open,close,noOverflow})=>{
  const input=page.getByRole('textbox',{name:'消息',exact:true});await input.fill('尚未发送的草稿');
  const online=page.getByRole('button',{name:'联网搜索',exact:true});assert(!(await online.isDisabled()));await online.click();assert.equal(await online.getAttribute('aria-pressed'),'true');assert(await page.getByRole('button',{name:'知识库检索',exact:true}).isDisabled());
  await page.getByRole('button',{name:'视觉对话模型',exact:true}).click();await page.keyboard.press('ArrowDown');assert.equal(await page.getByRole('radio').nth(1).evaluate(e=>e===document.activeElement),true);assert.equal(state.writes.length,0);await page.keyboard.press('Enter');await until(()=>page.locator('dialog:modal').count().then(n=>n===0),'Model selection dismissed');assert(await page.getByRole('button',{name:'文字对话模型',exact:true}).isVisible());assert.equal(state.writes.length,0);
  await page.getByRole('button',{name:'语音输入',exact:true}).click();await until(()=>input.inputValue().then(t=>t.includes('语音转写待编辑')),'Transcript editable');await input.fill('编辑后的转写');assert.equal(state.writes.length,0);
  await open('平台作品参考','平台作品');await dialog('平台作品参考').getByText('筛选并选用平台作品',{exact:true}).click();await dialog('平台作品参考').getByRole('button',{name:'查找作品',exact:true}).click();await dialog('平台作品参考').getByRole('button',{name:'选用此作品'}).click();await close();await page.getByRole('button',{name:'已选 1 幅平台作品 · 查看 / 调整'}).waitFor();assert.equal(await input.inputValue(),'编辑后的转写');await noOverflow();assert.equal(state.writes.length,0);
  await page.reload();
  await page.getByRole('button',{name:'文字对话模型',exact:true}).waitFor();
 },{mobile:true,speech:true});
 scenario('voice-opt-in-uses-saved-reply-once',async({page,state,dialog,open,close})=>{
  await open('工具与恢复','更多工具与恢复');
  await dialog('工具与恢复').getByRole('checkbox',{name:'识别完成后自动发送'}).check();
  await dialog('工具与恢复').getByRole('checkbox',{name:'自动朗读语音提问的回复'}).check();
  await close();
  await page.getByRole('button',{name:'语音输入',exact:true}).click();
  await until(()=>page.evaluate(()=>window.spokenReplies.length===1),'Reads the saved full answer');
  assert.deepEqual(await page.evaluate(()=>window.spokenReplies),['最终保存的语音回复。']);
  const submits=state.writes.filter(write=>write.path.endsWith('/runs'));
  assert.equal(submits.length,1);
  assert.equal(submits[0].body.voiceInput,true);
  assert.equal(submits[0].body.text,'语音转写待编辑');
 },{speech:true,completeVoice:true,persistSubmittedMessage:true});
 scenario('webp-picker-uses-existing-png-attachment-route',async({page})=>{
  const bytes=await page.evaluate(async()=>{
   const image=document.createElement('canvas');image.width=image.height=2;
   const blob=await new Promise(resolve=>image.toBlob(resolve,'image/webp'));
   return [...new Uint8Array(await blob.arrayBuffer())];
  });
  const upload=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname.endsWith('/attachments'));
  await page.getByLabel('添加图片').setInputFiles({name:'画稿.webp',mimeType:'image/webp',buffer:Buffer.from(bytes)});
  const request=await upload;
  assert.match(request.postDataBuffer().toString('latin1'),/filename="[^"]+\.png"\r\nContent-Type: image\/png/);
  await page.getByRole('button',{name:'移除待发送图片'}).waitFor();
 });
 scenario('jpg-with-generic-type-pastes-as-jpeg',async({page})=>{
  const bytes=await page.evaluate(async()=>{
   const image=document.createElement('canvas');image.width=image.height=2;
   const blob=await new Promise(resolve=>image.toBlob(resolve,'image/jpeg'));
   return [...new Uint8Array(await blob.arrayBuffer())];
  });
  const upload=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname.endsWith('/attachments'));
  const prevented=await page.getByRole('textbox',{name:'消息',exact:true}).evaluate((element,bytes)=>{
   const clipboardData=new DataTransfer();
   clipboardData.items.add(new File([new Uint8Array(bytes)],'photo.JPG',{type:'application/octet-stream'}));
   return !element.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
  },bytes);
  assert.equal(prevented,true);
  const request=await upload;
  assert.match(request.postDataBuffer().toString('latin1'),/filename="photo\.JPG"\r\nContent-Type: image\/jpeg/);
  assert.ok(request.postDataBuffer().includes(Buffer.from(bytes)));
  await page.getByRole('button',{name:'移除待发送图片'}).waitFor();
 });
 const convertibleImages=[
  ['gif','R0lGODlhAgACAIAAAExpcagkGCH5BAUAAAAALAAAAAACAAIAAAICjFMAOw=='],
  ['bmp','Qk1GAAAAAAAAADYAAAAoAAAAAgAAAAIAAAABABgAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=='],
  ['avif','AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAAA+gABAAAAAAAAACMAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgSACAAAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAArbWRhdBIACgc4ADaQENBpMhYZQmMEwAA0AACQQMkcYUvtntZgxshO'],
 ];
 for(const [extension,base64] of convertibleImages) {
  scenario(`${extension}-picker-uploads-as-png`,async({page})=>{
   const upload=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname.endsWith('/attachments'));
   await page.getByLabel('添加图片',{exact:true}).setInputFiles({name:`picture.${extension}`,mimeType:`image/${extension}`,buffer:Buffer.from(base64,'base64')});
   const request=await upload;
   assert.match(request.postDataBuffer().toString('latin1'),/filename="picture\.png"\r\nContent-Type: image\/png/);
   assert.ok(request.postDataBuffer().includes(png.subarray(0,8)));
   await page.getByRole('button',{name:'移除待发送图片'}).waitFor();
  });
 }
 scenario('pagination-failure-preserves-loaded-input',async({page,state,dialog,open})=>{
  await open('输入历史','↳ 输入历史');await dialog('输入历史').getByRole('button',{name:'加载更早输入记录'}).click();await dialog('输入历史').getByRole('alert').filter({hasText:'更早记录读取失败'}).waitFor();assert.equal(await dialog('输入历史').locator('article').count(),2);state.failOlder=false;await dialog('输入历史').getByRole('button',{name:'加载更早输入记录'}).click();await dialog('输入历史').getByText('更早的真实用户输入（隔离记录）',{exact:true}).waitFor();assert.equal(state.writes.length,0);
 },{paginate:true,failOlder:true});
 scenario('source-identity-mismatch-refused',async({page,state,dialog,open})=>{
  await open('资料来源','▤ 资料来源');state.badSourceIdentity=true;await dialog('资料来源').getByRole('button',{name:/我想画一幅雨后山水/}).click();await dialog('资料来源').getByRole('alert').filter({hasText:'来源执行身份与这条消息不一致'}).waitFor();assert.equal(await dialog('资料来源').getByText(/隔离山水作品/).count(),0);assert.equal(state.writes.length,0);
 });
 scenario('history-only-retains-records',async({page,state,dialog,open})=>{
  await page.getByText(/当前为历史模式：可以浏览/).waitFor();assert.equal(await page.getByRole('form',{name:'发送消息'}).count(),0);await open('输入历史','↳ 输入历史');assert.equal(await dialog('输入历史').locator('article').count(),2);assert.equal(state.writes.length,0);
 },{historyOnly:true});
 scenario('visual-viewport-keyboard',async({page,noOverflow,shot})=>{
  const input=page.getByRole('textbox',{name:'消息',exact:true});await input.fill(Array(12).fill('展开的输入与键盘').join('\n'));
  await page.evaluate(()=>{Object.defineProperty(window.visualViewport,'height',{value:440,configurable:true});window.visualViewport.dispatchEvent(new Event('resize'));});
  await until(()=>page.locator('[style*="--assistant-height"]').evaluate(el=>el.style.getPropertyValue('--assistant-height')==='440px'),'Visual viewport resize handled');await noOverflow();
  await until(async()=>{const send=await page.getByRole('button',{name:'发送消息',exact:true}).boundingBox(),tools=await page.getByRole('button',{name:'更多工具与恢复'}).boundingBox();return send.y+send.height<=440&&tools.y+tools.height<=440;},'Send and tools fit the reduced visual viewport');await shot('keyboard');
 },{mobile:true,height:844,draft:true});
 scenario('other-route-style-isolation',async({page})=>{
  await page.goto(web+'/about',{waitUntil:'networkidle'});await page.locator('.site-footer').waitFor();assert(await page.locator('.site-footer').isVisible());assert.equal(await page.getByRole('form',{name:'发送消息'}).count(),0);assert(await page.getByRole('navigation',{name:'主导航',exact:true}).isVisible());
 });
 scenario('unavailable',async({page,noOverflow})=>{await page.getByRole('heading',{name:'助手暂不可用'}).waitFor();await noOverflow();},{unavailable:true,mobile:true});
 scenario('empty-conversation',async({page,noOverflow})=>{await page.getByRole('heading',{name:'落笔之前，一起想想'}).waitFor();await noOverflow();},{noSelection:true});
 for(const mobile of [false,true]){
  const suffix=mobile?'mobile':'desktop';
  const viewport={mobile,height:mobile?844:1000};
  scenario(`assistant-dialog-${suffix}`,checkAssistantDialog,{long:true,...viewport});
  scenario(`community-dialog-${suffix}`,checkCommunityDialog,{communityDialog:true,...viewport});
 }
 return cases;
}

function selectCases() {
 const available=scenarios();
 result.registeredCases=available.map(item=>item.name);
 const names=new Set(result.registeredCases);
 if(!names.size||names.size!==available.length)result.errors.push('Assistant suite is empty or contains duplicate case names');
 if(requestedCases===null)return available;
 const selected=new Set(requestedCases);
 if(selected.has(''))result.errors.push('ASSISTANT_CASES contains an empty name. Unset it to run the full suite.');
 if(selected.size!==requestedCases.length)result.errors.push('Duplicate names in ASSISTANT_CASES');
 result.missingCases=[...selected].filter(name=>name&&!names.has(name));
 if(result.missingCases.length)result.errors.push(`Unknown assistant cases: ${JSON.stringify(result.missingCases)}`);
 return available.filter(item=>selected.has(item.name));
}

async function run() {
 const selected=selectCases();
 if(result.errors.length)return;
 await save();
 assert.ok(buildId&&/^[A-Za-z0-9_-]+$/.test(buildId),'Build the isolated preview first');
 const manifest=`static/${buildId}/_buildManifest.js`;
 const expected=await readFile(new URL(`../.next/${manifest}`,import.meta.url));
 const actual=await fetch(`${web}/_next/${manifest}`,{redirect:'error',signal:AbortSignal.timeout(5000)});
 assert.equal(actual.status,200,'Preview serves the built bundle');
 assert.ok(expected.equals(Buffer.from(await actual.arrayBuffer())),'Preview manifest differs from the local build');
 const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
 const browser=await chromium.launch({headless:true});
 try {
  result.browser=browser.version();
  for(const item of selected)await runScenario(browser,item);
 }finally{await browser.close();}
 result.complete=result.cases.length>0&&result.cases.length===selected.length;
}

try{await run();}catch(error){result.errors.push(String(error.stack||error));}
const passed=result.complete&&!result.errors.length&&!result.blocked.length&&!result.pageErrors.length
 &&result.cases.every(item=>item.status==='PASS'&&!item.unknown.length);
result.status=passed?'PASS':'FAIL';
await save();
if(!passed){
 for(const error of result.errors)console.error(error);
 process.exitCode=1;
}
