import { bindEffortSlider, effortLabel, effortSliderHTML, modelEfforts } from "./model-effort.js";

export function mountAssistant({ taskID, cwd, api, renderMarkdown, readAttachments, thinkingHTML, applyExecutionStep, executionCommandsHTML, escapeHTML }) {
  const widget = document.createElement("aside");
  widget.className = "assistant-widget";
  widget.innerHTML = `
    <button type="button" class="assistant-launch" aria-label="打开 Codex 助手" aria-controls="assistantPanel" aria-expanded="false">✦</button>
    <section id="assistantPanel" class="assistant-panel" aria-label="Codex 助手" hidden>
      <header><strong>Codex 助手</strong><button type="button" data-history hidden>历史会话</button><button type="button" data-reset>新对话</button><button type="button" data-close aria-label="收起助手">×</button></header>
      <div class="assistant-messages" role="log" aria-label="对话消息" hidden></div>
      <div class="assistant-history" aria-label="历史会话列表"></div>
      <form class="assistant-composer" hidden>
        <div class="assistant-attachments"></div>
        <textarea rows="1" aria-label="消息" placeholder="给 Codex 发送消息"></textarea>
        <div class="assistant-toolbar">
          <button type="button" data-attach aria-label="添加图片" title="添加图片">＋</button>
          <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden>
          <div class="assistant-settings">
            <button type="button" data-settings-trigger aria-controls="assistantSettings" aria-expanded="false">GPT-6.2 Sol · 轻度</button>
            <div id="assistantSettings" class="assistant-settings-panel" hidden>
              <button type="button" class="assistant-model-select" data-model-trigger aria-controls="assistantModelList" aria-expanded="false">GPT-6.2 Sol</button>
              <div id="assistantModelList" class="assistant-model-list" aria-label="模型列表" hidden></div>
              <select aria-label="模型" data-model hidden><option value="gpt-6.2-sol">GPT-6.2 Sol</option></select>
              <div class="assistant-effort" hidden></div>
            </div>
          </div>
          <button type="submit" aria-label="发送消息" title="发送消息">↑</button>
        </div>
      </form>
    </section>`;
  document.body.append(widget);
  const lifetime = new AbortController();
  widget.querySelector("header strong").title = cwd;
  const find = (selector) => widget.querySelector(selector);
  const launcher = find(".assistant-launch");
  const panel = find(".assistant-panel");
  const list = find(".assistant-messages");
  const form = find("form");
  const input = find("textarea");
  const fileInput = find('input[type="file"]');
  const send = find('[type="submit"]');
  const reset = find("[data-reset]");
  const historyButton = find("[data-history]");
  const historyList = find(".assistant-history");
  const model = find("[data-model]");
  const modelTrigger = find("[data-model-trigger]");
  const modelList = find("#assistantModelList");
  const effortControl = find(".assistant-effort");
  const settings = find(".assistant-settings");
  const settingsPanel = find("#assistantSettings");
  const settingsTrigger = find("[data-settings-trigger]");
  let reasoningEffort = "low";
  const previews = find(".assistant-attachments");
  let models;
  let session = "";
  let loadingHistory = false;
  let running;
  let attachments = [];

  let position;
  let drag;
  let resizedBox;
  const margin = 8;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  let suppressClick = false;
  const positionKey = "workflow.assistantPosition";
  const openKey = "workflow.assistantOpen." + taskID;
  try {
    const saved = JSON.parse(localStorage.getItem(positionKey));
    if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) position = saved;
  } catch {
    // The launcher can still be moved when storage is unavailable.
  }

  function placeWidget() {
    if (position) {
      position.x = Math.max(0, Math.min(position.x, innerWidth - launcher.offsetWidth));
      position.y = Math.max(0, Math.min(position.y, innerHeight - launcher.offsetHeight));
      Object.assign(widget.style, { left: `${position.x}px`, top: `${position.y}px`, right: "auto", bottom: "auto" });
    }
    if (panel.hidden) return;
    const anchor = launcher.getBoundingClientRect();
    const gap = 10;
    const above = anchor.top - margin - gap;
    const below = innerHeight - anchor.bottom - margin - gap;
    const openAbove = above >= Math.min(570, innerHeight - 100) || above >= below;
    if (resizedBox) {
      const width = Math.min(resizedBox.width, innerWidth - 2 * margin);
      const height = Math.min(resizedBox.height, openAbove ? above : below);
      const left = clamp(anchor.left + resizedBox.x, margin, innerWidth - width - margin);
      const top = openAbove ? anchor.top - gap - height
        : clamp(anchor.top + resizedBox.bottom - height, anchor.bottom + gap, innerHeight - height - margin);
      Object.assign(panel.style, {
        left: `${left - anchor.left}px`, top: `${top - anchor.top}px`, right: "auto", bottom: "auto",
        width: `${width}px`, height: `${height}px`, maxHeight: "none"
      });
      return;
    }
    panel.style.maxHeight = `${Math.max(openAbove ? above : below, 0)}px`;
    const left = Math.min(Math.max(anchor.right - panel.offsetWidth, margin), innerWidth - panel.offsetWidth - margin);
    panel.style.left = `${left - anchor.left}px`;
    panel.style.right = "auto";
    panel.style.top = openAbove ? "auto" : `${anchor.height + gap}px`;
    panel.style.bottom = openAbove ? `${anchor.height + gap}px` : "auto";
  }

  let resize;
  for (const edge of ["top", "left", "right"]) {
    const handle = document.createElement("div");
    handle.className = `assistant-resize assistant-resize-${edge}`;
    panel.append(handle);
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || resize || drag) return;
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      resize = { id: event.pointerId, x: event.clientX, y: event.clientY, rect: panel.getBoundingClientRect() };
    });
    handle.addEventListener("pointermove", event => {
      if (resize?.id !== event.pointerId) return;
      const { rect, x, y } = resize;
      const dx = event.clientX - x;
      const dy = event.clientY - y;
      const minWidth = Math.min(340, rect.width);
      const minHeight = Math.min(300, rect.height);
      const left = edge === "left" ? clamp(rect.left + dx, margin, rect.right - minWidth) : rect.left;
      const right = edge === "right" ? clamp(rect.right + dx, rect.left + minWidth, innerWidth - margin) : rect.right;
      const anchor = launcher.getBoundingClientRect();
      const minTop = rect.top >= anchor.bottom ? anchor.bottom + 10 : margin;
      const top = edge === "top" ? clamp(rect.top + dy, minTop, rect.bottom - minHeight) : rect.top;
      resizedBox = { x: left - anchor.left, bottom: rect.bottom - anchor.top, width: right - left, height: rect.bottom - top };
      placeWidget();
    });
    handle.addEventListener("lostpointercapture", event => {
      if (resize?.id === event.pointerId) resize = null;
    });
  }

  launcher.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || drag || resize) return;
    suppressClick = false;
    const rect = launcher.getBoundingClientRect();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, moved: false };
    launcher.setPointerCapture(event.pointerId);
  });
  launcher.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    launcher.classList.add("is-dragging");
    position = { x: drag.left + dx, y: drag.top + dy };
    placeWidget();
  });
  function finishDrag(event) {
    if (drag?.id !== event.pointerId) return;
    if (drag.moved) {
      suppressClick = true;
      try { localStorage.setItem(positionKey, JSON.stringify(position)); } catch {}
    }
    drag = null;
    launcher.classList.remove("is-dragging");
  }
  launcher.addEventListener("pointerup", finishDrag);
  launcher.addEventListener("pointercancel", finishDrag);
  launcher.addEventListener("lostpointercapture", finishDrag);
  window.addEventListener("resize", placeWidget, { signal: lifetime.signal });
  placeWidget();

  function show(open, restoreFocus = true) {
    panel.hidden = !open;
    if (open) {
      placeWidget();
      if (!session) void loadHistory();
      void loadModels();
    } else {
      showSettings(false);
    }
    try { sessionStorage.setItem(openKey, String(open)); } catch {}
    launcher.setAttribute("aria-expanded", String(open));
    const focusTarget = open ? (form.hidden ? reset : input) : launcher;
    if (restoreFocus) focusTarget.focus({ preventScroll: true });
  }

  function renderReply(node, text) {
    node.classList.add("conversation-text");
    node.innerHTML = renderMarkdown(text || "");
  }

  function renderExecution(reply, turn, live) {
    const process = reply.previousElementSibling;
    const container = process?.classList.contains("assistant-execution")
      ? process : document.createElement("div");
    container.className = "assistant-message assistant-execution conversation-text";
    container.innerHTML = executionCommandsHTML(turn, live);
    if (!container.isConnected) reply.before(container);
  }

  function addMessage(role, text = "") {
    const message = document.createElement("div");
    message.className = `assistant-message ${role}`;
    message.textContent = text;
    list.append(message);
    list.scrollTop = list.scrollHeight;
    return message;
  }

  function showQuestion(request) {
    const questionForm = document.createElement("form");
    questionForm.className = "assistant-question user-input-card";
    const fields = request.questions.map((question) => {
      const label = document.createElement("label");
      label.textContent = [question.header, question.question].filter(Boolean).join(" · ");
      const options = question.options || [];
      const select = document.createElement("select");
      const answer = document.createElement("textarea");
      answer.rows = 2;
      answer.placeholder = "填写答案";
      if (options.length) {
        select.required = true;
        select.add(new Option("请选择", ""));
        for (const option of options) {
          const node = new Option(option.label, option.label);
          node.title = option.description || "";
          select.add(node);
        }
        if (question.isOther) select.add(new Option("其他", "__other__"));
        label.append(select);
      }
      function update() {
        answer.hidden = options.length > 0 && select.value !== "__other__";
        answer.required = !answer.hidden;
      }
      select.onchange = update;
      update();
      label.append(answer);
      questionForm.append(label);
      return { id: question.id, select, answer };
    });
    const submit = document.createElement("button");
    submit.textContent = "提交选择";
    questionForm.append(submit);
    list.append(questionForm);
    questionForm.onsubmit = async (event) => {
      event.preventDefault();
      submit.disabled = true;
      const answers = Object.fromEntries(fields.map(({ id, select, answer }) => [
        id, [answer.hidden ? select.value : "user_note: " + answer.value.trim()],
      ]));
      try {
        await api("/api/codex/assistant/answer", {
          method: "POST",
          body: JSON.stringify({ session, requestId: request.requestId, answers }),
        });
        questionForm.remove();
      } catch (error) {
        addMessage("error", error.message);
        submit.disabled = false;
      }
    };
    return questionForm;
  }

  function renderAttachments() {
    previews.replaceChildren();
    attachments.forEach((attachment, index) => {
      const chip = document.createElement("div");
      const image = new Image();
      image.src = attachment.dataURL;
      image.alt = attachment.name;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `移除 ${attachment.name}`);
      remove.onclick = () => {
        attachments.splice(index, 1);
        renderAttachments();
      };
      chip.append(image, remove);
      previews.append(chip);
    });
  }

  function showModels(open) {
    modelList.hidden = !open;
    modelTrigger.setAttribute("aria-expanded", String(open));
    if (!open) return;
    modelList.replaceChildren(...[...model.options].map((option) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = option.text;
      button.setAttribute("aria-pressed", String(option.selected));
      button.onclick = () => {
        model.value = option.value;
        refreshEfforts();
        showModels(false);
        modelTrigger.focus();
      };
      return button;
    }));
  }

  modelTrigger.onclick = () => showModels(modelList.hidden);

  function showSettings(open) {
    if (!open) showModels(false);
    settingsPanel.hidden = !open;
    settingsTrigger.setAttribute("aria-expanded", String(open));
  }

  function updateSettingsLabel() {
    modelTrigger.textContent = model.selectedOptions[0]?.text || "";
    settingsTrigger.textContent = [modelTrigger.textContent, effortLabel(reasoningEffort)].filter(Boolean).join(" · ");
  }

  function refreshEfforts() {
    const selectedModel = model.value;
    const entry = models?.find((item) => (item.model || item.id) === selectedModel);
    const efforts = modelEfforts(entry);
    if (models && !efforts.includes(reasoningEffort)) {
      reasoningEffort = efforts.includes(entry?.defaultReasoningEffort)
        ? entry.defaultReasoningEffort : efforts[0] || "";
    }
    effortControl.hidden = !efforts.length;
    effortControl.innerHTML = effortSliderHTML(efforts, reasoningEffort, "assistantReasoningEffort", escapeHTML);
    bindEffortSlider(effortControl, efforts, (effort) => {
      reasoningEffort = effort;
      updateSettingsLabel();
    });
    updateSettingsLabel();
  }

  settingsTrigger.onclick = () => showSettings(settingsPanel.hidden);

  launcher.onclick = (event) => {
    if (suppressClick && event.detail > 0) {
      suppressClick = false;
      return;
    }
    if (panel.hidden) show(true);
  };

  async function loadModels() {
    if (models) return;
    try {
      const data = await api("/api/codex/models");
      if (models) return;
      models = data.list || [];
      const selected = model.value;
      const defaultOption = model.options[0];
      const options = [];
      for (const item of models) {
        const value = item.model || item.id;
        if (value) options.push(new Option(item.displayName || value, value));
      }
      const defaultIndex = options.findIndex((option) => option.value === defaultOption.value);
      if (defaultIndex < 0) options.push(defaultOption);
      else if (defaultIndex === 0 && options.length > 1) options.push(options.shift());
      model.replaceChildren(...options);
      model.value = selected;
      refreshEfforts();
      if (!modelList.hidden) showModels(true);
    } catch {
      // Codex can still open a session with the configured default model.
    }
  }
  find("[data-close]").onclick = () => show(false);
  document.addEventListener("click", (event) => {
    if (panel.hidden) return;
    const path = event.composedPath();
    if (!path.includes(settings)) showSettings(false);
    else if (!path.includes(modelList) && !path.includes(modelTrigger)) showModels(false);
  }, { capture: true, signal: lifetime.signal });
  panel.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!modelList.hidden) {
      showModels(false);
      modelTrigger.focus();
    } else if (!settingsPanel.hidden) {
      showSettings(false);
      settingsTrigger.focus();
    }
  });
  refreshEfforts();
  find("[data-attach]").onclick = () => fileInput.click();

  async function attach(files) {
    const current = session;
    const images = await readAttachments(files, () => attachments.length);
    if (session !== current) return;
    attachments.push(...images);
    renderAttachments();
  }

  fileInput.onchange = () => {
    void attach([...fileInput.files]);
    fileInput.value = "";
  };
  input.addEventListener("paste", (event) => {
    const files = [...event.clipboardData.files];
    if (files.length) void attach(files);
  });

  function showHistory(open) {
    historyList.hidden = !open;
    list.hidden = open;
    form.hidden = open;
    historyButton.hidden = !session;
    historyButton.textContent = open ? "返回对话" : "历史会话";
  }

  historyButton.onclick = () => {
    if (!session || running || reset.disabled) return;
    const open = historyList.hidden;
    showHistory(open);
    if (open) void loadHistory();
  };

  async function loadHistory() {
    if (loadingHistory) return;
    loadingHistory = true;
    historyList.textContent = "正在加载…";
    try {
      const sessions = await api("/api/codex/assistant/history?taskId=" + encodeURIComponent(taskID));
      historyList.replaceChildren();
      if (!sessions.length) historyList.textContent = "暂无历史会话";
      for (const entry of sessions) {
        const item = document.createElement("button");
        item.type = "button";
        const title = document.createElement("strong");
        title.textContent = entry.title;
        const updated = document.createElement("small");
        updated.textContent = new Date(entry.updatedAt).toLocaleString("zh-CN");
        item.append(title, updated);
        item.onclick = async () => {
          if (reset.disabled) return;
          reset.disabled = true;
          item.disabled = true;
          try {
            const messages = await api("/api/codex/assistant/history?taskId=" + encodeURIComponent(taskID) + "&session=" + encodeURIComponent(entry.id));
            session = entry.id;
            list.replaceChildren();
            input.value = "";
            attachments = [];
            renderAttachments();
            for (const message of messages) {
              const node = addMessage(message.role, message.text);
              if (message.role === "codex") {
                if (message.steps?.length) renderExecution(node, message, false);
                renderReply(node, message.text);
              }
              for (const name of message.images || []) {
                const image = new Image();
                image.src = "/api/codex/assistant/images/" + encodeURIComponent(entry.id) + "/" + encodeURIComponent(name);
                image.alt = "会话图片";
                node.append(image);
              }
            }
            showHistory(false);
            list.scrollTop = list.scrollHeight;
            input.focus();
          } catch (error) {
            const notice = document.createElement("p");
            notice.textContent = error.message;
            item.after(notice);
          } finally {
            reset.disabled = false;
            item.disabled = false;
          }
        };
        historyList.append(item);
      }
    } catch (error) {
      historyList.textContent = error.message;
    } finally {
      loadingHistory = false;
    }
  }

  reset.onclick = async () => {
    if (reset.disabled) return;
    const previous = session;
    reset.disabled = true;
    send.disabled = true;
    try {
      if (previous) await api("/api/codex/assistant?session=" + encodeURIComponent(previous), { method: "DELETE" });
      running?.abort();
      running = null;
      historyButton.disabled = false;
      session = crypto.randomUUID();
      showHistory(false);
      attachments = [];
      renderAttachments();
      list.replaceChildren();
      input.value = "";
      input.focus();
    } catch (error) {
      addMessage("error", error.message);
    } finally {
      reset.disabled = false;
      send.disabled = Boolean(running);
    }
  };

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !send.disabled) {
      event.preventDefault();
      form.requestSubmit();
    }
  });

  form.onsubmit = async (event) => {
    event.preventDefault();
    const message = input.value;
    if (!session || running || reset.disabled || (!message.trim() && !attachments.length)) return;
    const images = attachments.map(({ dataURL }) => dataURL);
    const controller = new AbortController();
    running = controller;
    historyButton.disabled = true;
    send.disabled = true;
    const userMessage = addMessage("user", message);
    for (const attachment of attachments) {
      const image = new Image();
      image.src = attachment.dataURL;
      image.alt = attachment.name;
      userMessage.append(image);
    }
    input.value = "";
    attachments = [];
    renderAttachments();
    const reply = addMessage("codex");
    reply.innerHTML = thinkingHTML("正在连接 Codex");
    let text = "";
    const turn = { steps: [], startedAt: new Date().toISOString() };
    let recentTimer;
    let question;
    try {
      const response = await fetch("/api/codex/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: taskID, session, message, images, model: model.value, reasoningEffort }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error?.error?.message || error?.detail || error?.msg || `请求失败 (${response.status})`);
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let completed = false;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const previousText = text;
        let stepsChanged = false;
        buffer += value;
        let newline;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const update = JSON.parse(buffer.slice(0, newline));
          buffer = buffer.slice(newline + 1);
          if (update.type === "error") throw new Error(update.text);
          if (update.type === "turn_started" && !text) {
            reply.innerHTML = thinkingHTML();
          } else if (update.type === "step" && update.step) {
            const duration = applyExecutionStep(turn, update.step);
            if (duration) {
              clearTimeout(recentTimer);
              recentTimer = setTimeout(() => renderExecution(reply, turn, true), duration);
            }
            stepsChanged = true;
          } else if (update.type === "delta") {
            text += update.text;
          } else if (update.type === "question") {
            question?.remove();
            question = showQuestion(update.question);
          } else if (update.type === "done") {
            clearTimeout(recentTimer);
            completed = true;
            text = update.text || text;
          }
        }
        if (turn.steps.length && (stepsChanged || completed)) {
          if (!text) reply.replaceChildren();
          renderExecution(reply, turn, !completed);
        }
        if (text !== previousText || completed) renderReply(reply, text);
        list.scrollTop = list.scrollHeight;
      }
      if (!completed) throw new Error("Codex 连接已断开");
    } catch (error) {
      if (!controller.signal.aborted) {
        if (turn.steps.length) renderExecution(reply, turn, false);
        if (text) renderReply(reply, text);
        else reply.remove();
        addMessage("error", error.message);
      }
    } finally {
      clearTimeout(recentTimer);
      question?.remove();
      if (running === controller) {
        controller.abort();
        running = null;
        historyButton.disabled = false;
        send.disabled = reset.disabled;
      }
    }
  };
  try {
    if (sessionStorage.getItem(openKey) === "true") show(true, false);
  } catch {
    // The history list is still the first view when the launcher is opened.
  }
  return {
    taskID, cwd,
    dispose() {
      lifetime.abort();
      running?.abort();
      widget.remove();
    }
  };
}
