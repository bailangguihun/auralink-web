const STORAGE_KEY = "chinese-painting-assistant-chats-v2";
const MODEL_KEY = "chinese-painting-assistant-model";
const SPEAK_KEY = "chinese-painting-assistant-speak";
const RAGFLOW_KEY = "chinese-painting-assistant-open-sources";
const AUTH_KEY = "guohua_token";
const state = {
  chats: [], storageKey: null, authToken: null, activeId: null, busy: false, models: [], modelsLoaded: false, modelsLoading: false,
  drafts: new Map(), request: null, recordSaves: new Map(), creationVersion: 0,
  summaryLoading: new Set(), summaryQueued: new Set(), summaryRequests: new Map(), summaryErrors: new Map(),
  creationDataset: null,
  modelId: localStorage.getItem(MODEL_KEY) || "qwen-3.8",
  pendingImage: null, listening: false, recognition: null, voiceQuery: false,
  autoSpeak: localStorage.getItem(SPEAK_KEY) !== "false",
  useOpenSources: localStorage.getItem(RAGFLOW_KEY) === "true", ragflowAvailable: false
};

const el = {
  card: document.querySelector(".chat-card"), messages: document.querySelector("#messages"),
  form: document.querySelector("#chatForm"), input: document.querySelector("#messageInput"),
  send: document.querySelector("#sendButton"), history: document.querySelector("#historyList"),
  stop: document.querySelector("#stopButton"), sidebar: document.querySelector("#conversationSidebar"),
  historyToggle: document.querySelector("#historyToggle"), sidebarClose: document.querySelector("#sidebarClose"),
  sidebarBackdrop: document.querySelector("#sidebarBackdrop"),
  modelStatus: document.querySelector("#modelStatus"), modelStatusText: document.querySelector("#modelStatusText"),
  retryModels: document.querySelector("#retryModels"),
  newChat: document.querySelector("#newChat"), clear: document.querySelector("#clearHistory"),
  summaryToggle: document.querySelector("#summaryToggle"), summaryPanel: document.querySelector("#summaryPanel"),
  summaryClose: document.querySelector("#summaryClose"), summaryTurnCount: document.querySelector("#summaryTurnCount"),
  summaryStatus: document.querySelector("#summaryStatus"), summaryContent: document.querySelector("#summaryContent"),
  summaryRefresh: document.querySelector("#summaryRefresh"), summaryCopy: document.querySelector("#summaryCopy"),
  sourcesToggle: document.querySelector("#sourcesToggle"), sourcesPanel: document.querySelector("#sourcesPanel"),
  sourcesClose: document.querySelector("#sourcesClose"), sourcesCount: document.querySelector("#sourcesCount"),
  inputHistoryToggle: document.querySelector("#inputHistoryToggle"), inputHistoryPanel: document.querySelector("#inputHistoryPanel"),
  inputHistoryClose: document.querySelector("#inputHistoryClose"),
  sourcesHint: document.querySelector("#sourcesHint"), sourcesList: document.querySelector("#sourcesList"),
  inputAssetsCount: document.querySelector("#inputAssetsCount"), inputAssetsHint: document.querySelector("#inputAssetsHint"),
  inputAssetsList: document.querySelector("#inputAssetsList"),
  sourcesBackdrop: document.querySelector("#sourcesBackdrop"), modelSelect: document.querySelector("#modelSelect"),
  processRecords: document.querySelector("#processRecords"), processCount: document.querySelector("#processCount"),
  processPanel: document.querySelector("#processPanel"), processClose: document.querySelector("#processClose"),
  processBackdrop: document.querySelector("#processBackdrop"), processSessionCount: document.querySelector("#processSessionCount"),
  processTurnCount: document.querySelector("#processTurnCount"), processStageCount: document.querySelector("#processStageCount"),
  processSessionFilter: document.querySelector("#processSessionFilter"), processTimeline: document.querySelector("#processTimeline"),
  exportProcessJson: document.querySelector("#exportProcessJson"), exportProcessCsv: document.querySelector("#exportProcessCsv"),
  modelPicker: document.querySelector("#modelPicker"),
  modelPickerButton: document.querySelector("#modelPickerButton"), modelPickerLabel: document.querySelector("#modelPickerLabel"),
  modelMenu: document.querySelector("#modelMenu"),
  modelCapability: document.querySelector("#modelCapability"), imageInput: document.querySelector("#imageInput"),
  imageButton: document.querySelector("#imageButton"), imagePreview: document.querySelector("#imagePreview"),
  imagePreviewImg: document.querySelector("#imagePreviewImg"), imagePreviewName: document.querySelector("#imagePreviewName"),
  removeImage: document.querySelector("#removeImage"), voiceButton: document.querySelector("#voiceButton"),
  voiceStatus: document.querySelector("#voiceStatus"), speakToggle: document.querySelector("#speakToggle"),
  ragflowToggle: document.querySelector("#ragflowToggle"),
  profile: document.querySelector("#assistantProfile"), logout: document.querySelector("#assistantLogout")
};

init();

async function init() {
  if (!(await ensureAuthenticated())) return;
  // The legacy unscoped cache has no reliable owner. Keep it untouched, but never
  // show or upload it under whichever account happens to log in next.
  state.chats = loadChats(state.storageKey);
  state.activeId = state.chats[0]?.id || createChat(false).id;
  configureSpeech();
  bindEvents();
  updateSpeakButton();
  updateRagflowButton();
  render();
  await Promise.all([loadModels(), loadCreationDataset()]);
  await loadIncomingHandoff();
  updateSessionSummary(activeChat());
}

async function ensureAuthenticated() {
  const headers = new Headers();
  const token = localStorage.getItem(AUTH_KEY);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  try {
    const response = await fetch("/api/user/profile", { headers, credentials: "same-origin" });
    if (!response.ok) {
      if (response.status === 401) localStorage.removeItem(AUTH_KEY);
      window.location.replace("/");
      return false;
    }
    const result = await response.json();
    const user = result.data || {};
    if (user.id === undefined || user.id === null || user.id === "") throw new Error("Missing authenticated user identity");
    state.storageKey = `${STORAGE_KEY}:user:${encodeURIComponent(String(user.id))}`;
    state.authToken = token;
    const name = user.nickname || user.username || "墨";
    if (user.avatar) {
      const avatar = document.createElement("img"); avatar.src = user.avatar; avatar.alt = "";
      el.profile.replaceChildren(avatar);
    } else el.profile.textContent = name.slice(0, 1);
    el.profile.setAttribute("aria-label", `${name}的个人中心`);
    // 兼容升级前已登录的会话：用现有令牌补发站点级安全 Cookie。
    if (token) await fetch("/api/media-session", { method: "POST", headers, credentials: "same-origin" });
    return true;
  } catch {
    // Keep the login token, but do not load any conversation before ownership is known.
    document.body.classList.add("auth-error");
    el.input.disabled = true; el.send.disabled = true; el.imageButton.disabled = true;
    el.modelStatus.hidden = false; el.card.classList.add("model-unavailable");
    el.modelStatusText.textContent = "暂时无法确认登录信息，请检查连接后重试。";
    el.retryModels.addEventListener("click", () => location.reload());
    return false;
  }
}

async function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = localStorage.getItem(AUTH_KEY);
  if (token !== state.authToken) {
    location.reload();
    throw new Error("登录账号已变化，正在重新加载会话。");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(url, { ...options, headers, credentials: "same-origin" });
  if (response.status === 401) {
    localStorage.removeItem(AUTH_KEY);
    window.location.replace("/");
  }
  return response;
}

async function loadIncomingHandoff() {
  const id = new URLSearchParams(location.search).get("handoff");
  if (!id) return;
  try {
    const response = await apiFetch(`/api/integration/handoffs/${encodeURIComponent(id)}`);
    const result = await response.json();
    if (!response.ok || result.data?.target !== "assistant") throw new Error(result.message || "无法读取社区作品");
    const payload = result.data.payload || {};
    el.input.value = payload.prompt || `请分析这幅作品。\n\n社区原文：${payload.content || ""}`;
    if (payload.imageUrl) {
      const imageResponse = await fetch(payload.imageUrl);
      if (imageResponse.ok) {
        const blob = await imageResponse.blob();
        const file = new File([blob], payload.imageName || "社区作品.jpg", { type: blob.type || "image/jpeg" });
        state.pendingImage = { ...(await compressImage(file, file.name)), sourceUrl: payload.imageUrl };
        renderImagePreview();
      }
    }
    resizeInput(); el.input.focus();
    history.replaceState({}, "", "/assistant/");
    showVoiceStatus("已从社区带入作品，可以补充问题后发送。", 3200);
  } catch (error) {
    showVoiceStatus(error.message || "社区作品带入失败。", 3600);
  }
}

