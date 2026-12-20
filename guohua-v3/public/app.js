const $ = selector => document.querySelector(selector);
const authScreen = $('#auth-screen');
const appScreen = $('#app-screen');
const notice = $('#notice');
let token = localStorage.getItem('guohua_token');
let current = null;
let feedPage = 1;
let feedMode = 'home';
let activeAgentId = null;
let sessionDeepSeekKey = '';
let coinWallet = null;
let activeCoinPostId = null;
let quotedPostDraft = null;
let activeView = 'home';
let detailOriginView = null;
let homeScrollY = 0;
let activeDetailPostId = null;
let homeWorkflow = '';
let communityStream = 'all';
let feedRequestId = 0;
let feedLoading = false;
let feedHasMore = false;
let feedObserver;
let caseRequestId = 0;
let detailRequestId = 0;
let publishPending = false;
let activePublishController = null;

function showNotice(message, type = 'success') {
  notice.textContent = message;
  notice.className = `notice ${type}`;
  clearTimeout(showNotice.timer);
  showNotice.timer = setTimeout(() => { notice.textContent = ''; notice.className = 'notice'; }, 3500);
}
function escapeHtml(value = '') { return String(value).replace(/[&<>'"]/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[char])); }
function renderLinkedText(value = '') {
  const source = String(value);
  const urls = /https?:\/\/[^\s<>"']+/g;
  let html = '', offset = 0;
  for (const match of source.matchAll(urls)) {
    html += escapeHtml(source.slice(offset, match.index)).replace(/\n/g, '<br>');
    const raw = match[0].replace(/[。，；！）》]+$/, '');
    const trailing = match[0].slice(raw.length);
    try {
      const parsed = new URL(raw);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('不支持的链接');
      html += `<a href="${escapeHtml(parsed.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(raw)}</a>${escapeHtml(trailing)}`;
    } catch { html += escapeHtml(match[0]); }
    offset = match.index + match[0].length;
  }
  return html + escapeHtml(source.slice(offset)).replace(/\n/g, '<br>');
}
function formatTime(value) { const date = new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') ? '' : 'Z')); return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' }); }
async function api(url, options = {}) {
  const headers = { 'Content-Type':'application/json', ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, { ...options, headers });
  const result = await response.json();
  if (response.status === 401 && token) { localStorage.removeItem('guohua_token'); token = null; current = null; showAuth(); }
  if (!response.ok) { const error = new Error(result.error?.message || result.message || '操作失败'); error.code = result.error?.code; error.details = result.error?.details; throw error; }
  return result;
}
function showAuth() {
  window.roomVoice?.leave(); window.roomFeature?.leaveRoom();
  $('#coin-balance-entry').classList.add('hidden'); coinWallet = null;
  activePublishController?.abort();activePublishController=null;publishPending=false;
  $('#post-form').querySelectorAll('input,select,textarea,button').forEach(input=>{input.disabled=false;});
  feedRequestId += 1; caseRequestId += 1; detailRequestId += 1; feedLoading = false; feedHasMore = false;
  quotedPostDraft=null;detailOriginView=null;activeDetailPostId=null;homeScrollY=0;activeView='home';feedPage=1;
  $('#sort-select').value = 'recommended';
  $('#feed').innerHTML='';resetPostEditor();renderQuoteCompose();
  if ($('#publish-preview').open) $('#publish-preview').close();
  $('#draft-status').textContent=draftStorageHint;$('#clear-post-draft').classList.add('hidden');
  authScreen.classList.remove('hidden'); appScreen.classList.add('hidden');
}
function showApp() { authScreen.classList.add('hidden'); appScreen.classList.remove('hidden'); $('#coin-balance-entry').classList.remove('hidden'); }
function avatar(user, cls = '') { const letter = escapeHtml((user?.nickname || user?.username || '墨').slice(0, 1)); return user?.avatar ? `<img class="avatar ${cls}" src="${escapeHtml(user.avatar)}" alt="" />` : `<span class="avatar ${cls}">${letter}</span>`; }
function setProfileEntry(user) { const entry = $('#profile-entry'); entry.innerHTML = user?.avatar ? `<img src="${escapeHtml(user.avatar)}" alt="" />` : escapeHtml((user?.nickname || user?.username || '墨').slice(0, 1)); }
async function refreshCoinBalance() { if(!current)return;try{const result=await api('/api/coins/wallet');coinWallet=result.data;$('#coin-balance-entry').textContent=`墨币 ${coinWallet.balance}`;}catch{$('#coin-balance-entry').textContent='墨币 --';} }
async function openCoinDialog(postId) { activeCoinPostId=Number(postId);await refreshCoinBalance();$('#coin-dialog-balance').textContent=`当前余额：${coinWallet?.balance??0} 枚`;$('#coin-dialog').showModal(); }
async function contributeCoins(amount) { if(!activeCoinPostId)return;const button=$(`[data-coin-amount="${amount}"]`);if(!confirm(`确定为这幅作品投 ${amount} 枚墨币吗？投币后不能主动撤回。`))return;button.disabled=true;try{const idempotencyKey=crypto.randomUUID?crypto.randomUUID():`${Date.now()}-${Math.random().toString(36).slice(2)}`;const result=await api(`/api/posts/${activeCoinPostId}/coins`,{method:'POST',body:JSON.stringify({amount,idempotencyKey})});coinWallet=result.data.wallet;$('#coin-dialog').close();$('#coin-balance-entry').textContent=`墨币 ${coinWallet.balance}`;showNotice(result.message);if(document.querySelector('#view-detail:not(.hidden)'))openDetail(activeCoinPostId,{preserveScroll:true});else if(feedMode==='home')await refreshHomePost(activeCoinPostId);else loadList(feedMode);}catch(error){showNotice(error.message,'error');await refreshCoinBalance();$('#coin-dialog-balance').textContent=`当前余额：${coinWallet?.balance??0} 枚`;}finally{button.disabled=false;} }
function quoteCard(quote,{expanded=false}={}){if(!quote)return '';if(!quote.available)return `<div class="quoted-post unavailable"><span>引用内容</span><p>${escapeHtml(quote.message||'原帖已删除或不可查看')}</p></div>`;const author=quote.author?.nickname||quote.author?.username||'匿名';const summary=String(quote.content||'').slice(0,80);return `<details class="quoted-post" ${expanded?'open':''}><summary><span>引用 @${escapeHtml(author)}${quote.edited?' · 原帖已编辑':''}</span><p>${escapeHtml(summary)}${quote.content?.length>80?'…':''}</p></summary><div class="quoted-post-expanded"><p>${escapeHtml(quote.content||'').replace(/\n/g,'<br>')}</p>${quote.firstImage?`<img src="${escapeHtml(quote.firstImage)}" alt="原帖首图" loading="lazy" />`:''}<button type="button" data-quoted-post="${quote.id}">查看原帖</button></div></details>`;}
function renderQuoteCompose(){const panel=$('#quote-compose-panel');if(!quotedPostDraft){panel.innerHTML='';panel.classList.add('hidden');return;}panel.classList.remove('hidden');panel.innerHTML=`<header><div><span class="eyebrow">QUOTED POST</span><h3>正在引用这篇帖子</h3></div><button id="cancel-quote-draft" class="text-button" type="button">取消引用</button></header>${quoteCard(quotedPostDraft,{expanded:true})}<p class="muted">请至少写下 1 个字的自己的观点。引用内容不会复制媒体文件。</p>`;$('#cancel-quote-draft').addEventListener('click',()=>{if(publishPending)return;quotedPostDraft=null;renderQuoteCompose();savePublishDraft();});}
async function startQuote(postId){if(publishPending)return;try{const result=await api(`/api/posts/${postId}`);const post=result.data.post;if(post.author?.id===current?.id)return showNotice('不能引用自己的帖子','error');quotedPostDraft={id:post.id,available:true,content:post.content,firstImage:post.images?.[0]||null,author:post.author,createTime:post.createTime,edited:false};renderQuoteCompose();savePublishDraft();go('create');$('#post-form textarea[name="content"]').focus();}catch(error){showNotice(error.message,'error');}}
async function startAssistantAnalysis(postId){
  try{
    const result=await api(`/api/posts/${postId}`);const post=result.data.post;
    const handoff=await api('/api/integration/handoffs',{method:'POST',body:JSON.stringify({target:'assistant',sourceType:'community_post',payload:{postId:post.id,content:post.content,imageUrl:post.images?.[0]||'',imageName:`社区作品-${post.id}`,prompt:`请分析这幅社区作品的构图、笔墨、设色与意境，并给出可执行的完善建议。\n\n社区原文：${post.content||''}`}})});
    window.location.href=`/assistant/?handoff=${encodeURIComponent(handoff.data.id)}`;
  }catch(error){showNotice(error.message,'error');}
}

async function loadIncomingCommunityHandoff(){
  const params=new URLSearchParams(location.search);const id=params.get('handoff');
  if(!id)return false;
  try{
    const result=await api(`/api/integration/handoffs/${encodeURIComponent(id)}`);
    if(result.data.target!=='community')throw new Error('交接目标不正确');
    const payload=result.data.payload||{};go('create',{historyMode:'replace'});
    $('#post-form textarea[name="content"]').value=`【中国画助手辅助整理】\n\n${payload.content||''}`;
    if (payload.imageUrl) addLinkedImages(payload.imageUrl);
    $('#post-form input[name="tags"]').value=(payload.tags||['中国画助手','创作交流']).join(',');
    savePublishDraft();writeCommunityRoute('create','replace');showNotice('已生成社区草稿，请编辑确认后发布。');
    $('#post-form textarea[name="content"]').focus();return true;
  }catch(error){showNotice(error.message||'社区草稿读取失败','error');const url=new URL(location.href);url.searchParams.delete('handoff');history.replaceState(history.state,'',url);return false;}
}
async function refreshNotificationBadge(){if(!current)return;try{const result=await api('/api/notifications');const badge=$('#notification-badge');badge.textContent=result.data.unread;badge.classList.toggle('hidden',!result.data.unread);}catch{}}
function aiCredentialHeaders() { const headers = {}; const key = $('#deepseek-key')?.value.trim() || sessionDeepSeekKey; const model = $('#deepseek-model')?.value.trim() || 'deepseek-chat'; if (key) { sessionDeepSeekKey = key; headers['X-DeepSeek-Key'] = key; headers['X-DeepSeek-Model'] = model; } return headers; }
const uploadLimits = { image:10 * 1024 * 1024, audio:30 * 1024 * 1024, video:100 * 1024 * 1024 };
const draftStorageHint = '草稿保存在当前浏览器标签页，关闭标签页后清除。';
let editorImages = [];
let uploadPreviewUrls = [];
let copyIdentification = null;
let attemptedCopyImage = null;
let copyPrompts = null;
const copyImageChecks = new Map();
const copySuggestedValues = new Map();
const unverifiedCopyDraftValues = new Map();
const copyFieldNames = {title:'workTitle',dynasty:'sourceDynasty',artist:'sourceArtist'};
function fileMimeType(file) { if (file.type) return file.type; const extension = file.name.split('.').pop().toLowerCase(); return ({ jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', gif:'image/gif', webp:'image/webp', mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg', m4a:'audio/mp4', mp4:'video/mp4', webm:'video/webm', mov:'video/quicktime' })[extension] || 'application/octet-stream'; }
async function uploadFile(file, type, {signal}={}) { if (file.size > uploadLimits[type]) throw new Error(`${file.name} 超过大小限制`); const headers = { 'Content-Type':fileMimeType(file) }; if (token) headers.Authorization = `Bearer ${token}`; const response = await fetch(`/api/uploads?type=${type}`, { method:'POST', headers, body:file, signal }); const result = await response.json(); if (response.status === 401) { localStorage.removeItem('guohua_token'); token = null; current = null; showAuth(); } if (!response.ok) throw new Error(result.message || `${file.name} 上传失败`); return result.data.url; }
function validEditorLink(value) {
  if (/^\/(?![\/\\])[^\s\\]+$/.test(value)) return true;
  try { return ['http:', 'https:'].includes(new URL(value).protocol); }
  catch { return false; }
}
function addLinkedImages(value) {
  const links = value.split(/[,，\n]+/).map(link => link.trim()).filter(Boolean);
  if (links.some(link => !validEditorLink(link))) throw new Error('请输入有效的图片链接');
  if (editorImages.length + links.length > 9) throw new Error('图片总数不能超过 9 张');
  for (const url of links) editorImages.push({ url, role: editorImages.length ? 'detail' : 'full' });
  renderUploadSelection();
}
function renderUploadSelection() {
  uploadPreviewUrls.forEach(URL.revokeObjectURL);
  uploadPreviewUrls = [];
  const target = $('#upload-selection');
  const artwork = $('#work-type').value === 'artwork';
  target.classList.toggle('hidden', !editorImages.length);
  target.innerHTML = editorImages.map((entry, index) => {
    entry.preview = entry.url || URL.createObjectURL(entry.file);
    if (entry.file) uploadPreviewUrls.push(entry.preview);
    return `<article class="editor-image">
      <img src="${escapeHtml(entry.preview)}" alt="第 ${index + 1} 张图片预览" />
      <div class="editor-image-controls">
        ${artwork ? `<select data-image-role="${index}" aria-label="第 ${index + 1} 张图片类型"><option value="full" ${entry.role === 'full' ? 'selected' : ''}>作品全貌</option><option value="detail" ${entry.role === 'detail' ? 'selected' : ''}>局部图片</option></select>` : ''}
        <div class="editor-image-actions">
          <button class="secondary inline" type="button" data-image-action="earlier" data-index="${index}" aria-label="前移第 ${index + 1} 张图片" ${index === 0 ? 'disabled' : ''}>前移</button>
          <button class="secondary inline" type="button" data-image-action="later" data-index="${index}" aria-label="后移第 ${index + 1} 张图片" ${index === editorImages.length - 1 ? 'disabled' : ''}>后移</button>
          <button class="secondary inline" type="button" data-image-action="remove" data-index="${index}" aria-label="删除第 ${index + 1} 张图片">删除</button>
        </div>
      </div>
    </article>`;
  }).join('');
}
function updateMediaSource(kind) {
  const linked = $(`#post-form [name="${kind}Source"]`).value === 'link';
  $(`[data-media-file="${kind}"]`).classList.toggle('hidden', linked);
  $(`[data-media-link="${kind}"]`).classList.toggle('hidden', !linked);
}
function creationGoalLabel(method) {
  return method === '临摹' ? '临摹重点' : '创作意图';
}
function dimensionLabel(dimension) {
  return dimension === '题款' ? '题款与钤印' : dimension;
}
function isCopyEditor() {
  return $('#work-type').value === 'artwork' && $('#post-form [name="creationMethod"]').value === '临摹';
}
function stopCopyIdentification() {
  if (copyIdentification) attemptedCopyImage = null;
  copyIdentification = null;
  $('#identify-copy-source').disabled = false;
  $('#copy-source-status').textContent = '';
}
function updateCopySourceFields() {
  const visible = isCopyEditor();
  $('#creation-goal-label').textContent = creationGoalLabel(visible ? '临摹' : '');
  $('#copy-source-fields').classList.toggle('hidden',!visible);
  $('#copy-source-action').classList.toggle('hidden',!visible);
  $('#editor-work-description').classList.toggle('hidden',visible);
  if (!visible) {
    stopCopyIdentification();
    syncCopyImageChecks([]);
  }
  renderCopyPrompts();
}
function copySourceImageEntry() {
  return editorImages.find(entry=>entry.role==='full') || editorImages[0];
}
function renderCopySourceWarning() {
  const titles = new Map();
  if (isCopyEditor() && editorImages.length > 1) {
    editorImages.forEach((image,index)=>{
      const title = copyImageChecks.get(image)?.result?.data?.title?.trim();
      if (!title) return;
      const key = title.normalize('NFKC').replaceAll('圖','图').replace(/[^\p{L}\p{N}]/gu,'').replace(/图[卷轴軸]$/u,'图');
      if (!key) return;
      if (!titles.has(key)) titles.set(key,{title,indices:[]});
      titles.get(key).indices.push(index + 1);
    });
  }
  const groups = [...titles.values()].map(({title,indices})=>`第 ${indices.join('、')} 张《${title.replace(/[《》]/g,'')}》`);
  const message = groups.length > 1
    ? `AI 识别到可能不同的临摹原作（${groups.join('，')}）。请核对，若确为不同作品，建议分别创建作品档案。`
    : '';
  $('#copy-source-warning').textContent = message;
  $('#preview-copy-source-warning').textContent = message;
}
function syncCopyImageChecks(images,{retry = false} = {}) {
  for (const [image,check] of copyImageChecks) {
    if (retry || !images.includes(image)) {
      check.controller.abort();
      copyImageChecks.delete(image);
    }
  }
  for (const image of images) {
    if (copyImageChecks.has(image)) continue;
    const controller = new AbortController();
    const request = image.file
      ? {headers:{'Content-Type':fileMimeType(image.file)},body:image.file}
      : {body:JSON.stringify({imageUrl:image.url})};
    const promise = api('/api/artwork/copy-source/identify',{
      ...request,method:'POST',signal:controller.signal,headers:{...request.headers,'X-Artwork-Consent':'true'}
    });
    const check = {controller,promise,result:null};
    copyImageChecks.set(image,check);
    promise.then(result=>{
      if (copyImageChecks.get(image) !== check) return;
      check.result = result;
      renderCopySourceWarning();
    },()=>{});
  }
  renderCopySourceWarning();
}
function clearCopySuggestions(values) {
  for (const [name,value] of values) {
    const input = $(`#post-form [name="${name}"]`);
    if (input.value === value) input.value = '';
  }
  values.clear();
}
function currentCopyPrompts() {
  return isCopyEditor() && copyPrompts?.image === copySourceImageEntry() ? copyPrompts : null;
}
function renderCopyPrompts() {
  const artwork = $('#work-type').value === 'artwork';
  const prompts = currentCopyPrompts();
  const goal = $('#post-form [name="creationGoal"]');
  const question = $('#post-form [name="content"]');
  goal.placeholder = prompts?.goal ? `AI 建议：${prompts.goal}` : '如：练习用不同墨色表现远近层次';
  goal.rows = prompts?.goal ? 2 : 1;
  question.placeholder = prompts?.question ? `AI 建议：${prompts.question}`
    : artwork ? '如：远山和近树看起来挤在一起，应该先调整哪里？' : '记录此刻的灵感、过程或见闻';
}
async function autoFillCopySource({retry = false} = {}) {
  if (!isCopyEditor() || publishPending) return;
  const status = $('#copy-source-status');
  const image = copySourceImageEntry();
  const button = $('#identify-copy-source');
  if (copyIdentification && image === attemptedCopyImage) {
    syncCopyImageChecks(editorImages);
    return;
  }
  if (retry) clearCopySuggestions(unverifiedCopyDraftValues);
  if (retry || image !== copyPrompts?.image) {
    clearCopySuggestions(copySuggestedValues);
    copyPrompts = null;
  }
  renderCopyPrompts();
  if (!image) {
    stopCopyIdentification();
    syncCopyImageChecks([]);
    attemptedCopyImage = null;
    button.classList.add('hidden');
    savePublishDraft();
    return;
  }
  if (!retry && image === attemptedCopyImage) {
    if (editorImages.length > 1 || copyImageChecks.has(image)) syncCopyImageChecks(editorImages);
    else syncCopyImageChecks([]);
    return;
  }
  stopCopyIdentification();
  attemptedCopyImage = image;
  const identification = {};
  const inputs = Object.fromEntries(Object.entries(copyFieldNames).map(([key,name])=>[key,$(`#post-form [name="${name}"]`)]));
  const fields = Object.values(inputs);
  const edited = new Set();
  const trackEdit = event => edited.add(event.target.name);
  for (const input of fields) input.addEventListener('input',trackEdit);
  copyIdentification = identification;
  button.classList.add('hidden');
  button.disabled = true;
  status.textContent = '正在查找可能的原作。';
  savePublishDraft();
  try {
    syncCopyImageChecks(editorImages,{retry});
    const result = await copyImageChecks.get(image).promise;
    if (copyIdentification !== identification || !isCopyEditor()) return;
    if (copySourceImageEntry() !== image) { status.textContent = '识别用的图片已更换，请重新识别。'; return; }
    copyPrompts = {image,goal:result.data?.goalSuggestion,question:result.data?.questionSuggestion};
    renderCopyPrompts();
    const applySuggestion = (input,value) => {
      if (!value || edited.has(input.name) || input.value.trim()) return false;
      input.value = value;
      copySuggestedValues.set(input.name,value);
      return true;
    };
    let filled = false;
    for (const [key,input] of Object.entries(inputs)) {
      if (applySuggestion(input,result.data?.[key])) filled = true;
    }
    status.textContent = unverifiedCopyDraftValues.size ? '已保留旧草稿中的作品信息。点「重新识别」可更新尚未手动修改的旧值。'
      : filled ? '已补全作品信息，请核对后修改或补填。'
      : copyPrompts.goal || copyPrompts.question ? '已生成创作填写提示，原作信息可手动核对或补填。'
      : Object.keys(inputs).some(key=>result.data?.[key]) ? '已保留你填写的内容。'
      : '未能确认原作，请换一张更清晰的图或手动填写。';
    savePublishDraft();
  } catch (error) {
    if (copyIdentification === identification) status.textContent = error.message;
  } finally {
    for (const input of fields) input.removeEventListener('input',trackEdit);
    if (copyIdentification === identification) {
      copyIdentification = null;
      button.disabled = false;
      button.classList.remove('hidden');
    }
  }
}
function updatePublishMode(type=$('#work-type').value) {
  const artwork=type==='artwork';$('#work-type').value=artwork?'artwork':'discussion';$('#artwork-fields').classList.toggle('hidden',!artwork);
  $('#editor-feedback').classList.toggle('hidden',!artwork);
  $('#create-title').textContent=artwork?'创建作品成长档案':'发布自由动态';
  $('#switch-publish-mode').textContent=artwork?'切换为自由动态':'切换为成长档案';
  $('#post-content-label').textContent=artwork?'希望获得的反馈':'动态正文';
  $('#post-image-label').textContent=artwork?'作品图片':'动态配图';
  $('#post-image-hint').textContent=artwork?'请上传 1–9 张图片，单张最大 10 MB':'可选，最多 9 张，单张最大 10 MB';
  $('#publish-status').textContent=artwork?'创建后进入「待点评」，可在同一档案上传修改版本。':'发布后显示在社区的自由动态里。';
  $('#publish-button').textContent=artwork?'预览并创建':'预览并发布';
  updateCopySourceFields();
  syncEditorTags();
  renderUploadSelection();
}
function resetPostEditor(type = 'artwork') {
  stopCopyIdentification();
  syncCopyImageChecks([]);
  attemptedCopyImage = null;
  copyPrompts = null;
  copySuggestedValues.clear();
  unverifiedCopyDraftValues.clear();
  $('#identify-copy-source').classList.add('hidden');
  $('#post-form').reset();
  $('#editor-image-links').open = $('#editor-materials').open = false;
  editorImages = [];
  for (const kind of ['audio', 'video']) updateMediaSource(kind);
  updatePublishMode(type);
}
function publishDraftKey() { return current?.id ? `guohua_publish_draft_v1_${current.id}` : null; }
function savePublishDraft() {
  const key=publishDraftKey();if(!key||publishPending)return;
  const fields={};
  for(const [name,value] of new FormData($('#post-form'))) {
    if(typeof value==='string') (fields[name] ||= []).push(value);
  }
  const hasLocalFiles=editorImages.some(entry=>entry.file) || ['audio','video'].some(kind=>$('#post-'+kind+'-file').files.length);
  const images=editorImages.filter(entry=>entry.url).map(({url,role})=>({url,role}));
  const copyRecognition = {
    url:copyPrompts?.image.url || '',
    values:Object.fromEntries(copySuggestedValues),
    unverifiedValues:Object.fromEntries(unverifiedCopyDraftValues)
  };
  try {
    sessionStorage.setItem(key,JSON.stringify({fields,quote:quotedPostDraft,images,hasLocalFiles,copyRecognition}));
    $('#draft-status').textContent=draftStorageHint + (hasLocalFiles?' 刷新后需要重新选择本地附件。':'');
    $('#clear-post-draft').classList.remove('hidden');
  } catch { $('#draft-status').textContent='浏览器暂时无法保存草稿，请保留当前页面。'; }
}
function restorePublishDraft() {
  resetPostEditor();quotedPostDraft=null;$('#draft-status').textContent=draftStorageHint;$('#clear-post-draft').classList.add('hidden');
  try {
    const draft=JSON.parse(sessionStorage.getItem(publishDraftKey())||'null');
    if(draft?.fields) {
      for(const input of $('#post-form').elements) {
        if(!input.name||input.type==='file'||!Array.isArray(draft.fields[input.name]))continue;
        if(input.type==='checkbox')input.checked=draft.fields[input.name].includes(input.value);
        else input.value=draft.fields[input.name][0]||'';
      }
      const legacyStage = draft.fields.creationStage?.[0];
      const savedMethod = draft.fields.creationMethod?.[0] || legacyStage;
      if (['创作','写生','自主创作'].includes(savedMethod)) $('#post-form [name="creationMethod"]').value = '原创';
      if (savedMethod === '临摹') {
        $('#post-form [name="creationMethod"]').value = '临摹';
        const titleInput = $('#post-form [name="workTitle"]');
        if (!titleInput.value.trim()) titleInput.value = draft.fields.sourceTitle?.[0] || '';
      }
      if (!draft.fields.creationProgress && legacyStage === '修改') $('#post-form [name="creationProgress"]').value = '修改';
      if (Array.isArray(draft.images)) editorImages = draft.images.filter(entry => typeof entry?.url === 'string' && validEditorLink(entry.url)).slice(0, 9);
      else if (draft.fields.images?.[0]) addLinkedImages(draft.fields.images[0]);
      const recognition = draft.copyRecognition;
      const image = copySourceImageEntry();
      if (image && image.url === recognition?.url) {
        copyPrompts = {image};
        attemptedCopyImage = image;
      }
      for (const name of Object.values(copyFieldNames)) {
        const input = $(`#post-form [name="${name}"]`);
        if (!input.value) continue;
        if (input.value === recognition?.values?.[name]) {
          if (copyPrompts) copySuggestedValues.set(name,input.value);
          else input.value = '';
        } else if ((!recognition && savedMethod === '临摹') || input.value === recognition?.unverifiedValues?.[name]) {
          unverifiedCopyDraftValues.set(name,input.value);
        }
      }
      for (const kind of ['audio', 'video']) {
        if (!draft.fields[kind+'Source'] && draft.fields[kind]?.[0]) $('#post-form [name="'+kind+'Source"]').value = 'link';
        updateMediaSource(kind);
      }
      $('#editor-materials').open = Boolean(draft.fields.audio?.[0] || draft.fields.video?.[0]);
      quotedPostDraft=draft.quote||null;
      $('#draft-status').textContent=draftStorageHint + ((draft.hasLocalFiles || draft.attachments?.length) ? ' 已恢复文字和链接，本地附件需重新选择。' : ' 已恢复未发布的草稿。');
      $('#clear-post-draft').classList.remove('hidden');
    }
  } catch { /* A damaged or unavailable browser draft must not prevent login. */ }
  updatePublishMode();renderQuoteCompose();
  if (isCopyEditor() && copySourceImageEntry()) {
    $('#identify-copy-source').classList.remove('hidden');
    if (unverifiedCopyDraftValues.size) $('#copy-source-status').textContent = '旧草稿中的作品信息尚未核对。点「重新识别」可更新尚未手动修改的旧值。';
  }
}
function clearPublishDraft({resetForm=false}={}) {
  try { const key=publishDraftKey();if(key)sessionStorage.removeItem(key); } catch {}
  if(resetForm){resetPostEditor($('#work-type').value);quotedPostDraft=null;renderQuoteCompose();}
  $('#draft-status').textContent=draftStorageHint;$('#clear-post-draft').classList.add('hidden');
}
function setCommunityStream(stream) {
  communityStream=['all','artwork','discussion'].includes(stream)?stream:'all';homeWorkflow='';
  document.querySelectorAll('[data-stream]').forEach(button=>button.classList.toggle('active',button.dataset.stream===communityStream));
  document.querySelectorAll('[data-workflow]').forEach((button,index)=>button.classList.toggle('active',index===0));
  $('.workflow-tabs').classList.toggle('hidden',communityStream!=='artwork');$('.learning-loop').classList.toggle('hidden',communityStream!=='artwork');
  $('#community-heading-kicker').textContent=communityStream==='artwork'?'GROWTH COMMUNITY':communityStream==='discussion'?'COMMUNITY NOTES':'COMMUNITY';$('#community-heading-title').textContent=communityStream==='artwork'?'作品成长社区':communityStream==='discussion'?'自由动态':'社区发现';
  $('#search-input').placeholder=communityStream==='discussion'?'搜索动态、作者、内容或 #标签':'搜索作品、作者、内容或 #标签';loadFeed(true);
}

const workflowLabels={sharing:'交流分享',seeking_feedback:'待点评',revising:'修改中',completed:'已完成'};
function workMeta(post){if(post.workType!=='artwork')return '';const topics=(post.helpTopics||[]).map(item=>`<span class="work-badge">${escapeHtml(dimensionLabel(item))}</span>`).join('');return `<div class="work-meta"><span class="work-badge status">${escapeHtml(workflowLabels[post.workflowStatus]||'成长记录')}</span>${post.creationStage?`<span class="work-badge">${escapeHtml(post.creationStage)}</span>`:''}${topics}${post.revisionCount?`<span class="work-badge">已更新 ${post.revisionCount} 次</span>`:''}</div>`;}

function postCardBase(post) {
  const images = (post.images || []).slice(0, 3).map(src => `<img src="${escapeHtml(src)}" alt="作品图片" loading="lazy" />`).join('');
  const museumImageClass = (post.images || []).some(src => String(src).startsWith('https://openaccess-cdn.clevelandart.org/')) ? ' museum-artwork' : '';
  const tags = (post.tags || []).map(tag => `<button class="tag" data-tag="${escapeHtml(tag)}">#${escapeHtml(tag)}</button>`).join('');
  const identity = post.author?.role === 'ai' ? '<span class="ai-badge">AI创作账号</span>' : '';
  return `<article class="post-card ${post.workType==='discussion'?'social-card':''}"><div class="post-author">${avatar(post.author)}<div><strong>${escapeHtml(post.author?.nickname || '匿名')} ${identity}</strong><small>@${escapeHtml(post.author?.username || '')} · ${formatTime(post.createTime)}</small></div>${post.pinned ? '<span class="pinned">置顶</span>' : ''}</div><button class="post-body" data-post="${post.id}">${workMeta(post)}${post.workTitle?`<h3 class="work-title">${escapeHtml(post.workTitle)}</h3>`:''}${post.creationGoal?`<p class="work-goal">${creationGoalLabel(post.creationMethod)}：${escapeHtml(post.creationGoal)}</p>`:''}<p>${escapeHtml(post.content).replace(/\n/g, '<br>')}</p>${images ? `<div class="post-images count-${Math.min(3, post.images.length)}${museumImageClass}">${images}</div>` : ''}</button>${quoteCard(post.quote)}<div class="post-tags">${tags}</div><div class="post-actions">${post.workType==='artwork'&&post.images?.length?`<button data-action="assistant" data-id="${post.id}">◉ 查看档案预分析</button>`:''}<button data-action="like" data-id="${post.id}" class="${post.liked ? 'is-active' : ''}">♡ ${post.likeCount}</button><button data-action="comment" data-id="${post.id}">▢ ${post.commentCount}</button><button data-action="favorite" data-id="${post.id}" class="${post.favorited ? 'is-active' : ''}">☆ ${post.favorited ? '已收藏' : '收藏'}</button>${post.author?.id!==current?.id?`<button data-action="quote" data-id="${post.id}">↗ 引用</button>`:''}</div></article>`;
}
function coinButtonLabel(post, detail = false) {
  return `◈ ${detail ? '墨币 ' : ''}${Number(post.coinCount || 0)}${post.aiCoinCount ? ` · AI示范${Number(post.aiCoinCount)}` : ''}${post.myCoinCount ? ` · 已投${Number(post.myCoinCount)}` : ''}`;
}
function postCard(post) {
  const template = document.createElement('template');
  template.innerHTML = postCardBase(post);
  const actions = template.content.querySelector('.post-actions');
  const button = document.createElement('button');
  button.dataset.action = 'coin';
  button.dataset.id = String(post.id);
  button.textContent = coinButtonLabel(post);
  button.classList.toggle('is-active', Boolean(post.myCoinCount));
  button.disabled = post.author?.id === current?.id;
  if (button.disabled) button.title = '不能给自己的作品投币';
  actions.querySelector('[data-action="favorite"]').before(button);
  return template.innerHTML;
}
function syncHomePostCard(post) {
  const oldCard = $(`#feed [data-post="${Number(post.id)}"]`)?.closest('.post-card');
  if (!oldCard) return;
  const quoteExpanded = Boolean(oldCard.querySelector('.quoted-post[open]'));
  const template = document.createElement('template');
  template.innerHTML = postCard(post);
  const newCard = template.content.firstElementChild;
  if (quoteExpanded) newCard.querySelector('.quoted-post')?.setAttribute('open', '');
  if (oldCard.dataset.feedPosition) newCard.dataset.feedPosition = oldCard.dataset.feedPosition;
  if (oldCard.dataset.feedSeen) newCard.dataset.feedSeen = oldCard.dataset.feedSeen;
  feedObserver?.unobserve(oldCard);
  oldCard.replaceWith(newCard);
  if (newCard.dataset.feedPosition && !newCard.dataset.feedSeen) feedObserver?.observe(newCard);
  bindPostEvents(newCard);
}
async function refreshHomePost(id) {
  const result = await api(`/api/posts/${id}`);
  syncHomePostCard(result.data.post);
}
function reportFeedEvents(events) {
  if (!token || current?.role === 'ai' || !events.length) return;
  for (let index = 0; index < events.length; index += 30) {
    fetch('/api/feed/events', {
      method:'POST', keepalive:true,
      headers:{ 'Content-Type':'application/json', Authorization:`Bearer ${token}` },
      body:JSON.stringify({ events:events.slice(index, index + 30) })
    }).catch(() => {});
  }
}
function observeFeedCards(cards, startPosition) {
  feedObserver ??= new IntersectionObserver(entries => {
    if (activeView !== 'home' || document.hidden) return;
    const events = [];
    for (const entry of entries) {
      if (!entry.target.isConnected || entry.intersectionRatio < 0.25) continue;
      feedObserver.unobserve(entry.target);
      entry.target.dataset.feedSeen = '1';
      events.push({
        postId:Number(entry.target.querySelector('[data-post]').dataset.post),
        position:Number(entry.target.dataset.feedPosition), opened:false
      });
    }
    reportFeedEvents(events);
  }, { threshold:0.25 });
  cards.forEach((card, index) => {
    card.dataset.feedPosition = String(startPosition + index);
    feedObserver.observe(card);
  });
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || activeView !== 'home' || !feedObserver) return;
  $('#feed').querySelectorAll('[data-feed-position]:not([data-feed-seen])').forEach(card => {
    feedObserver.unobserve(card);
    feedObserver.observe(card);
  });
});
function openPostFromCard(element, postId) {
  const position = Number(element.closest('.post-card')?.dataset.feedPosition);
  if (activeView === 'home' && position) reportFeedEvents([{ postId, position, opened:true }]);
  openDetail(postId);
}
function bindPostEvents(root = document) {
  root.querySelectorAll('[data-post]').forEach(element => element.addEventListener('click', () => openPostFromCard(element, Number(element.dataset.post))));
  root.querySelectorAll('[data-action]').forEach(element => element.addEventListener('click', async event => {
    event.stopPropagation();
    if (['comment', 'assistant'].includes(element.dataset.action)) return openPostFromCard(element, Number(element.dataset.id));
    if(element.dataset.action==='coin')return openCoinDialog(element.dataset.id);
    if(element.dataset.action==='quote')return startQuote(Number(element.dataset.id));
    try { const result = await api(`/api/posts/${element.dataset.id}/${element.dataset.action}`, { method:'POST' }); showNotice(result.message); if (feedMode === 'home') await refreshHomePost(element.dataset.id); else loadList(feedMode); }
    catch (error) { showNotice(error.message, 'error'); }
  }));
  root.querySelectorAll('[data-tag]').forEach(element => element.addEventListener('click', event => { event.stopPropagation(); $('#search-input').value = `#${element.dataset.tag}`; go('home'); }));
  root.querySelectorAll('[data-quoted-post]').forEach(element=>element.addEventListener('click',event=>{event.stopPropagation();openDetail(Number(element.dataset.quotedPost));}));
}
function renderSearchUsers(users, query) {
  const target = $('#search-users');
  if (!query || !users.length) { target.classList.add('hidden'); target.innerHTML = ''; return; }
  target.classList.remove('hidden');
  target.innerHTML = `<h3>相关用户</h3><div>${users.map(user => `<article class="user-result">${avatar(user)}<span><strong>${escapeHtml(user.nickname)} ${user.role === 'ai' ? '<span class="ai-badge">AI创作账号</span>' : ''}</strong><small>@${escapeHtml(user.username)}</small></span></article>`).join('')}</div>`;
}
async function loadFeed(reset = false) {
  if (!reset && (feedLoading || !feedHasMore)) return;
  const requestId = ++feedRequestId;
  const page = reset ? 1 : feedPage + 1;
  const query = $('#search-input').value.trim(), stream = communityStream, workflow = homeWorkflow, sort = $('#sort-select').value;
  const button = $('#load-more');
  feedLoading = true; button.disabled = true; button.textContent = '正在加载…';
  $('#feed').setAttribute('aria-busy', 'true');
  if (reset) { feedObserver?.disconnect(); $('#feed').innerHTML = '<p class="empty">正在加载…</p>'; renderSearchUsers([], ''); button.classList.add('hidden'); }
  try {
    let items; let hasMore; let users = []; let pageSize = 12;
    if (query) {
      const params = new URLSearchParams({q:query,page,sort,type:stream,workflow});
      const result = await api(`/api/search?${params}`);
      items = result.data.posts; hasMore = result.data.hasMore; users = result.data.users;
    } else {
      const workflowQuery=workflow?`&workflow=${encodeURIComponent(workflow)}`:'';
      const result = await api(`/api/posts?page=${page}&sort=${sort}&type=${stream}${workflowQuery}`);
      items = result.data.items; hasMore = result.data.hasMore; pageSize = result.data.pageSize;
    }
    if (requestId !== feedRequestId) return;
    const html = items.map(postCard).join('');
    if (reset) $('#feed').innerHTML = html || `<p class="empty">${hasMore ? '这一页没有符合当前分类的内容，可以继续加载。' : '没有找到相关内容。'}</p>`;
    else if (html) { $('#feed').querySelector('.empty')?.remove(); $('#feed').insertAdjacentHTML('beforeend', html); }
    feedPage = page; feedHasMore = hasMore;
    renderSearchUsers(users, query);
    button.classList.toggle('hidden', !hasMore); button.textContent = '加载更多';
    if (items.length) {
      const newCards = [...$('#feed').querySelectorAll('.post-card')].slice(-items.length);
      newCards.forEach(bindPostEvents);
      if (!query && sort === 'recommended' && token && current?.role !== 'ai') {
        observeFeedCards(newCards, (page - 1) * pageSize + 1);
      }
    }
  } catch (error) {
    if (requestId !== feedRequestId) return;
    if (reset) {
      $('#feed').innerHTML = `<div class="empty"><p>${escapeHtml(error.message)}</p><button type="button" data-retry-feed>重新加载</button></div>`;
      $('#feed [data-retry-feed]').addEventListener('click', () => loadFeed(true));
    } else { showNotice(error.message, 'error'); button.textContent = '重试加载更多'; }
  } finally {
    if (requestId === feedRequestId) { feedLoading = false; button.disabled = false; $('#feed').setAttribute('aria-busy', 'false'); }
  }
}
async function loadList(mode) {
  feedMode = mode;
  const target = mode === 'mine' ? $('#mine-feed') : $('#favorite-feed');
  target.innerHTML = '<p class="empty">正在加载…</p>';
  try { const result = await api(`/api/posts?page=1&pageSize=30&${mode}=1`); target.innerHTML = result.data.items.length ? result.data.items.map(postCard).join('') : '<p class="empty">这里还没有内容。</p>'; bindPostEvents(target); }
  catch (error) { target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; }
}
async function loadTags() {
  const result = await api('/api/tags');
  const tags = result.data;
  $('#all-tags').innerHTML = tags.length ? tags.map(tag => `<button class="tag large" data-tag="${escapeHtml(tag.name)}">#${escapeHtml(tag.name)} <small>${tag.postCount}</small></button>`).join('') : '<p class="empty">还没有标签。</p>';
  $('#tag-strip').innerHTML = tags.slice(0, 12).map(tag => `<button class="tag" data-tag="${escapeHtml(tag.name)}">#${escapeHtml(tag.name)}</button>`).join('');
  document.querySelectorAll('#all-tags [data-tag], #tag-strip [data-tag]').forEach(element => element.addEventListener('click', () => { $('#search-input').value = `#${element.dataset.tag}`; go('home'); }));
}
async function openDetail(id,{preserveScroll=false,historyMode='push',originView}={}) {
  const requestId=++detailRequestId;
  const scrollY=preserveScroll&&activeView==='detail'&&activeDetailPostId===id?window.scrollY:null;
  activeDetailPostId=id;go('detail',{historyMode,originView});
  const originLabels={cases:'案例库',mine:'我的作品',favorites:'我的收藏',notifications:'消息通知',create:'发布页面'};
  $('#detail-back').textContent=`← 返回${originLabels[detailOriginView]||'社区'}`;
  $('#detail').innerHTML='<p class="empty">正在加载…</p>';
  try {
    const result=await api(`/api/posts/${id}`);
    if(requestId!==detailRequestId||activeView!=='detail')return;
    renderDetail(result.data);if(scrollY!==null)requestAnimationFrame(()=>window.scrollTo(0,scrollY));
  } catch(error) {
    if(requestId!==detailRequestId||activeView!=='detail')return;
    $('#detail').innerHTML=`<div class="empty"><p>${escapeHtml(error.message)}</p><button type="button" data-retry-detail>重新加载</button></div>`;
    $('#detail [data-retry-detail]').addEventListener('click',()=>openDetail(id,{historyMode:'replace'}));
  }
}
function renderDetailLegacy(data) {
  const post = data.post; const comments = data.comments || [];const revisions=data.revisions||[];
  activeDetailPostId = post.id;
  syncHomePostCard(post);
  const commentHtml = comments.map(comment => `<div class="comment ${comment.parentId ? 'reply' : ''}">${avatar(comment.author)}<div class="comment-main"><div><strong>${escapeHtml(comment.author?.nickname || '匿名')} ${comment.author?.role==='ai'?'<span class="ai-badge">AI评论</span>':''}</strong>${comment.replyUser ? ` <span class="muted">回复 ${escapeHtml(comment.replyUser.nickname)}</span>` : ''}<small>${formatTime(comment.createTime)}</small></div><p>${escapeHtml(comment.content)}</p><div class="comment-actions"><button data-comment-like="${comment.id}" class="${comment.liked ? 'is-active' : ''}">♡ ${comment.likeCount}</button><button data-reply="${comment.id}" data-reply-user="${comment.author?.id || ''}">回复</button>${comment.author?.id === current?.id || current?.role === 'admin' ? `<button data-delete-comment="${comment.id}">删除</button>` : ''}</div></div></div>`).join('');
  const media = (post.images || []).map(src => `<img src="${escapeHtml(src)}" alt="作品图片" />`).join('');
  const aiBadge = post.author?.role === 'ai' ? '<span class="ai-badge">AI创作账号</span>' : '';
  const versionRows=post.workType==='artwork'?[{versionNumber:1,images:post.images||[],note:'初始作品',createTime:post.createTime},...revisions]:[];
  const revisionHtml=versionRows.map(item=>`<article class="revision-item"><span class="revision-number">第 ${item.versionNumber} 版</span><div class="revision-body"><p>${escapeHtml(item.note||'作品版本记录')}</p><div class="revision-images">${(item.images||[]).map(src=>`<img src="${escapeHtml(src)}" alt="第 ${item.versionNumber} 版作品" loading="lazy" />`).join('')}</div><small class="muted">${formatTime(item.createTime)}</small></div></article>`).join('');
  const planItems=String(post.modificationPlan||'').split(/\n+/).map(item=>item.trim()).filter(Boolean);
  const ownerTools=post.author?.id===current?.id?`<section class="growth-card"><header><div><h3>我的修改行动</h3><p class="muted">把点评转化为可执行任务，完成修改后上传新版本。</p></div></header><div class="growth-owner-tools"><textarea id="modification-plan" placeholder="每行一项，例如：\n减弱远山墨色\n调整主体与留白比例">${escapeHtml(post.modificationPlan||'')}</textarea><div class="growth-actions"><button class="secondary inline" data-growth-status="${escapeHtml(post.workflowStatus)}">保存修改计划</button><button class="secondary inline" data-growth-status="revising">进入修改阶段</button><button class="primary compact" data-growth-status="completed">完成本轮复盘</button></div><form id="revision-form" class="revision-form"><strong>上传修改后的新版本</strong><input id="revision-images" type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple required /><textarea name="note" rows="3" maxlength="1000" placeholder="说明本次根据哪些建议做了修改，以及仍需确认的问题。"></textarea><button class="primary compact" type="submit">加入成长档案</button></form></div></section>`:'';
  const growthPanel=post.workType==='artwork'?`<section class="growth-record">${workMeta(post)}<section class="growth-card"><header><div><span class="eyebrow">WORK BRIEF</span><h3>${escapeHtml(post.workTitle||'未命名作品')}</h3></div><span class="work-badge status">${escapeHtml(workflowLabels[post.workflowStatus]||'成长记录')}</span></header><div class="growth-overview"><article><small>创作阶段</small><strong>${escapeHtml(post.creationStage||'未填写')}</strong></article><article><small>${creationGoalLabel(post.creationMethod)}</small><strong>${escapeHtml(post.creationGoal||'未填写')}</strong></article><article><small>修改进度</small><strong>${revisions.length?`已上传 ${revisions.length} 个修改版本`:'等待首次修改'}</strong></article></div><div class="feedback-dimensions">${(post.helpTopics||[]).map(item=>`<span>${escapeHtml(dimensionLabel(item))}</span>`).join('')||'<span>综合建议</span>'}</div></section><section class="growth-card"><header><div><span class="eyebrow">AGENT PRE-ANALYSIS</span><h3>档案预分析</h3><p class="muted">智能体负责整理问题与检索知识，专业判断仍由教师、艺术家和同伴完成。</p></div></header><div class="agent-role"><b>智</b><div><strong>尚未生成预分析</strong><small>可将当前作品带入助手，围绕构图、笔墨、设色和意境生成分析与可执行建议。</small></div>${post.images?.length?'<button id="detail-assistant" class="secondary inline">开始 AI 预分析</button>':''}</div></section><section class="growth-card"><header><div><span class="eyebrow">REVISION PLAN</span><h3>修改计划</h3></div></header>${planItems.length?`<ol>${planItems.map(item=>`<li>${escapeHtml(item)}</li>`).join('')}</ol>`:'<p class="muted">收到点评后，作者可在这里整理本轮修改任务。</p>'}</section><section class="growth-card"><header><div><span class="eyebrow">VERSION HISTORY</span><h3>作品版本与复盘</h3></div><span class="muted">共 ${versionRows.length} 版</span></header><div class="revision-timeline">${revisionHtml}</div></section>${ownerTools}</section>`:'';
  $('#detail').innerHTML = `<article class="detail-card"><div class="post-author">${avatar(post.author)}<div><strong>${escapeHtml(post.author?.nickname || '匿名')} ${aiBadge}</strong><small>@${escapeHtml(post.author?.username || '')} · ${formatTime(post.createTime)}</small></div></div><div class="detail-content">${post.workTitle?`<h2>${escapeHtml(post.workTitle)}</h2>`:''}<p>${renderLinkedText(post.content)}</p>${media ? `<div class="detail-images">${media}</div>` : ''}${post.audio ? `<audio controls src="${escapeHtml(post.audio)}"></audio>` : ''}${post.video ? `<video controls src="${escapeHtml(post.video)}"></video>` : ''}${quoteCard(post.quote)}<div class="post-tags">${post.tags.map(tag => `<button class="tag" data-tag="${escapeHtml(tag)}">#${escapeHtml(tag)}</button>`).join('')}</div></div>${growthPanel}<div class="detail-actions">${post.workType!=='artwork'&&post.images?.length?'<button id="detail-assistant">画 AI预分析</button>':''}<button id="detail-like" class="${post.liked ? 'is-active' : ''}">♡ 点赞 ${post.likeCount}</button><button id="detail-favorite" class="${post.favorited ? 'is-active' : ''}">☆ ${post.favorited ? '已收藏' : '收藏'}</button>${post.author?.id!==current?.id?'<button id="detail-quote">↗ 引用</button>':''}${post.author?.id===current?.id&&post.quote?'<button id="detail-remove-quote">移除引用</button>':''}${post.author?.id === current?.id || current?.role === 'admin' ? '<button id="detail-delete" class="danger-text">删除帖子</button>' : ''}</div><section class="comments"><h3>${post.workType==='artwork'?'专家与同伴点评':'评论'} <span>${post.commentCount}</span></h3>${post.workType==='artwork'?`<div class="feedback-dimensions">${(post.helpTopics||[]).map(item=>`<span>${escapeHtml(dimensionLabel(item))}</span>`).join('')}</div>`:''}<form id="comment-form" class="comment-form"><textarea name="content" rows="3" placeholder="${post.workType==='artwork'?'请指出具体画面问题、理由和可执行建议…':'写下你的看法…'}"></textarea><input type="hidden" name="parentId" /><input type="hidden" name="replyUserId" /><button class="primary compact">发表${post.workType==='artwork'?'点评':'评论'}</button></form><div class="comment-list">${commentHtml || `<p class="empty">${post.workType==='artwork'?'还没有专业反馈，来提供第一条具体建议。':'还没有评论，来做第一个分享感受的人。'}</p>`}</div></section></article>`;
  $('#detail-assistant')?.addEventListener('click',()=>startAssistantAnalysis(post.id));
  $('#detail').querySelectorAll('[data-growth-status]').forEach(button=>button.addEventListener('click',async()=>{try{const result=await api(`/api/posts/${post.id}/workflow`,{method:'PATCH',body:JSON.stringify({status:button.dataset.growthStatus,modificationPlan:$('#modification-plan')?.value||''})});showNotice(result.message);openDetail(post.id,{preserveScroll:true});}catch(error){showNotice(error.message,'error');}}));
  $('#revision-form')?.addEventListener('submit',async event=>{event.preventDefault();const files=[...$('#revision-images').files];if(!files.length)return showNotice('请选择修改后的作品图片','error');const button=event.target.querySelector('button');button.disabled=true;button.textContent='上传中…';try{const images=[];for(const file of files.slice(0,9))images.push(await uploadFile(file,'image'));const result=await api(`/api/posts/${post.id}/revisions`,{method:'POST',body:JSON.stringify({images,note:new FormData(event.target).get('note')})});showNotice(result.message);openDetail(post.id);}catch(error){showNotice(error.message,'error');}finally{button.disabled=false;button.textContent='加入成长档案';}});
  $('#detail-like').addEventListener('click', async () => { await api(`/api/posts/${post.id}/like`, { method:'POST' }); openDetail(post.id,{preserveScroll:true}); });
  $('#detail-favorite').addEventListener('click', async () => { await api(`/api/posts/${post.id}/favorite`, { method:'POST' }); openDetail(post.id,{preserveScroll:true}); });
  $('#detail-quote')?.addEventListener('click',()=>startQuote(post.id));
  $('#detail-remove-quote')?.addEventListener('click',async()=>{if(!confirm('移除引用后，这篇帖子会变为普通帖子，确定继续吗？'))return;try{const result=await api(`/api/posts/${post.id}/quote`,{method:'DELETE'});showNotice(result.message);openDetail(post.id,{preserveScroll:true});}catch(error){showNotice(error.message,'error');}});
  $('#detail').querySelectorAll('[data-quoted-post]').forEach(button=>button.addEventListener('click',()=>openDetail(Number(button.dataset.quotedPost))));
  $('#comment-form').addEventListener('submit', async event => { event.preventDefault(); try { await api(`/api/posts/${post.id}/comments`, { method:'POST', body:JSON.stringify(Object.fromEntries(new FormData(event.target))) }); openDetail(post.id,{preserveScroll:true}); } catch (error) { showNotice(error.message, 'error'); } });
  $('#detail').querySelectorAll('[data-reply]').forEach(button => button.addEventListener('click', () => { $('#comment-form [name="parentId"]').value = button.dataset.reply; $('#comment-form [name="replyUserId"]').value = button.dataset.replyUser; $('#comment-form textarea').focus(); }));
  $('#detail').querySelectorAll('[data-comment-like]').forEach(button => button.addEventListener('click', async () => { await api(`/api/comments/${button.dataset.commentLike}/like`, { method:'POST' }); openDetail(post.id,{preserveScroll:true}); }));
  $('#detail').querySelectorAll('[data-delete-comment]').forEach(button => button.addEventListener('click', async () => { if (!confirm('确定删除这条评论吗？')) return; const url = current.role === 'admin' ? `/api/admin/comments/${button.dataset.deleteComment}` : `/api/comments/${button.dataset.deleteComment}`; await api(url, { method:'DELETE' }); openDetail(post.id,{preserveScroll:true}); }));
  $('#detail').querySelectorAll('[data-tag]').forEach(button => button.addEventListener('click', () => { $('#search-input').value = `#${button.dataset.tag}`; go('home'); }));
  $('#detail-delete')?.addEventListener('click', async () => { if (!confirm('确定删除这篇帖子吗？')) return; const url = current.role === 'admin' ? `/api/admin/posts/${post.id}` : `/api/posts/${post.id}`; await api(url, { method:'DELETE' }); showNotice('帖子已删除'); detailOriginView=null; go('home'); });
}

