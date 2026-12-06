"use strict";
/*
 * 统一对话首页的页面接线：布局面板 + 真实数据（集合 / 本对话文件 / 资料批次）。
 *
 * 只做 DOM 适配与取数，不改输入、数学编辑器或后端协议。数据来源：
 *   GET  /api/conversations                          会话 + 集合（conversationStore 同步）
 *   POST /api/collections                            新建集合
 *   POST /api/conversations/<id>/move                设置 / 移出集合
 *   GET  /api/conversations/<id>/attachments         本对话附件（缩略图 / 预览地址）
 *   POST /api/materials/jobs                         用本对话附件或文字整理资料
 *   GET  /api/materials/jobs?conversation_id=<id>    按对话读回批次状态
 *   GET  /api/materials/jobs/<id>                    轮询批次状态
 *   POST /api/materials/jobs/<id>/(cancel|retry|import) 停止 / 重试 / 入库已有预览
 *
 * 直接入库显示服务端回执，需要核对时打开原有核对面板。
 */
(function () {
  const $ = (selector) => document.querySelector(selector);

  const nodes = {
    root: $("#organize-workspace"),
    nav: $("#home-nav"),
    leftPanel: $("#home-history-panel"),
    rightPanel: $("#home-files-panel"),
    leftHandle: $("#home-left-handle"),
    rightHandle: $("#home-right-handle"),
    leftButton: $("#home-left-toggle"),
    rightButton: $("#home-right-toggle"),
    messages: $("#organize-messages"),
    draft: $("#draft"),
    submit: $("#organize-submit"),
    follow: $("#organize-follow"),
    followForm: $("#organize-follow-form"),
    attach: $("#home-attach-button"),
    fileInput: $("#image-input"),
    filesList: $("#home-files-list"),
    filesEmpty: $("#home-files-empty"),
    filesSummary: $("#home-files-summary"),
    collectionsList: $("#home-collections-list"),
    collectionsCount: $("#home-collections-count"),
    newCollection: $("#home-new-collection"),
    collectionSelect: $("#home-collection-select"),
    chatTitle: $("#home-chat-title"),
    chatMeta: $("#home-chat-meta"),
    batches: $("#home-chat-batches"),
    collectionBack: $("#collection-back"),
    collectionPageTitle: $("#collection-page-title"),
    collectionPageMeta: $("#collection-page-meta"),
    collectionPageNewChat: $("#collection-page-new-chat"),
    collectionPageConversations: $("#collection-page-conversations"),
    collectionPageMaterials: $("#collection-page-materials"),
  };

  let panels = null;
  let fileEntries = [];
  let filesFor = null;
  let filesSeq = 0;
  let lastConversationId = null;
  let scheduled = false;
  let emptyObserver = null;
  let listObserver = null;
  let hintObserver = null;
  let collectionsSignature = "";
  let materialsLoadSeq = 0;

  const batches = new Map(); // conversationId -> {status, jobId, job, error, attachmentIds, conversationId}
  const batchTimers = new Map();

  // ------------------------------------------------------------------ 基础工具
  function currentConversationId() {
    return typeof conversationStore !== "undefined" && conversationStore
      ? conversationStore.activeId
      : null;
  }

  function activeEntry() {
    return typeof activeConversation === "function" ? activeConversation() : null;
  }

  function activeSummary() {
    if (typeof conversationStore === "undefined" || !conversationStore) return null;
    return (conversationStore.list || []).find((item) => item.id === currentConversationId()) || null;
  }

  function collections() {
    return (typeof conversationStore !== "undefined" && conversationStore && conversationStore.collections) || [];
  }

  function collapsedCollectionSet() {
    return (typeof conversationStore !== "undefined" && conversationStore)
      ? (conversationStore.collapsedCollections || (conversationStore.collapsedCollections = new Set()))
      : new Set();
  }

  function toggleCollection(id) {
    const set = collapsedCollectionSet();
    if (set.has(id)) set.delete(id);
    else set.add(id);
    renderCollections();
  }

  function collectionPageActive() {
    return Boolean(nodes.root && nodes.root.dataset.homeCollection === "open");
  }

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function safeUrl(value) {
    const url = String(value || "");
    // 同源相对路径（/api/conversations/...）也要能加载；拒绝 //host 这类协议相对地址。
    return /^(https?:|blob:|data:image\/|\/(?!\/))/i.test(url) ? url : "";
  }

  // ------------------------------------------------------------------ 本对话文件
  function fileKindLabel(item) {
    const name = String(item.name || "");
    if (item.kind === "image") return "图片";
    if (item.kind === "pdf" || /\.pdf$/i.test(name)) return "PDF";
    if (/\.md$/i.test(name)) return "MD";
    if (item.kind === "text" || /\.txt$/i.test(name)) return "TXT";
    return "文档";
  }

  function fileMeta(item) {
    if (item.kind === "pdf") return item.page_count ? `${item.page_count} 页` : "PDF 文档";
    if (item.kind === "text") return "文字文件";
    if (item.width && item.height) return `${item.width}×${item.height}`;
    return "";
  }

  function fileEntry(item) {
    const available = Boolean(item.available) && !item.placeholder;
    const pages = typeof item.pages_url === "string" ? item.pages_url.replace("{page}", "1") : "";
    return {
      id: item.id,
      name: item.name,
      kind: item.kind === "image" ? "image" : "document",
      typeLabel: fileKindLabel(item),
      meta: fileMeta(item),
      available,
      placeholder: Boolean(item.placeholder),
      reason: item.reason || "",
      thumbnailUrl: available
        ? item.thumbnail_url || (item.kind === "image" ? item.preview_url : "")
        : "",
      url: available ? pages || item.preview_url || "" : "",
    };
  }

  function renderFileCards(entries) {
    if (!nodes.filesList) return;
    nodes.filesList.replaceChildren();
    for (const item of entries) {
      if (!item) continue;
      const card = document.createElement("article");
      card.className = "home-file-card";
      if (item.id) card.dataset.fileId = String(item.id);
      if (item.kind) card.dataset.fileKind = item.kind;
      const head = make("div", "home-file-head");
      head.append(make("span", "home-file-kind", item.typeLabel || "文档"),
        make("strong", "home-file-name", String(item.name || "未命名附件")));
      card.append(head);
      const meta = [item.meta, item.placeholder ? "仅保留占位信息" : ""].filter(Boolean).join(" · ");
      if (meta) card.append(make("small", "home-file-meta", meta));
      const thumbnail = safeUrl(item.thumbnailUrl);
      if (thumbnail) {
        const image = document.createElement("img");
        image.src = thumbnail;
        image.alt = "";
        image.loading = "lazy";
        image.addEventListener("error", () => image.remove(), { once: true });
        card.append(image);
      }
      const link = safeUrl(item.url);
      if (link) {
        const anchor = make("a", "text-button home-file-open",
          item.kind === "image" ? "查看大图" : "打开预览");
        anchor.href = link;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        card.append(anchor);
      }
      if (item.placeholder && item.reason) {
        card.append(make("p", "home-file-reason", item.reason));
      }
      nodes.filesList.append(card);
    }
    if (nodes.filesEmpty) nodes.filesEmpty.hidden = entries.length > 0;
  }

  function renderFiles() {
    if (nodes.rightPanel) {
      nodes.rightPanel.dataset.conversationId = currentConversationId() || "";
    }
    renderFileCards(Array.isArray(fileEntries) ? fileEntries : []);
    if (nodes.filesSummary) {
      const entry = activeEntry();
      const restored = Number((entry || {}).restoredImages || 0);
      const available = (fileEntries || []).filter((item) => item.available).length;
      nodes.filesSummary.textContent = available
        ? `本对话 ${available} 个文件${restored > available ? ` · 另有 ${restored - available} 张原稿图` : ""}`
        : restored
          ? `本对话已有 ${restored} 张原稿图（来自上次上传）。`
          : "";
    }
  }

  async function loadFiles(conversationId) {
    const id = conversationId || currentConversationId();
    const seq = ++filesSeq;
    if (!id) {
      fileEntries = [];
      filesFor = null;
      renderFiles();
      return;
    }
    try {
      const result = await api(`/api/conversations/${encodeURIComponent(id)}/attachments`);
      // 防异步旧数据覆盖：序号变化或对话已切换时丢弃这次结果。
      if (seq !== filesSeq || id !== currentConversationId()) return;
      fileEntries = (result.attachments || []).map(fileEntry);
      filesFor = id;
    } catch (error) {
      if (seq !== filesSeq || id !== currentConversationId()) return;
      fileEntries = [];
      filesFor = id;
    }
    renderFiles();
    renderBatches();
  }

  // ------------------------------------------------------------------ 集合
  function renderCollections() {
    if (!nodes.collectionsList) return;
    const entries = collections();
    const signature = JSON.stringify([
      entries.map((item) => [item.id, item.name, item.conversation_count]),
      currentConversationId(),
      Array.from(collapsedCollectionSet()),
    ]);
    if (signature === collectionsSignature) {
      syncCollectionSelect();
      return;
    }
    collectionsSignature = signature;
    // 集合独立于历史：即使没有历史对话，也把每个集合渲染成可展开文件夹。
    nodes.collectionsList.replaceChildren();
    if (nodes.collectionsCount) {
      nodes.collectionsCount.textContent = String(entries.length);
      nodes.collectionsCount.hidden = entries.length === 0;
    }
    nodes.collectionsList.hidden = false;
    if (!entries.length) {
      nodes.collectionsList.append(make("p", "home-panel-empty", "还没有集合"));
      syncCollectionSelect();
      return;
    }
    const items = (typeof conversationStore !== "undefined" && conversationStore)
      ? (conversationStore.list || []).filter((item) => !item.draft && !item.empty)
      : [];
    for (const collection of entries) {
      nodes.collectionsList.append(makeCollectionFolder(collection, items));
    }
    syncCollectionSelect();
  }

  function makeCollectionFolder(collection, items) {
    const folder = make("div", "home-collection-folder");
    folder.dataset.collectionId = collection.id;
    const expanded = !collapsedCollectionSet().has(collection.id);
    const row = make("div", "home-collection-row");
    const toggle = make("button", "home-collection-toggle");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.setAttribute("aria-label", `${expanded ? "收起" : "展开"}集合「${collection.name || "未命名集合"}」`);
    toggle.append(make("span", "home-collection-caret", expanded ? "▾" : "▸"));
    toggle.addEventListener("click", () => toggleCollection(collection.id));
    const name = make("button", "home-collection-name-link", String(collection.name || "未命名集合"));
    name.type = "button";
    name.title = `查看集合「${collection.name || "未命名集合"}」`;
    name.addEventListener("click", () => { void openCollectionPage(collection.id); });
    row.append(toggle, name, make("span", "home-collection-count", String(collection.conversation_count ?? 0)));
    folder.append(row);
    if (expanded) {
      const children = make("ul", "home-collection-children");
      const own = items.filter((item) => item.collection_id === collection.id);
      if (!own.length) {
        children.append(make("li", "conversation-empty", "暂无对话"));
      } else if (typeof conversationItemNode === "function") {
        for (const summary of own) children.append(conversationItemNode(summary));
      }
      folder.append(children);
    }
    return folder;
  }

  function syncCollectionSelect() {
    const select = nodes.collectionSelect;
    if (!select) return;
    const entries = collections();
    const summary = activeSummary();
    const previous = select.value;
    select.replaceChildren();
    const none = make("option", "", "未归入集合");
    none.value = "";
    select.append(none);
    for (const item of entries) {
      const option = make("option", "", String(item.name || "未命名集合"));
      option.value = item.id;
      select.append(option);
    }
    select.disabled = false;
    const wanted = summary ? summary.collection_id || "" : "";
    select.value = [...select.options].some((option) => option.value === wanted) ? wanted : "";
  }

  async function createCollection() {
    const name = window.prompt("新建集合的名称（最多 40 字）", "");
    if (name === null) return;
    const trimmed = String(name).trim();
    if (!trimmed) {
      notify("集合名称不能为空。", true, "organize");
      return;
    }
    try {
      await api("/api/collections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (typeof refreshConversations === "function") await refreshConversations();
      transientNotice(`已创建集合「${trimmed}」。`);
    } catch (error) {
      notify(error.message, true, "organize");
    }
  }

  // ------------------------------------------------------------------ 集合页
  async function openCollectionPage(collectionId) {
    if (!collectionId) return;
    const collection = collections().find((item) => item.id === collectionId);
    if (!collection) return;
    if (typeof conversationStore !== "undefined" && conversationStore) {
      conversationStore.collectionPageId = collectionId;
    }
    // 集合页是主页对话区里的一种模式：侧栏保持可用，历史侧栏按钮只切侧栏、不离开集合页。
    if (nodes.root) nodes.root.dataset.homeCollection = "open";
    if (nodes.chatTitle) nodes.chatTitle.textContent = collection.name || "未命名集合";
    if (nodes.chatMeta) nodes.chatMeta.textContent = "集合";
    renderCollectionPage();
  }

  function closeCollectionPage() {
    if (typeof conversationStore !== "undefined" && conversationStore) {
      conversationStore.collectionPageId = null;
    }
    if (nodes.root) delete nodes.root.dataset.homeCollection;
    updateChatHeader();
  }

  function renderCollectionPage() {
    if (!nodes.collectionPageConversations) return;
    const collectionId = (typeof conversationStore !== "undefined" && conversationStore)
      ? conversationStore.collectionPageId
      : null;
    if (!collectionId) return;
    const collection = collections().find((item) => item.id === collectionId);
    if (!collection) return;
    if (nodes.collectionPageTitle) nodes.collectionPageTitle.textContent = collection.name || "未命名集合";
    const conversations = (typeof conversationStore !== "undefined" && conversationStore)
      ? (conversationStore.list || []).filter((item) => !item.draft && !item.empty && item.collection_id === collectionId)
      : [];
    if (nodes.collectionPageMeta) {
      nodes.collectionPageMeta.textContent = conversations.length ? `本集合有 ${conversations.length} 个对话` : "还没有对话";
    }
    nodes.collectionPageConversations.replaceChildren();
    if (!conversations.length) {
      nodes.collectionPageConversations.append(make("p", "home-panel-empty", "这个集合还没有对话"));
    } else {
      const ul = make("ul", "collection-page-list");
      if (typeof conversationItemNode === "function") {
        for (const summary of conversations) ul.append(conversationItemNode(summary));
      }
      nodes.collectionPageConversations.append(ul);
    }
    if (nodes.collectionPageMaterials) {
      nodes.collectionPageMaterials.replaceChildren();
      if (collectionPageActive()) void loadCollectionMaterials(conversations, collectionId);
    }
  }

  async function loadCollectionMaterials(conversations, collectionId) {
    if (!nodes.collectionPageMaterials) return;
    const box = nodes.collectionPageMaterials;
    const seq = ++materialsLoadSeq;
    box.replaceChildren();
    let shown = false;
    for (const summary of conversations) {
      if (seq !== materialsLoadSeq) return;
      if ((typeof conversationStore !== "undefined" && conversationStore) && conversationStore.collectionPageId !== collectionId) return;
      let result;
      try {
        result = await api(`/api/conversations/${encodeURIComponent(summary.id)}/attachments`);
      } catch (error) {
        continue;
      }
      if (seq !== materialsLoadSeq) return;
      if ((typeof conversationStore !== "undefined" && conversationStore) && conversationStore.collectionPageId !== collectionId) return;
      const available = (result.attachments || []).filter((item) => item.available && !item.placeholder);
      if (!available.length) continue;
      shown = true;
      const group = make("section", "collection-material-group");
      group.append(make("h3", "", summary.title || "新对话"));
      for (const item of available) group.append(renderCollectionFileCard(item));
      box.append(group);
    }
    if (seq !== materialsLoadSeq) return;
    if (!shown) box.append(make("p", "home-panel-empty", "这个集合还没有可查看的资料"));
  }

  function renderCollectionFileCard(item) {
    const card = make("article", "home-file-card");
    const head = make("div", "home-file-head");
    head.append(
      make("span", "home-file-kind", fileKindLabel(item)),
      make("strong", "home-file-name", String(item.name || "未命名附件"))
    );
    card.append(head);
    const meta = fileMeta(item);
    if (meta) card.append(make("small", "home-file-meta", meta));
    const url = safeUrl(item.preview_url || (item.kind === "image" ? item.thumbnail_url : ""));
    if (url) {
      const anchor = make("a", "text-button home-file-open", item.kind === "image" ? "查看大图" : "打开预览");
      anchor.href = url;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      card.append(anchor);
    }
    return card;
  }

  // ------------------------------------------------------------------ 资料批次
  // 这一轮提交的文字里哪些是“资料内容”、哪些只是“把这页入库”这类指令。
  // 只有指令的请求保持等待补资料；随本轮一起提交的题目直接进预览，不让用户重复粘贴。
  const INTAKE_VERBS = "(?:直接\\s*)?(?:整理(?:后|并|好|完)?\\s*)?(?:直接\\s*)?(?:入库|(?:导入|录入|收录|添加)(?:到)?(?:资料库|题库)?|上传|保存到题库|保存|存进题库|存到题库|存入题库|放进题库|放到题库|(?:先|只)?预览|整理成题目|整理一下)";
  const INTAKE_NOUNS = "学习资料|资料|练习册|试卷|习题册|题目|这些题|这道题|这页题|这页|这批|这份|PDF|TXT|附件|文件|文档|图片|截图";
  const INTAKE_NOUN_PHRASE = `(?:这|那)?\\s*(?:一|1)?\\s*(?:份|页|些|批|本|个|张)?\\s*(?:${INTAKE_NOUNS})`;
  const INTAKE_VERB_FIRST = `(?:${INTAKE_VERBS})\\s*(?:${INTAKE_NOUN_PHRASE})?`;
  const INTAKE_NOUN_FIRST =
    `(?:把|将)?\\s*(?:${INTAKE_NOUN_PHRASE})?\\s*(?:都|全部)?\\s*(?:${INTAKE_VERBS})`;
  const INTAKE_ONLY_LINE = new RegExp(
    `^(?:不用核对[，,]\\s*)?(?:请|帮我|麻烦|我想|我要)*\\s*(?:${INTAKE_NOUN_FIRST}|${INTAKE_VERB_FIRST})\\s*(?:吧|呢|一下|好吗)?\\s*[。.!！?？]?$`, "i"
  );
  const TRAILING_INTAKE = new RegExp(
    `(?:^|(?<=[\\s，,。；;]))(?:请|帮我|麻烦|我){0,3}\\s*(?:${INTAKE_NOUN_FIRST}|${INTAKE_VERB_FIRST})\\s*[。.!！]?$`, "i"
  );

  function materialTextFromTurn(text) {
    const raw = String(text || "").trim();
    if (!raw) return "";
    const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const kept = lines.filter((line) => !INTAKE_ONLY_LINE.test(line));
    let joined = kept.join("\n").trim();
    if (!joined) return "";
    joined = joined.replace(TRAILING_INTAKE, "").trim();
    if (!joined) return "";
    const substance = joined.replace(/\s+/g, "");
    // 太短又没有任何题目特征（数字/公式符号）的句子当作闲聊，不作资料。
    if (substance.length < 6 && !/[=+\-*/^√∑∫×÷$\\]|\d/.test(substance)) return "";
    return joined;
  }

  const BATCH_LABELS = {
    pending: "等待创建预览",
    submitting: "正在提交…",
    queued: "排队中",
    running: "正在整理…",
    ready: "预览可核对",
    imported: "已入库",
    failed: "整理失败",
    cancelled: "已停止",
  };

  // 入库回执：确认成功（题库已写入）后，首页的批次卡要显示可信的新增 / 去重数。
  // 批次在确认后会被资料页移除，所以回执另存一份，刷新或重启后仍能读回。
  function receiptKey(conversationId) {
    return `home-material-import:${conversationId}`;
  }

  function readReceipt(conversationId) {
    if (!conversationId) return null;
    try {
      const raw = window.localStorage && window.localStorage.getItem(receiptKey(conversationId));
      if (!raw) return null;
      const value = JSON.parse(raw);
      return value && typeof value === "object" ? value : null;
    } catch (error) {
      return null;
    }
  }

  function writeReceipt(conversationId, receipt) {
    if (!conversationId) return;
    try {
      if (window.localStorage) window.localStorage.setItem(receiptKey(conversationId), JSON.stringify(receipt));
    } catch (error) {
      /* 本地存储不可用时只保留当前会话内的回执 */
    }
  }

  function clearReceipt(conversationId) {
    if (!conversationId) return;
    try {
      if (window.localStorage) window.localStorage.removeItem(receiptKey(conversationId));
    } catch (error) {
      /* 忽略 */
    }
  }

  function batchOf(conversationId) {
    return conversationId ? batches.get(conversationId) || null : null;
  }

  function setBatch(conversationId, patch) {
    if (!conversationId) return;
    const current = batches.get(conversationId) || { conversationId, attachmentIds: [] };
    const next = { ...current, ...patch, conversationId };
    batches.set(conversationId, next);
    if (conversationId === currentConversationId()) renderBatches();
    return next;
  }

  function renderBatches() {
    const box = nodes.batches;
    if (!box) return;
    const id = currentConversationId();
    const batch = batchOf(id);
    box.replaceChildren();
    if (!batch || !id) {
      box.hidden = true;
      return;
    }
    const job = batch.job || null;
    const receipt = batch.receipt || {};
    const count = Number(job && job.count ? job.count : 0);
    const added = Number(receipt.added || 0);
    const duplicates = Number(receipt.duplicates || 0);
    // 一道题都没整理出来时不摆批次卡片：零条结果没有可核对的内容，只会挤占对话。
    if ((batch.status === "ready" || batch.status === "imported") && count < 1 && added < 1 && duplicates < 1) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const collapsed = Boolean(batch.collapsed);
    const card = make("section", collapsed ? "home-batch-card is-collapsed" : "home-batch-card");
    card.dataset.batchStatus = batch.status || "pending";
    const head = make("header", "home-batch-head");
    const toggle = make("button", "text-button home-batch-toggle", collapsed ? "展开" : "收起");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.addEventListener("click", () => {
      setBatch(id, { collapsed: !Boolean((batchOf(id) || {}).collapsed) });
    });
    head.append(make("strong", "home-batch-title", "练习资料"),
      make("span", "home-batch-state", batch.status === "pending" && batch.directImport
        ? "等待资料" : BATCH_LABELS[batch.status] || "处理中"),
      toggle);
    card.append(head);
    const body = make("div", "home-batch-body");
    if (job && job.source) body.append(make("p", "home-batch-note", `来源：${job.source}`));
    if (job && job.status === "ready") {
      body.append(make("p", "home-batch-note",
        `已整理 ${count} 道题，尚未入库；核对来源、题目和答案后再确认。`));
    } else if (batch.status === "imported") {
      body.append(make("p", "home-batch-note",
        `${batch.directImport ? "已入库" : "已确认入库"}：新增 ${added} 道题${duplicates ? `，${duplicates} 道相同原题未重复写入` : ""}。可在练习资料里查看。`));
    } else if (batch.status === "pending") {
      body.append(make("p", "home-batch-note",
        batch.directImport ? "可以上传文件、粘贴题目，或使用本对话已上传的文件入库。"
          : batch.materialText
          ? "用这条对话里的附件或本轮提交的文字创建预览；确认前不会写入题库。"
          : "用这条对话里的附件创建预览；如果这轮只说了“入库”，把题目贴进输入框也能直接创建。确认前不会写入题库。"));
    }
    if (batch.error) body.append(make("p", "home-batch-error", batch.error));
    const actions = make("div", "home-batch-actions");
    const addButton = (label, variant, handler, disabled) => {
      const button = make("button", `${variant || "text-button"} home-batch-button`, label);
      button.type = "button";
      button.disabled = Boolean(disabled);
      button.addEventListener("click", () => { void handler(button); });
      actions.append(button);
      return button;
    };
    if (batch.status === "pending") {
      const available = filesFor === id ? fileEntries.filter((item) => item.available && item.id) : [];
      addButton(batch.directImport ? "整理本对话文件并入库" : "从本对话文件创建预览", "button secondary small", async (button) => {
        if (!available.length) {
          notify("这条对话还没有可复用的附件。", true, "organize");
          return;
        }
        button.disabled = true;
        await createBatch(id, { attachmentIds: available.map((item) => item.id) });
      }, !available.length);
      addButton(batch.directImport ? "整理输入框文字并入库" : "只用输入框文字创建预览", "button quiet small", async (button) => {
        // 优先用本轮已提交的文字（发送后草稿可能已清空），没有再用输入框里的内容。
        const current = batchOf(id) || {};
        const text = current.materialText || (nodes.draft ? nodes.draft.value.trim() : "");
        if (!text) {
          notify("输入框里还没有文字；请先粘贴或输入题目。", true, "organize");
          return;
        }
        button.disabled = true;
        await createBatch(id, { text });
      }, !((batchOf(id) || {}).materialText || (nodes.draft && nodes.draft.value.trim())));
    }
    if (["submitting", "queued", "running"].includes(batch.status)) {
      addButton("停止", "button quiet small", async () => {
        if (job && job.id) await actOnBatch(id, "cancel");
      }, !job || !job.id);
    }
    if (batch.status === "ready") {
      addButton("打开核对", "button primary small", async () => { openBatch(job && job.id); }, !job || !job.id);
    }
    if (batch.status === "imported") {
      addButton("打开题库", "button secondary small", async () => {
        if (typeof showView === "function") showView("materials");
        if (batch.directImport && typeof loadMaterials === "function") await loadMaterials();
      });
    }
    if (["failed", "cancelled"].includes(batch.status)) {
      addButton("重试这批", "button secondary small", async () => { await actOnBatch(id, "retry"); }, !job || !job.id);
      addButton(batch.directImport ? "重新选择资料" : "重新创建预览", "text-button", async () => {
        setBatch(id, { status: "pending", job: null, error: "" });
      });
    }
    body.append(actions);
    card.append(body);
    box.append(card);
  }

  async function createBatch(conversationId, options) {
    const id = conversationId || currentConversationId();
    if (!id) return;
    const attachmentIds = (options && options.attachmentIds) || [];
    const text = (options && options.text) || "";
    const { directImport, pageRange } = batchOf(id) || {};
    clearReceipt(id); // 新批次开始后，上一条“已入库”回执不再代表当前状态。
    const submitted = setBatch(id, { status: "submitting", attachmentIds, job: null, error: "", conversationId: id });
    try {
      const body = {
        conversation_id: id,
        ...(attachmentIds.length ? { attachment_ids: attachmentIds } : {}),
        ...(text ? { text } : {}),
        ...(pageRange ? { page_range: pageRange } : {}),
        ...(directImport ? { direct_import: true } : {}),
        ...(options && options.source ? { source: options.source } : {}),
      };
      const result = await api("/api/materials/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (batchOf(id) === submitted) updateBatchJob(id, result.job);
    } catch (error) {
      if (batchOf(id) === submitted) setBatch(id, { status: "failed", error: error.message });
    }
  }

  function updateBatchJob(id, job) {
    if (job.status === "imported" && job.receipt) {
      const alreadyShown = batchOf(id)?.receipt?.jobId === job.id;
      const receipt = { ...job.receipt, jobId: job.id, source: job.source, directImport: true };
      setBatch(id, { status: job.status, job, receipt, error: "", directImport: true });
      writeReceipt(id, receipt);
      if (!alreadyShown && typeof loadMaterials === "function") void loadMaterials();
      return;
    }
    setBatch(id, {
      status: job.status, job, error: job.error || "",
      directImport: Boolean(job.direct_import),
      attachmentIds: job.attachment_ids || [],
    });
    if (job.status === "queued" || job.status === "running") schedulePoll(id);
  }

  function schedulePoll(conversationId) {
    const existing = batchTimers.get(conversationId);
    if (existing) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      batchTimers.delete(conversationId);
      void pollBatch(conversationId);
    }, 1200);
    batchTimers.set(conversationId, timer);
  }

  async function pollBatch(conversationId) {
    const batch = batchOf(conversationId);
    if (!batch || !batch.job || !batch.job.id) return;
    try {
      const result = await api(`/api/materials/jobs/${encodeURIComponent(batch.job.id)}`);
      if (batchOf(conversationId)?.job?.id === batch.job.id) updateBatchJob(conversationId, result.job);
    } catch (error) {
      if (batchOf(conversationId)?.job?.id !== batch.job.id) return;
      if (error.status === 404) {
        setBatch(conversationId, { status: "failed", error: "资料任务已过期，请重新提交。" });
      } else {
        schedulePoll(conversationId);
      }
    }
  }

  async function actOnBatch(conversationId, action) {
    const batch = batchOf(conversationId);
    if (!batch || !batch.job || !batch.job.id) return;
    try {
      const result = await api(`/api/materials/jobs/${encodeURIComponent(batch.job.id)}/${action}`, { method: "POST" });
      const job = result.job || batch.job;
      if (batchOf(conversationId)?.job?.id === batch.job.id) updateBatchJob(conversationId, job);
    } catch (error) {
      setBatch(conversationId, { error: error.message });
    }
  }

  async function loadBatches(conversationId) {
    const id = conversationId || currentConversationId();
    if (!id) return;
    try {
      const result = await api(`/api/materials/jobs?conversation_id=${encodeURIComponent(id)}`);
      const job = (result.jobs || [])[0];
      if (!job) {
        // 确认入库后资料页会移除该批次；这时按本地保存的回执显示「已入库」，
        // 不再保留旧的 ready 卡片（否则会误显示“尚未入库”）。
        const receipt = readReceipt(id);
        if (receipt && !(batchOf(id) && batchOf(id).job)) {
          setBatch(id, { status: "imported", receipt, job: null, error: "", attachmentIds: [],
            directImport: Boolean(receipt.directImport) });
        }
        return;
      }
      if (batches.has(id) && job.id !== (batchOf(id).job || {}).id) return;
      updateBatchJob(id, job);
    } catch (error) {
      /* 批次列表暂不可用时不虚构状态；卡片保持空白。 */
    }
  }

  // 资料页确认入库成功后，把当前对话的卡片换成可信回执（新增 / 去重数）。
  function onMaterialImported(detail) {
    const info = detail || {};
    const jobId = info.jobId || "";
    let conversationId = null;
    for (const [id, batch] of batches.entries()) {
      if (jobId && batch.job && batch.job.id === jobId) {
        conversationId = id;
        break;
      }
    }
    if (!conversationId) conversationId = currentConversationId();
    if (!conversationId) return;
    const receipt = {
      jobId,
      source: info.source || "",
      added: Number(info.added || 0),
      duplicates: Number(info.duplicates || 0),
      at: new Date().toISOString(),
    };
    setBatch(conversationId, { status: "imported", receipt, job: null, error: "", directImport: false });
    writeReceipt(conversationId, receipt);
  }

  function openBatch(jobId) {
    if (!jobId) return;
    if (typeof showView === "function") showView("materials");
    if (typeof openMaterialJob === "function") void openMaterialJob(jobId, true);
  }

  async function importCurrentPreview(id, job) {
    setBatch(id, { status: "submitting", directImport: true, error: "" });
    try {
      const result = await api(`/api/materials/jobs/${encodeURIComponent(job.id)}/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversation_id: id, confirmed: true }),
      });
      if (batchOf(id)?.job?.id === job.id) updateBatchJob(id, result.job);
    } catch (error) {
      if (batchOf(id)?.job?.id === job.id) {
        setBatch(id, { status: "ready", directImport: false, error: error.message });
      }
    }
  }

  function handleUnifiedIntake(intake, conversationId, text) {
    if (!intake) return;
    const id = conversationId || currentConversationId();
    if (!id) return;
    const prepare = intake.prepare || {};
    const payload = prepare.json || {};
    const directImport = intake.auto_write === true;
    const attachmentIds = Array.isArray(payload.attachment_ids) ? payload.attachment_ids.slice() : [];
    if (typeof panels === "object" && panels && panels.getState().right.open) void loadFiles(id);
    // 本轮随消息一起提交的题目文字直接建预览；纯“把这页入库”这类指令不当作题目。
    const materialText = attachmentIds.length ? "" : materialTextFromTurn(text);
    const previous = batchOf(id);
    if (directImport && !attachmentIds.length && !materialText && previous?.status === "ready" && previous.job) {
      void importCurrentPreview(id, previous.job);
      return;
    }
    setBatch(id, {
      status: "pending",
      attachmentIds,
      job: null,
      error: "",
      conversationId: id,
      materialText,
      directImport,
      pageRange: payload.page_range || "",
    });
    if (attachmentIds.length) {
      void createBatch(id, { attachmentIds });
    } else if (materialText) {
      void createBatch(id, { text: materialText });
    } else if (filesFor !== id) {
      void loadFiles(id);
    }
  }

  // ------------------------------------------------------------------ 会话切换 / 标题
  function updateChatHeader() {
    if (collectionPageActive()) return; // 集合页标题由 openCollectionPage 设置，不被会话切换覆盖。
    let title = "新对话";
    const active = activeSummary();
    if (active && active.title) title = active.title;
    if (nodes.chatTitle) nodes.chatTitle.textContent = title;
    if (nodes.chatMeta) {
      const count = typeof state !== "undefined" && state.chats && state.chats.organize
        ? state.chats.organize.length
        : 0;
      const entry = activeEntry();
      const batch = batchOf(currentConversationId());
      const parts = [];
      if (entry && entry.busy) parts.push("正在处理");
      else if (count) parts.push(`${count} 条消息`);
      if (batch && ["submitting", "queued", "running"].includes(batch.status)) parts.push("资料整理中");
      else if (batch && batch.status === "ready") parts.push("资料待核对");
      nodes.chatMeta.textContent = parts.join(" · ");
    }
  }

  function syncEmptyState() {
    if (!nodes.root || !nodes.messages) return;
    const empty = nodes.messages.querySelector(".message") ? "false" : "true";
    const changed = nodes.root.dataset.homeEmpty !== empty;
    nodes.root.dataset.homeEmpty = empty;
    // 首条消息到达时滚动区才拿到高度，此时补一次贴底，回答不会停在顶部。
    if (changed && empty === "false") {
      const scroller = document.getElementById("home-chat-scroll");
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    }
    updateChatHeader();
  }

  function syncConversation() {
    const id = currentConversationId();
    if (id !== lastConversationId) {
      lastConversationId = id;
      // 附件与批次必须跟随对话：切换后先清空，再按新对话重新取数。
      fileEntries = [];
      filesFor = null;
      filesSeq += 1;
      if (panels) panels.collapseFiles();
      renderFiles();
      if (id) {
        void loadFiles(id);
        void loadBatches(id);
      }
    }
    renderCollections();
    renderCollectionPage();
    renderBatches();
    updateChatHeader();
    syncEmptyState();
  }

  function scheduleConversationSync() {
    if (scheduled) return;
    scheduled = true;
    Promise.resolve().then(() => {
      scheduled = false;
      syncConversation();
    });
  }

  function closeLeftDrawer() {
    if (!panels || !nodes.leftButton) return;
    const state = panels.getState();
    if (state.layout === "narrow" && state.left.open) nodes.leftButton.click();
  }

  // ------------------------------------------------------------------ 发送
  function hasPendingFiles() {
    return typeof intake !== "undefined" && intake
      ? intake.queue.some((item) => !item.read)
      : false;
  }

  function useFollowupRoute() {
    const messages = typeof state !== "undefined" && state.chats && state.chats.organize;
    return Boolean(messages && messages.length) && !hasPendingFiles();
  }

  function clearDraftAfterSend() {
    if (!nodes.draft) return;
    nodes.draft.value = "";
    try {
      nodes.draft.setSelectionRange(0, 0);
    } catch (error) {
      /* 部分输入类型不支持 setSelectionRange */
    }
    if (typeof updateDraft === "function") updateDraft();
  }

  function sendDraftAsFollowup() {
    if (!nodes.draft || !nodes.follow) return;
    const text = nodes.draft.value;
    if (!text.trim()) return;
    if (typeof submitQueuedDraft !== "function") return;
    // 后续对话仍复用既有排队、取消、重试与按对话路由；这里只借用隐藏的 follow 输入框。
    nodes.follow.value = text;
    submitQueuedDraft("organize");
    const accepted = nodes.follow.value === "";
    if (!accepted) nodes.follow.value = "";
    if (accepted) {
      clearDraftAfterSend();
      if (typeof focusDraftEditor === "function") focusDraftEditor();
    }
  }

  function openMaterialLibrary() {
    if (typeof setMaterialStage === "function") {
      try {
        setMaterialStage("library");
      } catch (error) {
        /* 资料脚本未就绪时保持默认 */
      }
    }
    const area = $("#materials-import-area");
    if (area) area.hidden = true;
  }

  // ------------------------------------------------------------------ 初始化
  function init() {
    if (!nodes.root || !nodes.nav || !nodes.leftPanel || !nodes.rightPanel ||
        !nodes.leftHandle || !nodes.rightHandle || !nodes.leftButton ||
        !nodes.rightButton || !window.homePanels) {
      return;
    }
    try {
      panels = window.homePanels.create({
        root: nodes.root,
        nav: nodes.nav,
        leftPanel: nodes.leftPanel,
        rightPanel: nodes.rightPanel,
        leftHandle: nodes.leftHandle,
        rightHandle: nodes.rightHandle,
        leftButton: nodes.leftButton,
        rightButton: nodes.rightButton,
        leftOpen: true,
        rightOpen: false,
      });
    } catch (error) {
      if (window.console) window.console.error("首页面板初始化失败：", error);
      return;
    }

    // 品牌入口与顶部工具条保持原页面语义；进入主页时文件面板回到收起状态。
    document.querySelectorAll(".home-history-brand").forEach((brand) => {
      brand.addEventListener("click", () => {
        if (panels) panels.collapseFiles();
        closeLeftDrawer();
      });
    });

    if (nodes.attach && nodes.fileInput) {
      nodes.attach.addEventListener("click", () => nodes.fileInput.click());
    }

    if (nodes.draft) {
      nodes.draft.addEventListener("keydown", (event) => {
        if (event.isComposing) return;
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
          event.preventDefault();
          if (nodes.submit && !nodes.submit.disabled) nodes.submit.click();
        }
      });
    }

    if (nodes.submit) {
      // 有历史消息且没有新附件时，把同一 #draft 的后续问题交给现有对话队列；
      // 首轮 / 带新文件时仍走原来的整理与附件准备流程。
      nodes.submit.addEventListener("click", (event) => {
        if (!useFollowupRoute()) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        sendDraftAsFollowup();
      }, true);
    }

    const closeFiles = $("#home-files-close");
    if (closeFiles && panels) {
      closeFiles.addEventListener("click", () => panels.collapseFiles());
    }
    const closeHistory = $("#home-history-close");
    if (closeHistory && nodes.leftButton) {
      closeHistory.addEventListener("click", () => nodes.leftButton.click());
    }

    // 窄屏抽屉一次只铺开一侧，避免左右抽屉相互遮盖；宽屏仍保持两侧独立。
    nodes.leftButton.addEventListener("click", () => {
      if (!panels || panels.getState().layout !== "narrow") return;
      if (panels.getState().right.open) panels.collapseFiles();
    }, true);
    nodes.rightButton.addEventListener("click", () => {
      if (!panels) return;
      if (panels.getState().layout === "narrow" && panels.getState().left.open) nodes.leftButton.click();
      // 打开文件面板时按当前对话重取一次，保证切换 / 重启后归属正确。
      void loadFiles(currentConversationId());
    }, true);

    const conversationList = $("#conversation-list");
    if (conversationList) {
      conversationList.addEventListener("click", (event) => {
        const open = event.target.closest && event.target.closest(".conversation-open");
        if (open) {
          if (panels) panels.collapseFiles();
          closeLeftDrawer();
        }
      }, true);
      if (window.MutationObserver) {
        listObserver = new MutationObserver(scheduleConversationSync);
        listObserver.observe(conversationList, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["class", "data-conversation-id"],
        });
      }
    }

    const newChat = $("#new-conversation");
    if (newChat) {
      newChat.addEventListener("click", () => {
        closeCollectionPage();
        if (panels) panels.collapseFiles();
        closeLeftDrawer();
      }, true);
    }

    if (nodes.messages && window.MutationObserver) {
      emptyObserver = new MutationObserver(() => {
        syncEmptyState();
        // 一轮结束后资料附件可能变化：右侧面板打开时顺手刷新。
        if (panels && panels.getState().right.open) void loadFiles(currentConversationId());
      });
      emptyObserver.observe(nodes.messages, { childList: true, subtree: true });
    }
    const restoredHint = $("#intake-restored-hint");
    if (restoredHint && window.MutationObserver) {
      hintObserver = new MutationObserver(() => {
        renderFiles();
        if (panels && panels.getState().right.open) void loadFiles(currentConversationId());
      });
      hintObserver.observe(restoredHint, {
        childList: true,
        attributes: true,
        attributeFilter: ["hidden"],
      });
    }

    document.querySelectorAll(".nav-item").forEach((button) => {
      button.addEventListener("click", () => {
        if (panels) panels.collapseFiles();
        if (button.dataset.view !== "organize") closeLeftDrawer();
        if (button.dataset.view === "materials") {
          window.setTimeout(openMaterialLibrary, 0);
        }
      });
    });

    window.addEventListener("hashchange", () => {
      if (location.hash === "#materials") window.setTimeout(openMaterialLibrary, 0);
      if (location.hash === "#organize" && panels) panels.collapseFiles();
    });

    if (nodes.newCollection) nodes.newCollection.addEventListener("click", () => void createCollection());
    if (nodes.collectionBack) {
      nodes.collectionBack.addEventListener("click", () => {
        closeCollectionPage();
      });
    }
    if (nodes.collectionPageNewChat) {
      nodes.collectionPageNewChat.addEventListener("click", () => {
        const collectionId = (typeof conversationStore !== "undefined" && conversationStore)
          ? conversationStore.collectionPageId
          : null;
        if (!collectionId) return;
        closeCollectionPage();
        if (typeof newConversation === "function") void newConversation(collectionId);
      });
    }
    window.addEventListener("home-material-imported", (event) => onMaterialImported(event.detail));
    if (nodes.collectionSelect) {
      nodes.collectionSelect.addEventListener("change", () => {
        const id = currentConversationId();
        const value = nodes.collectionSelect.value;
        if (!id) return;
        if (typeof moveConversationToCollection === "function") {
          void moveConversationToCollection(id, value).then((ok) => {
            // 失败时按现有缓存恢复旧归属；切换对话后旧请求不得覆盖新对话的下拉。
            if (!ok && currentConversationId() === id) syncCollectionSelect();
          });
        }
      });
    }

    // 只绑定 #source-panel 里真正可见的对话模型下拉；隐藏的 #organize-follow-form 里
    // chat-composer.js 也会追加同标识的 select，用 document.querySelector 会绑错。
    const modelSelect = document.querySelector('#source-panel [data-chat-model="organize"]');
    if (modelSelect && typeof changeChatModel === "function") {
      modelSelect.addEventListener("change", () => changeChatModel(modelSelect));
    }
    if (typeof syncChatModels === "function" && typeof state !== "undefined") {
      syncChatModels(state.chatModel);
    }

    syncEmptyState();
    renderCollections();
    renderFiles();
    renderBatches();
    syncConversation();
    if (location.hash === "#materials") window.setTimeout(openMaterialLibrary, 0);

    window.addEventListener("pagehide", (event) => {
      // 进入往返缓存（bfcache）时页面还会回来，不能销毁；真正离开时再清理。
      if (event.persisted) return;
      if (panels) panels.destroy();
    });

    window.homeUnifiedIntake = handleUnifiedIntake;
    window.homeUi = {
      panels,
      renderFiles: function (entries) {
        fileEntries = Array.isArray(entries) ? entries.slice() : [];
        filesFor = currentConversationId();
        renderFiles();
      },
      renderCollections: function () {
        collectionsSignature = "";
        renderCollections();
      },
      refreshData: function () {
        collectionsSignature = "";
        renderCollections();
        renderBatches();
      },
      refreshFiles: function () {
        return loadFiles(currentConversationId());
      },
      refreshBatches: function () {
        return loadBatches(currentConversationId());
      },
      refreshConversation: syncConversation,
      closeCollectionPage: closeCollectionPage,
      destroy: function () {
        if (emptyObserver) emptyObserver.disconnect();
        if (listObserver) listObserver.disconnect();
        if (hintObserver) hintObserver.disconnect();
        emptyObserver = listObserver = hintObserver = null;
        for (const timer of batchTimers.values()) window.clearTimeout(timer);
        batchTimers.clear();
        if (panels) panels.destroy();
      },
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