function bindEvents() {
  window.addEventListener("storage", (event) => {
    if ((event.key === AUTH_KEY || event.key === null) && localStorage.getItem(AUTH_KEY) !== state.authToken) {
      state.request?.controller.abort(); location.reload();
    }
  });
  el.logout.addEventListener("click", async () => {
    try { await apiFetch("/api/user/logout", { method: "POST" }); } catch {}
    localStorage.removeItem(AUTH_KEY);
    window.location.replace("/");
  });
  el.form.addEventListener("submit", onSubmit);
  el.stop.addEventListener("click", () => {
    if (!state.request) return;
    state.request.stopped = true; el.stop.disabled = true; state.request.controller.abort();
  });
  el.historyToggle.addEventListener("click", () => setSidebarOpen(true));
  el.sidebarClose.addEventListener("click", () => setSidebarOpen(false));
  el.sidebarBackdrop.addEventListener("click", () => setSidebarOpen(false));
  const mobileSidebar = matchMedia("(max-width: 860px)");
  mobileSidebar.addEventListener("change", () => setSidebarOpen(false, false));
  setSidebarOpen(false, false);
  el.retryModels.addEventListener("click", loadModels);
  el.newChat.addEventListener("click", () => {
    if (state.busy) return;
    if (state.listening) return showVoiceStatus("请先结束语音输入，再新建会话。", 3200);
    switchChat(createChat(true).id);
  });
  el.clear.addEventListener("click", clearHistory);
  el.summaryToggle.addEventListener("click", () => {
    const open = !el.summaryPanel.classList.contains("open");
    setSummaryOpen(open);
    const chat = activeChat();
    const turnCount = chat.messages.filter((message) => message.role === "user").length;
    if (open && (!chat.summary || chat.summary.turnCount < turnCount) && chat.messages.some((message) => message.role === "assistant" && !message.pending)) {
      updateSessionSummary(chat, !chat.summary);
    }
  });
  el.summaryClose.addEventListener("click", () => setSummaryOpen(false));
  el.summaryRefresh.addEventListener("click", () => updateSessionSummary(activeChat(), true));
  el.summaryCopy.addEventListener("click", async () => {
    const content = activeChat().summary?.content;
    if (!content) return;
    await copyText(content); el.summaryCopy.textContent = "已复制";
    window.setTimeout(() => { el.summaryCopy.textContent = "复制纪要"; }, 1200);
  });
  el.sourcesToggle.addEventListener("click", () => setSourcesOpen(!el.sourcesPanel.classList.contains("open")));
  el.sourcesClose.addEventListener("click", () => setSourcesOpen(false));
  el.inputHistoryToggle.addEventListener("click", () => setInputHistoryOpen(!el.inputHistoryPanel.classList.contains("open")));
  el.inputHistoryClose.addEventListener("click", () => setInputHistoryOpen(false));
  el.sourcesBackdrop.addEventListener("click", closeContextPanels);
  el.processRecords.addEventListener("click", () => { setSidebarOpen(false, false); setProcessOpen(true); el.processClose.focus(); });
  el.processClose.addEventListener("click", () => setProcessOpen(false));
  el.processBackdrop.addEventListener("click", () => setProcessOpen(false));
  el.processSessionFilter.addEventListener("change", renderProcessTimeline);
  el.exportProcessJson.addEventListener("click", exportCreationJson);
  el.exportProcessCsv.addEventListener("click", exportCreationCsv);
  el.input.addEventListener("input", resizeInput);
  el.form.addEventListener("paste", onPasteImage);
  el.input.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); el.form.requestSubmit(); }
  });
  el.modelPickerButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (el.modelPickerButton.dataset.disabled === "true") return;
    setModelMenuOpen(!el.modelPicker.open);
  });
  el.modelMenu.addEventListener("click", (event) => event.stopPropagation());
  el.modelPicker.addEventListener("toggle", () => {
    el.modelPickerButton.classList.toggle("open", el.modelPicker.open);
    el.modelPickerButton.setAttribute("aria-expanded", String(el.modelPicker.open));
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setModelMenuOpen(false);
    if (!el.sidebar.classList.contains("open")) return;
    if (event.key === "Escape") { event.preventDefault(); setSidebarOpen(false); }
    if (event.key === "Tab") {
      const buttons = [...el.sidebar.querySelectorAll("button:not(:disabled)")].filter((button) => button.offsetParent !== null);
      const first = buttons[0]; const last = buttons.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  });
  document.addEventListener("pointerdown", (event) => {
    if (el.modelPicker.open && event.target instanceof Element && !event.target.closest(".model-picker")) setModelMenuOpen(false);
  });
  el.imageButton.addEventListener("click", () => el.imageInput.click());
  el.imageInput.addEventListener("change", onImageSelected);
  el.removeImage.addEventListener("click", clearPendingImage);
  el.voiceButton.addEventListener("click", toggleVoiceInput);
  el.speakToggle.addEventListener("click", () => {
    state.autoSpeak = !state.autoSpeak;
    localStorage.setItem(SPEAK_KEY, String(state.autoSpeak));
    if (!state.autoSpeak) window.speechSynthesis?.cancel();
    updateSpeakButton();
  });
  el.ragflowToggle.addEventListener("click", () => {
    if (state.busy || !state.ragflowAvailable) return;
    state.useOpenSources = !state.useOpenSources;
    localStorage.setItem(RAGFLOW_KEY, String(state.useOpenSources));
    updateRagflowButton();
  });
  document.querySelectorAll("[data-prompt]").forEach((button) => button.addEventListener("click", () => {
    el.input.value = button.dataset.prompt; resizeInput(); el.input.focus();
  }));
}

async function loadModels() {
  if (state.modelsLoading || state.busy) return;
  state.modelsLoading = true; updateModelStatus();
  try {
    const response = await apiFetch("/api/assistant/models");
    if (!response.ok) throw new Error();
    const payload = await response.json();
    state.models = Array.isArray(payload.models) ? payload.models : [];
    state.modelsLoaded = true;
    state.ragflowAvailable = Boolean(payload.ragflowAvailable);
    if (!state.ragflowAvailable) state.useOpenSources = false;
    renderModelOptions();
    updateRagflowButton();
  } catch {
    state.models = []; state.modelsLoaded = false;
    el.modelSelect.replaceChildren(new Option("模型列表不可用", ""));
    el.modelSelect.disabled = true;
    el.modelPickerLabel.textContent = "模型列表不可用";
    setPickerDisabled(true);
    el.modelCapability.textContent = "暂时无法读取模型";
  } finally {
    state.modelsLoading = false; setControlsDisabled(state.busy);
  }
}

function updateModelStatus() {
  const available = state.models.some((model) => model.configured);
  el.modelStatus.hidden = available && !state.modelsLoading;
  el.modelStatusText.textContent = state.modelsLoading ? "正在检测可用模型…" : state.modelsLoaded
    ? "暂无可用模型，请联系管理员配置后再试。" : "暂时无法读取模型，请检查连接后重试。";
  el.retryModels.disabled = state.modelsLoading;
  el.card.classList.toggle("model-unavailable", !el.modelStatus.hidden);
}

function renderModelOptions() {
  el.modelSelect.replaceChildren(...state.models.map((model) => {
    const option = new Option(`${model.label}${model.configured ? "" : " · 未配置"}`, model.id);
    option.disabled = !model.configured;
    return option;
  }));
  const selected = state.models.find((model) => model.id === state.modelId && model.configured)
    || state.models.find((model) => model.configured) || state.models[0];
  state.modelId = selected?.id || "";
  el.modelSelect.value = state.modelId;
  el.modelSelect.disabled = state.busy || !state.models.length;
  setPickerDisabled(state.busy || !state.models.length);
  localStorage.setItem(MODEL_KEY, state.modelId);
  renderModelMenu();
  updateModelCapability();
}

function renderModelMenu() {
  el.modelMenu.replaceChildren(...state.models.map((model) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `model-option${model.id === state.modelId ? " selected" : ""}`;
    button.dataset.modelId = model.id;
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(model.id === state.modelId));
    button.disabled = !model.configured;

    const monogram = document.createElement("span");
    monogram.className = "model-monogram";
    monogram.textContent = model.label.startsWith("千问") ? "千" : model.label.startsWith("豆包") ? "豆" : model.label.match(/[A-Za-z]+/)?.[0]?.slice(0, 1) || model.label.slice(0, 1);
    const copy = document.createElement("span");
    copy.className = "model-option-copy";
    const name = document.createElement("strong");
    name.textContent = model.label;
    const meta = document.createElement("small");
    meta.textContent = model.provider;
    copy.append(name, meta);
    const tag = document.createElement("span");
    tag.className = `model-tag${model.configured ? "" : " unavailable"}`;
    tag.textContent = model.configured ? (model.supportsVision ? "识图" : "文本") : "未配置";
    const check = document.createElement("span");
    check.className = "model-check";
    check.textContent = "✓";
    button.append(monogram, copy, tag, check);
    button.addEventListener("click", () => selectModel(model.id));
    return button;
  }));
}