function mountVisualReview(data, versions, isOwner) {
  const panel = $('#visual-review');
  if (!panel) return;
  $('#refresh-analysis')?.remove();
  const fallback = $('#visual-review-fallback');
  const available = versions.filter(version => version.images?.length);
  if (!available.length) return;
  const topics = ['构图','笔墨','设色','造型','意境','题款','综合'];
  const defaults = topics.filter(topic => (data.post.helpTopics || []).includes(topic));
  panel.innerHTML = `<div class="visual-review-toolbar">
    <label>作品版本<select name="visual-version">
      ${available.map(version => `<option value="${version.versionNumber}">第 ${version.versionNumber} 版</option>`).join('')}
    </select></label>
    </div>
    ${isOwner ? `<details class="visual-review-editor"><summary>生成 AI 画面初评</summary>
      <form class="form">
        <fieldset><legend>点评维度</legend>
          <div class="visual-review-selection">
            <span data-visual-count></span>
            <button class="text-button" type="button" data-visual-toggle>全选</button>
          </div>
          <div class="visual-review-topics">
            ${topics.map(topic => `<label><input type="checkbox" name="dimension" value="${topic}" ${(defaults.length ? defaults.includes(topic) : topic==='综合') ? 'checked' : ''} />${dimensionLabel(topic)}</label>`).join('')}
          </div>
        </fieldset>
        <label class="visual-review-consent"><input type="checkbox" name="consent" required /><span>同意将该版本的首张图片、作品名和${creationGoalLabel(data.post.creationMethod)}发送给阿里云百炼千问。初评对能查看档案的人可见。</span></label>
        <div class="visual-review-actions"><button class="primary compact" type="submit">生成 AI 画面初评</button>
          <p data-visual-status role="status"></p></div>
      </form></details>` : ''}
    <div data-visual-result></div>`;
  const selector = panel.querySelector('select');
  const output = panel.querySelector('[data-visual-result]');
  const reviews = new Map((data.visualReviews || []).map(review => [review.versionNumber,review]));
  selector.value = available.at(-1).versionNumber;
  function showVersion() {
    const review = reviews.get(Number(selector.value));
    fallback.hidden = Boolean(review);
    output.innerHTML = review ? `<div class="visual-review-points">${review.points.map(point => `<article class="visual-review-point">
        <header><span>${escapeHtml(dimensionLabel(point.dimension))}</span><h4>${escapeHtml(point.location)}</h4></header>
        <dl>
          <div><dt>画面观察</dt><dd>${escapeHtml(point.observation)}</dd></div>
          <div><dt>调整建议</dt><dd>${escapeHtml(point.suggestion)}</dd></div>
          <div class="visual-review-question"><dt>请点评者确认</dt><dd>${escapeHtml(point.question)}</dd></div>
        </dl>
      </article>`).join('')}</div>` : '<p class="visual-review-meta">本版暂无 AI 画面初评。</p>';
  }
  selector.addEventListener('change',showVersion);
  showVersion();
  const editor = panel.querySelector('form');
  if (!editor) return;
  const choices = [...editor.querySelectorAll('[name="dimension"]')];
  const toggle = editor.querySelector('[data-visual-toggle]');
  function updateSelection() {
    const selected = choices.filter(choice => choice.checked).length;
    editor.querySelector('[data-visual-count]').textContent = `已选 ${selected} 项`;
    toggle.textContent = selected === choices.length ? '取消全选' : '全选';
  }
  choices.forEach(choice => choice.addEventListener('change',updateSelection));
  toggle.addEventListener('click',() => {
    const selectAll = choices.some(choice => !choice.checked);
    choices.forEach(choice => { choice.checked = selectAll; });
    updateSelection();
  });
  updateSelection();
  editor.addEventListener('submit',async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const dimensions = fields.getAll('dimension');
    const status = form.querySelector('[data-visual-status]');
    if (!dimensions.length) {
      status.textContent = '请至少选择一个点评维度。';
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    const fieldset = form.querySelector('fieldset');
    fieldset.disabled = true;
    button.disabled = selector.disabled = true;
    status.textContent = '正在查看作品图片并生成初评…';
    try {
      const { data:review } = await api(`/api/posts/${data.post.id}/visual-review`, {
        method:'POST', body:JSON.stringify({ versionNumber:Number(selector.value),dimensions,consent:fields.get('consent')==='on' })
      });
      reviews.set(review.versionNumber,review);
      showVersion();
      form.elements.consent.checked = false;
      status.textContent = 'AI 画面初评已保存。';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      fieldset.disabled = false;
      button.disabled = selector.disabled = false;
    }
  });
}