function selectModel(modelId) {
  const model = state.models.find((item) => item.id === modelId && item.configured);
  if (!model || state.busy) return;
  state.modelId = model.id;
  el.modelSelect.value = model.id;
  localStorage.setItem(MODEL_KEY, model.id);
  renderModelMenu();
  updateModelCapability();
  setModelMenuOpen(false);
  el.modelPickerButton.focus();
}

function setModelMenuOpen(open) {
  const canOpen = open && !state.busy && state.models.length > 0;
  el.modelPicker.open = canOpen;
  el.modelPickerButton.classList.toggle("open", canOpen);
  el.modelPickerButton.setAttribute("aria-expanded", String(canOpen));
}

function setPickerDisabled(disabled) {
  el.modelPickerButton.dataset.disabled = String(disabled);
  el.modelPickerButton.classList.toggle("disabled", disabled);
  el.modelPickerButton.setAttribute("aria-disabled", String(disabled));
  if (disabled) setModelMenuOpen(false);
}

function updateModelCapability() {
  const model = state.models.find((item) => item.id === state.modelId);
  el.imageButton.disabled = state.busy || !model?.configured || !model?.supportsVision;
  if (!model) return;
  el.modelPickerLabel.textContent = `${model.label}${model.configured ? "" : " · 未配置"}`;
  el.modelCapability.textContent = model.configured ? `${model.provider} · ${model.supportsVision ? "支持识图" : "仅文本"}` : "当前模型尚不可用";
  el.imageButton.title = !model.configured ? "请先配置可用模型" : model.supportsVision ? "添加图片" : `${model.label} 不支持图片输入`;
}

async function onSubmit(event) {
  event.preventDefault();
  const content = el.input.value.trim();
  if ((!content && !state.pendingImage) || state.busy) return;
  const model = state.models.find((item) => item.id === state.modelId && item.configured);
  if (!model) { updateModelStatus(); return; }
  if (state.pendingImage && !model.supportsVision) return showVoiceStatus("当前模型不支持图片，请切换识图模型或移除图片。", 4000);

  const chat = activeChat();
  const image = state.pendingImage;
  const displayContent = content || "请分析这幅中国画图片。";
  const inputMode = state.voiceQuery ? (image ? "voice+image" : "voice") : (image ? "image" : "text");
  const userMessage = { role: "user", content: displayContent, images: image ? [image] : [], createdAt: Date.now(), inputMode };
  chat.messages.push(userMessage);
  if (chat.messages.filter((message) => message.role === "user").length === 1) {
    chat.title = (content || `图片赏析：${image?.name || "作品"}`).slice(0, 20);
  }
  el.input.value = ""; clearPendingImage(); resizeInput(); state.busy = true; saveChats(); render();

  const assistant = { role: "assistant", content: "", pending: true, sources: [], modelId: state.modelId, createdAt: Date.now() };
  chat.messages.push(assistant); renderMessages();
  const streamView = getLastAssistantView();
  const shouldSpeak = state.voiceQuery && state.autoSpeak;
  state.voiceQuery = false;
  const request = { controller: new AbortController(), stopped: false, timedOut: false, timer: null };
  state.request = request;
  const touchRequest = () => {
    clearTimeout(request.timer);
    request.timer = setTimeout(() => { request.timedOut = true; request.controller.abort(); }, 120000);
  };
  touchRequest();

  try {
    const response = await apiFetch("/api/assistant/chat", {
      method: "POST", headers: { "Content-Type": "application/json" },
      signal: request.controller.signal,
      body: JSON.stringify({
        modelId: state.modelId,
        useOpenSources: state.useOpenSources,
        messages: chat.messages.filter((message) => !message.pending && !message.error && !message.interrupted).slice(-20)
      })
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "请求失败，请稍后重试。");
    }
    await readStream(response, (token) => {
      assistant.content += token; updateStreamingMessage(streamView, assistant);
    }, (sources) => { assistant.sources = sources; renderSources(); }, touchRequest);
    assistant.pending = false;
    if (!assistant.content) throw new Error("这次没有生成有效回复，请重新提问。");
    if (shouldSpeak) speakText(assistant.content);
  } catch (error) {
    assistant.pending = false; assistant.error = !request.stopped; assistant.interrupted = true;
    const reason = request.stopped ? "已停止生成。" : request.timedOut ? "等待回复超时，请稍后重试。" : error instanceof TypeError && /fetch/i.test(error.message)
      ? "无法连接中国画助手服务。请确认启动窗口仍在运行，然后刷新页面重试。"
      : error.message || "网络连接异常，请稍后再试。";
    assistant.notice = assistant.content ? `${reason} 已保留收到的内容。` : "";
    // Keep the original text and attachment available for retry after failure or cancellation.
    el.input.value = content; state.pendingImage = image; renderImagePreview(); resizeInput();
    if (!assistant.content) assistant.content = reason;
  } finally {
    clearTimeout(request.timer); state.request = null;
    assistant.completedAt = Date.now();
    state.busy = false; saveChats(); renderHistory(); updateProcessCount(); setControlsDisabled(false);
    if (streamView?.frame) cancelAnimationFrame(streamView.frame);
    renderMessages(); el.input.focus();
    // Record sync must not lock the input. Serialize saves per originating chat so that
    // delayed responses and edited conversation branches cannot overwrite one another.
    const previousSave = state.recordSaves.get(chat.id) || Promise.resolve();
    const save = previousSave.then(() => persistCreationTurn(chat, userMessage, assistant)).catch((error) => {
      console.warn("创作记录保存失败：", error.message);
      if (state.activeId === chat.id) showVoiceStatus("回答已保存在本机，创作记录暂未同步。", 5000);
    }).finally(() => {
      if (state.recordSaves.get(chat.id) === save) state.recordSaves.delete(chat.id);
      updateProcessCount();
    });
    state.recordSaves.set(chat.id, save);
    if (!assistant.error && !assistant.interrupted) updateSessionSummary(chat);
  }
}

async function updateSessionSummary(chat, force = false) {
  const completedMessages = chat.messages.filter((message) => !message.pending && !message.error && !message.interrupted && ["user", "assistant"].includes(message.role));
  const turnCount = completedMessages.filter((message) => message.role === "user").length;
  if (!turnCount) return;
  if (state.summaryLoading.has(chat.id)) { state.summaryQueued.add(chat.id); return; }
  if (!force && chat.summary?.turnCount === turnCount) return;

  const requestId = (state.summaryRequests.get(chat.id) || 0) + 1;
  state.summaryRequests.set(chat.id, requestId);
  state.summaryLoading.add(chat.id); state.summaryErrors.delete(chat.id); renderSummary();
  try {
    const response = await apiFetch("/api/assistant/summarize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        modelId: state.modelId,
        previousSummary: force ? "" : chat.summary?.content || "",
        messages: completedMessages.map(({ role, content }) => ({ role, content }))
      })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "会话纪要生成失败，请稍后重试。");
    if (state.summaryRequests.get(chat.id) !== requestId) return;
    chat.summary = {
      content: payload.summary,
      updatedAt: payload.updatedAt || new Date().toISOString(),
      turnCount,
      modelId: payload.modelId || state.modelId
    };
    saveChats(); renderHistory();
  } catch (error) {
    if (state.summaryRequests.get(chat.id) === requestId) state.summaryErrors.set(chat.id, error.message || "纪要更新失败");
  } finally {
    if (state.summaryRequests.get(chat.id) === requestId) state.summaryLoading.delete(chat.id);
    renderSummary();
    if (state.summaryQueued.delete(chat.id)) updateSessionSummary(chat);
  }
}

async function readStream(response, onToken, onSources, onActivity = () => {}) {
  if (!response.body) throw new Error("服务未返回可读取的回复，请重试。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = ""; let completed = false;
  const consume = (line) => {
    if (!line.startsWith("data:")) return false;
    const data = line.slice(5).trim();
    if (!data) return false;
    if (data === "[DONE]") { completed = true; return true; }
    let payload;
    try { payload = JSON.parse(data); } catch { return false; }
    if (payload.error || payload.type === "error") throw new Error(typeof payload.error === "string" ? payload.error : payload.error?.message || payload.message || "回复生成中断，请重试。");
    if (payload.type === "sources") { onSources(Array.isArray(payload.sources) ? payload.sources : []); return false; }
    const token = payload.choices?.[0]?.delta?.content;
    if (typeof token === "string" && token) onToken(token);
    if (payload.choices?.some((choice) => choice.finish_reason)) completed = true;
    return false;
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (value?.length) onActivity();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const lines = buffer.split("\n"); buffer = lines.pop() || "";
      if (done && buffer) { lines.push(buffer); buffer = ""; }
      for (const line of lines) {
        if (consume(line)) return;
      }
      if (done) break;
    }
    if (!completed) throw new Error("连接在回复完成前中断，请重试。");
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function onImageSelected() {
  const file = el.imageInput.files?.[0]; el.imageInput.value = "";
  if (!file) return;
  await setPendingImageFromFile(file);
}

async function onPasteImage(event) {
  const imageItem = [...(event.clipboardData?.items || [])].find((item) => item.kind === "file" && item.type.startsWith("image/"));
  if (!imageItem) return;
  event.preventDefault();
  const model = state.models.find((item) => item.id === state.modelId);
  if (!model?.supportsVision) {
    showVoiceStatus(`${model?.label || "当前模型"}不支持图片，请先选择带“识图”标记的模型。`, 3600);
    return;
  }
  const file = imageItem.getAsFile();
  if (!file) return showVoiceStatus("无法读取剪贴板图片，请重新复制后再试。", 3200);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  await setPendingImageFromFile(file, file.name && file.name !== "image.png" ? file.name : `剪贴板图片-${timestamp}.png`);
}

async function setPendingImageFromFile(file, displayName = file.name) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return showVoiceStatus("仅支持 JPG、PNG、WebP 图片。", 3200);
  if (file.size > 12 * 1024 * 1024) return showVoiceStatus("图片不能超过 12 MB。", 3200);
  const chatId = state.activeId;
  try {
    const image = await compressImage(file, displayName || "粘贴的图片");
    if (state.activeId !== chatId) {
      if (state.chats.some((chat) => chat.id === chatId)) state.drafts.set(chatId, { ...state.drafts.get(chatId), image });
      return;
    }
    state.pendingImage = image;
    renderImagePreview();
    el.form.classList.add("paste-success");
    setTimeout(() => el.form.classList.remove("paste-success"), 700);
    showVoiceStatus("图片已从剪贴板添加，可输入问题后发送。", 2200);
  }
  catch { showVoiceStatus("图片读取失败，请换一张图片重试。", 3200); }
}

async function compressImage(file, displayName = file.name) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
  let quality = 0.88;
  let dataUrl = canvas.toDataURL("image/jpeg", quality);
  while (dataUrl.length > 5.5 * 1024 * 1024 && quality > 0.55) {
    quality -= 0.1; dataUrl = canvas.toDataURL("image/jpeg", quality);
  }
  return { dataUrl, name: displayName, type: "image/jpeg" };
}

function renderImagePreview() {
  const image = state.pendingImage; el.imagePreview.hidden = !image;
  if (!image) return;
  el.imagePreviewImg.src = image.dataUrl; el.imagePreviewName.textContent = image.name;
}

function clearPendingImage() {
  state.pendingImage = null; el.imagePreview.hidden = true; el.imagePreviewImg.removeAttribute("src");
}

function configureSpeech() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    el.voiceButton.disabled = true; el.voiceButton.title = "当前浏览器不支持语音识别，建议使用 Chrome 或 Edge"; return;
  }
  const recognition = new SpeechRecognition();
  recognition.lang = "zh-CN"; recognition.interimResults = true; recognition.continuous = false;
  let baseText = ""; let finalText = "";
  recognition.onstart = () => {
    state.listening = true; baseText = el.input.value.trim(); finalText = "";
    el.voiceButton.classList.add("listening"); el.voiceButton.setAttribute("aria-label", "停止语音输入");
    showVoiceStatus("正在聆听…说完后会自动发送", 0);
  };
  recognition.onresult = (event) => {
    let interim = "";
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const text = event.results[index][0].transcript;
      if (event.results[index].isFinal) finalText += text; else interim += text;
    }
    el.input.value = [baseText, finalText, interim].filter(Boolean).join(baseText ? " " : ""); resizeInput();
  };
  recognition.onerror = (event) => {
    const messages = { "not-allowed": "未获得麦克风权限。", "no-speech": "没有听清，请再试一次。", network: "语音识别网络不可用。" };
    showVoiceStatus(messages[event.error] || "语音识别失败，请重试。", 3200);
  };
  recognition.onend = () => {
    state.listening = false; el.voiceButton.classList.remove("listening");
    el.voiceButton.setAttribute("aria-label", "开始语音输入");
    if (finalText.trim() && !state.busy) {
      state.voiceQuery = true; showVoiceStatus("识别完成，正在发送…", 1200);
      setTimeout(() => el.form.requestSubmit(), 180);
    } else if (!el.voiceStatus.textContent.includes("失败") && !el.voiceStatus.textContent.includes("权限")) hideVoiceStatus();
  };
  state.recognition = recognition;
}

function toggleVoiceInput() {
  if (!state.recognition || state.busy) return;
  if (state.listening) state.recognition.stop();
  else {
    window.speechSynthesis?.cancel();
    try { state.recognition.start(); } catch { /* 忽略浏览器收尾阶段的重复点击 */ }
  }
}

function speakText(text) {
  if (!("speechSynthesis" in window) || !text) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text.replace(/\[资料\d+\]/g, ""));
  utterance.lang = "zh-CN"; utterance.rate = 1; utterance.pitch = 1;
  const voice = speechSynthesis.getVoices().find((item) => item.lang.toLowerCase().startsWith("zh"));
  if (voice) utterance.voice = voice;
  speechSynthesis.speak(utterance);
}

function updateSpeakButton() {
  el.speakToggle.classList.toggle("active", state.autoSpeak);
  el.speakToggle.setAttribute("aria-pressed", String(state.autoSpeak));
  el.speakToggle.setAttribute("aria-label", state.autoSpeak ? "关闭语音朗读" : "开启语音朗读");
}

function showVoiceStatus(message, duration = 0) {
  el.voiceStatus.textContent = message; el.voiceStatus.hidden = false; clearTimeout(showVoiceStatus.timer);
  if (duration) showVoiceStatus.timer = setTimeout(hideVoiceStatus, duration);
}

function hideVoiceStatus() { el.voiceStatus.hidden = true; el.voiceStatus.textContent = ""; }

function render() {
  renderHistory(); renderMessages(); renderSources(); renderSummary(); updateProcessCount(); setControlsDisabled(state.busy);
}

function setControlsDisabled(disabled) {
  const configured = state.models.some((model) => model.id === state.modelId && model.configured);
  el.send.disabled = disabled || !configured; el.input.disabled = disabled;
  el.send.hidden = disabled; el.stop.hidden = !disabled; el.stop.disabled = false;
  el.newChat.disabled = disabled;
  el.modelSelect.disabled = disabled || !state.models.length;
  setPickerDisabled(disabled || !state.models.length);
  if (disabled) setModelMenuOpen(false);
  el.voiceButton.disabled = disabled || !configured || !state.recognition;
  el.ragflowToggle.disabled = disabled || !state.ragflowAvailable;
  updateModelCapability(); updateModelStatus();
}

function updateRagflowButton() {
  const active = state.ragflowAvailable && state.useOpenSources;
  el.ragflowToggle.classList.toggle("active", active);
  el.ragflowToggle.disabled = state.busy || !state.ragflowAvailable;
  el.ragflowToggle.setAttribute("aria-pressed", String(active));
  el.ragflowToggle.setAttribute("aria-label", active ? "关闭开放资料检索" : "开启开放资料检索");
  el.ragflowToggle.title = state.ragflowAvailable
    ? `${active ? "已开启" : "已关闭"}：从 RAGFlow 测试知识库检索开放资料（非权威）`
    : "开放资料检索尚未配置";
}

function collectSourceTurns() {
  const turns = [];
  let turn = 0; let currentQuestion = "";
  activeChat().messages.forEach((message, messageIndex) => {
    if (message.role === "user") { turn += 1; currentQuestion = message.content || "图片输入"; return; }
    if (message.role !== "assistant") return;
    turns.push({
      turn, messageIndex, question: currentQuestion || `第 ${turn || turns.length + 1} 轮问答`,
      createdAt: message.createdAt, pending: Boolean(message.pending),
      sources: Array.isArray(message.sources) ? message.sources : []
    });
  });
  return turns;
}

function renderSources() {
  const sourceTurns = collectSourceTurns();
  const totalSources = sourceTurns.reduce((total, turn) => total + turn.sources.length, 0);
  const inputAssets = collectInputAssets();
  el.sourcesCount.textContent = String(totalSources);
  el.inputAssetsCount.textContent = String(inputAssets.length);
  el.sourcesToggle.classList.toggle("has-sources", totalSources > 0);
  el.inputHistoryToggle.classList.toggle("has-sources", inputAssets.length > 0);
  el.inputAssetsHint.hidden = inputAssets.length > 0;
  el.inputAssetsList.replaceChildren(...inputAssets.map(inputAssetElement));
  el.sourcesHint.hidden = sourceTurns.length > 0;
  const newestFirst = sourceTurns.slice().reverse();
  el.sourcesList.replaceChildren(...newestFirst.map((turn, index) => sourceTurnElement(turn, index === 0)));
}