function renderArtworkTask(task,isOwner) {
  return `<label class="task-item ${task.status==='done'?'done':''}"><input type="checkbox" data-task-id="${task.id}" ${task.status==='done'?'checked':''} ${!isOwner?'disabled':''}/><span><b>${escapeHtml(dimensionLabel(task.dimension||'综合'))}</b>${escapeHtml(task.content)}</span></label>`;
}
function renderDetail(data) {
  const post=data.post;const comments=data.comments||[];const revisions=data.revisions||[];const analysis=data.analysis;let tasks=data.tasks||[];const expertMatches=data.expertMatches||[];const caseCard=data.caseCard;const isOwner=post.author?.id===current?.id;
  activeDetailPostId=post.id;syncHomePostCard(post);
  const media=(post.images||[]).map((src,index)=>{
    const role=post.imageRoles?.[index];
    const image=`<img src="${escapeHtml(src)}" alt="${role==='full'?'作品全貌':role==='detail'?'作品局部':'作品图片'}" />`;
    return role ? `<figure>${image}<figcaption>${role==='full'?'作品全貌':'局部图片'}</figcaption></figure>` : image;
  }).join('');
  const aiBadge=post.author?.role==='ai'?'<span class="ai-badge">AI创作账号</span>':'';
  const revisionOptions=revisions.length?`<label>点评对象<select name="revisionId"><option value="">初始作品 / 整体点评</option>${revisions.map(item=>`<option value="${item.id}" ${item===revisions.at(-1)?'selected':''}>第 ${item.versionNumber} 版${item.reviewStatus==='requested'?'（作者正在征集复评）':''}</option>`).join('')}</select></label>`:'';
  const critiqueForm=post.workType==='artwork'?`<div class="critique-fields">${revisionOptions}<label>点评维度<select name="dimension"><option>综合</option><option>构图</option><option>笔墨</option><option>设色</option><option>造型</option><option>意境</option><option value="题款">题款与钤印</option></select></label><label>可执行建议<input name="suggestion" maxlength="500" placeholder="例如：减弱右上角墨色，让主峰更突出" /></label></div>`:'';
  const commentHtml=comments.map(comment=>`<div id="comment-${comment.id}" class="comment ${comment.parentId?'reply':''}">${avatar(comment.author)}<div class="comment-main"><div><strong>${escapeHtml(comment.author?.nickname||'匿名')} ${comment.author?.role==='ai'?'<span class="ai-badge">AI评论</span>':''}</strong>${comment.replyUser?` <span class="muted">回复 ${escapeHtml(comment.replyUser.nickname)}</span>`:''}<small>${formatTime(comment.createTime)}</small></div>${comment.commentType==='critique'?`<div class="critique-meta"><span>${comment.revisionNumber?`第 ${comment.revisionNumber} 版复评`:escapeHtml(dimensionLabel(comment.dimension||'综合'))+'点评'}</span>${comment.revisionNumber?`<span>${escapeHtml(dimensionLabel(comment.dimension||'综合'))}</span>`:''}${comment.adopted?'<b>已采纳</b>':''}</div>`:''}<p>${escapeHtml(comment.content)}</p>${comment.suggestion?`<blockquote><strong>建议：</strong>${escapeHtml(comment.suggestion)}</blockquote>`:''}<div class="comment-actions"><button data-comment-like="${comment.id}" class="${comment.liked?'is-active':''}">♡ ${comment.likeCount}</button><button data-reply="${comment.id}" data-reply-user="${comment.author?.id||''}">回复</button>${isOwner&&comment.commentType==='critique'&&!comment.adopted?`<button data-adopt-comment="${comment.id}">采纳建议</button>`:''}${comment.author?.id===current?.id||current?.role==='admin'?`<button data-delete-comment="${comment.id}">删除</button>`:''}</div></div></div>`).join('');
  const fallbackAnalysisHtml=analysis?`<div class="analysis-summary"><strong>${escapeHtml(analysis.summary)}</strong><small>${['deepseek','qwen'].includes(analysis.provider)?'视觉智能分析':'结构化预分析'}${analysis.model?` · ${escapeHtml(analysis.model)}`:''}</small></div><div class="analysis-grid"><article><h4>观察线索</h4><ul>${(analysis.observations||[]).map(item=>`<li>${escapeHtml(item)}</li>`).join('')}</ul></article><article><h4>交流问题</h4><ul>${(analysis.questions||[]).map(item=>`<li>${escapeHtml(item)}</li>`).join('')}</ul></article><article><h4>候选方向</h4><ul>${(analysis.modificationCandidates||[]).map(item=>`<li>${escapeHtml(item)}</li>`).join('')}</ul></article></div><p class="analysis-uncertainty">边界说明：${escapeHtml(analysis.uncertainty||'仅供交流参考')}</p>`:'<p class="muted">预分析尚未生成。</p>';
  const analysisHtml=`<div id="visual-review"></div><div id="visual-review-fallback">${fallbackAnalysisHtml}</div>`;
  let taskVersion = revisions.at(-1)?.versionNumber || 1;
  const tasksForVersion = () => tasks.filter(task=>(task.versionNumber || 1) === taskVersion);
  const taskRows = () => tasksForVersion().map(task=>renderArtworkTask(task,isOwner)).join('') || '<p class="muted" data-empty-tasks>本版暂无修改任务。</p>';
  const taskHtml = `<div id="artwork-task-list" class="task-list">${taskRows()}</div>`;
  const versionRows=post.workType==='artwork'?[{versionNumber:1,images:post.images||[],note:'初始作品',createTime:post.createTime},...revisions]:[];
  const revisionHtml=versionRows.map((item,index)=>{
    const previous=versionRows[index-1];
    const before=previous?.images?.[previous.versionNumber === 1 && post.imageRoles?.includes('full') ? post.imageRoles.indexOf('full') : 0];
    const after=item.images?.[0];
    const reviews=comments.filter(comment=>comment.revisionId && comment.revisionId===item.id);
    const comparison=before && after ? `<details class="revision-photo-comparison"><summary>查看第 ${previous.versionNumber} 版与第 ${item.versionNumber} 版对照</summary>
      <div class="revision-photo-pair"><figure><img src="${escapeHtml(before)}" alt="修改前作品" loading="lazy" /><figcaption>修改前 · 第 ${previous.versionNumber} 版</figcaption></figure>
      <figure><img src="${escapeHtml(after)}" alt="修改后作品" loading="lazy" /><figcaption>修改后 · 第 ${item.versionNumber} 版</figcaption></figure></div></details>` : '';
    const reviewLink=reviews.length ? `<button class="secondary inline" type="button" data-review-comment="${reviews[0].id}">查看本版点评（${reviews.length}）</button>` : '';
    return `<article class="revision-item" ${item.id ? `id="revision-${item.id}" tabindex="-1"` : ''}><span class="revision-number">第 ${item.versionNumber} 版</span><div class="revision-body"><p>${escapeHtml(item.note||'作品版本记录')}</p><div class="revision-images">${(item.images||[]).map(src=>`<img src="${escapeHtml(src)}" alt="第 ${item.versionNumber} 版作品" loading="lazy" />`).join('')}</div>${comparison}${item.comparison?`<div class="revision-comparison"><strong>本版对照 ${['deepseek','qwen'].includes(item.comparison.provider)?'<em>AI视觉对比</em>':''}</strong><p>${escapeHtml(item.comparison.summary||'')}</p>${(item.comparison.implemented||[]).length?`<small>已落实：${escapeHtml(item.comparison.implemented.join('；'))}</small>`:''}${(item.comparison.pending||[]).length?`<small>待继续：${escapeHtml(item.comparison.pending.join('；'))}</small>`:''}${(item.comparison.newIssues||[]).length?`<small>新问题：${escapeHtml(item.comparison.newIssues.join('；'))}</small>`:''}${item.comparison.uncertainty?`<small>边界：${escapeHtml(item.comparison.uncertainty)}</small>`:''}</div>`:''}${item.authorReflection?`<blockquote><strong>作者复盘：</strong>${escapeHtml(item.authorReflection)}</blockquote>`:''}${item.id?`<div class="revision-actions"><span class="review-state ${item.reviewStatus}">${item.reviewStatus==='completed'?'已收到复评':item.reviewStatus==='requested'?'复评邀请已发出':'尚未发起复评'}</span>${reviewLink}${isOwner?`<button data-compare-revision="${item.id}" class="secondary inline">AI视觉对比</button><button data-request-review="${item.id}" class="secondary inline">邀请复评</button><button data-review-room="${item.id}" data-version="${item.versionNumber}" class="secondary inline">创建复评房间</button>`:''}</div>`:''}<small class="muted">${formatTime(item.createTime)}</small></div></article>`;
  }).join('');
  const expertsHtml=expertMatches.length?`<div class="expert-match-list">${expertMatches.map(match=>`<article><div>${avatar(match.user)}<span><strong>${escapeHtml(match.user.nickname)} <b>认证专家</b></strong><small>${escapeHtml(match.reason)} · 专业贡献 ${match.professionalContribution||0}</small></span></div><div class="expert-specialties">${(match.specialties||[]).map(item=>`<span>${escapeHtml(item)}</span>`).join('')||'<span>综合</span>'}</div>${isOwner?`<button class="secondary inline" data-invite-expert="${match.user.id}">邀请点评</button>`:''}</article>`).join('')}</div>`:'<p class="muted">暂无匹配专家。</p>';
  const caseHtml=post.workflowStatus==='completed'?`<section class="growth-card knowledge-card-panel"><header><div><h3>案例知识卡</h3></div>${caseCard?`<span class="case-status ${caseCard.status}">${caseCard.status==='published'?'已收录':'私有草稿'}</span>`:''}</header>${caseCard?`<h4>${escapeHtml(caseCard.title)}</h4><p class="case-summary">${escapeHtml(caseCard.summary)}</p><div class="case-dimensions">${caseCard.dimensions.map(item=>`<span>${escapeHtml(dimensionLabel(item))}</span>`).join('')}</div><div class="knowledge-columns"><article><strong>创作问题</strong><p>${escapeHtml(caseCard.challenge)}</p></article><article><strong>已落实修改</strong><ul>${caseCard.appliedChanges.map(item=>`<li>${escapeHtml(item)}</li>`).join('')||'<li>等待作者补充</li>'}</ul></article><article><strong>可复用经验</strong><ul>${caseCard.lessons.map(item=>`<li>${escapeHtml(item)}</li>`).join('')||'<li>等待更多复评反馈</li>'}</ul></article></div>${isOwner?`<div class="growth-actions"><button class="secondary inline" data-refresh-case>重新整理</button><button class="primary compact" data-case-status="${caseCard.status==='published'?'draft':'published'}">${caseCard.status==='published'?'转为私有草稿':'发布到案例库'}</button></div>`:''}`:isOwner?'<div class="case-empty"><p>完成复盘后，可将完整成长过程整理为案例知识卡。</p><button class="primary compact" data-refresh-case>生成案例知识卡</button></div>':'<p class="muted">作者尚未发布案例知识卡。</p>'}</section>`:'';
  const ownerTools=isOwner?`<section class="growth-card"><header><div><h3>我的修改行动</h3></div><button id="generate-tasks" class="secondary inline" type="button">智能整理点评</button></header><p id="generate-tasks-status" class="muted" role="status"></p>${taskHtml}<form id="manual-task-form" class="form">
  <label>修改维度<select name="dimension" required>
    <option value="">选择维度</option>
    ${['构图','笔墨','设色','造型','意境','题款','综合','其他'].map(topic=>`<option value="${topic}">${dimensionLabel(topic)}</option>`).join('')}
  </select></label>
  <textarea name="content" aria-label="修改内容" placeholder="写下要做的修改" rows="2" maxlength="500" required></textarea>
  <button class="primary compact" type="submit">添加待办</button>
  <p id="manual-task-status" class="muted" role="status"></p>
</form>
${post.modificationPlan ? `<details class="previous-modification-plan" ${taskVersion!==1?'hidden':''}><summary>之前的修改计划</summary><p>${escapeHtml(post.modificationPlan)}</p></details>` : ''}<form id="revision-form" class="revision-form"><h4>上传修改版本</h4><input id="revision-images" type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple required /><textarea name="note" rows="3" maxlength="1000" placeholder="本次具体修改了什么？"></textarea><textarea name="authorReflection" rows="3" maxlength="1500" placeholder="作者复盘：哪些建议有效、哪些仍需验证？"></textarea><button class="primary compact" type="submit">上传修改版本</button></form></section>`:`<section class="growth-card"><header><div><h3>本轮修改任务</h3></div></header>${taskHtml}</section>`;
  const sourceDetails = post.sourceWork && [post.sourceWork.dynasty,post.sourceWork.artist].filter(Boolean).join(' · ');
  const copySourceHtml = post.sourceWork ? `<div class="growth-description copy-source-record"><h4>临摹原作</h4><p>${[post.sourceWork.title ? `《${escapeHtml(post.sourceWork.title)}》` : '',escapeHtml(sourceDetails || '')].filter(Boolean).join('　')}</p></div>` : '';
  const completionHtml = isOwner && (post.workflowStatus !== 'completed' || !caseCard) ? `
    <section class="growth-card" aria-labelledby="complete-work-heading">
      <header><h3 id="complete-work-heading">完成作品</h3>
        <button id="complete-work" class="primary compact" type="button">完成作品</button></header>
      <p class="muted">完成后自动整理并发布到案例库。</p>
      <p id="complete-work-status" role="status"></p>
    </section>` : '';
  const growthPanel=post.workType==='artwork'?`<section class="growth-record">${workMeta(post)}<section class="growth-card"><header><div><h3>${escapeHtml(post.workTitle||'未命名作品')}</h3></div><span class="work-badge status">${escapeHtml(workflowLabels[post.workflowStatus]||'成长记录')}</span></header><div class="growth-overview"><article><small>创作类型</small><strong>${escapeHtml(post.creationMethod||'未填写')}</strong></article><article><small>当前进度</small><strong>${escapeHtml(post.creationProgress||'未填写')}</strong></article><article><small>${creationGoalLabel(post.creationMethod)}</small><strong>${escapeHtml(post.creationGoal||'未填写')}</strong></article><article><small>版本记录</small><strong>${revisions.length?`已上传 ${revisions.length} 个修改版本`:'等待首次修改'}</strong></article></div>${copySourceHtml}${post.workDescription?`<div class="growth-description"><h4>作品描述</h4><p>${renderLinkedText(post.workDescription)}</p></div>`:''}<div class="feedback-dimensions">${(post.helpTopics||[]).map(item=>`<span>${escapeHtml(dimensionLabel(item))}</span>`).join('')||'<span>综合建议</span>'}</div></section><section class="growth-card"><header><div><h3>档案预分析</h3></div>${isOwner?'<button id="refresh-analysis" class="secondary inline">更新档案预分析</button>':''}</header>${analysisHtml}</section><section class="growth-card"><header><div><h3>匹配点评专家</h3></div></header>${expertsHtml}</section>${ownerTools}<section class="growth-card"><header><div><h3>作品版本、复评与复盘</h3></div><span class="muted">共 ${versionRows.length} 版</span></header><div class="revision-timeline">${revisionHtml}</div></section>${completionHtml}${caseHtml}</section>`:'';
  $('#detail').innerHTML=`<article class="detail-card ${post.workType==='discussion'?'social-detail':''}"><div class="post-author">${avatar(post.author)}<div><strong>${escapeHtml(post.author?.nickname||'匿名')} ${aiBadge}</strong><small>@${escapeHtml(post.author?.username||'')} · ${formatTime(post.createTime)}</small></div>${post.workType==='discussion'?'<span class="social-label">自由动态</span>':''}</div><div class="detail-content">${post.workTitle?`<h2>${escapeHtml(post.workTitle)}</h2>`:''}<p>${renderLinkedText(post.content)}</p>${media?`<div class="detail-images">${media}</div>`:''}${post.audio?`<audio controls src="${escapeHtml(post.audio)}"></audio>`:''}${post.video?`<video controls src="${escapeHtml(post.video)}"></video>`:''}${quoteCard(post.quote)}<div class="post-tags">${post.tags.map(tag=>`<button class="tag" data-tag="${escapeHtml(tag)}">#${escapeHtml(tag)}</button>`).join('')}</div></div>${growthPanel}<div class="detail-actions"><button id="detail-like" class="${post.liked?'is-active':''}">♡ 点赞 ${post.likeCount}</button><button id="detail-favorite" class="${post.favorited?'is-active':''}">☆ ${post.favorited?'已收藏':'收藏'}</button>${post.author?.id!==current?.id?'<button id="detail-quote">↗ 引用</button>':''}${isOwner&&post.quote?'<button id="detail-remove-quote">移除引用</button>':''}${isOwner||current?.role==='admin'?'<button id="detail-delete" class="danger-text">删除帖子</button>':''}</div><section class="comments"><h3>${post.workType==='artwork'?'专家与同伴点评':'互动评论'} <span>${post.commentCount}</span></h3>${post.workType==='artwork'?`<div class="feedback-dimensions">${(post.helpTopics||[]).map(item=>`<span>${escapeHtml(dimensionLabel(item))}</span>`).join('')}</div>`:''}<form id="comment-form" class="comment-form">${critiqueForm}<textarea name="content" rows="3" required placeholder="${post.workType==='artwork'?'描述你观察到的具体画面现象和判断理由…':'写下你的看法…'}"></textarea><input type="hidden" name="parentId" /><input type="hidden" name="replyUserId" /><button class="primary compact">发表${post.workType==='artwork'?'作品点评':'评论'}</button></form><div class="comment-list">${commentHtml||`<p class="empty">${post.workType==='artwork'?'还没有专业反馈，来提供第一条具体建议。':'还没有评论，来聊聊你的感受。'}</p>`}</div></section></article>`;
  const detailCoin = document.createElement('button');
  detailCoin.id = 'detail-coin';
  detailCoin.textContent = coinButtonLabel(post, true);
  detailCoin.classList.toggle('is-active', Boolean(post.myCoinCount));
  detailCoin.disabled = isOwner;
  if (isOwner) detailCoin.title = '不能给自己的作品投币';
  $('#detail-favorite').before(detailCoin);
  detailCoin.addEventListener('click', () => openCoinDialog(post.id));
  mountVisualReview(data,versionRows,isOwner);
  $('#refresh-analysis')?.addEventListener('click',async()=>{try{const result=await api(`/api/posts/${post.id}/analysis`,{method:'POST',headers:aiCredentialHeaders(),body:'{}'});showNotice(result.message);openDetail(post.id,{preserveScroll:true});}catch(error){showNotice(error.message,'error');}});
  const taskList = $('#artwork-task-list');
  const versionSelector = $('#visual-review [name="visual-version"]');
  versionSelector?.addEventListener('change',()=>{
    taskVersion = Number(versionSelector.value);
    taskList.innerHTML = taskRows();
    $('#manual-task-form')?.reset();
    const previousPlan = $('.previous-modification-plan');
    if (previousPlan) previousPlan.hidden = taskVersion !== 1;
    for (const id of ['#generate-tasks-status','#manual-task-status']) {
      const status = $(id);
      if (status) status.textContent = '';
    }
  });
  $('#generate-tasks')?.addEventListener('click',async event=>{
    const button = event.currentTarget;
    const status = $('#generate-tasks-status');
    if (button.disabled) return;
    const versionNumber = taskVersion;
    const originalIds = new Set(tasksForVersion().map(task=>task.id));
    button.disabled = true;
    button.textContent = '正在整理…';
    status.textContent = '';
    try {
      const result = await api(`/api/posts/${post.id}/tasks/generate`,{method:'POST',headers:aiCredentialHeaders(),body:JSON.stringify({versionNumber})});
      const returnedIds = new Set(result.data.map(task=>task.id));
      tasks = tasks.filter(task=>!returnedIds.has(task.id) && ((task.versionNumber || 1) !== versionNumber || !originalIds.has(task.id))).concat(result.data);
      if (button.isConnected && taskVersion === versionNumber) {
        taskList.innerHTML = taskRows();
        status.textContent = result.message;
      }
    } catch (error) {
      if (button.isConnected && taskVersion === versionNumber) status.textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = '智能整理点评';
    }
  });
  $('#complete-work')?.addEventListener('click',async event=>{
    const button = event.currentTarget;
    const status = $('#complete-work-status');
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = '正在整理…';
    status.textContent = '';
    try {
      const result = await api(`/api/posts/${post.id}/complete`,{method:'POST',body:'{}'});
      refreshCoinBalance();
      if (activeDetailPostId === post.id && activeView === 'detail') {
        showNotice(result.message);
        await openDetail(post.id,{preserveScroll:true});
        requestAnimationFrame(()=>{
          if (activeDetailPostId === post.id && activeView === 'detail') $('.knowledge-card-panel')?.scrollIntoView({block:'nearest'});
        });
      }
    } catch (error) {
      if (button.isConnected) status.textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = '完成作品';
    }
  });
  $('#detail').querySelector('[data-refresh-case]')?.addEventListener('click',async event=>{event.currentTarget.disabled=true;try{const result=await api(`/api/posts/${post.id}/case-card`,{method:'POST',body:'{}'});showNotice(result.message);openDetail(post.id,{preserveScroll:true});}catch(error){showNotice(error.message,'error');event.currentTarget.disabled=false;}});
  $('#detail').querySelector('[data-case-status]')?.addEventListener('click',async event=>{event.currentTarget.disabled=true;try{const result=await api(`/api/posts/${post.id}/case-card`,{method:'PATCH',body:JSON.stringify({status:event.currentTarget.dataset.caseStatus})});showNotice(result.message);refreshCoinBalance();openDetail(post.id,{preserveScroll:true});}catch(error){showNotice(error.message,'error');event.currentTarget.disabled=false;}});
  $('#detail').querySelectorAll('[data-invite-expert]').forEach(button=>button.addEventListener('click',async()=>{button.disabled=true;try{const result=await api(`/api/posts/${post.id}/expert-invitations`,{method:'POST',body:JSON.stringify({userId:Number(button.dataset.inviteExpert)})});showNotice(result.message);button.textContent='已邀请';}catch(error){showNotice(error.message,'error');button.disabled=false;}}));
  $('#detail').querySelectorAll('[data-review-comment]').forEach(button=>button.addEventListener('click',()=>{
    const comment=document.getElementById(`comment-${button.dataset.reviewComment}`);
    if(!comment) return;
    comment.tabIndex=-1;
    comment.focus();
    comment.scrollIntoView({block:'center'});
  }));
  $('#detail').querySelectorAll('[data-compare-revision]').forEach(button=>button.addEventListener('click',async()=>{button.disabled=true;button.textContent='正在对比…';try{const result=await api(`/api/posts/${post.id}/revisions/${button.dataset.compareRevision}/compare`,{method:'POST',headers:aiCredentialHeaders(),body:'{}'});showNotice(result.message);openDetail(post.id,{preserveScroll:true});}catch(error){showNotice(error.message,'error');button.disabled=false;button.textContent='AI视觉对比';}}));
  $('#detail').querySelectorAll('[data-request-review]').forEach(button=>button.addEventListener('click',async()=>{button.disabled=true;try{const result=await api(`/api/posts/${post.id}/revisions/${button.dataset.requestReview}/request-review`,{method:'POST',body:'{}'});showNotice(result.message);openDetail(post.id,{preserveScroll:true});}catch(error){showNotice(error.message,'error');button.disabled=false;}}));
  $('#detail').querySelectorAll('[data-review-room]').forEach(button=>button.addEventListener('click',async()=>{
    if(!confirm(`创建“${post.workTitle||'作品'}·第 ${button.dataset.version} 版复评”公开房间吗？系统会自动导入当前版本，便于圈选点评。`))return;
    button.disabled=true;
    try{
      const revision=revisions.find(item=>item.id===Number(button.dataset.reviewRoom));
      const coverUrl=revision?.images?.[0]||post.images?.[0]||'';
      const result=await api('/api/v2/rooms',{method:'POST',body:JSON.stringify({name:`${post.workTitle||'作品'}·第 ${button.dataset.version} 版复评`,description:`来自作品成长档案 #${post.id}。围绕本轮修改效果开展实时圈选、点评与复核。`,coverUrl,visibility:'public',memberLimit:30,entryPrice:0})});
      let imported=false;
      if(coverUrl){
        try{
          const source=await fetch(coverUrl);
          if(!source.ok)throw new Error('无法读取作品图片');
          const blob=await source.blob();
          const upload=await fetch('/api/v2/artwork-assets',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':blob.type||'image/webp','X-File-Name':encodeURIComponent(`${post.workTitle||'作品'}-第${button.dataset.version}版`)},body:blob});
          const asset=await upload.json();
          if(!upload.ok)throw new Error(asset.error?.message||'作品导入失败');
          await api(`/api/v2/rooms/${result.data.id}/artwork-sessions`,{method:'POST',body:JSON.stringify({assetId:asset.data.id,title:`${post.workTitle||'作品'}·第 ${button.dataset.version} 版`,visitorVisible:true})});
          imported=true;
        }catch(error){console.warn('复评房间自动导入作品失败：',error);}
      }
      showNotice(imported?'复评房间已创建并导入当前版本':'复评房间已创建，请在房间中手动导入当前版本');
      await window.roomFeature?.openRoom(result.data.id,true);
    }catch(error){showNotice(error.message,'error');button.disabled=false;}
  }));
  taskList?.addEventListener('change',async event=>{
    const box = event.target;
    const taskId = box.dataset.taskId;
    if (!isOwner || !taskId) return;
    const checked = box.checked;
    box.disabled = true;
    try {
      await api(`/api/artwork-tasks/${taskId}`,{method:'PATCH',body:JSON.stringify({status:checked?'done':'pending'})});
      const task = tasks.find(item=>String(item.id)===taskId);
      if (task) task.status = checked ? 'done' : 'pending';
      if (box.isConnected) box.closest('.task-item').classList.toggle('done',checked);
      else if (taskList.isConnected && (task?.versionNumber || 1) === taskVersion) taskList.innerHTML = taskRows();
    } catch (error) {
      box.checked = !checked;
      showNotice(error.message,'error');
    } finally { box.disabled = false; }
  });
  $('#manual-task-form')?.addEventListener('submit',async event=>{
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button');
    const status = $('#manual-task-status');
    const content = form.elements.content;
    if (button.disabled) return;
    const versionNumber = taskVersion;
    const data = {...Object.fromEntries(new FormData(form)),versionNumber};
    button.disabled = true;
    button.textContent = '正在添加…';
    status.textContent = '';
    try {
      const result = await api(`/api/posts/${post.id}/tasks`,{method:'POST',body:JSON.stringify(data)});
      if (!tasks.some(task=>task.id===result.data.id)) tasks.push(result.data);
      if (form.isConnected && taskVersion === versionNumber) {
        taskList.querySelector('[data-empty-tasks]')?.remove();
        taskList.insertAdjacentHTML('beforeend',renderArtworkTask(result.data,true));
        if (content.value === data.content) content.value = '';
        status.textContent = result.message;
        taskList.lastElementChild.scrollIntoView({block:'nearest'});
      } else if (!form.isConnected && activeDetailPostId === post.id && activeView === 'detail') {
        await openDetail(post.id,{preserveScroll:true});
      }
    } catch (error) {
      if (form.isConnected && taskVersion === versionNumber) status.textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = '添加待办';
    }
  });
  $('#revision-form')?.addEventListener('submit',async event=>{
    event.preventDefault();
    const form=event.currentTarget;
    const button=form.querySelector('button');
    if(button.disabled) return;
    const files=[...$('#revision-images').files];
    if(!files.length || files.length>9) return showNotice('请选择 1–9 张修改后的作品图片','error');
    const fields=Object.fromEntries(new FormData(form));
    button.disabled=true;
    button.textContent='上传中…';
    try {
      const images=[];
      for(const file of files) images.push(await uploadFile(file,'image'));
      const result=await api(`/api/posts/${post.id}/revisions`,{method:'POST',body:JSON.stringify({images,note:fields.note,authorReflection:fields.authorReflection})});
      showNotice(result.message);
      await openDetail(post.id,{historyMode:'replace',preserveScroll:true});
      if(activeView==='detail' && activeDetailPostId===post.id) {
        const revision=document.getElementById(`revision-${result.data.id}`);
        revision?.focus({preventScroll:true});
        revision?.scrollIntoView({block:'start'});
      }
    } catch(error) { showNotice(error.message,'error'); }
    finally { button.disabled=false;button.textContent='上传修改版本'; }
  });
  $('#detail-like').addEventListener('click',async()=>{await api(`/api/posts/${post.id}/like`,{method:'POST'});openDetail(post.id,{preserveScroll:true});});
  $('#detail-favorite').addEventListener('click',async()=>{await api(`/api/posts/${post.id}/favorite`,{method:'POST'});openDetail(post.id,{preserveScroll:true});});
  $('#detail-quote')?.addEventListener('click',()=>startQuote(post.id));
  $('#detail-remove-quote')?.addEventListener('click',async()=>{if(!confirm('确定移除引用吗？'))return;await api(`/api/posts/${post.id}/quote`,{method:'DELETE'});openDetail(post.id,{preserveScroll:true});});
  $('#comment-form').addEventListener('submit',async event=>{event.preventDefault();try{await api(`/api/posts/${post.id}/comments`,{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(event.target)))});openDetail(post.id,{preserveScroll:true});}catch(error){showNotice(error.message,'error');}});
  $('#detail').querySelectorAll('[data-reply]').forEach(button=>button.addEventListener('click',()=>{$('#comment-form [name="parentId"]').value=button.dataset.reply;$('#comment-form [name="replyUserId"]').value=button.dataset.replyUser;$('#comment-form textarea').focus();}));
  $('#detail').querySelectorAll('[data-comment-like]').forEach(button=>button.addEventListener('click',async()=>{await api(`/api/comments/${button.dataset.commentLike}/like`,{method:'POST'});openDetail(post.id,{preserveScroll:true});}));
  $('#detail').querySelectorAll('[data-adopt-comment]').forEach(button=>button.addEventListener('click',async()=>{const result=await api(`/api/comments/${button.dataset.adoptComment}/adopt`,{method:'POST',body:'{}'});showNotice(result.message);openDetail(post.id,{preserveScroll:true});}));
  $('#detail').querySelectorAll('[data-delete-comment]').forEach(button=>button.addEventListener('click',async()=>{if(!confirm('确定删除这条评论吗？'))return;const url=current.role==='admin'?`/api/admin/comments/${button.dataset.deleteComment}`:`/api/comments/${button.dataset.deleteComment}`;await api(url,{method:'DELETE'});openDetail(post.id,{preserveScroll:true});}));
  $('#detail').querySelectorAll('[data-tag]').forEach(button=>button.addEventListener('click',()=>{$('#search-input').value=`#${button.dataset.tag}`;go('home');}));
  $('#detail').querySelectorAll('[data-quoted-post]').forEach(button=>button.addEventListener('click',()=>openDetail(Number(button.dataset.quotedPost))));
  $('#detail-delete')?.addEventListener('click',async()=>{if(!confirm('确定删除这篇帖子吗？'))return;const url=current.role==='admin'?`/api/admin/posts/${post.id}`:`/api/posts/${post.id}`;await api(url,{method:'DELETE'});showNotice('帖子已删除');detailOriginView=null;go('home');});
}

async function loadCases() {
  const requestId=++caseRequestId;
  const grid=$('#case-grid'),insights=$('#common-issues');grid.innerHTML='<p class="empty">正在整理社区案例…</p>';
  try{
    const query=$('#case-search').value.trim(),dimension=$('#case-dimension').value;
    const [caseResult,issueResult]=await Promise.all([api(`/api/cases?q=${encodeURIComponent(query)}&dimension=${encodeURIComponent(dimension)}`),api('/api/knowledge/common-issues')]);
    if(requestId!==caseRequestId)return;
    const issues=issueResult.data;
    insights.innerHTML=`<div><span class="eyebrow">COMMON QUESTIONS</span><h3>社区共性问题</h3><p>${issues.caseCount?`智能体已从 ${issues.caseCount} 个公开成长案例中归纳高频学习维度。`:'发布案例后，智能体会在这里归纳社区的共性问题。'}</p></div><div class="issue-dimensions">${issues.dimensions.map(item=>`<button data-case-dimension-filter="${escapeHtml(item.name)}"><strong>${escapeHtml(dimensionLabel(item.name))}</strong><small>${item.count} 个案例</small></button>`).join('')||'<span class="muted">暂无公开案例数据</span>'}</div>${issues.lessons.length?`<div class="shared-lessons"><strong>近期可复用经验</strong><ul>${issues.lessons.slice(0,4).map(item=>`<li>${escapeHtml(item.content)}</li>`).join('')}</ul></div>`:''}`;
    const items=caseResult.data.items;
    grid.innerHTML=items.length?items.map(item=>`<article class="case-card"><div class="case-cover">${item.coverImage?`<img src="${escapeHtml(item.coverImage)}" alt="${escapeHtml(item.title)}" loading="lazy" />`:'<span>成长案例</span>'}<b>${item.versionCount} 个版本</b></div><div class="case-card-body"><div class="case-card-author">${avatar(item.author,'mini')}<span><strong>${escapeHtml(item.author?.nickname||'匿名')}</strong><small>专业贡献 ${item.author?.professionalContribution||0}</small></span></div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.summary)}</p><div class="case-dimensions">${item.dimensions.map(tag=>`<span>${escapeHtml(dimensionLabel(tag))}</span>`).join('')}</div><div class="case-lessons"><strong>可复用经验</strong><ul>${item.lessons.slice(0,3).map(lesson=>`<li>${escapeHtml(lesson)}</li>`).join('')||'<li>查看完整成长档案</li>'}</ul></div><button class="primary compact" data-case-post="${item.postId}">查看完整成长档案</button></div></article>`).join(''):'<p class="empty">暂时没有符合条件的公开成长案例。</p>';
    insights.querySelectorAll('[data-case-dimension-filter]').forEach(button=>button.addEventListener('click',()=>{$('#case-dimension').value=button.dataset.caseDimensionFilter;loadCases();}));
    grid.querySelectorAll('[data-case-post]').forEach(button=>button.addEventListener('click',()=>openDetail(Number(button.dataset.casePost))));
  }catch(error){if(requestId!==caseRequestId)return;grid.innerHTML=`<div class="empty"><p>${escapeHtml(error.message)}</p><button type="button" data-retry-cases>重新加载</button></div>`;insights.innerHTML='';grid.querySelector('[data-retry-cases]').addEventListener('click',loadCases);}
}