function sourceTurnElement(turn, expanded = false) {
  const details = document.createElement("details");
  details.className = "source-turn"; details.dataset.messageIndex = String(turn.messageIndex); details.open = expanded;
  const summary = document.createElement("summary");
  const copy = document.createElement("span"); copy.className = "source-turn-copy";
  const meta = document.createElement("small");
  meta.textContent = `第 ${turn.turn} 轮${turn.createdAt ? ` · ${formatRecordTime(turn.createdAt)}` : ""}`;
  const question = document.createElement("strong"); question.textContent = turn.question;
  copy.append(meta, question);
  const count = document.createElement("b"); count.textContent = String(turn.sources.length);
  count.setAttribute("aria-label", `${turn.sources.length} 条资料`);
  const chevron = document.createElement("i"); chevron.setAttribute("aria-hidden", "true");
  summary.append(copy, count, chevron); details.append(summary);
  const body = document.createElement("div"); body.className = "source-turn-body";
  if (turn.sources.length) {
    body.append(...turn.sources.map((source) => sourceElement(source, turn.messageIndex)));
  } else {
    const empty = document.createElement("p"); empty.className = "source-turn-empty";
    empty.textContent = turn.pending ? "正在检索本轮资料…" : "本轮未使用开放资料，回答来自模型的一般知识。";
    body.append(empty);
  }
  details.append(body); return details;
}

function collectInputAssets() {
  const assets = [];
  activeChat().messages.forEach((message, messageIndex) => {
    if (message.role !== "user") return;
    const image = (Array.isArray(message.images) ? message.images : [])[0] || {};
    assets.push({ ...image, messageIndex, question: message.content, createdAt: message.createdAt, turn: assets.length + 1 });
  });
  return assets;
}

function inputAssetElement(asset) {
  const article = document.createElement("article"); article.className = "input-asset";
  const visual = asset.dataUrl ? document.createElement("img") : document.createElement("div");
  visual.className = "input-asset-preview";
  if (asset.dataUrl) { visual.src = asset.dataUrl; visual.alt = asset.name || "用户输入图片"; }
  else { visual.classList.add("placeholder"); visual.textContent = "文"; }
  const details = document.createElement("div");
  const title = document.createElement("strong"); title.textContent = asset.name || `第 ${asset.turn} 次输入`;
  const question = document.createElement("p"); question.textContent = asset.question || "图片输入";
  details.append(title, question); article.append(visual, details); return article;
}

function sourceElement(source, messageIndex) {
  const article = document.createElement("article");
  article.className = `source-card${source.kind === "open" ? " open-source" : ""}`;
  article.dataset.sourceId = String(source.id || "");
  article.dataset.messageIndex = String(messageIndex);
  const top = document.createElement("div"); top.className = "source-card-top";
  const label = document.createElement("span"); label.textContent = source.label || `资料${source.id || ""}`;
  const title = document.createElement("h3"); title.textContent = source.title || "中国画知识库"; top.append(label, title);
  const snippet = document.createElement("p"); snippet.textContent = source.snippet || ""; article.append(top, snippet);
  const links = Array.isArray(source.links) ? source.links.filter((link) => safeHttpUrl(link.url)) : [];
  if (links.length) {
    const linkList = document.createElement("div"); linkList.className = "source-links";
    links.forEach((link) => {
      const anchor = document.createElement("a"); anchor.href = safeHttpUrl(link.url); anchor.target = "_blank";
      anchor.rel = "noopener noreferrer"; anchor.textContent = link.title || "查看原始来源"; linkList.append(anchor);
    });
    article.append(linkList);
  } else {
    const note = document.createElement("small"); note.className = "source-local-note";
    note.textContent = source.kind === "open" ? "来自开放资料测试库，仅供参考" : "来自本地知识库片段";
    article.append(note);
  }
  return article;
}

function safeHttpUrl(value) {
  try { const url = new URL(String(value || "")); return ["http:", "https:"].includes(url.protocol) ? url.href : ""; }
  catch { return ""; }
}

function setSourcesOpen(open) {
  if (open) { setInputHistoryOpen(false); setSummaryOpen(false); }
  el.sourcesPanel.classList.toggle("open", open); el.sourcesBackdrop.classList.toggle("open", open);
  el.sourcesPanel.setAttribute("aria-hidden", String(!open)); el.sourcesToggle.setAttribute("aria-expanded", String(open));
}

function setInputHistoryOpen(open) {
  if (open) { setSourcesOpen(false); setSummaryOpen(false); }
  el.inputHistoryPanel.classList.toggle("open", open); el.sourcesBackdrop.classList.toggle("open", open);
  el.inputHistoryPanel.setAttribute("aria-hidden", String(!open));
  el.inputHistoryToggle.setAttribute("aria-expanded", String(open));
}

function setSummaryOpen(open) {
  if (open) { setSourcesOpen(false); setInputHistoryOpen(false); }
  el.summaryPanel.classList.toggle("open", open); el.sourcesBackdrop.classList.toggle("open", open);
  el.summaryPanel.setAttribute("aria-hidden", String(!open)); el.summaryToggle.setAttribute("aria-expanded", String(open));
  if (open) renderSummary();
}

function closeContextPanels() { setSourcesOpen(false); setInputHistoryOpen(false); setSummaryOpen(false); }

function renderSummary() {
  const chat = activeChat();
  const turnCount = chat.messages.filter((message) => message.role === "user").length;
  const loading = state.summaryLoading.has(chat.id);
  const error = state.summaryErrors.get(chat.id);
  el.summaryTurnCount.textContent = String(chat.summary?.turnCount || 0);
  el.summaryToggle.classList.toggle("has-sources", Boolean(chat.summary?.content));
  el.summaryRefresh.disabled = loading || !turnCount;
  el.summaryCopy.disabled = loading || !chat.summary?.content;
  if (loading) el.summaryStatus.textContent = chat.summary?.content ? "正在根据最新对话更新纪要…" : "正在生成第一版纪要…";
  else if (error) el.summaryStatus.textContent = `${error} 可点击“重新整理”重试。`;
  else if (chat.summary?.updatedAt) el.summaryStatus.textContent = `已整理 ${chat.summary.turnCount} 轮 · 更新于 ${formatRecordTime(chat.summary.updatedAt)}`;
  else el.summaryStatus.textContent = turnCount ? "本轮回答完成后将自动生成纪要。" : "开始对话后，这里会持续整理本组会话。";

  if (chat.summary?.content) {
    el.summaryContent.classList.remove("empty");
    el.summaryContent.replaceChildren(renderMarkdown(chat.summary.content, -1));
  } else {
    el.summaryContent.classList.add("empty");
    const placeholder = document.createElement("p");
    placeholder.textContent = loading ? "正在阅读对话并提炼关键信息…" : "暂无纪要";
    el.summaryContent.replaceChildren(placeholder);
  }
}

function setProcessOpen(open) {
  if (open) {
    closeContextPanels();
    renderProcessPanel();
  }
  el.processPanel.classList.toggle("open", open);
  el.processBackdrop.classList.toggle("open", open);
  el.processPanel.setAttribute("aria-hidden", String(!open));
}

function updateProcessCount() {
  el.processCount.textContent = String(buildCreationDataset().summary.totalTurns);
}

async function loadCreationDataset() {
  try {
    const response = await apiFetch("/api/assistant/creation-records");
    if (!response.ok) throw new Error("创作数据读取失败");
    state.creationDataset = await response.json();
    updateProcessCount();
    if (el.processPanel.classList.contains("open")) renderProcessPanel();
  } catch (error) {
    console.warn(error.message);
  }
}

async function persistCreationTurn(chat, user, assistant) {
  const version = ++state.creationVersion;
  const turn = chat.messages.filter((message) => message.role === "user").indexOf(user) + 1;
  const model = state.models.find((item) => item.id === assistant.modelId);
  const response = await apiFetch("/api/assistant/creation-records", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      record: {
        id: `${chat.id}:${turn}`,
        sessionId: chat.id,
        sessionTitle: chat.title,
        turn,
        startedAt: new Date(user.createdAt).toISOString(),
        completedAt: new Date(assistant.completedAt).toISOString(),
        inputMode: user.inputMode,
        question: user.content,
        answer: [assistant.content, assistant.notice].filter(Boolean).join("\n\n"),
        modelId: assistant.modelId,
        modelLabel: model?.label || assistant.modelId,
        imageNames: Array.isArray(user.images) ? user.images.map((image) => image.name).filter(Boolean) : [],
        sources: Array.isArray(assistant.sources) ? assistant.sources.map((source) => ({ label: source.label, title: source.title })) : []
      }
    })
  });
  if (!response.ok) throw new Error("服务端拒绝保存创作记录");
  const payload = await response.json();
  if (payload.dataset && version === state.creationVersion) state.creationDataset = payload.dataset;
}