async function loadAi() {
  try {
    const result = await api('/api/ai/agents');
    $('#ai-agents').innerHTML = result.data.map(agent => `<button class="agent-card ${agent.id === activeAgentId ? 'active' : ''}" data-agent="${agent.id}">${agent.avatar ? `<img src="${escapeHtml(agent.avatar)}" alt="" />` : '<span>诗</span>'}<strong>${escapeHtml(agent.name)}</strong><small>${escapeHtml(agent.persona)}</small></button>`).join('');
    $('#ai-agents').querySelectorAll('[data-agent]').forEach(button => button.addEventListener('click', () => selectAgent(Number(button.dataset.agent))));
    if (!activeAgentId && result.data[0]) selectAgent(result.data[0].id);
  } catch (error) { $('#ai-agents').innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; }
}
async function loadCoins(){const summary=$('#coin-wallet-summary'),tasks=$('#coin-task-list'),ledger=$('#coin-ledger-list');summary.innerHTML='<p class="empty">正在读取钱包…</p>';try{const [taskResult,ledgerResult]=await Promise.all([api('/api/coins/tasks'),api('/api/coins/ledger?limit=50')]);coinWallet=taskResult.data.wallet;$('#coin-balance-entry').textContent=`墨币 ${coinWallet.balance}`;summary.innerHTML=`<article><span>当前余额</span><strong>${coinWallet.balance}</strong><small>枚墨币</small></article><article><span>累计获得</span><strong>${coinWallet.lifetimeEarned}</strong><small>不可充值或提现</small></article><article><span>累计使用</span><strong>${coinWallet.lifetimeSpent}</strong><small>用于支持作品</small></article>`;tasks.innerHTML=taskResult.data.items.map(task=>{const percent=Math.min(100,Math.round(task.progress/task.target*100));const state=task.claimable?`<button class="primary compact" data-claim-task="${task.code}">领取 ${task.reward} 枚</button>`:task.completed?'<span class="task-state">已领取</span>':'<span class="task-state">未完成</span>';return `<article class="coin-task"><div><strong>${escapeHtml(task.name)}</strong><p>${escapeHtml(task.description)}</p>${task.limitText?`<small>${escapeHtml(task.limitText)}</small>`:''}</div><div class="task-progress"><span style="width:${percent}%"></span></div><small>${task.progress}/${task.target}</small>${state}</article>`;}).join('');tasks.querySelectorAll('[data-claim-task]').forEach(button=>button.addEventListener('click',async()=>{button.disabled=true;try{const result=await api(`/api/coins/tasks/${button.dataset.claimTask}/claim`,{method:'POST',body:'{}'});showNotice(result.message);await loadCoins();}catch(error){showNotice(error.message,'error');button.disabled=false;}}));const items=ledgerResult.data.items;ledger.innerHTML=items.length?items.map(item=>`<article class="coin-ledger-row"><span class="${item.amount>0?'coin-in':'coin-out'}">${item.amount>0?'+':''}${item.amount}</span><div><strong>${escapeHtml(item.description)}</strong><small>${formatTime(item.createdAt)} · 余额 ${item.balanceAfter}</small></div></article>`).join(''):'<p class="empty">暂无墨币流水。</p>';}catch(error){summary.innerHTML=`<p class="empty">${escapeHtml(error.message)}</p>`;tasks.innerHTML='';ledger.innerHTML='';}}
async function loadRoomIncome(){try{const [wallet,income]=await Promise.all([api('/api/coins/wallet'),api('/api/coins/room-income')]);$('#room-income-summary').textContent=`可支付房间门票的任务墨币：${wallet.data.roomSpendable} 枚（初始赠币不可用于门票） · 待结算房费：${income.data.pending} 枚 · 已结算房费：${income.data.settled} 枚${income.data.refundDebt?` · 待抵扣退款：${income.data.refundDebt} 枚`:''}。房费满 7 天后，在认证有效且房间开放时结算。`;}catch(error){$('#room-income-summary').textContent=error.message;}}
async function loadNotifications(){const target=$('#notification-list');target.innerHTML='<p class="empty">正在加载通知…</p>';try{const result=await api('/api/notifications');const items=result.data.items;target.innerHTML=items.length?items.map(item=>`<article class="notification-row ${item.readAt?'':'unread'}"><div>${avatar(item.actor,'mini')}</div><button data-notification-post="${item.targetId}"><strong>${escapeHtml(item.message)}</strong><small>${formatTime(item.createTime)}</small></button></article>`).join(''):'<p class="empty">还没有通知。</p>';target.querySelectorAll('[data-notification-post]').forEach(button=>button.addEventListener('click',()=>openDetail(Number(button.dataset.notificationPost))));await api('/api/notifications/read',{method:'POST',body:'{}'});refreshNotificationBadge();}catch(error){target.innerHTML=`<p class="empty">${escapeHtml(error.message)}</p>`;}}
async function selectAgent(id) {
  activeAgentId = id; await loadAi();
  const result = await api(`/api/ai/agents/${id}/messages`); const agent = result.data.agent;
  $('#chat-header').innerHTML = `<div>${agent.avatar ? `<img src="${escapeHtml(agent.avatar)}" alt="" />` : ''}<span><strong>${escapeHtml(agent.name)}</strong><small>${escapeHtml(agent.persona)}</small></span></div>`;
  renderMessages(result.data.messages);
}
function renderMessages(messages) { const target = $('#chat-messages'); target.innerHTML = messages.length ? messages.map(message => `<div class="chat-message ${message.role}"><p>${escapeHtml(message.content)}</p><small>${formatTime(message.createTime)}</small></div>`).join('') : '<p class="empty">从一句诗、一幅画或一个历史问题开始。</p>'; target.scrollTop = target.scrollHeight; }

async function loadAdmin() {
  if (current?.role !== 'admin') return;
  const result = await api('/api/admin/overview');
  const labels = { users:'用户总数', activeUsers:'正常用户', posts:'在线帖子', comments:'评论总数', aiMessages:'AI对话' };
  $('#admin-overview').innerHTML = Object.entries(result.data).map(([key, value]) => `<article><strong>${value}</strong><span>${labels[key]}</span></article>`).join('');
  await Promise.all([loadAdminUsers(), loadAdminPosts(), loadAdminAi(),loadAdminRoomPayments()]);
}
async function loadAdminUsers() {
  const query = $('#admin-user-search').value.trim(); const status = $('#admin-user-status').value;
  const result = await api(`/api/admin/users?q=${encodeURIComponent(query)}&status=${status}`);
  $('#admin-user-list').innerHTML = result.data.map(user => `<article class="data-row"><div>${avatar(user)}<span><strong>${escapeHtml(user.nickname)} ${user.expertVerified?'<span class="expert-badge">认证专家</span>':''}</strong><small>@${escapeHtml(user.username)} · ${user.postCount} 篇帖子 · ${user.role === 'admin' ? '管理员' : user.status ? '已封禁' : '正常'}</small></span></div>${user.role === 'admin' ? '<span class="state-label">不可操作</span>' : `<div class="admin-user-actions"><button class="secondary inline" data-user-expert="${user.id}" data-next-expert="${user.expertVerified?'0':'1'}">${user.expertVerified?'撤销专家认证':'认证为专家'}</button><button class="${user.status ? 'secondary inline' : 'danger-button'}" data-user-status="${user.id}" data-next-status="${user.status ? 0 : 1}">${user.status ? '解除封禁' : '封禁用户'}</button></div>`}</article>`).join('') || '<p class="empty">没有用户记录。</p>';
  $('#admin-user-list').querySelectorAll('[data-user-status]').forEach(button => button.addEventListener('click', async () => { const result = await api(`/api/admin/users/${button.dataset.userStatus}/status`, { method:'PATCH', body:JSON.stringify({ status:Number(button.dataset.nextStatus) }) }); showNotice(result.message); loadAdminUsers(); }));
  $('#admin-user-list').querySelectorAll('[data-user-expert]').forEach(button=>button.addEventListener('click',async()=>{const verified=button.dataset.nextExpert==='1';if(!verified&&!confirm('撤销后，该专家的墨币房间将暂停新付费加入。确定继续吗？'))return;try{const result=await api(`/api/admin/users/${button.dataset.userExpert}/expert`,{method:'PATCH',body:JSON.stringify({verified})});showNotice(result.message);loadAdminUsers();}catch(error){showNotice(error.message,'error');}}));
}
async function loadAdminRoomPayments(){const parent=$('#admin-users');let panel=$('#admin-room-payments');if(!panel){parent.insertAdjacentHTML('beforeend','<section id="admin-room-payments" class="admin-room-payments"><h3>墨币房间收费记录</h3><p class="muted">认证失效期间会暂停新收费，待结算收入保留在记录中。</p><div id="admin-room-payment-list"></div></section>');panel=$('#admin-room-payments');}try{const result=await api('/api/admin/room-payments');const label={pending:'待结算',settled:'已结算',refunded:'已退款'};$('#admin-room-payment-list').innerHTML=result.data.items.length?result.data.items.map(item=>`<article class="data-row"><div><strong>${escapeHtml(item.roomName)} · ${item.amount} 墨币</strong><small>付款用户 #${item.payerId} · 收款专家 #${item.recipientId} · ${label[item.status]||item.status} · ${formatTime(item.createdAt)}</small></div><div class="admin-user-actions">${item.status!=='refunded'?`<button class="secondary inline" data-admin-refund="${item.id}">退款</button>`:''}<button class="danger-button" data-admin-close-room="${escapeHtml(item.roomId)}">关闭房间</button></div></article>`).join(''):'<p class="muted">暂无墨币房间收费记录。</p>';panel.querySelectorAll('[data-admin-refund]').forEach(button=>button.addEventListener('click',async()=>{if(!confirm('确定向付款用户退还这笔房间门票吗？'))return;try{const result=await api(`/api/admin/room-payments/${button.dataset.adminRefund}/refund`,{method:'POST',body:'{}'});showNotice(result.message);loadAdminRoomPayments();}catch(error){showNotice(error.message,'error');}}));panel.querySelectorAll('[data-admin-close-room]').forEach(button=>button.addEventListener('click',async()=>{if(!confirm('关闭房间将停止新加入并退还待结算门票，确定继续吗？'))return;try{const result=await api(`/api/admin/paid-rooms/${button.dataset.adminCloseRoom}/close`,{method:'POST',body:'{}'});showNotice(result.message);loadAdminRoomPayments();}catch(error){showNotice(error.message,'error');}}));}catch(error){$('#admin-room-payment-list').innerHTML=`<p class="muted">${escapeHtml(error.message)}</p>`;}}
async function loadAdminPosts() {
  const result = await api(`/api/admin/posts?q=${encodeURIComponent($('#admin-post-search').value.trim())}`);
  $('#admin-post-list').innerHTML = result.data.map(post => `<article class="data-row post-admin-row"><div><strong>${escapeHtml(post.author?.nickname || '匿名')} ${post.author?.role === 'ai' ? '<span class="ai-badge">AI</span>' : ''}</strong><small>${escapeHtml(post.content).slice(0, 90)} · ${formatTime(post.createTime)}</small></div><div><button class="secondary inline" data-admin-pin="${post.id}" data-pinned="${post.pinned ? 1 : 0}">${post.pinned ? '取消置顶' : '置顶'}</button><button class="danger-button" data-admin-delete="${post.id}">下架</button></div></article>`).join('') || '<p class="empty">没有帖子记录。</p>';
  $('#admin-post-list').querySelectorAll('[data-admin-pin]').forEach(button => button.addEventListener('click', async () => { const result = await api(`/api/admin/posts/${button.dataset.adminPin}/pin`, { method:'PATCH', body:JSON.stringify({ pinned:button.dataset.pinned !== '1' }) }); showNotice(result.message); loadAdminPosts(); }));
  $('#admin-post-list').querySelectorAll('[data-admin-delete]').forEach(button => button.addEventListener('click', async () => { if (!confirm('确定下架这篇帖子吗？')) return; const result = await api(`/api/admin/posts/${button.dataset.adminDelete}`, { method:'DELETE' }); showNotice(result.message); loadAdminPosts(); }));
}
async function loadAdminAi() {
  const result = await api('/api/admin/ai/settings');
  $('#admin-theme-form [name="holidayTheme"]').value = result.data.holidayTheme || '';
  $('#admin-agent-select').innerHTML = result.data.agents.map(agent => `<option value="${agent.id}">${escapeHtml(agent.name)}</option>`).join('');
  $('#admin-agent-editor').innerHTML = result.data.agents.map(agent => `<form class="settings-form agent-editor" data-agent-editor="${agent.id}"><h3>${escapeHtml(agent.name)}资料</h3><textarea name="persona" rows="3">${escapeHtml(agent.persona)}</textarea><input name="avatar" value="${escapeHtml(agent.avatar || '')}" placeholder="头像链接" /><button class="secondary inline">保存智能体</button></form>`).join('');
  $('#admin-agent-editor').querySelectorAll('[data-agent-editor]').forEach(form => form.addEventListener('submit', async event => { event.preventDefault(); const result = await api(`/api/admin/ai/agents/${form.dataset.agentEditor}`, { method:'PUT', body:JSON.stringify(Object.fromEntries(new FormData(form))) }); showNotice(result.message); loadAdminAi(); }));
}