function renderProcessPanel() {
  const dataset = buildCreationDataset();
  el.processSessionCount.textContent = String(dataset.summary.totalSessions);
  el.processTurnCount.textContent = String(dataset.summary.totalTurns);
  el.processStageCount.textContent = String(dataset.summary.stages.length);
  const previous = el.processSessionFilter.value;
  const allOption = new Option("全部创作会话", "all");
  el.processSessionFilter.replaceChildren(allOption, ...dataset.sessions.map((session) => new Option(`${session.title}（${session.turns.length}轮）`, session.sessionId)));
  el.processSessionFilter.value = dataset.sessions.some((session) => session.sessionId === previous) ? previous : "all";
  renderProcessTimeline();
  const empty = dataset.summary.totalTurns === 0;
  el.exportProcessJson.disabled = empty;
  el.exportProcessCsv.disabled = empty;
}

function renderProcessTimeline() {
  const dataset = buildCreationDataset();
  const selected = el.processSessionFilter.value || "all";
  const sessions = selected === "all" ? dataset.sessions : dataset.sessions.filter((session) => session.sessionId === selected);
  const turns = sessions.flatMap((session) => session.turns.map((turn) => ({ ...turn, sessionTitle: session.title })));
  if (!turns.length) {
    const empty = document.createElement("div");
    empty.className = "process-empty";
    empty.innerHTML = "<strong>还没有创作记录</strong><span>开始与助手讨论构思、构图或技法后，这里会自动整理问答过程。</span>";
    el.processTimeline.replaceChildren(empty);
    return;
  }
  el.processTimeline.replaceChildren(...turns.slice().reverse().map(processTurnElement));
}

function processTurnElement(turn) {
  const article = document.createElement("article");
  article.className = "process-turn";
  const top = document.createElement("div");
  top.className = "process-turn-top";
  const stage = document.createElement("span");
  stage.className = "process-stage";
  stage.textContent = turn.stage;
  const time = document.createElement("time");
  time.dateTime = new Date(turn.startedAt).toISOString();
  time.textContent = formatRecordTime(turn.startedAt);
  top.append(stage, time);
  const session = document.createElement("small");
  session.className = "process-session-name";
  session.textContent = turn.sessionTitle;
  const question = document.createElement("p");
  question.className = "process-question";
  question.textContent = `问：${turn.question}`;
  const answer = document.createElement("p");
  answer.className = "process-answer";
  answer.textContent = `答：${turn.answer || "尚未生成回答"}`;
  const meta = document.createElement("div");
  meta.className = "process-meta";
  meta.textContent = `${inputModeLabel(turn.inputMode)} · ${turn.modelLabel}${turn.imageNames.length ? ` · 图片 ${turn.imageNames.length} 张` : ""}`;
  article.append(top, session, question, answer, meta);
  return article;
}

function buildCreationDataset() {
  if (state.creationDataset) return state.creationDataset;
  const sessions = state.chats.map((chat) => {
    const turns = [];
    let turnNumber = 0;
    for (let index = 0; index < chat.messages.length; index += 1) {
      const user = chat.messages[index];
      if (user.role !== "user") continue;
      const assistant = chat.messages.slice(index + 1).find((message) => message.role === "assistant");
      turnNumber += 1;
      const model = state.models.find((item) => item.id === assistant?.modelId);
      turns.push({
        turn: turnNumber,
        stage: classifyCreationStage(user.content),
        startedAt: user.createdAt || chat.createdAt || Date.now(),
        completedAt: assistant?.completedAt || assistant?.createdAt || null,
        inputMode: user.inputMode || (user.images?.length ? "image" : "text"),
        question: user.content,
        answer: assistant?.content || "",
        modelId: assistant?.modelId || "unknown",
        modelLabel: model?.label || assistant?.modelId || "历史模型",
        imageNames: Array.isArray(user.images) ? user.images.map((image) => image.name).filter(Boolean) : [],
        sources: Array.isArray(assistant?.sources) ? assistant.sources.map((source) => ({ label: source.label, title: source.title })) : []
      });
    }
    return {
      sessionId: chat.id,
      title: chat.title,
      createdAt: chat.createdAt,
      updatedAt: turns.at(-1)?.completedAt || turns.at(-1)?.startedAt || chat.createdAt,
      turns
    };
  }).filter((session) => session.turns.length);
  const allTurns = sessions.flatMap((session) => session.turns);
  return {
    schemaVersion: "1.0",
    datasetType: "chinese-painting-creation-process",
    exportedAt: new Date().toISOString(),
    summary: {
      totalSessions: sessions.length,
      totalTurns: allTurns.length,
      stages: [...new Set(allTurns.map((turn) => turn.stage))]
    },
    sessions
  };
}

function classifyCreationStage(text) {
  const value = String(text || "");
  const rules = [
    ["灵感构思", /灵感|创意|主题|题材|意境|立意|构思|想法/],
    ["资料参考", /参考|画家|作品|画派|历史|典故|临摹|素材/],
    ["构图规划", /构图|布局|章法|取景|留白|位置|比例|透视/],
    ["笔墨技法", /笔墨|用笔|用墨|皴|擦|点|染|勾|线条|技法|毛笔/],
    ["设色处理", /设色|颜色|色彩|颜料|调色|上色|水色|石色/],
    ["题款钤印", /题款|落款|钤印|印章|题诗|书法|款识/],
    ["修改完善", /修改|调整|完善|问题|不足|改进|补救|失败|重画/],
    ["作品审视", /评价|点评|鉴赏|分析|完成|成稿|效果|作品/]
  ];
  return rules.find(([, pattern]) => pattern.test(value))?.[0] || "创作交流";
}

function exportCreationJson() {
  downloadDataset("中国画创作过程数据.json", JSON.stringify(buildCreationDataset(), null, 2), "application/json;charset=utf-8");
}

function exportCreationCsv() {
  const dataset = buildCreationDataset();
  const rows = [["会话ID", "会话标题", "轮次", "创作阶段", "开始时间", "完成时间", "输入方式", "问题", "回答", "模型", "图片", "资料来源"]];
  dataset.sessions.forEach((session) => session.turns.forEach((turn) => rows.push([
    session.sessionId, session.title, turn.turn, turn.stage, toIso(turn.startedAt), toIso(turn.completedAt), inputModeLabel(turn.inputMode),
    turn.question, turn.answer, turn.modelLabel, turn.imageNames.join("；"), turn.sources.map((source) => source.title).join("；")
  ])));
  const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
  downloadDataset("中国画创作过程数据.csv", csv, "text/csv;charset=utf-8");
}

function downloadDataset(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvCell(value) { return `"${String(value ?? "").replace(/"/g, '""')}"`; }
function toIso(value) { return value ? new Date(value).toISOString() : ""; }
function formatRecordTime(value) { return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(value)); }
function inputModeLabel(mode) { return ({ text: "文字", image: "图片", voice: "语音", "voice+image": "语音+图片" })[mode] || mode || "文字"; }

function renderHistory() {
  el.history.replaceChildren(...state.chats.map((chat) => {
    const button = document.createElement("button");
    button.className = `history-item${chat.id === state.activeId ? " active" : ""}`;
    button.disabled = state.busy;
    button.setAttribute("aria-current", chat.id === state.activeId ? "true" : "false");
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg><span></span>`;
    button.querySelector("span").textContent = chat.title;
    button.addEventListener("click", () => switchChat(chat.id));
    return button;
  }));
  el.clear.disabled = state.busy || !state.chats.some((chat) => chat.messages.length);
}

function setSidebarOpen(open, restoreFocus = true) {
  const mobile = matchMedia("(max-width: 860px)").matches;
  open = Boolean(open && mobile);
  el.sidebar.classList.toggle("open", open);
  el.sidebar.inert = mobile && !open;
  el.sidebarBackdrop.hidden = !open;
  el.historyToggle.setAttribute("aria-expanded", String(open));
  el.card.inert = open;
  if (open) {
    closeContextPanels(); setProcessOpen(false);
    el.sidebar.setAttribute("role", "dialog"); el.sidebar.setAttribute("aria-modal", "true");
    el.sidebarClose.focus();
  } else {
    el.sidebar.removeAttribute("role"); el.sidebar.removeAttribute("aria-modal");
    if (restoreFocus && mobile) el.historyToggle.focus();
  }
}

function switchChat(chatId) {
  if (state.busy) return;
  if (state.listening) return showVoiceStatus("请先结束语音输入，再切换会话。", 3200);
  window.speechSynthesis?.cancel();
  state.drafts.set(state.activeId, { text: el.input.value, image: state.pendingImage });
  state.activeId = chatId;
  const draft = state.drafts.get(chatId);
  el.input.value = draft?.text || ""; state.pendingImage = draft?.image || null; state.voiceQuery = false;
  renderImagePreview(); hideVoiceStatus(); setSidebarOpen(false, false); closeContextPanels();
  render(); resizeInput(); el.input.focus();
}

function renderMessages() {
  const messages = activeChat().messages;
  el.card.classList.toggle("has-messages", messages.length > 0);
  el.messages.replaceChildren(...messages.map(messageElement));
  requestAnimationFrame(() => { el.messages.scrollTop = el.messages.scrollHeight; });
}

function getLastAssistantView() {
  const article = el.messages.querySelector(".message.assistant:last-child");
  return article ? { article, bubble: article.querySelector(".bubble-text"), messageIndex: Number(article.dataset.messageIndex), frame: 0, shouldFollow: true } : null;
}

function updateStreamingMessage(view, message) {
  if (!view?.bubble) return;
  view.shouldFollow = view.shouldFollow && isNearBottom();
  if (view.frame) return;
  view.frame = requestAnimationFrame(() => {
    view.frame = 0; view.article.classList.toggle("thinking", message.pending);
    view.article.classList.toggle("error", Boolean(message.error));
    renderMessageBody(view.bubble, message, view.messageIndex);
    if (view.shouldFollow) el.messages.scrollTop = el.messages.scrollHeight;
  });
}

function isNearBottom() { return el.messages.scrollHeight - el.messages.scrollTop - el.messages.clientHeight < 96; }

function messageElement(message, messageIndex) {
  const article = document.createElement("article");
  article.className = `message ${message.role}${message.pending ? " thinking" : ""}${message.error ? " error" : ""}`;
  article.dataset.messageIndex = String(messageIndex);
  const avatar = document.createElement("div"); avatar.className = "avatar"; avatar.textContent = message.role === "user" ? "我" : "画";
  const bubble = document.createElement("div"); bubble.className = "bubble";
  for (const image of Array.isArray(message.images) ? message.images : []) {
    if (image.dataUrl) {
      const preview = document.createElement("img"); preview.className = "message-image";
      preview.src = image.dataUrl; preview.alt = image.name || "用户上传的图片"; bubble.append(preview);
    } else {
      const attachment = document.createElement("small"); attachment.className = "message-attachment";
      attachment.textContent = `图片：${image.name || "已上传图片"}`; bubble.append(attachment);
    }
  }
  const text = document.createElement("div"); text.className = "bubble-text"; renderMessageBody(text, message, messageIndex);
  bubble.append(text);
  const content = document.createElement("div"); content.className = "message-content";
  const actions = document.createElement("div"); actions.className = "message-actions";
  if (!message.pending) {
    actions.append(messageActionButton("复制", async () => {
      await copyText(copyableMessageContent(message.content || "")); showTemporaryActionStatus(actions, "已复制");
    }));
    if (message.role === "assistant" && !message.error) actions.append(messageActionButton("发布到社区", async () => {
      await shareAssistantMessage(message, messageIndex, actions);
    }));
    if (message.role === "user") actions.append(messageActionButton("编辑", () => startEditMessage(message, messageIndex, article)));
  }
  content.append(bubble);
  if (message.notice) {
    const notice = document.createElement("p"); notice.className = "message-status";
    notice.textContent = message.notice; content.append(notice);
  }
  content.append(actions); article.append(avatar, content); return article;
}

async function shareAssistantMessage(message, messageIndex, actions) {
  try {
    const messages = activeChat().messages;
    const question = [...messages.slice(0, messageIndex).reverse()].find((item) => item.role === "user");
    let imageUrl = question?.images?.[0]?.sourceUrl || "";
    const dataUrl = question?.images?.[0]?.dataUrl;
    if (!imageUrl && dataUrl) {
      const blob = await (await fetch(dataUrl)).blob();
      const upload = await apiFetch("/api/uploads?type=image", { method: "POST", headers: { "Content-Type": blob.type || "image/jpeg" }, body: blob });
      const uploaded = await upload.json();
      if (!upload.ok) throw new Error(uploaded.message || "图片上传失败");
      imageUrl = uploaded.data?.url || "";
    }
    const response = await apiFetch("/api/integration/handoffs", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target: "community",
        sourceType: "assistant_answer",
        payload: {
          content: copyableMessageContent(message.content || ""),
          question: question?.content || "",
          imageUrl,
          tags: ["中国画助手", "创作交流"],
          assisted: true
        }
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "生成社区草稿失败");
    window.location.href = `/?handoff=${encodeURIComponent(result.data.id)}`;
  } catch (error) {
    showTemporaryActionStatus(actions, error.message || "生成草稿失败");
  }
}

function renderMessageBody(container, message, messageIndex) {
  if (message.role === "user" || message.error) {
    container.textContent = message.content || (message.pending ? "正在查阅与构思…" : "");
    return;
  }
  if (!message.content) {
    const status = document.createElement("span");
    status.className = "thinking-label";
    status.textContent = "正在查阅与构思";
    const dots = document.createElement("i"); dots.setAttribute("aria-hidden", "true");
    status.append(dots); container.replaceChildren(status); return;
  }
  container.replaceChildren(renderMarkdown(message.content, messageIndex));
}

function renderMarkdown(markdown, messageIndex) {
  const fragment = document.createDocumentFragment();
  const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index += 1; continue; }

    const fence = line.match(/^\s*```([\w-]*)\s*$/);
    if (fence) {
      const values = []; index += 1;
      while (index < lines.length && !/^\s*```/.test(lines[index])) values.push(lines[index++]);
      if (index < lines.length) index += 1;
      if (fence[1].toLowerCase() === "choice") {
        const card = choiceCardElement(values.join("\n"), messageIndex);
        if (card) fragment.append(card);
        continue;
      }
      const pre = document.createElement("pre"); const code = document.createElement("code");
      if (fence[1]) code.dataset.language = fence[1];
      code.textContent = values.join("\n"); pre.append(code); fragment.append(pre); continue;
    }

    const heading = line.match(/^\s*#{1,6}\s+(.+)$/);
    if (heading) {
      const title = document.createElement(Number(line.match(/^\s*(#+)/)?.[1].length) >= 3 ? "h3" : "h2");
      appendInlineMarkdown(title, heading[1], messageIndex); fragment.append(title); index += 1; continue;
    }

    if (/^\s*(?:---+|\*\*\*+)\s*$/.test(line)) {
      fragment.append(document.createElement("hr")); index += 1; continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) quoteLines.push(lines[index++].replace(/^\s*>\s?/, ""));
      const quote = document.createElement("blockquote"); appendInlineMarkdown(quote, quoteLines.join("\n"), messageIndex); fragment.append(quote); continue;
    }

    const listMatch = line.match(/^\s*(?:([-+*])|(\d+)\.)\s+(.+)$/);
    if (listMatch) {
      const ordered = Boolean(listMatch[2]); const list = document.createElement(ordered ? "ol" : "ul");
      while (index < lines.length) {
        const itemMatch = lines[index].match(/^\s*(?:([-+*])|(\d+)\.)\s+(.+)$/);
        if (!itemMatch || Boolean(itemMatch[2]) !== ordered) break;
        const item = document.createElement("li"); appendInlineMarkdown(item, itemMatch[3], messageIndex); list.append(item); index += 1;
      }
      fragment.append(list); continue;
    }

    const paragraphLines = [line]; index += 1;
    while (index < lines.length && lines[index].trim()
      && !/^\s*(?:#{1,6}\s+|```|>\s?|[-+*]\s+|\d+\.\s+|---+\s*$)/.test(lines[index])) {
      paragraphLines.push(lines[index++]);
    }
    const paragraph = document.createElement("p"); appendInlineMarkdown(paragraph, paragraphLines.join("\n"), messageIndex); fragment.append(paragraph);
  }
  return fragment;
}

function choiceCardElement(raw, messageIndex) {
  let value;
  try { value = JSON.parse(raw); } catch { return null; }
  const question = String(value?.question || "").trim().slice(0, 240);
  const options = Array.isArray(value?.options) ? value.options.map((option) => ({
    label: String(option?.label || "").trim().slice(0, 100),
    description: String(option?.description || "").trim().slice(0, 300)
  })).filter((option) => option.label).slice(0, 4) : [];
  if (!question || options.length < 2 || messageIndex < 0) return null;

  const sourceMessage = activeChat().messages[messageIndex];
  const selectedIndex = Number(sourceMessage?.interactionSelection);
  const completed = Number.isInteger(selectedIndex) && selectedIndex >= 0 && selectedIndex < options.length;
  const card = document.createElement("section"); card.className = `choice-card${completed ? " completed" : ""}`;
  const heading = document.createElement("h4"); heading.textContent = question; card.append(heading);
  const group = document.createElement("div"); group.className = "choice-options";
  const groupName = `choice-${activeChat().id}-${messageIndex}-${Math.random().toString(36).slice(2)}`;

  options.forEach((option, optionIndex) => {
    const label = document.createElement("label"); label.className = "choice-option";
    const input = document.createElement("input"); input.type = "radio"; input.name = groupName; input.value = String(optionIndex);
    input.checked = completed ? optionIndex === selectedIndex : optionIndex === 0;
    input.disabled = completed || state.busy;
    const indicator = document.createElement("span"); indicator.className = "choice-radio"; indicator.setAttribute("aria-hidden", "true");
    const copy = document.createElement("span"); copy.className = "choice-option-copy";
    const title = document.createElement("strong"); title.textContent = option.label; copy.append(title);
    if (option.description) { const description = document.createElement("small"); description.textContent = option.description; copy.append(description); }
    label.append(input, indicator, copy); group.append(label);
  });
  card.append(group);

  const submit = document.createElement("button"); submit.type = "button"; submit.className = "choice-submit";
  submit.disabled = completed || state.busy;
  submit.textContent = completed ? `已选择：${options[selectedIndex].label}` : String(value?.submitLabel || "按这个方向继续").trim().slice(0, 80);
  if (!completed) {
    const arrow = document.createElement("span"); arrow.textContent = "→"; arrow.setAttribute("aria-hidden", "true"); submit.append(arrow);
    submit.addEventListener("click", () => {
      if (state.busy) return;
      const checked = group.querySelector('input[type="radio"]:checked');
      const optionIndex = Number(checked?.value);
      if (!Number.isInteger(optionIndex) || !options[optionIndex]) return;
      const message = activeChat().messages[messageIndex];
      if (!message || message !== sourceMessage) return;
      message.interactionSelection = optionIndex; saveChats(); renderMessages();
      el.input.value = `我选择：${options[optionIndex].label}\n请按照这个方向继续。`;
      resizeInput(); el.form.requestSubmit();
    });
  }
  card.append(submit);
  return card;
}

function copyableMessageContent(content) {
  return String(content || "").replace(/```choice\s*([\s\S]*?)```/gi, (_, raw) => {
    try {
      const value = JSON.parse(raw);
      const options = Array.isArray(value.options) ? value.options.map((option) => `- ${option.label}${option.description ? `：${option.description}` : ""}`).join("\n") : "";
      return `${value.question || "互动选择"}\n${options}`.trim();
    } catch { return ""; }
  }).trim();
}

function appendInlineMarkdown(parent, value, messageIndex) {
  const pattern = /(\[\u8d44\u6599(\d+)\])|(\[([^\]]+)\]\((https?:\/\/[^)\s]+)\))|(\*\*([^*]+)\*\*)|(__([^_]+)__)|(`([^`]+)`)|(\*([^*\n]+)\*)|(_([^_\n]+)_)/g;
  let cursor = 0; let match;
  while ((match = pattern.exec(value))) {
    if (match.index > cursor) parent.append(document.createTextNode(value.slice(cursor, match.index)));
    if (match[1]) {
      const citation = document.createElement("button"); citation.type = "button"; citation.className = "citation";
      citation.textContent = match[2]; citation.title = `查看资料 ${match[2]}`;
      citation.setAttribute("aria-label", `查看资料 ${match[2]}`);
      citation.addEventListener("click", () => revealSource(match[2], messageIndex)); parent.append(citation);
    } else if (match[3]) {
      const anchor = document.createElement("a"); anchor.href = safeHttpUrl(match[5]); anchor.target = "_blank";
      anchor.rel = "noopener noreferrer"; anchor.textContent = match[4]; parent.append(anchor);
    } else {
      const element = document.createElement(match[10] ? "code" : (match[6] || match[8] ? "strong" : "em"));
      element.textContent = match[7] || match[9] || match[11] || match[13] || match[15] || ""; parent.append(element);
    }
    cursor = pattern.lastIndex;
  }
  if (cursor < value.length) parent.append(document.createTextNode(value.slice(cursor)));
}

function revealSource(sourceId, messageIndex) {
  setSourcesOpen(true);
  window.setTimeout(() => {
    const turn = [...el.sourcesList.querySelectorAll(".source-turn")]
      .find((item) => item.dataset.messageIndex === String(messageIndex));
    if (turn) turn.open = true;
    const cards = turn ? turn.querySelectorAll(".source-card") : el.sourcesList.querySelectorAll(".source-card");
    const card = [...cards].find((item) => item.dataset.sourceId === String(sourceId));
    if (!card) return;
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.classList.remove("highlight"); requestAnimationFrame(() => card.classList.add("highlight"));
  }, 260);
}

function messageActionButton(label, handler) {
  const button = document.createElement("button"); button.type = "button"; button.textContent = label;
  button.setAttribute("aria-label", `${label}消息`);
  button.addEventListener("click", handler); return button;
}

async function copyText(value) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
  const input = document.createElement("textarea"); input.value = value; input.style.position = "fixed"; input.style.opacity = "0";
  document.body.append(input); input.select(); document.execCommand("copy"); input.remove();
}

function showTemporaryActionStatus(container, label) {
  const status = document.createElement("span"); status.className = "message-action-status"; status.textContent = label;
  container.append(status); window.setTimeout(() => status.remove(), 1200);
}

function startEditMessage(message, messageIndex, article) {
  if (state.busy || message.role !== "user") return;
  const bubble = article.querySelector(".bubble");
  const actions = article.querySelector(".message-actions");
  const editor = document.createElement("textarea"); editor.className = "message-edit-input";
  editor.value = message.content || ""; editor.rows = Math.min(10, Math.max(2, editor.value.split("\n").length));
  const controls = document.createElement("div"); controls.className = "message-edit-actions";
  const cancel = document.createElement("button"); cancel.type = "button"; cancel.textContent = "取消";
  const save = document.createElement("button"); save.type = "button"; save.className = "primary"; save.textContent = "保存并重新发送";
  cancel.addEventListener("click", renderMessages);
  save.addEventListener("click", async () => {
    if (state.busy) return;
    const revised = editor.value.trim(); if (!revised) { editor.focus(); return; }
    save.disabled = true; cancel.disabled = true;
    save.textContent = "正在保存…";
    state.busy = true; setControlsDisabled(true); el.stop.hidden = true; renderHistory();
    const chat = activeChat();
    const turn = chat.messages.slice(0, messageIndex + 1).filter((item) => item.role === "user").length;
    try { await state.recordSaves.get(chat.id); await deleteCreationBranch(chat.id, turn); }
    catch (error) { console.warn("旧创作分支清理失败：", error.message); }
    const reusableImage = message.images?.find((image) => image.dataUrl) || null;
    invalidateSummary(chat); chat.messages.splice(messageIndex); saveChats();
    el.input.value = revised; state.pendingImage = reusableImage; state.voiceQuery = false;
    if (reusableImage) renderImagePreview();
    state.busy = false; render(); resizeInput(); el.form.requestSubmit();
  });
  editor.addEventListener("keydown", (event) => {
    if (event.key === "Escape") cancel.click();
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) save.click();
  });
  controls.append(cancel, save); bubble.replaceChildren(editor, controls); actions.hidden = true;
  editor.focus(); editor.setSelectionRange(editor.value.length, editor.value.length);
}

async function deleteCreationBranch(sessionId, fromTurn) {
  const query = new URLSearchParams({ sessionId, fromTurn: String(fromTurn) });
  const response = await apiFetch(`/api/assistant/creation-records?${query}`, { method: "DELETE", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("创作记录清理失败");
  const payload = await response.json(); state.creationDataset = payload.dataset; updateProcessCount();
}

function createChat(persist = true) {
  const chat = { id: crypto.randomUUID(), title: "新会话", messages: [], createdAt: Date.now() };
  state.chats.unshift(chat); if (persist) saveChats(); return chat;
}

function invalidateSummary(chat) {
  chat.summary = null;
  state.summaryRequests.set(chat.id, (state.summaryRequests.get(chat.id) || 0) + 1);
  state.summaryLoading.delete(chat.id); state.summaryQueued.delete(chat.id); state.summaryErrors.delete(chat.id);
}

function activeChat() { return state.chats.find((chat) => chat.id === state.activeId) || state.chats[0]; }

function clearHistory() {
  if (state.busy || !confirm("确定清空全部会话记录吗？此操作无法撤销。")) return;
  if (state.storageKey) localStorage.removeItem(state.storageKey);
  state.chats = []; state.activeId = createChat(false).id;
  state.drafts.clear(); el.input.value = ""; state.voiceQuery = false;
  clearPendingImage(); setSidebarOpen(false, false); render(); resizeInput(); el.input.focus();
}

function loadChats(storageKey) {
  if (!storageKey) return [];
  try {
    const value = JSON.parse(localStorage.getItem(storageKey));
    return Array.isArray(value) ? value.filter((chat) => chat?.id && Array.isArray(chat.messages)).slice(0, 30) : [];
  } catch { return []; }
}

function saveChats() {
  if (!state.storageKey) return;
  const compact = state.chats.slice(0, 30).map((chat) => ({ ...chat, messages: chat.messages.map((message) => ({
    ...message,
    images: Array.isArray(message.images) ? message.images.map(({ name, type, sourceUrl }) => ({ name, type, sourceUrl })) : undefined,
    pending: false
  })) }));
  try { localStorage.setItem(state.storageKey, JSON.stringify(compact)); } catch { /* 空间不足不影响当前对话 */ }
}

function resizeInput() {
  el.input.style.height = "auto"; el.input.style.height = `${Math.min(el.input.scrollHeight, 130)}px`;
}