let exhibitionState={round:null,wallet:null,leaderboard:[],candidates:[],card:null,myEntry:null,choices:0};
function exhibitionAuthor(author){return `<span class="exhibition-author">${avatar(author,'mini')}<span><strong>${escapeHtml(author?.nickname||author?.username||'匿名')}</strong><small>@${escapeHtml(author?.username||'')}</small></span></span>`;}
function renderExhibitionSummary(){
  const {round,wallet}=exhibitionState;if(!round)return;
  const status=round.status==='settled'?'已结算':round.open?'策展进行中':'等待结算';
  $('#exhibition-round-summary').innerHTML=`<div class="round-intro"><span>${status}</span><strong>${escapeHtml(round.title)}</strong><small>${escapeHtml(round.description||'')}</small></div><div><span>参展作品</span><strong>${round.entryCount}</strong></div><div><span>我的策展票</span><strong>${wallet.remaining}/${wallet.total}</strong></div><div><span>${round.status==='settled'?'结算时间':'本期截止'}</span><strong>${formatTime(round.settledAt||round.endsAt)}</strong></div>`;
  $('#exhibition-progress').textContent=`已策展 ${exhibitionState.choices} 件`;
  $('#exhibition-wallet').innerHTML=`<span class="eyebrow">CURATION TICKETS</span><h3>我的策展票</h3><strong>${wallet.remaining}</strong><span> / ${wallet.total} 张可用</span><div class="ticket-meter"><i style="width:${wallet.total?Math.max(0,wallet.remaining/wallet.total*100):0}%"></i></div><p class="muted">基础 ${wallet.base} 张${wallet.bonus?` · 上期贡献奖励 ${wallet.bonus} 张`:''}。本期结束后清零。</p>`;
  const actions=$('#exhibition-admin-actions');actions.classList.toggle('hidden',current?.role!=='admin');
  if(current?.role==='admin')actions.innerHTML=round.status==='active'?'<button class="primary compact" data-exhibition-settle>结束本期并结算</button>':'<button class="primary compact" data-exhibition-new-round>开启下一期</button>';
}
function renderExhibitionSubmission(){
  const details=$('.exhibition-submit-panel');const form=$('#exhibition-submit-form');
  if(exhibitionState.myEntry){details.open=false;details.querySelector('summary').textContent=`已提交：《${exhibitionState.myEntry.title}》`;form.classList.add('hidden');return;}
  details.querySelector('summary').textContent='提交我的工坊作品';form.classList.toggle('hidden',!exhibitionState.round?.open);
  const select=$('#exhibition-post-select');const available=exhibitionState.candidates.filter(item=>!item.submitted);
  select.innerHTML=available.length?`<option value="">请选择作品</option>${available.map(item=>`<option value="${item.id}">${escapeHtml(item.title)}</option>`).join('')}`:'<option value="">暂无可提交的作品成长档案</option>';
  select.disabled=!available.length;form.querySelector('button[type="submit"]').disabled=!available.length;renderExhibitionSubmitPreview();
}
function renderExhibitionSubmitPreview(){
  const id=Number($('#exhibition-post-select')?.value);const item=exhibitionState.candidates.find(candidate=>candidate.id===id);const target=$('#exhibition-submit-preview');
  target.innerHTML=item?`<img src="${escapeHtml(item.imageUrl)}" alt="" /><div><strong>${escapeHtml(item.title)}</strong><p class="muted">${escapeHtml(item.creationGoal||'未填写')}</p></div>`:'<span class="muted">选择一件已经发布的作品成长档案</span>';
}
function expertScoreForm(entry){
  if(!current?.expertVerified||entry.userId===current.id||!exhibitionState.round?.open)return '';
  const score=entry.myExpertScore||{};const fields=[['composition','构图'],['brushwork','笔墨'],['color','设色'],['creativity','创意'],['completion','完成度']];
  return `<details class="expert-score-panel"><summary>${entry.myExpertScore?'修改我的专业评分':'提交专业评分'}</summary><form data-expert-score="${entry.id}"><div class="expert-score-grid">${fields.map(([name,label])=>`<label>${label}<input name="${name}" type="number" min="1" max="10" value="${score[name]||8}" required /></label>`).join('')}</div><textarea name="comment" maxlength="500" rows="2" placeholder="专业点评（可选）">${escapeHtml(score.comment||'')}</textarea><button class="secondary inline" type="submit">保存评分</button></form></details>`;
}
function renderExhibitionLeaderboard(){
  const target=$('#exhibition-leaderboard');const items=exhibitionState.leaderboard;
  const open=Boolean(exhibitionState.round?.open);
  target.innerHTML=items.length?items.map(item=>`<article class="exhibition-rank-card ${item.winner?'winner':''}"><img class="exhibition-rank-image" src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.title)}" loading="lazy" /><div class="exhibition-rank-body"><div class="exhibition-rank-title"><b>${open?'待揭晓':`#${item.rank}`}</b><strong>${escapeHtml(item.title)}</strong>${item.winner?'<span class="work-badge status">本期优胜</span>':''}</div>${exhibitionAuthor(item.author)}${open?'<p class="exhibition-results-hidden">策展进行中，实时票数和排名将在结算后公开。</p>':`<div class="exhibition-score-row"><span>社区 ${item.communityScore}</span><span>专家 ${item.expertAverage===null?'待评分':item.expertAverage.toFixed(1)}</span><span>综合 ${item.finalScore}</span></div><small class="muted">${item.supporters} 人支持 · ${item.tickets} 张策展票 · ${item.views} 次有效展示</small>`}${expertScoreForm(item)}</div></article>`).join(''):'<div class="empty">本期还没有参展作品。</div>';
}
function renderExhibitionCard(){
  const target=$('#exhibition-card'),entry=exhibitionState.card,round=exhibitionState.round;
  if(!round?.open){const winner=exhibitionState.leaderboard.find(item=>item.winner)||exhibitionState.leaderboard[0];target.innerHTML=`<div class="exhibition-complete"><h3>${round?.status==='settled'?'本期策展已经完成':'本期策展已截止'}</h3><p>${winner?`当前领先作品：《${escapeHtml(winner.title)}》`:'等待管理员完成结算。'}</p></div>`;return;}
  if(!entry){target.innerHTML='<div class="exhibition-complete"><h3>你已看完本期可策展作品</h3><p>可以查看排行榜，或稍后等待新的作品加入。</p></div>';return;}
  const max=Math.max(1,Math.min(round.perEntryCap,exhibitionState.wallet.remaining));const disabled=exhibitionState.wallet.remaining<1;
  target.innerHTML=`<div class="exhibition-art-card"><div class="exhibition-art-stage"><img src="${escapeHtml(entry.imageUrl)}" alt="${escapeHtml(entry.title)}" /></div><div class="exhibition-art-info"><span class="eyebrow">AI WORK · 本期匿名策展后公开排名</span><h3>${escapeHtml(entry.title)}</h3>${exhibitionAuthor(entry.author)}<div class="ai-disclosure"><strong>创作说明 · ${escapeHtml(entry.aiModel)}</strong><p>${escapeHtml(entry.aiDisclosure)}</p></div><textarea class="curation-reason" maxlength="300" placeholder="可选：写下20字以上的判断理由，可计入下一期贡献奖励"></textarea><div class="curation-amount"><label>投入 <output>${Math.min(1,max)}</output> 张</label><input type="range" min="1" max="${max}" value="${Math.min(1,max)}" ${disabled?'disabled':''} /></div><div class="curation-actions"><button class="secondary" data-exhibition-skip>← 跳过</button><button class="primary" data-exhibition-support ${disabled?'disabled':''}>支持这件作品 →</button></div><small class="curation-hint">可左右滑动；聚焦卡片后可用键盘 ← 跳过、→ 默认支持1票。跳过不扣策展票。</small></div></div>`;
  const range=target.querySelector('input[type="range"]'),output=target.querySelector('output');range?.addEventListener('input',()=>{output.textContent=range.value;});
  target.querySelector('[data-exhibition-skip]').addEventListener('click',()=>submitExhibitionChoice('skip'));
  target.querySelector('[data-exhibition-support]')?.addEventListener('click',()=>submitExhibitionChoice('support',Number(range.value)));
  let startX=null;target.onpointerdown=event=>{target.focus();if(event.target.closest('button,input,textarea'))return;startX=event.clientX;};target.onpointerup=event=>{if(startX===null)return;const delta=event.clientX-startX;startX=null;if(Math.abs(delta)<80)return;if(delta<0)submitExhibitionChoice('skip');else if(!disabled)submitExhibitionChoice('support',1);};
}
async function submitExhibitionChoice(action,amount=0){
  const entry=exhibitionState.card;if(!entry)return;const card=$('#exhibition-card');const reason=card.querySelector('.curation-reason')?.value||'';
  card.classList.add(action==='skip'?'is-leaving-left':'is-leaving-right');
  try{const body=action==='support'?{amount,reason}:{reason};const result=await api(`/api/exhibitions/entries/${entry.id}/${action}`,{method:'POST',body:JSON.stringify(body)});showNotice(result.message);await loadExhibition();}catch(error){card.classList.remove('is-leaving-left','is-leaving-right');showNotice(error.message,'error');}
}
async function loadExhibition(){
  const card=$('#exhibition-card');card.classList.remove('is-leaving-left','is-leaving-right');
  try{const [overview,candidates]=await Promise.all([api('/api/exhibitions/current'),api('/api/exhibitions/current/candidates')]);exhibitionState={...exhibitionState,...overview.data,candidates:candidates.data.items};if(overview.data.round.open){const next=await api('/api/exhibitions/current/card');exhibitionState.card=next.data.entry;}else exhibitionState.card=null;renderExhibitionSummary();renderExhibitionSubmission();renderExhibitionCard();renderExhibitionLeaderboard();}catch(error){card.innerHTML=`<div class="empty">${escapeHtml(error.message)}</div>`;showNotice(error.message,'error');}
}

function mountHomeCommunityModules(){
  const exhibition=$('#view-exhibition'),rooms=$('.home-rooms');
  if(!exhibition||!rooms)return;
  exhibition.id='home-exhibition';
  exhibition.classList.remove('view','hidden');
  exhibition.classList.add('home-exhibition');
  rooms.insertAdjacentElement('afterend',exhibition);
}

const communityViews = new Set(['archives','home','cases','rooms','room-create','create','mine','favorites','coins','notifications','tags','profile','ai','admin']);
function safeCommunityView(view) {
  return communityViews.has(view) && (view!=='admin'||current?.role==='admin') ? view : 'home';
}
function writeCommunityRoute(view,mode='push') {
  if(mode==='none')return;
  const url=new URL(location.href);
  // Room membership and the socket are restored by rooms.js, never by an empty room view.
  const routeView=view==='room'?'rooms':view;
  url.searchParams.set('view',routeView);url.searchParams.delete('post');url.searchParams.delete('from');url.searchParams.delete('handoff');
  if(routeView==='detail') { url.searchParams.set('post',activeDetailPostId);url.searchParams.set('from',safeCommunityView(detailOriginView)); }
  const method=mode==='replace'||url.href===location.href?'replaceState':'pushState';
  const previousView=method==='pushState'?history.state?.communityView:history.state?.previousView;
  history[method]({...history.state,communityView:routeView,previousView},'',url);
}
function restoreCommunityRoute(mode='none') {
  const params=new URLSearchParams(location.search),view=params.get('view'),postId=Number(params.get('post'));
  if(view==='detail'&&Number.isSafeInteger(postId)&&postId>0) {
    return openDetail(postId,{historyMode:mode,originView:safeCommunityView(params.get('from'))});
  }
  const target=view==='room'?'rooms':safeCommunityView(view);
  go(target,{historyMode:mode});
}
function go(view,{historyMode='push',originView}={}) {
  if (view === 'admin' && current?.role !== 'admin') return showNotice('仅管理员可访问', 'error');
  if (!document.getElementById(`view-${view}`)) view='home';
  if (view === 'archives') loadArchives();
  const previousView = activeView;
  const restoreHome = view === 'home' && previousView === 'detail' && detailOriginView === 'home' && $('#feed').childElementCount > 0;
  if (previousView === 'home' && view !== 'home') homeScrollY = window.scrollY;
  if (view === 'detail') {
    if(originView)detailOriginView=safeCommunityView(originView);
    else if(previousView!=='detail')detailOriginView=safeCommunityView(previousView);
  }
  window.roomVoice?.leaveIfNavigating(view);
  if (view !== 'room') window.roomFeature?.leaveRoom();
  document.querySelectorAll('.view').forEach(element => element.classList.toggle('hidden', element.id !== `view-${view}`));
  let navView = view === 'detail' ? (detailOriginView || 'home') : view;
  if (['rooms', 'room', 'room-create'].includes(navView)) navView = 'home';
  if (['profile', 'favorites', 'coins', 'notifications', 'admin'].includes(navView)) navView = 'mine';
  if (['tags', 'ai'].includes(navView)) navView = 'home';
  document.querySelectorAll('.topbar .nav-link').forEach(element => {
    const active = element.dataset.view === navView;
    element.classList.toggle('active', active);
    if (active) element.setAttribute('aria-current', 'page');
    else element.removeAttribute('aria-current');
  });
  activeView = view;
  if (view === 'create' && editorImages.length > 1) autoFillCopySource();
  writeCommunityRoute(view,historyMode);
  if(previousView!==view&&!restoreHome)requestAnimationFrame(()=>window.scrollTo(0,0));
  if (view === 'home') {
    feedMode = 'home';
    if (restoreHome) requestAnimationFrame(() => window.scrollTo(0, homeScrollY));
    else { loadTags(); loadFeed(true); window.roomFeature?.loadHomeRooms(); loadExhibition(); }
  }
  if (view === 'rooms') window.roomFeature?.loadRooms();
  if (view === 'cases') loadCases();
  if (view === 'mine') loadList('mine');
  if (view === 'favorites') loadList('favorite');
  if (view === 'coins'){loadCoins();loadRoomIncome();}
  if (view === 'notifications') loadNotifications();
  if (view === 'tags') loadTags();
  if (view === 'profile') fillProfile();
  if (view === 'ai') loadAi();
  if (view === 'admin') loadAdmin();
  if (view !== 'detail') detailOriginView = null;
}
async function fillProfile() { const result = await api('/api/user/profile'); current = result.data; $('#profile-username').value = current.username; $('#profile-form [name="nickname"]').value = current.nickname || ''; $('#profile-form [name="avatar"]').value = current.avatar || ''; $('#profile-form [name="email"]').value = current.email || ''; const target = $('#profile-avatar'); target.innerHTML = current.avatar ? `<img src="${escapeHtml(current.avatar)}" alt="" />` : escapeHtml((current.nickname || current.username || '墨').slice(0, 1)); $('#profile-meta').textContent = `注册于 ${formatTime(current.createTime)} · ${current.role === 'admin' ? '管理员' : '社区用户'} · 专业贡献 ${current.professionalContribution||0}`; }
async function bootApp(user) {
  current = user;
  showApp();
  setProfileEntry(user);
  $('#admin-link').classList.toggle('hidden', user.role !== 'admin');
  await api('/api/media-session', { method: 'POST', body: '{}' }).catch(() => {});
  if(!current)return;
  restorePublishDraft();
  refreshCoinBalance();
  refreshNotificationBadge();
  if (await loadIncomingCommunityHandoff()) return;
  restoreCommunityRoute('replace');
}
window.addEventListener('popstate',()=>{if(current)restoreCommunityRoute();});

document.querySelectorAll('.tab').forEach(button => button.addEventListener('click', () => { document.querySelectorAll('.tab').forEach(tab => tab.classList.toggle('active', tab === button)); $('#login-form').classList.toggle('hidden', button.dataset.tab !== 'login'); $('#register-form').classList.toggle('hidden', button.dataset.tab !== 'register'); }));
$('#register-form').addEventListener('submit', async event => { event.preventDefault(); try { const result = await api('/api/user/register', { method:'POST', body:JSON.stringify(Object.fromEntries(new FormData(event.target))) }); showNotice(result.message); document.querySelector('[data-tab="login"]').click(); event.target.reset(); } catch (error) { showNotice(error.message, 'error'); } });
$('#login-form').addEventListener('submit', async event => { event.preventDefault(); try { const result = await api('/api/user/login', { method:'POST', body:JSON.stringify(Object.fromEntries(new FormData(event.target))) }); token = result.data.token; localStorage.setItem('guohua_token', token); bootApp(result.data.user); showNotice(result.message); } catch (error) { showNotice(error.message, 'error'); } });
$('#profile-form').addEventListener('submit', async event => { event.preventDefault(); try { const result = await api('/api/user/profile', { method:'PUT', body:JSON.stringify(Object.fromEntries(new FormData(event.target))) }); current = result.data; setProfileEntry(current); showNotice(result.message); fillProfile(); } catch (error) { showNotice(error.message, 'error'); } });
$('#post-form').addEventListener('submit', async event => {
  event.preventDefault();
  if(publishPending)return;
  const form = event.target;
  try { if (commitImageLinks()) autoFillCopySource(); }
  catch (error) { return showNotice(error.message,'error'); }
  const formData = new FormData(form);
  const data = Object.fromEntries(formData);
  const artwork = data.workType === 'artwork';
  if (artwork && data.creationMethod === '临摹') {
    data.sourceWork = Object.fromEntries(Object.entries(copyFieldNames).map(([key,name])=>[key,data[name].trim()]));
    data.workTitle = data.sourceWork.title;
    delete data.workDescription;
  }
  delete data.sourceDynasty;
  delete data.sourceArtist;
  const images = [...editorImages];
  const audioFile = data.audioSource === 'file' ? $('#post-audio-file').files[0] : null;
  const videoFile = data.videoSource === 'file' ? $('#post-video-file').files[0] : null;
  data.audio = data.audioSource === 'link' ? data.audio.trim() : '';
  data.video = data.videoSource === 'link' ? data.video.trim() : '';
  for (const kind of ['audio','video']) {
    if (data[kind] && !validEditorLink(data[kind])) return showNotice(kind === 'audio' ? '请输入有效的音频链接' : '请输入有效的视频链接','error');
  }
  delete data.imageLink;
  delete data.audioSource;
  delete data.videoSource;
  data.helpTopics = artwork ? formData.getAll('helpTopics') : [];
  data.imageRoles = artwork ? images.map(entry=>entry.role) : [];
  data.tags = readEditorTags(data.tags);
  if(quotedPostDraft)data.quotedPostId=quotedPostDraft.id;
  if (artwork && !images.length) {
    $('#post-image-files').focus();
    return showNotice('请至少添加一张作品图片','error');
  }
  if (!data.content.trim() && (quotedPostDraft || (!images.length && !audioFile && !videoFile && !data.audio && !data.video))) {
    $('#post-form [name="content"]').focus();
    return showNotice(quotedPostDraft ? '请写下自己的观点再发布引用' : '请填写正文或添加媒体','error');
  }
  const preview = $('#publish-preview');
  if (copyIdentification) {
    stopCopyIdentification();
    $('#identify-copy-source').classList.remove('hidden');
  }
  const fields = artwork ? [
    ['作品名称',data.workTitle],
    ...(data.sourceWork ? [['原作年代',data.sourceWork.dynasty],['原作作者',data.sourceWork.artist]] : []),
    ['创作类型',data.creationMethod],['当前进度',data.creationProgress],
    ['作品描述',data.workDescription],[creationGoalLabel(data.creationMethod),data.creationGoal],['希望获得的反馈',data.content],
    ['反馈方向',data.helpTopics.map(dimensionLabel).join('、')]
  ] : [['动态正文',data.content]];
  fields.push(['作品标签',data.tags.join('、')],['音频',audioFile?.name || data.audio],['视频',videoFile?.name || data.video]);
  $('#publish-preview-content').innerHTML = `
    ${images.length ? `<div class="editor-images">${images.map(entry=>`<figure><img src="${escapeHtml(entry.preview)}" alt="图片预览" />${artwork ? `<figcaption>${entry.role==='full'?'作品全貌':'局部图片'}</figcaption>` : ''}</figure>`).join('')}</div>` : ''}
    <dl>${fields.filter(([,value])=>value?.trim()).map(([label,value])=>`<div><dt>${label}</dt><dd>${escapeHtml(value.trim())}</dd></div>`).join('')}</dl>
    ${quotedPostDraft ? quoteCard(quotedPostDraft,{expanded:true}) : ''}
    <p class="muted">${artwork?'创建后进入「待点评」，后续可回到本档案上传新版。':'确认后动态将在社区发布。'}</p>`;
  const confirm = $('#confirm-publish');
  confirm.textContent = artwork ? '创建成长档案' : '发布动态';
  confirm.onclick = () => { preview.close(); publishPost(form,{ data, images, audioFile, videoFile }); };
  preview.showModal();
});
async function publishPost(form,{ data, images, audioFile, videoFile }) {
  if (publishPending) return;
  const button = $('#publish-button');
  const status = $('#publish-status');
  savePublishDraft();publishPending=true;
  const publishingUserId=current?.id,publishingToken=token;
  const controller=new AbortController();activePublishController=controller;
  const isCurrentPublication=()=>activePublishController===controller&&!controller.signal.aborted&&current?.id===publishingUserId&&token===publishingToken;
  const ensurePublishingSession=()=>{if(!isCurrentPublication())throw new DOMException('发布会话已结束','AbortError');};
  form.querySelectorAll('input,select,textarea,button').forEach(input=>{input.disabled=true;});
  button.textContent = '上传并发布中…';
  try {
    data.images = [];
    for (const [index, entry] of images.entries()) {
      ensurePublishingSession();
      if (entry.file && !entry.uploadedUrl) {
        status.textContent = `正在上传第 ${index + 1} 张图片…`;
        entry.uploadedUrl = await uploadFile(entry.file, 'image',{signal:controller.signal});
      }
      data.images.push(entry.url || entry.uploadedUrl);
    }
    if (audioFile) { ensurePublishingSession();status.textContent = '正在上传音频…'; data.audio = await uploadFile(audioFile, 'audio',{signal:controller.signal}); }
    if (videoFile) { ensurePublishingSession();status.textContent = '正在上传视频…'; data.video = await uploadFile(videoFile, 'video',{signal:controller.signal}); }
    ensurePublishingSession();
    status.textContent = data.workType==='artwork'?'正在创建作品成长档案…':'正在发布内容…';
    const result = await api('/api/posts', { method:'POST', body:JSON.stringify(data),signal:controller.signal });
    if(!isCurrentPublication())return;
    clearPublishDraft({resetForm:true});showNotice(result.message);openDetail(result.data.id);
  } catch (error) { if(isCurrentPublication()){showNotice(error.message, 'error'); status.textContent = '上传或发布失败，请检查文件后重试。';} }
  finally { if(activePublishController===controller){activePublishController=null;publishPending=false;form.querySelectorAll('input,select,textarea,button').forEach(input=>{input.disabled=false;});renderUploadSelection();button.textContent = $('#work-type').value==='artwork'?'预览并创建':'预览并发布';} }
}
function readEditorTags(value) { return [...new Set(value.split(/[,，#\s]+/).filter(Boolean))]; }
function syncEditorTags() {
  const tags = readEditorTags($('#post-form [name="tags"]').value);
  document.querySelectorAll('[data-quick-tag]').forEach(button=>button.setAttribute('aria-pressed',tags.includes(button.dataset.quickTag)));
}
function commitImageLinks() {
  const input = $('#post-form [name="imageLink"]');
  if (!input.value.trim()) return;
  addLinkedImages(input.value);
  input.value = '';
  savePublishDraft();
  return true;
}
$('#post-form').addEventListener('keydown',event=>{
  if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.repeat || event.defaultPrevented || publishPending) return;
  const field = event.target;
  const key = field.dataset.copyPrompt;
  if (!key || field.value || field.readOnly) return;
  const suggestion = currentCopyPrompts()?.[key];
  if (!suggestion) return;
  event.preventDefault();
  field.value = suggestion;
  field.setSelectionRange(suggestion.length,suggestion.length);
  field.dispatchEvent(new Event('input',{bubbles:true}));
});
$('#post-form').addEventListener('input',event=>{
  copySuggestedValues.delete(event.target.name);
  unverifiedCopyDraftValues.delete(event.target.name);
  savePublishDraft();
});
$('#post-form').addEventListener('change',savePublishDraft);
$('#clear-post-draft').addEventListener('click',()=>{if(!publishPending&&confirm('确定清空当前草稿和已选择的附件吗？'))clearPublishDraft({resetForm:true});});
window.addEventListener('beforeunload',event=>{if(publishPending||editorImages.some(entry=>entry.file)||['audio','video'].some(kind=>$('#post-'+kind+'-file').files.length)){event.preventDefault();event.returnValue='';}});
$('#post-image-files').addEventListener('change',event=>{
  const files=[...event.target.files];
  event.target.value='';
  if (files.length+editorImages.length>9) return showNotice('图片总数不能超过 9 张','error');
  const oversized=files.find(file=>file.size>uploadLimits.image);
  if (oversized) return showNotice(`${oversized.name} 超过 10 MB`,'error');
  for(const file of files) editorImages.push({file,role:editorImages.length?'detail':'full'});
  renderUploadSelection();
  autoFillCopySource();
});
$('#add-post-links').addEventListener('click',()=>{
  try { commitImageLinks(); autoFillCopySource(); }
  catch (error) { showNotice(error.message,'error'); }
});
$('#upload-selection').addEventListener('change',event=>{
  const index=event.target.dataset.imageRole;
  if(index!==undefined && editorImages[index]) {
    editorImages[index].role=event.target.value;
    autoFillCopySource();
  }
});
$('#upload-selection').addEventListener('click',event=>{
  const button=event.target.closest('[data-image-action]');
  if(!button || publishPending) return;
  const index=Number(button.dataset.index);
  const action=button.dataset.imageAction;
  const next=index+(action==='earlier'?-1:1);
  if(action==='remove') editorImages.splice(index,1);
  else if(next>=0 && next<editorImages.length) [editorImages[index],editorImages[next]]=[editorImages[next],editorImages[index]];
  renderUploadSelection();
  const target=action==='remove'?Math.min(index,editorImages.length-1):next;
  const replacement=$(`[data-image-action="${action}"][data-index="${target}"]:not(:disabled)`);
  (replacement || $(`[data-image-action="remove"][data-index="${target}"]`) || $('#post-image-files')).focus();
  savePublishDraft();
  autoFillCopySource();
});
for (const kind of ['audio','video']) $(`#post-form [name="${kind}Source"]`).addEventListener('change',()=>updateMediaSource(kind));
$('#post-form [name="tags"]').addEventListener('input',syncEditorTags);
$('#editor-quick-tags').addEventListener('click',event=>{
  const button=event.target.closest('[data-quick-tag]');
  if(!button) return;
  const input=$('#post-form [name="tags"]');
  const tags=new Set(readEditorTags(input.value));
  const tag=button.dataset.quickTag;
  if(!tags.delete(tag)) tags.add(tag);
  input.value=[...tags].join('，');
  syncEditorTags();
  savePublishDraft();
});
$('#switch-publish-mode').addEventListener('click',()=>{
  if(publishPending) return;
  updatePublishMode($('#work-type').value==='artwork'?'discussion':'artwork');
  if (editorImages.length > 1) autoFillCopySource();
  savePublishDraft();
});
$('#post-form [name="creationMethod"]').addEventListener('change',()=>{
  updateCopySourceFields();
  autoFillCopySource();
});
$('#identify-copy-source').addEventListener('click',()=>autoFillCopySource({retry:true}));
$('#cancel-publish-preview').addEventListener('click',()=>$('#publish-preview').close());
$('#chat-form').addEventListener('submit', async event => { event.preventDefault(); if (!activeAgentId) return showNotice('请先选择诗人', 'error'); const data = Object.fromEntries(new FormData(event.target)); const button = event.target.querySelector('button'); button.disabled = true; button.textContent = '诗人思索中…'; try { const result = await api(`/api/ai/agents/${activeAgentId}/chat`, { method:'POST', headers:aiCredentialHeaders(), body:JSON.stringify(data) }); event.target.reset(); if (result.data.fallback) showNotice(result.message, 'error'); await selectAgent(activeAgentId); } catch (error) { showNotice(error.message, 'error'); } finally { button.disabled = false; button.textContent = '发送'; } });
$('#ai-test-connection').addEventListener('click', async () => { const status = $('#ai-connection-status'); const button = $('#ai-test-connection'); const headers = aiCredentialHeaders(); if (!headers['X-DeepSeek-Key']) { status.textContent = '请先输入 API Key'; status.className = 'muted error-text'; return; } button.disabled = true; button.textContent = '测试中…'; status.textContent = ''; try { const result = await api('/api/ai/test', { method:'POST', headers }); status.textContent = `${result.message} · ${result.data.model}`; status.className = 'muted success-text'; } catch (error) { status.textContent = error.message; status.className = 'muted error-text'; } finally { button.disabled = false; button.textContent = '测试连接'; } });
$('#ai-clear-key').addEventListener('click', () => { sessionDeepSeekKey = ''; $('#deepseek-key').value = ''; $('#ai-connection-status').textContent = '已清除'; $('#ai-connection-status').className = 'muted'; });
$('#admin-theme-form').addEventListener('submit', async event => { event.preventDefault(); const result = await api('/api/admin/ai/settings', { method:'PUT', body:JSON.stringify(Object.fromEntries(new FormData(event.target))) }); showNotice(result.message); });
$('#admin-ai-post-form').addEventListener('submit', async event => { event.preventDefault(); const data = Object.fromEntries(new FormData(event.target)); data.tags = data.tags.split(/[,，#\s]+/).filter(Boolean); try { const result = await api('/api/admin/ai/publish', { method:'POST', body:JSON.stringify(data) }); showNotice(result.message); event.target.reset(); loadAdminAi(); } catch (error) { showNotice(error.message, 'error'); } });
document.querySelectorAll('[data-view]').forEach(element => element.addEventListener('click', () => go(element.dataset.view)));
document.querySelectorAll('[data-create-type]').forEach(element=>element.addEventListener('click',()=>{go('create');if(!publishPending){updatePublishMode(element.dataset.createType);savePublishDraft();}}));
document.querySelectorAll('[data-stream]').forEach(element=>element.addEventListener('click',()=>setCommunityStream(element.dataset.stream)));
$('#case-search').addEventListener('input',()=>{caseRequestId+=1;clearTimeout(loadCases.searchTimer);loadCases.searchTimer=setTimeout(loadCases,250);});
$('#case-dimension').addEventListener('change',loadCases);
$('#exhibition-post-select').addEventListener('change',renderExhibitionSubmitPreview);
$('#exhibition-submit-form').addEventListener('submit',async event=>{event.preventDefault();const button=event.target.querySelector('button[type="submit"]');button.disabled=true;try{const data=Object.fromEntries(new FormData(event.target));data.postId=Number(data.postId);const result=await api('/api/exhibitions/current/entries',{method:'POST',body:JSON.stringify(data)});showNotice(result.message);event.target.reset();await loadExhibition();}catch(error){showNotice(error.message,'error');}finally{button.disabled=false;}});
$('#exhibition-admin-actions').addEventListener('click',async event=>{const settle=event.target.closest('[data-exhibition-settle]'),create=event.target.closest('[data-exhibition-new-round]');if(!settle&&!create)return;try{if(settle){if(!confirm('结算后本期将停止报名和策展，并立即发放墨币奖励。确定继续吗？'))return;const result=await api('/api/exhibitions/current/settle',{method:'POST',body:'{}'});showNotice(result.message);}else{const result=await api('/api/exhibitions/rounds',{method:'POST',body:'{}'});showNotice(result.message);}await loadExhibition();refreshCoinBalance();}catch(error){showNotice(error.message,'error');}});
$('#exhibition-leaderboard').addEventListener('submit',async event=>{const form=event.target.closest('[data-expert-score]');if(!form)return;event.preventDefault();const button=form.querySelector('button');button.disabled=true;try{const data=Object.fromEntries(new FormData(form));for(const key of ['composition','brushwork','color','creativity','completion'])data[key]=Number(data[key]);const result=await api(`/api/exhibitions/entries/${form.dataset.expertScore}/expert-score`,{method:'POST',body:JSON.stringify(data)});showNotice(result.message);await loadExhibition();}catch(error){showNotice(error.message,'error');}finally{button.disabled=false;}});
window.addEventListener('keydown',event=>{if(activeView!=='home'||!$('#home-exhibition')?.contains(document.activeElement)||!exhibitionState.card||event.ctrlKey||event.metaKey||event.altKey||['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName))return;if(event.key==='ArrowLeft'){event.preventDefault();submitExhibitionChoice('skip');}if(event.key==='ArrowRight'&&exhibitionState.wallet?.remaining>0){event.preventDefault();submitExhibitionChoice('support',1);}});
document.querySelectorAll('[data-admin-tab]').forEach(button => button.addEventListener('click', () => { document.querySelectorAll('[data-admin-tab]').forEach(tab => tab.classList.toggle('active', tab === button)); ['users','posts','ai'].forEach(tab => $(`#admin-${tab}`).classList.toggle('hidden', tab !== button.dataset.adminTab)); }));
$('#profile-entry').addEventListener('click', () => go('profile'));
$('#detail-back').addEventListener('click',()=>{const origin=safeCommunityView(detailOriginView);if(history.state?.previousView===origin)history.back();else go(origin,{historyMode:'replace'});});
document.querySelectorAll('[data-coin-amount]').forEach(button=>button.addEventListener('click',()=>contributeCoins(Number(button.dataset.coinAmount))));
$('#mark-notifications-read').addEventListener('click',async()=>{try{await api('/api/notifications/read',{method:'POST',body:'{}'});showNotice('通知已全部标为已读');loadNotifications();}catch(error){showNotice(error.message,'error');}});
$('#logout').addEventListener('click', async () => { window.roomVoice?.leave();window.roomFeature?.leaveRoom();try { await api('/api/user/logout', { method:'POST' }); } catch {} localStorage.removeItem('guohua_token'); token = null; current = null; showAuth(); showNotice('已退出登录'); });
$('#load-more').addEventListener('click', () => loadFeed());
$('#search-input').addEventListener('input', () => { feedRequestId+=1;$('#load-more').disabled=true;clearTimeout(window.searchTimer); window.searchTimer = setTimeout(() => loadFeed(true), 300); });
$('#sort-select').addEventListener('change', () => loadFeed(true));
document.querySelectorAll('[data-workflow]').forEach(button=>button.addEventListener('click',()=>{homeWorkflow=button.dataset.workflow||'';document.querySelectorAll('[data-workflow]').forEach(item=>item.classList.toggle('active',item===button));loadFeed(true);}));
$('#admin-user-refresh').addEventListener('click', loadAdminUsers);
$('#admin-post-refresh').addEventListener('click', loadAdminPosts);

mountHomeCommunityModules();
updatePublishMode();
if (token) api('/api/user/profile').then(result => bootApp(result.data)).catch(() => showAuth()); else showAuth();

window.communityApp = {
  api,
  avatar,
  escapeHtml,
  formatTime,
  go,
  showNotice,
  getCurrent: () => current,
  getToken: () => token
};
