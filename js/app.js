import { createGitExplorer } from "./git.js";
import { runButtonRequest, trackRequestButton } from "./request-button.js";
const $ = (selector) => document.querySelector(selector);
const themeSelect = $("#themeSelect");
let theme = localStorage.getItem("workflow.theme") === "dark" ? "dark" : "light";
document.documentElement.dataset.theme = theme;

function updateThemeSelection() {
  const selection = themeSelect.value === "1" ? "dark" : "light";
  themeSelect.closest(".settings-theme-slider").dataset.selection = selection;
  themeSelect.setAttribute("aria-valuetext", selection === "dark" ? "深色模式" : "浅色模式");
  return selection;
}

themeSelect.addEventListener("input", updateThemeSelection);

const messageImageTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const defaultArchiveGroup = { id: "default", name: "默认分组" };
const taskPageSizes = [10, 20, 50, 100];
const savedTaskPageSize = Number(localStorage.getItem("workflow.taskPageSize"));

const state = {
  archiveGroups: [defaultArchiveGroup], archiveGroupFilter: defaultArchiveGroup.id, taskPage: 1,
  taskPageSize: taskPageSizes.includes(savedTaskPageSize) ? savedTaskPageSize : 10,
  speedMode: localStorage.getItem("workflow.speedMode") || "default",
  tasks: [], filter: "all", selected: null, conversation: [],
  deploymentDrafts: new Map(), sqlMigrationDrafts: new Map(),
  conversationError: "", draft: "", approvalDraft: "", revisionDrafts: new Map(), riskDrafts: new Map(), deploymentRepairDrafts: new Map(),
  codexModels: [], codexDefaultModel: "", codexModelsLoading: false, selectedModel: localStorage.getItem("workflow.codexModel") || "",
  conversationStream: null, activeStreamMessage: null, pendingUserInput: null, answeringUserInput: false, sendingMessage: false, attachments: [], attachmentMenuOpen: false,
};
const gitExplorer = createGitExplorer({ api, confirm: confirmNearButton });
function bindRequestClick(button, request, key = button?.id) {
  if (!button) return;
  trackRequestButton(button, key);
  button.addEventListener("click", () => void runButtonRequest(button, request));
}
const sidebarResizeHandle = $("#sidebarResizeHandle");
function setWorkspaceSidebarWidth(width) {
  const max = Math.max(280, Math.min(460, window.innerWidth - 420));
  const value = Math.round(Math.max(220, Math.min(max, width)));
  document.body.style.setProperty("--workspace-sidebar-width", `${value}px`);
  sidebarResizeHandle.setAttribute("aria-valuenow", String(value));
  return value;
}
sidebarResizeHandle.addEventListener("pointerdown", (event) => {
  if (window.matchMedia("(max-width: 800px)").matches || event.button !== 0) return;
  event.preventDefault();
  const startX = event.clientX;
  const startWidth = parseFloat(getComputedStyle($(".sidebar")).width);
  sidebarResizeHandle.setPointerCapture(event.pointerId);
  document.body.classList.add("sidebar-resizing");
  const move = (pointerEvent) => setWorkspaceSidebarWidth(startWidth + pointerEvent.clientX - startX);
  const finish = () => {
    document.body.classList.remove("sidebar-resizing");
    localStorage.setItem("workflow.sidebarWidth", String(parseFloat(getComputedStyle($(".sidebar")).width)));
    sidebarResizeHandle.removeEventListener("pointermove", move);
    sidebarResizeHandle.removeEventListener("pointerup", finish);
    sidebarResizeHandle.removeEventListener("pointercancel", finish);
  };
  sidebarResizeHandle.addEventListener("pointermove", move);
  sidebarResizeHandle.addEventListener("pointerup", finish);
  sidebarResizeHandle.addEventListener("pointercancel", finish);
});
sidebarResizeHandle.addEventListener("keydown", (event) => {
  if (window.matchMedia("(max-width: 800px)").matches || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
  event.preventDefault();
  const current = parseFloat(getComputedStyle($(".sidebar")).width);
  const value = setWorkspaceSidebarWidth(current + (event.key === "ArrowRight" ? 16 : -16));
  localStorage.setItem("workflow.sidebarWidth", String(value));
});
const phases = ["plan", "development", "dev_review", "code_review", "risk_review", "release", "done"];
const displayPhase = (phase) => phase === "plan_review" ? "plan" : phase;
const phaseLabels = {
  plan: "Plan 讨论", development: "开发阶段",
  dev_review: "开发结果审核", code_review: "Code Review", risk_review: "风险审核",
  release: "自动发布", done: "完成",
};

const scrollbarHideTimers = new WeakMap();
document.addEventListener("wheel", (event) => {
  if (event.ctrlKey || !event.cancelable || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  const title = event.target instanceof Element && event.target.closest(".conversation-panel > .panel-title");
  if (!title) return;
  const list = title.parentElement.querySelector(".conversation-list");
  if (!list?.clientHeight || list.scrollHeight <= list.clientHeight) return;
  event.preventDefault();
  list.scrollTop += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? list.clientHeight : 1);
}, { passive: false });

document.addEventListener("scroll", (event) => {
  const element = event.target;
  if (!(element instanceof HTMLElement) || !element.closest("#workspace")) return;
  element.classList.add("scrollbar-active");
  clearTimeout(scrollbarHideTimers.get(element));
  scrollbarHideTimers.set(element, window.setTimeout(() => {
    element.classList.remove("scrollbar-active");
    scrollbarHideTimers.delete(element);
  }, 1200));
}, { capture: true, passive: true });

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  let body = {};
  try { body = await response.json(); } catch {}
  if (!response.ok) throw new Error(body?.detail || body?.msg || body?.error?.message || `请求失败 (${response.status})`);
  return body && Object.prototype.hasOwnProperty.call(body, "data") ? body.data : body;
}

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function conversationText(message) {
  let text = String(message.text || "")
    .split("\n")
    .filter((line) => !/^\s*WORKFLOW_EVENT:\s*\{/.test(line))
    .join("\n")
    .trim();

  if (message.role === "user" && text.startsWith("You are working inside Codex Workflow Workbench.")) {
    const contextMarker = "\nUser request or context:\n";
    const contextIndex = text.indexOf(contextMarker);
    if (contextIndex < 0) return "";
    if (text.slice(0, contextIndex).includes("\nPhase: sql_migration.")) return "已确认由 Codex 执行测试库 SQL 迁移";
    text = text.slice(contextIndex + contextMarker.length).trim();

    const internalPrompts = [
      "根据刚收到的审核意见继续开发。",
      "继续完成已审核方案。上一轮提前结束了",
      "继续已审核的开发任务。直接执行最近检查点",
      "请完成 Plan 讨论并给出方案。",
      "请继续当前 Plan 分析。",
      "你刚才只返回了工作流标记，没有输出用户可见的方案正文。",
      "请立即开始实现已审核方案。",
      "已审核通过的方案如下，请立即开始实现。",
      "已审核通过的方案如下，请严格按此实现：",
      "请审查本任务当前代码差异。",
      "工作台发布重试指令：",
      "工作台自动发布指令：",
      "用户已确认启动开发，请按以下原始需求及已保存的方案开始实现。",
      "继续处理当前阶段。结合会话中此前的指令和已完成的工作。",
    ];
    if (internalPrompts.some((prefix) => text.startsWith(prefix))) return "";

    const reviewRequest = "请根据以下审核意见调整方案：";
    const reviewSuffix = "\n\n调整完成后请输出完整新版方案，并在末尾发出 plan_ready 事件以重新提交审核。";
    if (text.startsWith(reviewRequest)) {
      text = text.slice(reviewRequest.length);
      if (text.endsWith(reviewSuffix)) text = text.slice(0, -reviewSuffix.length);
      text = text.trim();
    }
    const fixRequest = text.indexOf("整改要求：");
    if (text.startsWith("风险 ") && fixRequest >= 0) text = text.slice(fixRequest + "整改要求：".length).trim();
  }

  try {
    const payload = JSON.parse(text);
    if (["plan_ready", "development_complete", "development_revision_requested", "development_checkpoint", "development_blocked", "review_complete", "fix_complete", "apifox_updated", "apifox_failed", "release_conflict_resolved"].includes(payload?.type)) return "";
  } catch {}
  return text;
}

function visibleStreamText(text) {
  const marker = "WORKFLOW_EVENT:";
  return text.split("\n").filter((line, index, lines) => {
    const content = line.trimStart();
    if (content.startsWith(marker) && /^\s*\{/.test(content.slice(marker.length))) return false;
    return index !== lines.length - 1 || !content || (!marker.startsWith(content) && !/^WORKFLOW_EVENT:\s*$/.test(content));
  }).join("\n").trimEnd();
}

function fileChangeLabelHTML(label) {
  const fileChangePrefix = "修改文件：";
  if (!label?.startsWith(fileChangePrefix)) return "";
  const paths = label.slice(fileChangePrefix.length).split("、");
  if (paths.length === 1) {
    return `<span><span class="execution-action-label">修改文件：</span>${escapeHTML(paths[0])}</span>`;
  }
  return `<span class="execution-file-change"><span class="execution-action-label">修改文件</span><span class="execution-file-paths">${paths.map((path) => `<span>${escapeHTML(path)}</span>`).join("")}</span></span>`;
}

const expandedExecutionCommands = new Set();
document.addEventListener("toggle", (event) => {
  const details = event.target;
  const key = details.dataset?.executionCommands;
  if (!key || !details.isConnected) return;
  if (details.open) expandedExecutionCommands.add(key);
  else expandedExecutionCommands.delete(key);
}, true);

function executionStepHTML(step, groupKey, streaming) {
  const key = `${groupKey}:step:${step.id}`;
  const running = streaming && step.status === "running";
  const failed = step.status === "failed";
  const completed = step.status === "completed" || step.status === "success";
  const statusClass = running ? "running" : failed ? "failed" : completed ? "completed" : "other";
  const statusLabel = running ? "正在执行" : failed ? "失败" : completed ? "成功" : "未完成";
  const icon = failed ? "!" : completed ? "✓" : "·";
  const fields = [
    ["命令", step.command],
    ["调用参数", step.arguments],
    ["输出", step.output],
    ["错误", step.error],
    ["退出码", step.exitCode == null ? "" : String(step.exitCode)],
  ].filter(([, value]) => value);
  const details = fields.length
    ? fields.map(([label, value]) => `<div class="execution-step-field"><span>${label}</span><pre class="execution-command-card">${escapeHTML(value)}</pre></div>`).join("")
    : `<div class="execution-step-field">${fileChangeLabelHTML(step.label) || escapeHTML(step.label)}</div>`;
  return `<details class="execution-command-step" data-execution-commands="${escapeHTML(key)}" ${expandedExecutionCommands.has(key) ? "open" : ""}>
    <summary><span class="execution-step-icon ${statusClass}" role="img" aria-label="${statusLabel}">${icon}</span><span>${escapeHTML(step.command || step.label || "执行步骤")}</span></summary>
    ${details}
  </details>`;
}

function executionCommandsHTML(message) {
  const steps = message.steps || [];
  if (!steps.length) return "";
  const key = `${state.selected?.id}:${steps[0].id}`;
  const stepItems = steps.map((step) => executionStepHTML(step, key, false)).join("");
  return `<details class="execution-commands" data-execution-commands="${escapeHTML(key)}" ${expandedExecutionCommands.has(key) ? "open" : ""}>
    <summary>执行步骤 · ${steps.length} 项</summary>${stepItems}
  </details>`;
}

const conflictConfirmationText = "已确认解决合并冲突";

function isConflictResolutionMessage(message) {
  if (message.role !== "user") return false;
  const text = message.rawText || message.text || "";
  return text === conflictConfirmationText || text === "我已确认解决合并冲突。" ||
    (text.startsWith("You are working inside Codex Workflow Workbench.") &&
      text.split("\nUser request or context:\n", 1)[0].includes("\nPhase: release_conflict."));
}

function imagePreviewButton(image, lazy = false) {
  return `<button type="button" class="image-preview-button" data-image-preview aria-label="放大图片">
    <img src="${escapeHTML(image.dataURL)}" alt="${escapeHTML(image.name)}"${lazy ? ' loading="lazy"' : ""}>
  </button>`;
}

function attachmentChip(image, index) {
  return `<span class="attachment-chip"><button type="button" class="attachment-remove" data-remove-attachment="${index}" aria-label="移除图片" title="移除图片">×</button>${imagePreviewButton(image)}</span>`;
}

async function readAttachmentImages(files, existingCount) {
  if (!files.length) return [];
  if (existingCount() + files.length > 4) {
    alert("每条消息最多添加 4 张图片");
    return [];
  }
  if (files.some((file) => !messageImageTypes.includes(file.type) || file.size > 5 * 1024 * 1024)) {
    alert("请选择不超过 5 MB 的 PNG、JPEG、GIF 或 WebP 图片");
    return [];
  }
  try {
    const images = await Promise.all(files.map((file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ name: file.name, dataURL: reader.result });
      reader.onerror = reject;
      reader.readAsDataURL(file);
    })));
    if (existingCount() + images.length <= 4) return images;
    alert("每条消息最多添加 4 张图片");
  } catch {
    alert("无法读取图片");
  }
  return [];
}

function pasteAttachmentImages(event, addImages) {
  const clipboard = event.clipboardData;
  const images = [...(clipboard?.files || [])].filter((file) => file.type.startsWith("image/"));
  if (!images.length) return;
  if (!clipboard.getData("text/plain")) event.preventDefault();
  void addImages(images);
}

function conversationImagesHTML(message) {
  const images = message.imagePreviews?.length
    ? message.imagePreviews
    : (message.images || []).map((name) => ({
      name: "会话附件",
      dataURL: `/api/tasks/${encodeURIComponent(state.selected.id)}/conversation/images/${encodeURIComponent(name)}`,
    }));
  if (!images.length) return "";
  return `<div class="conversation-images">${images.map((image) => imagePreviewButton(image, true)).join("")}</div>`;
}

const messageTimeFormat = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
});
const copyMessageIcon = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><rect x="2" y="5" width="9" height="9" rx="1.8"/><path d="M5 5V3.8A1.8 1.8 0 0 1 6.8 2h5.4A1.8 1.8 0 0 1 14 3.8v5.4A1.8 1.8 0 0 1 12.2 11H11"/></svg>';

function conversationFooterHTML(message, text) {
  const stamp = message.createdAt ? new Date(message.createdAt) : null;
  const time = stamp && !Number.isNaN(stamp.getTime())
    ? `<time datetime="${stamp.toISOString()}">${messageTimeFormat.format(stamp)}</time>`
    : '<span>时间未记录</span>';
  return `<div class="conversation-meta">${time}${text ? `<button type="button" class="copy-message" aria-label="复制消息文本" title="复制消息文本">${copyMessageIcon}</button>` : ""}</div>`;
}

function conversationHTML() {
  let conflictResolution = false;
  const messages = [];
  for (const message of state.conversation) {
    if (message.role === "user") {
      const confirmation = isConflictResolutionMessage(message);
      if (confirmation && conflictResolution) continue;
      conflictResolution = confirmation;
      if (confirmation) {
        messages.push({ message, text: conflictConfirmationText });
        continue;
      }
    }
    if (!conflictResolution || message.role !== "codex") messages.push({ message, text: conversationText(message) });
  }
  const liveActivity = messages.filter(({ message }) => message.streaming && !message.finalAnswer).map(({ message }) => {
    const step = message.steps?.findLast((item) => item.status === "running");
    const activity = step?.command ? "正在执行命令" : step ? "正在执行" : message.activity || "思考中";
    const key = step && `${state.selected?.id}:${message.steps[0].id}`;
    return `<div class="conversation-activity">
      <div class="codex-activity" role="status"><span class="activity-orb"></span><span class="activity-label">${fileChangeLabelHTML(activity) || escapeHTML(activity)}</span><span class="activity-dots"><i></i><i></i><i></i></span></div>
      ${step ? executionStepHTML(step, key, true) : ""}
    </div>`;
  }).join("");
  const replies = messages
    .filter(({ message, text }) => message.role !== "system" || text !== "工作台自动续跑开发")
    .filter(({ message, text }) => text || message.images?.length || message.imagePreviews?.length || ((!message.streaming || message.finalAnswer) && message.steps?.length))
    .map(({ message, text }) => message.role === "system" ? `<div class="conversation-notice" role="status">${escapeHTML(text)}</div>` : `<div class="conversation-entry ${message.role === "user" ? "user" : "codex"}">
    ${!message.streaming || message.finalAnswer ? executionCommandsHTML(message) : ""}
    <div class="conversation-message ${message.role === "user" ? "user" : "codex"}">
      ${text ? `<div class="conversation-text">${renderMarkdown(text)}</div>` : ""}${conversationImagesHTML(message)}
    </div>${conversationFooterHTML(message, text)}
  </div>`).join("");
  return replies + userInputHTML() + liveActivity;
}

function isQuestionAnswerPrompt(text = "") {
  return text.split("\nUser request or context:\n", 1)[0].split("\n").some((line) => line.startsWith("Phase: plan_qa."));
}

function workModeKey(task) {
  return ["development", "dev_review"].includes(task.phase)
    ? `workflow.workMode.${task.id}.${task.phase}`
    : `workflow.workMode.${task.id}`;
}

function selectedWorkMode(task) {
  const phase = displayPhase(task.phase);
  if (task.phase === "development" || task.phase === "dev_review") return localStorage.getItem(workModeKey(task)) === "plan" ? "plan" : "default";
  if (phase === "plan") return localStorage.getItem(workModeKey(task)) === "default" ? "default" : "plan";
  return "default";
}

function deferredPlanApproval(task) {
  const approvalID = task.approval?.id;
  return approvalID && localStorage.getItem(`workflow.deferredPlanApproval.${task.id}`) === approvalID
    ? approvalID : "";
}

function recoverablePlanReply(task) {
  if (task?.phase !== "plan" || task.status !== "waiting_user" || isCodexActive()) return "";
  const lastUser = state.conversation.findLast((message) => message.role === "user");
  if (isQuestionAnswerPrompt(lastUser?.text)) return "";
  const message = state.conversation.at(-1);
  if (message?.role !== "codex" || message.streaming) return "";
  const reply = message.rawText || message.text || "";
  const marker = reply.match(/^\s*WORKFLOW_EVENT:\s*(\{.*\})\s*$/m);
  if (!marker) return "";
  const plan = visibleStreamText(reply).trim();
  if (!plan || plan === task.result?.summary) return "";
  try {
    return JSON.parse(marker[1]).type === "plan_ready" ? reply : "";
  } catch {
    return "";
  }
}

function planReviewHTML() {
  const task = state.selected;
  if (!task || displayPhase(task.phase) !== "plan" || isArchived(task) || selectedWorkMode(task) !== "plan") return "";
  if (state.sendingMessage || isCodexActive()) return "";
  if (deferredPlanApproval(task)) return "";
  if (!task.approval && !recoverablePlanReply(task)) return "";
  const disabled = state.submittingApproval === task.id ? "disabled" : "";
  return `<section class="approval-card plan-review-card" aria-label="方案审核">
    ${state.conversationError && task.result?.summary ? `<div class="conversation-text">${renderMarkdown(task.result.summary)}</div>` : ""}
    <h3>确认此方案，还是需要修改？</h3>
    <textarea id="approvalComment" aria-label="方案修改意见" rows="2" placeholder="要求修改时，请填写修改意见" ${disabled}>${escapeHTML(state.approvalDraft)}</textarea>
    <div class="modal-actions"><button type="button" class="button" data-plan-approval="request_changes" ${disabled}>要求修改</button>
    <button type="button" class="button primary" data-plan-approval="approve" ${disabled}>确认并开始开发</button></div>
  </section>`;
}

function userInputHTML() {
  const request = state.pendingUserInput;
  if (!request) return "";
  const questions = request.questions || [];
  const approval = request.kind === "approval";
  return `<form id="userInputForm" class="user-input-card"><div class="user-input-title">${approval ? "Codex 请求确认" : "Codex 需要你补充信息"}</div>
    ${questions.map((question, index) => `<fieldset class="user-input-question"><legend>${question.header ? `<span class="user-input-header">${escapeHTML(question.header)}</span>` : ""}${escapeHTML(question.question)}</legend>
      ${(question.options || []).map((option) => `<label class="user-input-option"><input type="radio" name="answer-${index}" value="${escapeHTML(option.label)}" ${state.answeringUserInput ? "disabled" : ""}><span><strong>${escapeHTML(option.label)}</strong>${option.description ? `<small>${escapeHTML(option.description)}</small>` : ""}</span></label>`).join("")}
      ${question.isOther ? `<label class="user-input-option"><input type="radio" name="answer-${index}" value="__other__" ${state.answeringUserInput ? "disabled" : ""}><span><strong>${approval ? "提交表单" : "其他"}</strong><small>${approval ? "填写 JSON 对象" : "填写自己的答案"}</small></span></label><textarea data-other-answer="${index}" rows="2" placeholder="${approval ? "输入 JSON 对象" : "输入其他答案"}" hidden ${state.answeringUserInput ? "disabled" : ""}></textarea>` : ""}
      ${(question.options || []).length === 0 && !question.isOther ? `<textarea data-free-answer="${index}" rows="2" placeholder="填写答案" ${state.answeringUserInput ? "disabled" : ""}></textarea>` : ""}
    </fieldset>`).join("")}
    <div class="user-input-actions"><span class="user-input-error" role="alert"></span><button type="submit" class="button primary" ${state.answeringUserInput ? "disabled" : ""}>${state.answeringUserInput ? "正在提交…" : "提交选择"}</button></div></form>`;
}

function renderConversation(forceBottom = false, restoredTop = null) {
  updateSendButton();
  const revisionSubmit = $("#submitDevelopmentRevision");
  if (revisionSubmit) revisionSubmit.disabled = state.sendingMessage || state.codexRestarting || Boolean(state.pendingUserInput);
  const riskConfirm = $('.task-results [data-approval="confirm"]');
  if (riskConfirm) riskConfirm.disabled = state.sendingMessage || state.codexRestarting || isCodexActive();
  const mode = $("#codexWorkMode");
  if (mode) mode.disabled = isCodexActive() || state.sendingMessage || state.codexRestarting || Boolean(state.pendingUserInput);
  const list = document.querySelector(".conversation-list");
  if (!list) return;
  const center = list.closest(".workspace-center");
  const centerAtBottom = center && center.scrollHeight > center.clientHeight &&
    center.scrollHeight - center.clientHeight - center.scrollTop < 16;
  if (forceBottom) {
    const panel = list.closest(".conversation-panel");
    panel.classList.remove("is-collapsed");
    panel.querySelector(".conversation-toggle").setAttribute("aria-expanded", "true");
  }
  const previousTop = list.scrollTop;
  const atBottom = list.scrollHeight - list.clientHeight - previousTop < 16;
  list.innerHTML = state.conversationError
    ? `<div class="form-error">无法从 Codex 读取会话：${escapeHTML(state.conversationError)}</div>`
    : conversationHTML() || (state.conversationLoading ? '<div class="task-sub">正在加载会话…</div>' : '<div class="task-sub">会话中暂无消息</div>');
  if (state.codexRestarting) {
    list.insertAdjacentHTML("beforeend", '<div class="conversation-message codex" role="status"><div class="codex-activity"><span class="activity-orb"></span><span class="activity-label">正在启动 Codex 并恢复历史会话，消息会在连接成功后继续…</span><span class="activity-dots"><i></i><i></i><i></i></span></div></div>');
  } else if (state.sendingMessage) {
    list.insertAdjacentHTML("beforeend", '<div class="conversation-message codex" role="status"><div class="codex-activity"><span class="activity-orb"></span><span class="activity-label">消息已提交，正在连接 Codex 并等待开始处理…</span><span class="activity-dots"><i></i><i></i><i></i></span></div></div>');
  }
  list.querySelectorAll(".copy-message").forEach((button) => {
    button.addEventListener("click", async () => {
      const text = button.closest(".conversation-entry").querySelector(".conversation-text").innerText;
      try {
        await navigator.clipboard.writeText(text);
        button.dataset.feedback = "已复制";
      } catch {
        button.dataset.feedback = "复制失败";
      }
      button.setAttribute("aria-label", button.dataset.feedback);
      window.setTimeout(() => {
        delete button.dataset.feedback;
        button.setAttribute("aria-label", "复制消息文本");
      }, 1500);
    });
  });
  list.insertAdjacentHTML("beforeend", planReviewHTML());
  const approvalComment = list.querySelector("#approvalComment");
  approvalComment?.addEventListener("input", () => {
    state.approvalDraft = approvalComment.value;
    approvalComment.setCustomValidity("");
  });
  list.querySelectorAll("[data-plan-approval]").forEach((button) => {
    bindRequestClick(button, () => sendApproval(button.dataset.planApproval), `${state.selected.id}:plan:${button.dataset.planApproval}`);
  });
  const messageInput = $("#messageInput");
  if (messageInput) messageInput.disabled = messageInput.dataset.phaseGated === "true" || Boolean(state.pendingUserInput);
  const userInputForm = list.querySelector("#userInputForm");
  const userInputButton = userInputForm?.querySelector('button[type="submit"]');
  trackRequestButton(userInputButton, `${state.selected.id}:user-input`);
  userInputForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    void runButtonRequest(userInputButton, () => submitUserInput(form));
  });
  list.querySelectorAll("#userInputForm textarea").forEach((field) => field.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }));
  list.querySelectorAll("[data-other-answer]").forEach((field) => field.addEventListener("input", () => {
    const index = field.dataset.otherAnswer;
    const option = list.querySelector(`input[name="answer-${index}"][value="__other__"]`);
    field.hidden = false;
    if (field.value) option.checked = true;
  }));
  list.querySelectorAll('.user-input-question input[type="radio"]').forEach((option) => option.addEventListener("change", () => {
    const index = option.name.replace("answer-", "");
    const field = list.querySelector(`[data-other-answer="${index}"]`);
    if (field) field.hidden = option.value !== "__other__";
  }));
  list.scrollTop = forceBottom ? list.scrollHeight : restoredTop ?? (atBottom ? list.scrollHeight : previousTop);
  if (center && (forceBottom || centerAtBottom)) center.scrollTop = center.scrollHeight;
}

function stopConversationStream() {
  state.codexRestarting = false;
  state.codexActive = null;
  state.pendingUserInput = null;
  state.answeringUserInput = false;
  state.conversationStream?.close();
  state.conversationStream = null;
  state.activeStreamMessage = null;
}

function startConversationStream(taskID) {
  stopConversationStream();
  const stream = new EventSource(`/api/tasks/${taskID}/conversation/events`);
  state.conversationStream = stream;
  let pendingRender = 0;
  stream.addEventListener("conversation", (event) => {
    if (state.selected?.id !== taskID || state.conversationStream !== stream) return;
    let update;
    try {
      update = JSON.parse(event.data)?.data;
    } catch {
      return;
    }
    if (!update) return;
    if (update.type === "release_updated") {
      void refreshSelectedTask(taskID, { background: true });
      return;
    }
    state.conversationError = "";
    const messageTime = update.createdAt || new Date().toISOString();
    if (update.type === "process_exited") {
      state.codexActive = false;
      state.codexRestarting = false;
      state.sendingMessage = false;
      state.stoppingTaskID = null;
      state.conversation.forEach((message) => { message.streaming = false; });
      state.activeStreamMessage = null;
      state.conversation.push({ role: "codex", createdAt: messageTime, text: update.text || "Codex 进程已退出，发送消息以恢复" });
      void refreshSelectedTask(taskID);
    } else if (update.type === "restarting") {
      state.codexRestarting = update.restarting;
    } else if (update.type === "user_input_requested") {
      state.pendingUserInput = update.userInput || null;
      state.answeringUserInput = false;
    } else if (update.type === "user_input_answered") {
      state.pendingUserInput = null;
      state.answeringUserInput = false;
    } else if (update.type === "turn_started") {
      state.sendingMessage = false;
      state.codexRestarting = false;
      state.codexActive = true;
      const resultCard = $(".task-results");
      if (resultCard) resultCard.hidden = true;
      if (state.activeStreamMessage?.streaming) {
        state.activeStreamMessage.activity ||= "思考中";
      } else {
        state.conversation.forEach((message) => {
          if (message.role === "codex" && message.streaming) message.streaming = false;
        });
        state.activeStreamMessage = {
          role: "codex",
          createdAt: messageTime,
          text: "",
          rawText: "",
          activity: "思考中",
          streaming: true,
        };
        state.conversation.push(state.activeStreamMessage);
      }
    } else if (update.type === "turn_snapshot") {
      const activeMessage = state.activeStreamMessage;
      const lastMessage = activeMessage || state.conversation.at(-1);
      state.codexRestarting = update.restarting === true;
      state.codexActive = !update.completed;
      if (update.completed) {
        state.sendingMessage = false;
        state.conversation.forEach((message) => { message.streaming = false; });
        state.activeStreamMessage = null;
        state.stoppingTaskID = null;
      }
      const rawText = textAfterSteering(update.text || "", activeMessage);
      const visibleText = visibleStreamText(rawText);
      if (lastMessage?.role === "codex" && (activeMessage || lastMessage.text === visibleText || (visibleText && visibleText.startsWith(lastMessage.text)))) {
        lastMessage.rawText = rawText;
        lastMessage.text = visibleText;
        lastMessage.streaming = !update.completed;
        lastMessage.finalAnswer = update.finalAnswer;
        if (update.createdAt && (update.completed || !lastMessage.createdAt)) lastMessage.createdAt = update.createdAt;
        lastMessage.steps = update.steps || lastMessage.steps || [];
        state.activeStreamMessage = update.completed ? null : lastMessage;
      } else if (visibleText || !update.completed) {
        state.activeStreamMessage = {
          role: "codex",
          createdAt: messageTime,
          text: visibleText,
          rawText: update.text || "",
          steps: update.steps || [],
          finalAnswer: update.finalAnswer,
          streaming: !update.completed,
        };
        state.conversation.push(state.activeStreamMessage);
      }
    } else if (update.type === "final_answer") {
      if (state.activeStreamMessage) {
        state.activeStreamMessage.finalAnswer = true;
        const firstStep = state.activeStreamMessage.steps?.[0];
        if (firstStep) expandedExecutionCommands.delete(`${taskID}:${firstStep.id}`);
      }
    } else if (update.type === "step") {
      if (!state.activeStreamMessage) {
        state.activeStreamMessage = { role: "codex", createdAt: messageTime, text: "", rawText: "", streaming: true, steps: [] };
        state.conversation.push(state.activeStreamMessage);
      }
      const steps = state.activeStreamMessage.steps ||= [];
      if (update.step) {
        const index = steps.findIndex((step) => step.id === update.step.id);
        if (index >= 0) steps[index] = update.step;
        else steps.push(update.step);
        state.activeStreamMessage.activity = "处理中";
      }
    } else if (update.type === "delta") {
      state.codexActive = true;
      if (!state.activeStreamMessage) {
        state.activeStreamMessage = {
          role: "codex",
          createdAt: messageTime,
          text: "",
          rawText: "",
          streaming: true,
        };
        state.conversation.push(state.activeStreamMessage);
      }
      state.activeStreamMessage.rawText += update.text || "";
      state.activeStreamMessage.text = visibleStreamText(state.activeStreamMessage.rawText);
      state.activeStreamMessage.activity = update.activity || "行动中";
    } else if (update.type === "turn_completed") {
      state.codexActive = false;
      state.sendingMessage = false;
      state.stoppingTaskID = null;
      state.pendingUserInput = null;
      state.answeringUserInput = false;
      if (!state.activeStreamMessage && visibleStreamText(update.text || "")) {
        state.activeStreamMessage = { role: "codex", createdAt: messageTime };
        state.conversation.push(state.activeStreamMessage);
      }
      if (state.activeStreamMessage) {
        state.activeStreamMessage.createdAt = messageTime;
        state.activeStreamMessage.streaming = false;
        if (update.text) {
          const rawText = textAfterSteering(update.text, state.activeStreamMessage);
          if (rawText || !state.activeStreamMessage.text) {
            state.activeStreamMessage.rawText = rawText;
            state.activeStreamMessage.text = visibleStreamText(rawText);
          }
        }
      }
      state.activeStreamMessage = null;
      if (update.status === "interrupted" && !(state.conversation.at(-1)?.role === "codex" && state.conversation.at(-1)?.text === "用户已终止")) {
        state.conversation.push({ role: "codex", createdAt: messageTime, text: "用户已终止" });
      }
      renderConversation();
      window.setTimeout(() => refreshSelectedTask(taskID), 300);
      return;
    }
    if (!pendingRender) {
      pendingRender = requestAnimationFrame(() => {
        pendingRender = 0;
        if (state.conversationStream === stream) renderConversation();
      });
    }
  });
}

function isCodexActive() {
  return state.codexActive ?? (state.selected?.codexActive === true);
}

function updateSendButton() {
  const button = $("#sendMessage");
  if (!button) return;
  const active = isCodexActive();
  if (state.codexRestarting) {
    button.disabled = true;
    button.textContent = "↑";
    button.setAttribute("aria-label", "Codex 服务正在重新启动");
    button.title = "Codex 服务正在重新启动…";
    return;
  }
  if (state.sendingMessage) {
    button.disabled = true;
    button.textContent = "↑";
    button.setAttribute("aria-label", state.codexRestarting ? "正在恢复 Codex 会话" : "正在连接 Codex");
    button.title = state.codexRestarting ? "正在恢复 Codex 会话，消息已提交" : "消息已提交，正在等待 Codex 开始处理";
    return;
  }
  if (active) {
    button.disabled = state.stoppingTaskID === state.selected?.id;
    button.innerHTML = '<span class="stop-icon" aria-hidden="true"></span>';
    button.setAttribute("aria-label", button.disabled ? "正在终止 Codex" : "终止 Codex 执行");
    button.title = button.disabled ? "正在终止…" : "终止 Codex 执行";
  } else {
    button.disabled = button.dataset.gated === "true";
    button.textContent = "↑";
    button.setAttribute("aria-label", "发送消息");
    button.title = "发送消息";
  }
}

async function stopCodex() {
  const taskID = state.selected?.id;
  if (!taskID || state.stoppingTaskID === taskID) return;
  state.stoppingTaskID = taskID;
  updateSendButton();
  try {
    await api(`/api/tasks/${taskID}/stop`, { method: "POST" });
  } catch (error) {
    if (state.selected?.id === taskID) {
      state.stoppingTaskID = null;
      updateSendButton();
      alert(error.message);
    }
  }
}

function pendingSteeringMessages(taskID) {
  try {
    return JSON.parse(sessionStorage.getItem(`workbench-steering:${taskID}`) || "[]");
  } catch {
    return [];
  }
}

function savePendingSteeringMessages(taskID, messages) {
  try {
    const key = `workbench-steering:${taskID}`;
    if (messages.length) sessionStorage.setItem(key, JSON.stringify(messages));
    else sessionStorage.removeItem(key);
  } catch {
    // The conversation remains usable if browser storage is unavailable.
  }
}

function reconcileSteeringMessages(taskID, conversation) {
  const counts = new Map();
  for (const message of conversation) {
    if (message.role !== "user") continue;
    const text = conversationText(message);
    counts.set(text, (counts.get(text) || 0) + 1);
  }
  const entries = pendingSteeringMessages(taskID);
  const missing = entries.filter(({ text, occurrence }) => (counts.get(text) || 0) < occurrence);
  if (missing.length !== entries.length) savePendingSteeringMessages(taskID, missing);
  for (const { text, createdAt } of missing) conversation.push({ role: "user", text, createdAt });
}

function textAfterSteering(text, message) {
  return message?.priorTurnText && text.startsWith(message.priorTurnText)
    ? text.slice(message.priorTurnText.length).trimStart()
    : text;
}

function appendUserMessage(text, imagePreviews = []) {
  const message = {
    role: "user",
    createdAt: new Date().toISOString(),
    text,
    imagePreviews,
  };
  state.conversation.push(message);
  renderConversation(!$('#workspace[data-phase="release"] .conversation-panel.is-collapsed'));
  return message;
}

function removeConversationMessage(message) {
  state.conversation = state.conversation.filter((item) => item !== message);
  renderConversation();
}

function renderInlineMarkdown(value) {
  const code = [];
  let html = escapeHTML(value).replace(/`([^`]+)`/g, (_, text) => {
    const token = `\u0000${code.length}\u0000`;
    code.push(`<code>${text}</code>`);
    return token;
  });
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, (_, label, href) =>
    `<a href="${escapeHTML(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`);
  html = html
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__(.+?)__/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/_(.+?)_/g, "<em>$1</em>")
    .replace(/~~(.+?)~~/g, "<del>$1</del>");
  return html.replace(/\u0000(\d+)\u0000/g, (_, index) => code[Number(index)] || "");
}

function markdownTableCells(line) {
  const cells = line.trim().split(/(?<!\\)\|/);
  if (cells.length < 2) return [];
  if (cells[0] === "") cells.shift();
  if (cells.at(-1) === "") cells.pop();
  return cells.map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function renderMarkdownTable(headers, separators, rows) {
  const alignments = separators.map((separator) => {
    if (separator.startsWith(":") && separator.endsWith(":")) return "center";
    return separator.endsWith(":") ? "right" : "left";
  });
  const renderCells = (cells, tag) => cells.map((cell, index) =>
    `<${tag} class="align-${alignments[index]}"${tag === "th" ? ' scope="col"' : ""}>${renderInlineMarkdown(cell)}</${tag}>`).join("");
  return `<div class="markdown-table"><table><thead><tr>${renderCells(headers, "th")}</tr></thead><tbody>${rows.map((row) => `<tr>${renderCells(row, "td")}</tr>`).join("")}</tbody></table></div>`;
}

function renderMarkdown(value, { hideResultHeadings = false, hidePlanTitle = false } = {}) {
  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let paragraph = [];
  let list = [];
  let listType = "";
  let code = [];
  let inCode = false;
  let seenPlanHeading = false;

  const flushParagraph = () => {
    if (paragraph.length) blocks.push(`<p>${paragraph.map(renderInlineMarkdown).join("<br>")}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list.length) blocks.push(`<${listType}>${list.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join("")}</${listType}>`);
    list = [];
    listType = "";
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (/^\s*```/.test(line)) {
      flushParagraph();
      flushList();
      if (inCode) {
        blocks.push(`<pre><code>${escapeHTML(code.join("\n"))}</code></pre>`);
        code = [];
      }
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      code.push(line);
      continue;
    }
    const separators = markdownTableCells(lines[index + 1] || "");
    if (separators.length && separators.every((cell) => /^:?-{3,}:?$/.test(cell))) {
      const headers = markdownTableCells(line);
      if (headers.length === separators.length) {
        flushParagraph();
        flushList();
        const rows = [];
        index++;
        while (index + 1 < lines.length) {
          const row = markdownTableCells(lines[index + 1]);
          if (row.length !== headers.length) break;
          rows.push(row);
          index++;
        }
        blocks.push(renderMarkdownTable(headers, separators, rows));
        continue;
      }
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+)$/);
    const boldHeading = line.match(/^\s*\*\*(.+?)\*\*[：:]?\s*$/);
    const resultHeading = (heading?.[2] || boldHeading?.[1])?.replace(/[\s*：:#]+/g, "");
    const redundantResultHeading = hideResultHeadings && ["当前实现", "更新后的实现方案"].includes(resultHeading);
    const redundantPlanTitle = hidePlanTitle && !seenPlanHeading && resultHeading &&
      (heading?.[1] === "#" || resultHeading.endsWith("方案"));
    if (resultHeading && !redundantResultHeading) seenPlanHeading = true;
    if (redundantResultHeading || redundantPlanTitle) {
      flushParagraph();
      flushList();
      continue;
    }
    const quote = line.match(/^\s*>\s?(.*)$/);
    const item = line.match(/^\s*(?:[-+*]|\d+[.)])\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1].length;
      blocks.push(`<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`);
    } else if (quote) {
      flushParagraph();
      flushList();
      blocks.push(`<blockquote>${renderInlineMarkdown(quote[1])}</blockquote>`);
    } else if (item) {
      flushParagraph();
      const nextListType = /^\s*\d/.test(line) ? "ol" : "ul";
      if (listType && listType !== nextListType) flushList();
      listType = nextListType;
      list.push(item[1]);
    } else if (!line.trim()) {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();
  if (inCode) blocks.push(`<pre><code>${escapeHTML(code.join("\n"))}</code></pre>`);
  return blocks.join("");
}

function isCompleted(task) {
  return task.phase === "done" || task.status === "completed";
}

function canDiscussRelease(task) {
  return !isArchived(task) && ((task.phase === "release" && ["waiting_user", "release_failed"].includes(task.status)) ||
    (task.phase === "done" && task.status === "completed"));
}

function isArchived(task) {
  return task.status === "archived" || Boolean(task.archivedAt);
}

function needsUserAction(task) {
  if (task.approval || task.status === "waiting_approval") return true;
  if (task.codexActive && task.status !== "persistence_error") return false;
  if (["dev_review", "risk_review", "release"].includes(task.phase) && task.status === "waiting_user") return true;
  return ["ready", "stage_failed", "paused", "needs_review", "release_failed", "persistence_error", "codex_error"].includes(task.status);
}

function taskState(task) {
  if (isArchived(task)) return ["已归档", "archived", "—"];
  if (isCompleted(task)) return ["已完成", "done", "✓"];
  if (task.codexActive && !needsUserAction(task)) return ["进行中", "running", "↻"];
  if (task.status === "paused") return ["已暂停", "paused", "Ⅱ"];
  if (task.status === "ready") return ["待开始", "waiting", "…"];
  if (task.status === "stage_failed") return ["阶段失败", "error", "!"];
  if (task.status === "codex_error") return ["Codex 连接失败", "error", "!"];
  if (task.status === "release_failed") return ["发布暂停", "error", "!"];
  if (task.status === "persistence_error") return ["状态保存失败", "error", "!"];
  if (needsUserAction(task)) return ["等待我处理", "waiting", "◷"];
  return ["进行中", "running", "↻"];
}

function timeAgo(value) {
  if (!value) return "—";
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return "—";
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`;
  return `${Math.floor(minutes / 1440)} 天前`;
}

async function refreshTasks() {
  if (state.tasksRefreshing) return;
  state.tasksRefreshing = true;
  try {
    const result = await api("/api/tasks");
    state.tasks = result?.list || [];
    $("#globalError").classList.add("hidden");
    renderRows();
    if (state.filter === "archived") await refreshArchiveGroups();
  } catch (error) {
    $("#globalError").textContent = `无法读取工作台数据：${error.message}`;
    $("#globalError").classList.remove("hidden");
    setConnection("mysql", "error");
  } finally {
    state.tasksRefreshing = false;
  }
}

async function refreshVisibleTasks() {
  if (document.hidden) return;
  if (!state.selected) {
    await refreshTasks();
    return;
  }
  const { id, phase, status } = state.selected;
  const releaseRunning = phase === "release" && status === "running";
  const eventsVisible = $("#workspaceDetails")?.getClientRects().length;
  if ((!releaseRunning && !eventsVisible) || state.taskPollID === id) return;
  state.taskPollID = id;
  try {
    await refreshSelectedTask(id, { background: true });
  } finally {
    if (state.taskPollID === id) state.taskPollID = null;
  }
}

window.setInterval(refreshVisibleTasks, 3000);
document.addEventListener("visibilitychange", refreshVisibleTasks);

async function refreshStatus() {
  try {
    const status = await api("/api/status");
    setConnection("codex", status.connections.codex);
    setConnection("mysql", status.connections.mysql);
  } catch {
    setConnection("mysql", "error");
  }
}

function setConnection(name, value) {
  const label = $(`#${name}State`);
  const dot = $(`#${name}Dot`);
  label.textContent = value === "online" ? "在线"
    : value === "available" ? "命令可用"
      : value === "unavailable" ? "不可用"
        : value === "error" ? "连接错误" : "检测中";
  dot.className = value === "online" ? "" : value === "available" ? "warn" : "fail";
}

function renderRows() {
  const tasks = state.tasks.filter((task) => {
    if (state.filter === "archived") {
      if (!isArchived(task)) return false;
      const group = task.archiveGroupId || defaultArchiveGroup.id;
      return group === state.archiveGroupFilter ||
        state.archiveGroups.some(({ id, parentId }) => id === group && parentId === state.archiveGroupFilter);
    }
    if (isArchived(task)) return false;
    if (state.filter === "waiting") return needsUserAction(task);
    if (state.filter === "done") return isCompleted(task);
    if (state.filter === "running") return !isCompleted(task) && !needsUserAction(task);
    return true;
    }).sort((a, b) => {
      const aWaiting = needsUserAction(a) ? 1 : 0;
      const bWaiting = needsUserAction(b) ? 1 : 0;
    return bWaiting - aWaiting || (new Date(b.updatedAt).getTime() || 0) - (new Date(a.updatedAt).getTime() || 0);
	});
  $("#taskCount").textContent = `${tasks.length} 个任务`;
  const activeTasks = state.tasks.filter((task) => !isArchived(task));
  const runningCount = activeTasks.filter((task) => !isCompleted(task) && !needsUserAction(task)).length;
  $("#runningCount").textContent = runningCount;
  $("#runningCount").classList.toggle("hidden", runningCount === 0);
  const waitingCount = activeTasks.filter(needsUserAction).length;
  $("#waitingCount").textContent = waitingCount;
  $("#waitingCount").classList.toggle("hidden", waitingCount === 0);
  $("#archiveFilterBar").classList.toggle("hidden", state.filter !== "archived");
  const pageCount = Math.ceil(tasks.length / state.taskPageSize);
  state.taskPage = Math.min(state.taskPage, Math.max(1, pageCount));
  const pageStart = (state.taskPage - 1) * state.taskPageSize;
  renderTaskPages(pageCount);
  const rows = $("#taskRows");
  rows.style.setProperty("--task-slots", String(pageCount > 1 ? state.taskPageSize : 0));
  const existing = new Map([...rows.querySelectorAll(".task-row")].map((row) => [row.dataset.id, row]));
  tasks.slice(pageStart, pageStart + state.taskPageSize).forEach((task, index) => {
    const [label, style, icon] = taskState(task);
    let row = existing.get(task.id);
    if (!row) {
      const template = document.createElement("template");
      template.innerHTML = '<div class="task-row" role="button" tabindex="0"><span><div class="task-name"></div><div class="task-sub"></div></span><span class="repo"></span><span class="phase"></span><span class="state"><i></i><span class="state-label"></span></span><span class="time"></span></div>';
      row = template.content.firstElementChild;
      row.dataset.id = task.id;
      const open = () => openTask(row.dataset.id);
      bindRequestClick(row, open, `open-task:${task.id}`);
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void runButtonRequest(row, open); }
      });
    }
    row.setAttribute("aria-label", `打开任务：${task.title}`);
    row.querySelector(".task-name").textContent = task.title;
    const groupName = isArchived(task) ? archiveGroupPath(task.archiveGroupId || defaultArchiveGroup.id) : "";
    row.querySelector(".task-sub").textContent = `${groupName ? groupName + " · " : ""}创建于 ${timeAgo(task.createdAt)}`;
    const repository = row.querySelector(".repo");
    repository.textContent = task.repositoryPath;
    repository.title = task.repositoryPath;
    row.querySelector(".phase").textContent = phaseLabels[displayPhase(task.phase)] || task.phase;
    const status = row.querySelector(".state");
    status.className = `state ${style}`;
    status.querySelector("i").textContent = icon;
    status.querySelector(".state-label").textContent = label;
    row.querySelector(".time").textContent = timeAgo(task.updatedAt);
    const currentAtIndex = rows.children[index];
    if (currentAtIndex !== row) rows.insertBefore(row, currentAtIndex || null);
    existing.delete(task.id);
  });
  existing.forEach((row) => row.remove());
  $("#empty").classList.toggle("hidden", tasks.length !== 0);
  $("#taskRows").classList.toggle("hidden", tasks.length === 0);
  if (tasks.length === 0 && state.tasks.length > 0) {
    $("#empty h3").textContent = "没有符合条件的任务";
    $("#empty p").textContent = "换一个筛选条件，或创建任务。";
    $("#emptyNew").textContent = "创建任务";
  } else {
    $("#empty h3").textContent = "从一个开发任务开始";
    $("#empty p").textContent = "选择本地仓库并描述需求，工作台会把任务交给 Codex。";
    $("#emptyNew").textContent = "创建任务";
  }
  document.querySelectorAll(".filter").forEach((item) => {
    item.setAttribute("aria-selected", String(item.dataset.filter === state.filter));
  });
  positionTaskSelections();
}

async function openTask(id) {
  stopConversationStream();
  try {
    state.selected = await api(`/api/tasks/${id}`);
    state.attachments = [];
    state.attachmentMenuOpen = false;
    state.conversation = [];
    state.conversationError = "";
    state.conversationLoading = true;
    state.codexModelsLoading = !state.codexModels.length;
    showTaskWorkspace();
    renderWorkspace({ entering: true });
    startConversationStream(id);
    void loadTaskConversation(id);
    if (!state.codexModels.length) void loadCodexModels();
  } catch (error) {
    alert(error.message);
  }
}

async function readTaskConversation(id) {
  const retryDelays = [750, 1500];
  for (let attempt = 0; ; attempt++) {
    try {
      return await api(`/api/tasks/${id}/conversation`);
    } catch (error) {
      const transient = error instanceof TypeError || /app-server (?:连接已关闭|已退出)|请求失败 \(50[0234]\)/.test(error.message);
      if (!transient || attempt >= retryDelays.length || state.selected?.id !== id) throw error;
      await new Promise((resolve) => window.setTimeout(resolve, retryDelays[attempt]));
      if (state.selected?.id !== id) throw error;
    }
  }
}

async function loadTaskConversation(id, { manual = false } = {}) {
  try {
    const conversation = await readTaskConversation(id);
    if (state.selected?.id !== id) return;
    if (!conversation.length && state.selected.phase === "plan" && state.selected.result?.initialImageNames?.length) {
      conversation.push({
        role: "user",
        text: initialTaskMessage({ requirement: state.selected.description, implementationApproach: state.selected.implementationApproach }),
        images: state.selected.result.initialImageNames,
        createdAt: state.selected.createdAt,
      });
    }
    const active = state.activeStreamMessage;
    if (active?.streaming && active.priorTurnText !== undefined) return;
    reconcileSteeringMessages(id, conversation);
    if (active?.streaming) {
      const last = conversation.at(-1);
      if (last?.role === "codex" && (last.text === active.text || (active.text && active.text.startsWith(last.text)))) conversation.pop();
      conversation.push(active);
    }
    state.conversation = conversation;
    state.conversationError = "";
  } catch (error) {
    if (state.selected?.id !== id) return;
    if (manual) throw error;
    state.conversation = [];
    state.conversationError = error.message;
  } finally {
    if (state.selected?.id === id) {
      state.conversationLoading = false;
      const apifoxStep = state.selected.result?.releaseSteps?.find((step) => step.id === "update_apifox");
      if ($(".release-panel") && apifoxStep?.status === "success" && !apifoxStep.summary) {
        renderWorkspace();
      } else {
        const panel = $(".conversation-panel");
        renderConversation(Boolean(panel && !panel.classList.contains("is-collapsed")));
      }
    }
  }
}

async function loadCodexModels() {
  try {
    const modelData = await api("/api/codex/models");
    state.codexModels = modelData.list || [];
    const defaultEntry = state.codexModels.find((model) => model.isDefault) || state.codexModels[0];
    state.codexDefaultModel = defaultEntry?.model || defaultEntry?.id || "";
    if (!selectedCodexModel()) state.selectedModel = state.codexDefaultModel;
  } catch {
    // Model discovery is optional for opening a task; the selector can use its fallback.
  } finally {
    state.codexModelsLoading = false;
    if (state.selected) renderWorkspace();
  }
}

const reasoningEffortLabels = {
  none: "关闭", minimal: "最低", low: "轻度", medium: "中",
  high: "高", xhigh: "极高", max: "Max", ultra: "Ultra",
};

function selectedCodexModel() {
  return state.codexModels.find((model) => (model.model || model.id) === state.selectedModel);
}

function modelEfforts(model) {
  return (model?.supportedReasoningEfforts || []).map((option) => option.reasoningEffort).filter(Boolean);
}

function selectedReasoningEffort(model, efforts = modelEfforts(model)) {
  if (!efforts.length) return "";
  const saved = localStorage.getItem(`workflow.reasoningEffort.${model.model || model.id}`);
  if (efforts.includes(saved)) return saved;
  return efforts.includes(model.defaultReasoningEffort) ? model.defaultReasoningEffort : efforts[0];
}

function fastServiceTier(model) {
  return model?.serviceTiers?.find((tier) => tier.id === "priority");
}

function turnPreferences() {
  const model = selectedCodexModel();
  return {
    model: state.selectedModel,
    reasoningEffort: selectedReasoningEffort(model),
    serviceTier: state.speedMode === "priority" && fastServiceTier(model) ? "priority" : "default",
  };
}

function effortPosition(index, count) {
  return `${count > 1 ? (index / (count - 1)) * 100 : 50}%`;
}

function modelPickerHTML(model, disabled) {
  const efforts = modelEfforts(model);
  const effort = selectedReasoningEffort(model, efforts);
  const effortIndex = efforts.indexOf(effort);
  const effortLabel = escapeHTML(reasoningEffortLabels[effort] || effort);
  const modelLabel = state.codexModelsLoading ? "模型正在加载…" : (model?.displayName || model?.name || model?.model || model?.id || "Codex 默认模型");
  if (disabled) state.modelMenuOpen = false;
  const menu = disabled ? "" : `<div class="model-picker-menu" id="modelPickerMenu" ${state.modelMenuOpen ? "" : "hidden"}>
    ${effort ? `<div class="model-effort">
      <div class="model-effort-heading"><label for="modelReasoningEffort">推理强度</label><strong id="modelEffortValue">${effortLabel}</strong></div>
      <input type="range" id="modelReasoningEffort" min="0" max="${efforts.length - 1}" step="any" value="${effortIndex}" aria-valuetext="${effortLabel}" style="--effort-progress: ${effortPosition(effortIndex, efforts.length)}" ${efforts.length === 1 ? "disabled" : ""}>
      <div class="model-effort-scale" aria-label="推理强度档位">${efforts.map((value, index) => `<button type="button" class="model-effort-stop ${index === effortIndex ? "active" : ""}" data-effort-stop="${index}" style="--effort-stop: ${effortPosition(index, efforts.length)}" aria-label="${escapeHTML(reasoningEffortLabels[value] || value)}" aria-pressed="${index === effortIndex}"><span>${escapeHTML(reasoningEffortLabels[value] || value)}</span></button>`).join("")}</div>
    </div>` : ""}
    <div class="model-picker-list" role="group" aria-label="可用模型">${state.codexModels.map((entry) => {
      const id = entry.model || entry.id;
      const label = entry.displayName || entry.name || id;
      return `<button type="button" class="model-picker-item" data-model="${escapeHTML(id)}" aria-pressed="${id === state.selectedModel}">${escapeHTML(label)}${entry.isDefault ? " · 默认" : ""}</button>`;
    }).join("")}</div>
  </div>`;
  return `<div class="model-picker"><button type="button" class="model-picker-button" id="toggleModelMenu" title="选择模型和推理强度" aria-expanded="${Boolean(state.modelMenuOpen)}" ${disabled ? "disabled" : 'aria-controls="modelPickerMenu"'}><span class="model-picker-icon" aria-hidden="true">✦</span><span>${escapeHTML(modelLabel)}</span>${effort ? `<span class="model-picker-effort" id="selectedModelEffort">${effortLabel}</span>` : ""}</button>${menu}</div>`;
}

function positionModelMenu() {
  const menu = $("#modelPickerMenu");
  if (!menu || menu.hidden) return;
  const anchorLeft = menu.parentElement.getBoundingClientRect().left;
  const maxLeft = document.documentElement.clientWidth - menu.offsetWidth - 8;
  menu.style.left = `${Math.max(8, Math.min(anchorLeft, maxLeft)) - anchorLeft}px`;
}

function setModelMenuOpen(open) {
  const menu = $("#modelPickerMenu");
  if (!menu) return;
  state.modelMenuOpen = open;
  menu.hidden = !open;
  $("#toggleModelMenu").setAttribute("aria-expanded", String(open));
  if (open) positionModelMenu();
}

function confirmUltra() {
  const dialog = $("#ultraWarning");
  dialog.returnValue = "";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "enable"), { once: true });
    dialog.showModal();
  });
}

function bindModelEffortSlider(model) {
  const slider = $("#modelReasoningEffort");
  if (!slider || slider.disabled) return;
  const efforts = modelEfforts(model);
  const valueLabel = $("#modelEffortValue");
  const buttonLabel = $("#selectedModelEffort");
  const stops = document.querySelectorAll(".model-effort-stop");
  const preferenceKey = `workflow.reasoningEffort.${model.model || model.id}`;
  let snapFrame = 0;

  const cancelSnap = () => {
    cancelAnimationFrame(snapFrame);
    snapFrame = 0;
  };
  const paintTrack = () => slider.style.setProperty("--effort-progress", effortPosition(slider.valueAsNumber, efforts.length));
  const paintStop = (index) => {
    const effort = efforts[index];
    const label = reasoningEffortLabels[effort] || effort;
    slider.setAttribute("aria-valuetext", label);
    valueLabel.textContent = label;
    stops.forEach((stop, stopIndex) => {
      stop.classList.toggle("active", stopIndex === index);
      stop.setAttribute("aria-pressed", String(stopIndex === index));
    });
    return label;
  };
  const setPosition = (position) => {
    slider.valueAsNumber = position;
    paintTrack();
  };
  const selectStop = (index) => {
    localStorage.setItem(preferenceKey, efforts[index]);
    buttonLabel.textContent = paintStop(index);
  };

  const snapTo = (index, animate) => {
    cancelSnap();
    const position = slider.valueAsNumber;
    if (!animate || position === index || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setPosition(index);
      return;
    }
    const start = performance.now();
    const settle = (now) => {
      snapFrame = 0;
      if (!slider.isConnected) return;
      const elapsed = Math.min(1, (now - start) / 140);
      const progress = 1 - (1 - elapsed) ** 3;
      setPosition(position + (index - position) * progress);
      if (elapsed < 1) snapFrame = requestAnimationFrame(settle);
    };
    snapFrame = requestAnimationFrame(settle);
  };
  const chooseStop = async (index, animate) => {
    const previous = efforts.indexOf(selectedReasoningEffort(model, efforts));
    snapTo(index, animate);
    if (efforts[index] === "ultra" && index !== previous) {
      const taskID = state.selected?.id;
      slider.disabled = true;
      paintStop(index);
      const confirmed = await confirmUltra();
      if (!slider.isConnected) {
        if (confirmed && state.selected?.id === taskID && selectedCodexModel() === model) {
          localStorage.setItem(preferenceKey, "ultra");
          renderWorkspace();
        }
        return;
      }
      slider.disabled = false;
      if (!$("#modelPickerMenu").hidden) slider.focus({ preventScroll: true });
      if (!confirmed) {
        paintStop(previous);
        snapTo(previous, true);
        return;
      }
    }
    selectStop(index);
  };

  slider.addEventListener("pointerdown", cancelSnap);
  slider.addEventListener("input", () => {
    cancelSnap();
    paintTrack();
    paintStop(Math.round(slider.valueAsNumber));
  });
  slider.addEventListener("change", () => {
    void chooseStop(Math.round(slider.valueAsNumber), true);
  });
  stops.forEach((stop) => stop.addEventListener("click", () => {
    void chooseStop(Number(stop.dataset.effortStop), true);
  }));
  slider.addEventListener("keydown", (event) => {
    const current = Math.round(slider.valueAsNumber);
    const last = efforts.length - 1;
    const targets = {
      ArrowLeft: current - 1, ArrowDown: current - 1, ArrowRight: current + 1, ArrowUp: current + 1,
      PageDown: current - 2, PageUp: current + 2, Home: 0, End: last,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    void chooseStop(Math.max(0, Math.min(last, targets[event.key])), false);
  });
}

document.addEventListener("pointerdown", (event) => {
  if (state.modelMenuOpen && !event.target.closest(".model-picker, .speed-confirm, #ultraWarning")) setModelMenuOpen(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !state.modelMenuOpen || $("#ultraWarning").open || $(".speed-confirm:popover-open")) return;
  setModelMenuOpen(false);
  $("#toggleModelMenu")?.focus();
});
window.addEventListener("resize", positionModelMenu);

function initialTaskMessage(data) {
  return `需求：\n${String(data.requirement || "").trim()}\n\n用户期望的实现方式：\n${String(data.implementationApproach || "").trim()}`;
}

function showTaskWorkspace() {
  const rememberedSidebarWidth = Number(localStorage.getItem("workflow.sidebarWidth"));
  if (window.innerWidth > 800) setWorkspaceSidebarWidth(rememberedSidebarWidth > 0 ? rememberedSidebarWidth : 280);
  document.body.classList.add("workspace-active");
  $("#listPage").classList.add("hidden");
  $("#workspacePage").classList.remove("hidden");
  $("#pageTitle").textContent = "任务工作区";
}

async function refreshSelectedTask(taskID, { manual = false, background = false } = {}) {
  const previousTask = state.selected;
  if (previousTask?.id !== taskID) return;
  try {
    const task = await api(`/api/tasks/${taskID}`);
    if (state.selected?.id !== taskID) return;
    if (background && (state.selected !== previousTask || JSON.stringify(task) === JSON.stringify(previousTask))) return;
    state.selected = task;
    if (background) {
      const { events, updatedAt, ...taskDetails } = task;
      const { events: previousEvents, updatedAt: previousUpdatedAt, ...previousDetails } = previousTask;
      if (JSON.stringify(taskDetails) === JSON.stringify(previousDetails)) {
        if (JSON.stringify(events) !== JSON.stringify(previousEvents)) renderRuntimeEvents(events);
        return;
      }
    }
    renderWorkspace();
  } catch (error) {
    if (manual) throw error;
    // The task view remains usable if a single refresh fails.
  }
}

async function refreshWorkspace() {
  const taskID = state.selected?.id;
  if (!taskID || state.refreshingTaskID === taskID) return;
  state.refreshingTaskID = taskID;
  const results = await Promise.allSettled([
    refreshSelectedTask(taskID, { manual: true }),
    loadTaskConversation(taskID, { manual: true }),
  ]);
  if (state.refreshingTaskID === taskID) state.refreshingTaskID = null;
  if (state.selected?.id !== taskID) return;
  const failed = results.find((result) => result.status === "rejected");
  if (failed) alert(`刷新失败，${failed.reason.message}`);
}

function fastModeDescription(tier) {
  const multiplier = tier?.description?.match(/\b(\d+(?:\.\d+)?)\s*[x×]\s*speed\b/i)?.[1];
  return multiplier ? `当前模型标注约 ${multiplier} 倍生成速度，用量会增加。` : "更快生成回复，用量会增加。";
}

document.addEventListener("click", (event) => {
  if (!state.attachmentMenuOpen || event.target.closest(".composer-add-wrap, #fileInput")) return;
  state.attachmentMenuOpen = false;
  if (state.selected) renderWorkspace();
});

function confirmNearButton(selector, title, description, confirmLabel) {
  return new Promise((resolve) => {
    const anchor = $(selector);
    if (!anchor || $(".speed-confirm")) { resolve(false); return; }
    const popup = document.createElement("div");
    popup.className = "speed-confirm";
    popup.popover = "auto";
    popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-labelledby", "speedConfirmTitle");
    popup.innerHTML = `<h3 id="speedConfirmTitle">${escapeHTML(title)}</h3><p>${escapeHTML(description)}</p><div class="speed-confirm-actions"><button type="button" data-cancel>取消</button><button type="button" data-confirm>${escapeHTML(confirmLabel)}</button></div>`;
    let confirmed = false;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      popup.style.left = `${Math.max(8, Math.min(rect.right - popup.offsetWidth, window.innerWidth - popup.offsetWidth - 8))}px`;
      const top = rect.top >= popup.offsetHeight + 18 ? rect.top - popup.offsetHeight - 10 : rect.bottom + 10;
      popup.style.top = `${Math.max(8, Math.min(top, window.innerHeight - popup.offsetHeight - 8))}px`;
    };
    popup.addEventListener("toggle", (event) => {
      if (event.newState !== "closed") return;
      window.removeEventListener("resize", position);
      popup.remove();
      resolve(confirmed);
    });
    popup.querySelector("[data-cancel]").addEventListener("click", () => popup.hidePopover());
    popup.querySelector("[data-confirm]").addEventListener("click", () => { confirmed = true; popup.hidePopover(); });
    (anchor.closest("dialog[open]") || document.body).append(popup);
    popup.showPopover();
    position();
    window.addEventListener("resize", position);
  });
}

function formatTokens(value) {
  if (value == null) return "—";
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  if (number >= 1e9) return `${(number / 1e9).toFixed(2)}B`;
  if (number >= 1e6) return `${(number / 1e6).toFixed(2)}M`;
  if (number >= 1e3) return `${(number / 1e3).toFixed(1)}K`;
  return String(number);
}

function usageStat(label, value) {
  return `<div class="usage-stat"><b>${value}</b><span>${escapeHTML(label)}</span></div>`;
}

function formatResetTime(resetsAt) {
  if (resetsAt == null) return "—";
  const timestamp = Number(resetsAt) * 1000;
  if (!Number.isFinite(timestamp)) return "—";
  const date = new Date(timestamp);
  const hhmm = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const monthDay = `${date.getMonth() + 1}月${date.getDate()}日`;
  const diff = timestamp - Date.now();
  if (diff <= 0) return `${monthDay} ${hhmm}`;
  const totalMinutes = Math.ceil(diff / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor(totalMinutes / 60) % 24;
  const minutes = totalMinutes % 60;
  const countdown = [days ? `${days} 天` : "", hours ? `${hours} 小时` : "", `${minutes} 分钟`].filter(Boolean).join(" ");
  return `${countdown}后（${monthDay} ${hhmm}）`;
}

function windowDurationLabel(minutes) {
  if (minutes == null) return "";
  if (minutes < 60) return `${minutes} 分钟`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} 小时`;
  return `${Math.round(minutes / 1440)} 天`;
}

function quotaBarClass(usedPercent) {
  if (usedPercent >= 100) return "is-full";
  if (usedPercent >= 80) return "is-high";
  return "";
}

function rateWindowHTML(title, fallbackLabel, window) {
  if (!window) return "";
  const used = Math.max(0, Math.min(100, Number(window.usedPercent) || 0));
  const duration = windowDurationLabel(window.windowDurationMins) || fallbackLabel;
  const reset = formatResetTime(window.resetsAt);
  return `<div class="quota-window"><div class="quota-window-head"><strong>${escapeHTML(title)}</strong><span class="quota-meta">${escapeHTML(duration)}${reset !== "—" ? ` · 重置 ${escapeHTML(reset)}` : ""}</span></div><div class="quota-bar"><span class="quota-bar-fill ${quotaBarClass(used)}" style="width:${used}%"></span></div><div class="quota-used">已用 ${used}%</div></div>`;
}

function rateLimitsHTML(limits) {
  const snapshot = limits?.rateLimits;
  if (!snapshot) return '<div class="usage-empty">暂无配额数据</div>';
  const allowed = limits.ordinaryUsageAllowed;
  const reached = allowed === false || snapshot.rateLimitReachedType === "rate_limit_reached";
  const status = allowed === null
    ? '<span class="quota-status unknown">额度状态未知</span>'
    : reached
      ? '<span class="quota-status blocked">已触达限流</span>'
      : '<span class="quota-status ok">额度正常</span>';
  const resets = limits.rateLimitResetCredits?.availableCount
    ? `<span class="quota-resets">剩余重置 ${limits.rateLimitResetCredits.availableCount} 次</span>`
    : "";
  const windows = [
    rateWindowHTML("本次额度", "短周期", snapshot.primary),
    rateWindowHTML("周期额度", "长周期", snapshot.secondary),
  ].filter(Boolean).join("");

  return `<div class="usage-section"><h3>配额状态</h3><div class="quota-status-row">${status}${resets}</div></div>${windows ? `<div class="usage-section"><h3>限流额度</h3><div class="quota-windows">${windows}</div></div>` : ""}`;
}

function usageHTML(usage) {
  const summary = usage.summary || {};
  const buckets = usage.dailyUsageBuckets || [];
  const recent = [...buckets].reverse().slice(0, 14);
  const maxDaily = recent.reduce((max, bucket) => Math.max(max, Number(bucket.tokens) || 0), 0);

  const stats = [
    usageStat("生命周期 tokens", formatTokens(summary.lifetimeTokens)),
    usageStat("单日峰值", formatTokens(summary.peakDailyTokens)),
    usageStat("连续使用天数", formatTokens(summary.currentStreakDays)),
    usageStat("最长连续天数", formatTokens(summary.longestStreakDays)),
  ].join("");

  const daily = recent.length
    ? `<div class="usage-daily">${recent.map((bucket) => {
      const tokens = Number(bucket.tokens) || 0;
      const width = maxDaily > 0 ? Math.max(2, Math.round((tokens / maxDaily) * 100)) : 0;
      return `<div class="usage-row"><span class="usage-date">${escapeHTML(bucket.startDate)}</span><span class="usage-bar-wrap"><span class="usage-bar" style="width:${width}%"></span></span><span class="usage-tokens">${formatTokens(tokens)}</span></div>`;
    }).join("")}</div>`
    : '<div class="usage-empty">暂无每日用量数据</div>';

  return `<div class="usage-section"><h3>账户概览</h3><div class="usage-stats">${stats}</div></div>
    <div class="usage-section"><h3>近 ${recent.length} 天用量</h3>${daily}</div>`;
}

const usageRefreshIntervalMs = 5 * 60 * 1000;
let accountLimits = null;
let accountUsage = null;
let usageRequestFailures = [];
let usageRefreshPending = false;

function quotaResetCountdown(resetsAt) {
  if (!Number.isFinite(resetsAt)) return "";
  const reset = new Date(resetsAt * 1000);
  const minutesLeft = Math.max(0, Math.ceil((reset.getTime() - Date.now()) / 60000));
  const days = Math.floor(minutesLeft / 1440);
  const hours = Math.floor(minutesLeft / 60) % 24;
  const minutes = minutesLeft % 60;
  const countdown = [days && `${days}d`, hours && `${hours}h`, `${minutes}m`].filter(Boolean).join(" ");
  const resetTime = reset.toLocaleString([], {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
  return `<time class="sidebar-usage-reset" datetime="${reset.toISOString()}" title="重置时间 ${escapeHTML(resetTime)}"><span aria-hidden="true">◷</span> ${countdown}</time>`;
}

function quotaHighlight(window, exhaustedLabel = "0%") {
  const remaining = Math.max(0, Math.min(100, 100 - window.usedPercent));
  const level = remaining <= 10 ? "low" : remaining <= 30 ? "warning" : "healthy";
  return `<b class="quota-highlight ${level}">${remaining === 0 ? exhaustedLabel : `${remaining}%`}</b>`;
}

function renderSidebarQuota() {
  const snapshot = accountLimits?.rateLimits;
  const primary = snapshot?.primary;
  const secondary = snapshot?.secondary;
  const shortLabel = windowDurationLabel(primary?.windowDurationMins) || "短周期";
  const resets = accountLimits?.rateLimitResetCredits?.availableCount;
  $("#sidebarUsageData").innerHTML = [
    primary ? `<div class="sidebar-usage-row"><span class="sidebar-usage-value">${escapeHTML(shortLabel)}${primary.usedPercent < 100 ? "剩 " : " "}${quotaHighlight(primary, "用完")}</span>${quotaResetCountdown(primary.resetsAt)}</div>` : "",
    secondary || resets != null ? `<div class="sidebar-usage-row"><span class="sidebar-usage-value">${secondary ? `额度 ${quotaHighlight(secondary)}` : ""}${resets != null ? `${secondary ? " · " : ""}重置 <b>${resets}</b> 次` : ""}</span>${quotaResetCountdown(secondary?.resetsAt)}</div>` : "",
  ].join("");
}

const usageLimitMessage = "已达到用量上限";
const sendUsageLimits = new Set();

function renderConversationUsageNotice() {
  const notice = $("#conversationUsageNotice");
  if (!notice) return;
  const task = state.selected;
  const snapshot = accountLimits?.rateLimits;
  const accountBlocked = accountLimits?.ordinaryUsageAllowed === false ||
    snapshot?.rateLimitReachedType === "rate_limit_reached" ||
    [snapshot?.primary, snapshot?.secondary].some(window => window?.usedPercent >= 100);
  const lastError = task?.events?.findLast(event => event.kind === "error");
  const turnBlocked = task?.status === "codex_error" && lastError?.message === usageLimitMessage;
  notice.hidden = !(accountBlocked || turnBlocked || sendUsageLimits.has(task?.id));
}

function renderAccountUsage() {
  renderSidebarQuota();
  renderConversationUsageNotice();
  $("#sidebarUsageStatus").textContent = usageRefreshPending
    ? ""
    : usageRequestFailures.includes("配额")
      ? "配额刷新失败"
      : $("#sidebarUsageData").children.length ? "" : "暂无用量数据";

  if (!$("#usageDialog").open) return;
  $("#usageBody").innerHTML = `${usageRequestFailures.length ? `<div class="usage-error">${escapeHTML(usageRequestFailures.join("和"))}刷新失败</div>` : ""}${accountLimits ? rateLimitsHTML(accountLimits) : ""}${accountUsage ? usageHTML(accountUsage) : ""}`;
}

async function refreshAccountUsage() {
  if (usageRefreshPending) return;
  usageRefreshPending = true;
  $("#refreshUsage").disabled = true;
  usageRequestFailures = [];
  renderAccountUsage();

  try {
    const [limits, usage] = await Promise.allSettled([
      api("/api/codex/rate-limits"),
      api("/api/codex/usage"),
    ]);
    if (limits.status === "fulfilled") {
      accountLimits = limits.value;
      if (accountLimits?.ordinaryUsageAllowed === true) sendUsageLimits.clear();
    } else usageRequestFailures.push("配额");
    if (usage.status === "fulfilled") accountUsage = usage.value;
    else usageRequestFailures.push("用量");
  } finally {
    usageRefreshPending = false;
    $("#refreshUsage").disabled = false;
    renderAccountUsage();
  }
}

function openUsageDialog() {
  $("#usageDialog").showModal();
  renderAccountUsage();
}

function runtimeEventIcon(event) {
  const message = event.message || "";
  if (event.kind === "error" || /失败|遇到阻塞|已暂停|已终止|进程已退出|已停止自动续跑|尚未输出/.test(message)) {
    return { style: "failed", symbol: "!", label: "失败或已停止" };
  }
  if (!/未完成|等待.*完成/.test(message) && /(?:完成|通过|成功|已就绪)(?:$|[，。])/.test(message)) {
    return { style: "completed", symbol: "✓", label: "已完成" };
  }
  return { style: "pending", symbol: "◷", label: "进行中或状态更新" };
}

function isPendingRisk(risk) {
  return risk.status !== "accepted" && risk.status !== "fixed";
}

function renderRiskCard(risk, editable, draft, disabled) {
  const id = escapeHTML(risk.id);
  const accepted = risk.status === "accepted" || (editable && draft?.accepted);
  return `<article class="risk-card">
    <b>${escapeHTML(risk.title)} · ${escapeHTML(risk.category)}</b>
    <p>${escapeHTML(risk.location)}：${escapeHTML(risk.impact)}</p>
    <p>建议：${escapeHTML(risk.suggestion)} · 状态：${escapeHTML(risk.status || "pending")}</p>
    ${editable ? `<textarea id="riskComment-${id}" rows="2" aria-label="整改意见" placeholder="填写整改意见" ${accepted ? "hidden" : ""} ${disabled ? "disabled" : ""}>${escapeHTML(draft?.comment || "")}</textarea>` : ""}
    ${editable || accepted ? `<div class="result-action-buttons risk-review-actions risk-card-actions">
      ${editable && risk.suggestion?.trim() ? `<button type="button" class="button" data-adopt-risk-suggestion ${accepted ? "hidden" : ""} ${disabled ? "disabled" : ""}>采纳建议</button>` : ""}
      <button type="button" class="button risk-accept-button" data-risk-accept="${id}" aria-pressed="${Boolean(accepted)}" ${!editable || disabled ? "disabled" : ""}>${accepted ? "已接受风险" : "接受风险"}</button>
    </div>` : ""}
    ${!editable && risk.comment ? `<p class="risk-comment">处置意见：${escapeHTML(risk.comment)}</p>` : ""}
  </article>`;
}

function collectRiskDecisions(pendingRisks, drafts) {
  const decisions = [];
  for (const risk of pendingRisks) {
    const draft = drafts?.get(risk.id);
    if (draft?.accepted) {
      decisions.push({ riskId: risk.id, action: "accept", comment: "" });
    } else if (draft?.comment.trim()) {
      decisions.push({ riskId: risk.id, action: "fix", comment: draft.comment.trim() });
    }
  }
  return decisions;
}

function riskSubmitState(pendingRisks, drafts) {
  const decisions = collectRiskDecisions(pendingRisks, drafts);
  const hasFixes = decisions.some((decision) => decision.action === "fix");
  const allAccepted = pendingRisks.length > 0 && !hasFixes && decisions.length === pendingRisks.length;
  return { label: hasFixes ? "一键整改" : "确认风险并开始发布", enabled: hasFixes || allAccepted, alignLeft: hasFixes };
}

function renderDeploymentControls(task) {
  const suggested = task.result?.deploymentParameterCheck?.args;
  const stored = task.result?.deploymentArgs;
  const value = state.deploymentDrafts.get(task.id) ??
    (suggested?.length ? JSON.stringify(suggested) : stored?.length ? JSON.stringify(stored) : "");
  return `<div class="release-deployment-options">
    <label for="releaseDeploymentArgs">启动命令或参数</label>
    <textarea id="releaseDeploymentArgs" rows="2" placeholder="一次性命令示例：system-tag-backfill&#10;常规命令参数示例：--port 8080">${escapeHTML(value)}</textarea>
    <div class="result-action-buttons">
      <button type="button" class="button primary" data-approval="deploy_default">直接执行</button>
      <button type="button" class="button" data-approval="deploy_with_args" ${value.trim() ? "" : "disabled"}>带启动参数执行</button>
    </div>
  </div>`;
}

function parseDeploymentArgs(input) {
  const value = input.trim();
  if (value.startsWith("[")) {
    const args = JSON.parse(value);
    if (!Array.isArray(args) || !args.length || !args[0]?.trim?.() || args.some((arg) => typeof arg !== "string")) throw new Error();
    return args;
  }
  const args = [];
  let arg = "", quote = "", escaped = false, started = false;
  for (const char of value) {
    if (escaped) {
      arg += char;
      escaped = false;
    } else if (char === "\\" && quote !== "'") {
      escaped = started = true;
    } else if (quote) {
      if (char === quote) quote = "";
      else arg += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (/\s/u.test(char)) {
      if (started) args.push(arg);
      arg = "";
      started = false;
    } else {
      arg += char;
      started = true;
    }
  }
  if (quote || escaped) throw new Error();
  if (started) args.push(arg);
  if (!args[0]?.trim()) throw new Error();
  return args;
}

function releasePanelSteps(steps) {
  const grouped = [];
  for (const step of steps) {
    if (step.id === "notify" && step.status === "pending") continue;
    if (!["git_commit", "git_push", "git_merge", "build", "deploy"].includes(step.id)) {
      grouped.push({ ...step, name: step.id === "git" ? "Git 命令执行" : step.name, parts: [step] });
      continue;
    }
    const git = step.id.startsWith("git_");
    const groupID = git ? "git" : "deployment";
    let group = grouped.find((entry) => entry.id === groupID);
    if (!group) {
      group = { id: groupID, name: git ? "Git 命令执行" : "构建与部署", parts: [] };
      grouped.push(group);
    }
    group.parts.push(step);
  }
  return grouped.map((group) => {
    if (group.parts.length === 1) return { ...group.parts[0], name: group.name };
    const active = group.parts.find((step) => step.status === "failed") ||
      group.parts.find((step) => ["running", "waiting_review", "waiting_input"].includes(step.status)) ||
      group.parts.find((step) => step.status === "pending") || group.parts.at(-1);
    const progress = group.parts.flatMap((step) => step.progress?.length ? step.progress
      : step.status === "pending" ? [] : [{ label: step.activity || step.name, status: step.status }]);
    const output = group.parts.filter((step) => step.output).map((step) => step.output).join("\n");
    return { ...active, id: group.id, name: group.name, progress, output,
      outputMilestones: group.parts.flatMap((step) => step.outputMilestones || []),
      detailLogIncomplete: group.parts.some((step) => step.detailLogIncomplete),
      outputTruncated: group.parts.some((step) => step.outputTruncated) };
  });
}

function savedReleaseSteps(task) {
  return task.result?.releaseSteps?.length ? task.result.releaseSteps : task.result?.report?.releaseSteps || [];
}

function releaseStage(id) {
  if (id === "git" || id.startsWith("git_")) return "git";
  if (["build", "deploy", "deployment", "notify"].includes(id)) return "deployment";
  return id;
}

function renderReleaseConflict(task) {
  const conflict = task.result?.releaseConflict;
  if (!conflict?.files?.length || task.status !== "waiting_user") return "";
  return `<section class="release-conflicts">
    <div><h4>合并冲突待重试</h4><p>仓库 ${escapeHTML(conflict.repository)}</p></div>
    <ul>${conflict.files.map((file) => `<li>${escapeHTML(file.path)}</li>`).join("")}</ul>
    ${!isArchived(task) ? '<div class="result-action-buttons"><button type="button" class="button primary" data-approval="resolve_conflict">重试自动解决冲突</button></div>' : ""}
  </section>`;
}

function compactApifoxProgress(entries) {
  const groups = new Map();
  const priority = ["pending", "skipped", "waiting_review", "success", "failed", "running"];
  for (const entry of entries) {
    const group = groups.get(entry.label);
    if (!group) {
      groups.set(entry.label, { ...entry, count: 1 });
      continue;
    }
    group.count++;
    if (priority.indexOf(entry.status) > priority.indexOf(group.status)) group.status = entry.status;
  }
  const shortLabels = new Map([
    ["查询 Apifox 项目、分支或接口", "查询项目及接口"],
    ["读取接口文档（核对现有内容或回读验证）", "读取接口文档"],
  ]);
  return [...groups.values()].map((entry) => ({ ...entry, label: shortLabels.get(entry.label) || entry.label }));
}

function apifoxReleaseOverview(task, historical) {
  const step = savedReleaseSteps(task).find((item) => item.id === "update_apifox");
  if (step?.status !== "success") return null;
  if (step.summary) return { summary: step.summary, endpoints: step.endpoints || [] };
  if (historical || state.conversationLoading) return null;

  // Older tasks recorded the verified outcome in the Codex reply.
  for (let index = state.conversation.length - 1; index >= 0; index--) {
    const message = state.conversation[index];
    if (message.role !== "codex") continue;
    const lines = (message.rawText || message.text || "").split("\n");
    for (const line of lines) {
      const marker = "WORKFLOW_EVENT:";
      const trimmed = line.trim();
      if (!trimmed.startsWith(marker)) continue;
      let event;
      try {
        event = JSON.parse(trimmed.slice(marker.length));
      } catch {
        continue;
      }
      if (event?.type !== "apifox_updated") continue;
      const endpoints = new Map();
      for (const row of lines) {
        const columns = row.trim().split("|").map((part) => part.trim().replaceAll("`", ""));
        const route = columns[1]?.match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/[^\s?]+)$/u);
        if (columns[0] === "" && route) {
          endpoints.set(route[0], { method: route[1], path: route[2], summary: columns[2] });
        }
      }
      return { summary: event.summary, endpoints: event.endpoints || [...endpoints.values()] };
    }
  }
  return { summary: "接口文档已更新并回读验证", endpoints: [] };
}

function gitReleaseOverview(task) {
  return (task.result?.releaseGitRepositories || []).filter((repo) => repo.done).map((repo) => {
    const path = repo.path === "." ? task.repositoryPath : repo.path;
    const name = path?.split("/").filter(Boolean).at(-1);
    return name ? `${name} 更改已推送并合入 dev，已切回原开发分支` : "";
  }).filter(Boolean);
}

function renderDeploymentRepair(task, releaseDetailsOpen) {
  const failure = task.deploymentFailure;
  if (!failure || isArchived(task)) return "";
  const draft = state.deploymentRepairDrafts.get(task.id) || "";
  return `<form id="deploymentRepairForm" class="release-conflict-card">
    <strong>部署失败分析</strong>
    <div class="release-conflict-section"><h5>失败原因</h5><p>${escapeHTML(failure.reason)}</p></div>
    ${failure.suggestion ? `<div class="release-conflict-section"><h5>修改建议</h5><div class="conversation-text">${renderMarkdown(failure.suggestion)}</div></div>` : ""}
    ${failure.report ? `<details class="release-node-details" data-release-details="deployment-failure-report" ${releaseDetailsOpen.has("deployment-failure-report") ? "open" : ""}><summary>远端分析原文</summary><p class="release-step-activity">${escapeHTML(failure.report)}</p></details>` : ""}
    <label for="deploymentRepairInput">修复意见</label>
    <textarea id="deploymentRepairInput" rows="3" required>${escapeHTML(draft)}</textarea>
    <div class="result-action-buttons">
      ${failure.suggestion ? '<button type="button" class="button" id="adoptDeploymentRepair">采纳建议</button>' : ""}
      <button type="submit" class="button primary">立即修复</button>
    </div>
  </form>`;
}

let deploymentLogView;

function deploymentLogButtonHTML(stepId, roundIndex, attemptIndex = "") {
  return `<button type="button" class="button release-card-button" data-open-deployment-log="${escapeHTML(stepId)}" data-release-round-index="${roundIndex}" data-release-attempt-index="${attemptIndex}">查看详细日志</button>`;
}

function openDeploymentLog(task, stepId, roundIndex, attemptIndex = "") {
  const dialog = $("#deploymentLogDialog");
  $("#deploymentLogContent").textContent = "";
  const result = roundIndex === "" ? task.result : task.result?.releaseRounds?.[Number(roundIndex)];
  const logId = attemptIndex === "" ? result?.deploymentLogID : result?.releaseAttempts?.[Number(attemptIndex)]?.deploymentLogID;
  deploymentLogView = { taskId: task.id, stepId, roundIndex, attemptIndex, logId, offset: 0, loading: false };
  dialog.showModal();
  deploymentLogView.timer = window.setInterval(refreshDeploymentLog, 1000);
  return refreshDeploymentLog();
}

async function refreshDeploymentLog() {
  const view = deploymentLogView;
  const task = state.selected;
  if (!view || view.loading || view.taskId !== task?.id) return;
  const historical = view.roundIndex !== "" || view.attemptIndex !== "";
  const result = view.roundIndex !== "" ? task.result?.releaseRounds?.[Number(view.roundIndex)] : task.result;
  const step = view.attemptIndex !== "" ? result?.releaseAttempts?.[Number(view.attemptIndex)]
    : releasePanelSteps(savedReleaseSteps({ result })).find((item) => item.id === view.stepId);
  const body = $("#deploymentLogContent");
  const notice = $("#deploymentLogNotice");
  const atBottom = body.scrollHeight - body.clientHeight - body.scrollTop < 18;
  const showNotice = (message) => {
    notice.hidden = !message;
    notice.textContent = message;
  };
  const showSavedTail = () => {
    const text = step?.output || "";
    if (body.textContent !== text) body.textContent = text;
    showNotice(step?.outputTruncated ? "旧记录的开头未保存，以下是当时留存的日志。" : text ? "" : (historical || isCompleted(task)) ? "没有留存的命令输出。" : "等待命令输出…");
    if (atBottom) body.scrollTop = body.scrollHeight;
  };
  if (!view.logId) {
    showSavedTail();
    if (historical || isCompleted(task)) window.clearInterval(view.timer);
    return;
  }
  view.loading = true;
  try {
    const response = await fetch(`/api/tasks/${encodeURIComponent(view.taskId)}/deployment-logs/${encodeURIComponent(view.logId)}`, {
      cache: "no-store",
      headers: view.offset ? { Range: `bytes=${view.offset}-` } : {},
    });
    if (deploymentLogView !== view) return;
    if (response.status === 404 && !view.offset) {
      showSavedTail();
      return;
    }
    showNotice(step?.detailLogIncomplete ? "部分日志未能完整记录。" : "");
    if (response.status === 416) return;
    if (!response.ok) throw new Error();
    const chunk = await response.arrayBuffer();
    if (deploymentLogView !== view) return;
    if (response.status !== 206) {
      body.textContent = "";
      view.offset = 0;
    }
    body.append(new TextDecoder().decode(chunk));
    view.offset += chunk.byteLength;
    if (!body.textContent) showNotice("等待命令输出…");
    if (atBottom) body.scrollTop = body.scrollHeight;
  } catch {
    if (deploymentLogView === view) showNotice("暂时无法读取详细日志，正在重试。");
  } finally {
    view.loading = false;
    if (deploymentLogView === view && (historical || (step?.status !== "running" && task.status !== "running"))) {
      window.clearInterval(view.timer);
    }
  }
}

function deploymentMilestoneLabel(label) {
  return label?.replace(/^\s*(?:✅|✔️?|✓)\s*/u, "");
}

function renderReleaseStepRecord(step, statuses) {
  const deploymentRunning = step.status === "running" && ["build", "deploy", "deployment"].includes(step.id);
  const latest = deploymentRunning ? deploymentMilestoneLabel(step.outputMilestones?.at(-1)) : "";
  const startedAt = latest ? step.outputMilestoneAt || step.startedAt : step.startedAt;
  const time = [startedAt, step.finishedAt].filter(Boolean).map((value) => new Date(value).toLocaleString()).join(" → ");
  const outcome = latest || step.skipReason || step.summary || step.activity ||
    (step.id === "update_apifox" && step.status === "skipped" ? "本次发布无接口变更" : "");
  return `<p class="release-step-activity"><strong>${escapeHTML(step.name)} · ${statuses[step.status]?.label || "无记录"}</strong>
    ${time ? `<br>${escapeHTML(time)}` : ""}${outcome ? `<br>${escapeHTML(outcome)}` : ""}</p>
    ${step.error ? `<p class="release-step-error">${escapeHTML(step.error)}</p>` : ""}`;
}

function renderPreviousReleaseRecord(step, statuses, listItem = true, logButton = "") {
  const tag = listItem ? "li" : "div";
  return `<${tag}>${renderReleaseStepRecord(step, statuses)}
    ${step.progress?.length ? `<ul class="release-progress">${step.progress.map((entry) =>
      `<li><span class="release-progress-label">${escapeHTML(entry.label)} · ${statuses[entry.status]?.label || "无记录"}</span></li>`).join("")}</ul>` : ""}
    ${step.endpoints?.length ? `<ul class="release-endpoints">${step.endpoints.map((endpoint) =>
      `<li>${escapeHTML(endpoint.method)} ${escapeHTML(endpoint.path)} ${escapeHTML(endpoint.summary || "")}</li>`).join("")}</ul>` : ""}
    ${step.outputMilestones?.length ? `<ul class="release-deployment-milestones">${step.outputMilestones.map((item) => `<li>${escapeHTML(item)}</li>`).join("")}</ul>` : ""}
    ${logButton}</${tag}>`;
}

function renderReleaseCards(task, releaseDetailsOpen, roundIndex = "") {
  const historical = roundIndex !== "";
  const statuses = {
    pending: { label: "待执行", icon: "" },
    running: { label: "执行中", icon: "" },
    success: { label: "已完成", icon: "✓" },
    failed: { label: "失败", icon: "!" },
    skipped: { label: "已跳过", icon: "–" },
    waiting_review: { label: "等待审核", icon: "!" },
    waiting_input: { label: "等待执行", icon: "◷" },
  };
  const completed = historical || isCompleted(task);
  const savedSteps = savedReleaseSteps(task);
  const steps = releasePanelSteps(completed ? savedSteps.filter((step) => step.id !== "notify") : savedSteps);
  const releaseAttempts = task.result?.releaseAttempts || [];
  return steps.length ? `<ol class="release-steps">${steps.map((step) => {
    const status = Object.hasOwn(statuses, step.status) ? step.status : "pending";
    const { label, icon } = statuses[status];
    const isGit = step.name === "Git 命令执行";
    const isApifox = step.id === "update_apifox";
    const isDeployment = ["build", "deploy", "deployment"].includes(step.id);
    const deploymentLog = (isDeployment || step.id === "notify") && (step.output || step.outputTruncated || (task.result?.deploymentLogID && status !== "pending"));
    const stage = releaseStage(step.id);
    const currentRecords = savedSteps.filter((entry) => releaseStage(entry.id) === stage && entry.status !== "pending");
    const earlierRecords = releaseAttempts.flatMap((entry, index) => releaseStage(entry.id) === stage ? [{ entry, index }] : []);
    const autoExpand = !completed && ["running", "waiting_review", "waiting_input"].includes(status);
    const progress = isApifox && !autoExpand ? compactApifoxProgress(step.progress || []) : step.progress;
    const deploymentMilestones = deploymentLog ? (task.result?.deploymentLogID
      ? (step.outputMilestones?.length ? step.outputMilestones : [step.activity].filter(Boolean))
      : [...new Set([...(progress || []).map((entry) => entry.label), ...(step.outputMilestones || [])])]) : [];
    const apifoxOverview = isApifox ? apifoxReleaseOverview(task, historical) : null;
    const gitOverview = isGit ? gitReleaseOverview(task) : [];
    const deploymentActivity = isDeployment && status === "running"
      ? deploymentMilestoneLabel(currentRecords.find((entry) => entry.status === "running")?.outputMilestones?.at(-1))
      : "";
    const activity = deploymentActivity || (isApifox ? progress?.at(-1)?.label || step.activity : step.activity || progress?.at(-1)?.label);
    const summaryLines = [...gitOverview];
    if (apifoxOverview?.summary) {
      summaryLines.push(apifoxOverview.summary);
    } else if (activity && !(isApifox && status === "success") && (!gitOverview.length || status !== "success")) {
      summaryLines.push(activity);
    }
    const completedDeployment = isDeployment && status === "success";
    const deploymentLogButton = deploymentLog ? deploymentLogButtonHTML(step.id, roundIndex) : "";
    const deploymentOverview = completedDeployment ? [
      deploymentMilestones.filter((item) => /\bdeploy success$/.test(item))
        .map((item) => item.replace(/^✅\s*|\s+deploy success$/g, ""))
        .join("、"),
      deploymentMilestones.findLast((item) => /^(钉钉通知发送|跳过钉钉通知)/.test(item)),
      step.oneOffNotice || deploymentMilestones.findLast((item) => item.startsWith("system-tag-backfill 已交给远端后台")),
    ] : [];
    const recordKey = historical ? `round-${roundIndex}-${stage}` : stage;
    const deploymentProgress = deploymentMilestones.map((label, index) => {
      const failed = /失败|\b(?:failed|error)\b/i.test(label);
      const complete = /成功|完成|已连接|已交给|跳过|deploy success/.test(label);
      const latest = index === deploymentMilestones.length - 1;
      return {
        label: deploymentMilestoneLabel(label),
        status: failed ? "failed" : complete || !latest || status === "success" ? "success" : status,
      };
    });
    const visibleProgress = isDeployment ? deploymentProgress : progress;
    const progressList = visibleProgress?.length ? `<ul class="release-progress" aria-label="${escapeHTML(step.name)}执行进度">${visibleProgress.map((entry) => {
      const entryStatus = Object.hasOwn(statuses, entry.status) ? entry.status : "pending";
      const { label, icon } = statuses[entryStatus];
      return `<li>
        <span class="release-progress-icon ${entryStatus}" role="img" aria-label="${label}" title="${label}">${icon || (entryStatus === "running" ? "" : "·")}</span>
        <span class="release-progress-label">${escapeHTML(entry.label)}</span>
        ${entry.count > 1 ? `<span class="release-progress-count" aria-label="共 ${entry.count} 次">×${entry.count}</span>` : ""}
      </li>`;
    }).join("")}</ul>` : "";
    const endpoints = apifoxOverview?.endpoints || [];
    const endpointList = endpoints.length ? `<ul class="release-endpoints" aria-label="已更新接口">${endpoints.map((endpoint) => `<li><strong>${escapeHTML(endpoint.method)} ${escapeHTML(endpoint.path)}</strong>${endpoint.summary ? `<span>${escapeHTML(endpoint.summary)}</span>` : ""}</li>`).join("")}</ul>` : "";
    const milestoneList = !isDeployment && deploymentMilestones.length ? `<ul class="release-deployment-milestones">${deploymentMilestones.map((item) => `<li>${escapeHTML(item)}</li>`).join("")}</ul>` : "";
    const detailsOpen = autoExpand || releaseDetailsOpen.has(recordKey);
    const historyKey = `${recordKey}-history`;
    const hasDetails = completed || autoExpand || currentRecords.length || earlierRecords.length || deploymentLogButton;
    const cardSummary = completedDeployment
      ? [deploymentOverview[0] ? `${deploymentOverview[0]} 已部署` : "构建与部署完成", ...deploymentOverview.slice(1)]
      : step.skipReason ? [step.skipReason]
      : isApifox && status === "skipped" ? ["本次发布无接口变更"]
      : summaryLines;
    return `<li class="release-step">
      <div class="release-step-heading">
        <span class="release-step-icon ${status}" aria-hidden="true">${icon}</span>
        <div><strong>${escapeHTML(step.name)}</strong><span class="release-step-status ${status}">${label}</span></div>
      </div>
      ${hasDetails || cardSummary.some(Boolean) ? `<div class="release-node-summary">
        ${cardSummary.filter(Boolean).map((line) => `<p class="release-step-activity">${escapeHTML(line)}</p>`).join("")}
        ${hasDetails ? `<details class="release-node-details" data-release-details="${recordKey}" ${autoExpand ? "data-release-auto-open" : ""} ${detailsOpen ? "open" : ""}>
          <summary>执行明细</summary>
          ${currentRecords.length ? currentRecords.map((entry) => entry.id === "notify" ? renderPreviousReleaseRecord(entry, statuses, false) : renderReleaseStepRecord(entry, statuses)).join("") : '<p class="release-step-activity">没有留存的执行记录。</p>'}
          ${endpointList}${progressList}${milestoneList}${deploymentLogButton}
          ${earlierRecords.length ? `<details class="release-node-details" data-release-details="${historyKey}" ${releaseDetailsOpen.has(historyKey) ? "open" : ""}>
            <summary>历史执行记录（${earlierRecords.length}）</summary>
            <ul class="release-history">${earlierRecords.map(({ entry, index }) => renderPreviousReleaseRecord(entry, statuses, true,
              entry.deploymentLogID || entry.output || entry.outputTruncated ? deploymentLogButtonHTML(entry.id, roundIndex, index) : "")).join("")}</ul>
          </details>` : ""}
        </details>` : ""}
      </div>` : ""}
      ${status === "failed" && !completed ? `<p class="release-step-error">${escapeHTML(step.error || "发布步骤执行失败")}</p>` : ""}
    </li>`;
  }).join("")}</ol>` : '<p class="task-sub">等待发布步骤初始化</p>';
}

function renderReleasePanel(task, open, releaseDetailsOpen = new Set()) {
  const steps = savedReleaseSteps(task);
  const deployStep = releasePanelSteps(steps).find((step) => step.name === "构建与部署");
  const archived = isArchived(task);
  const canChooseDeployment = !archived && ["waiting_input", "failed"].includes(deployStep?.status);
  const currentReleaseStep = steps.find((step) => !["success", "skipped"].includes(step.status));
  const canRetry = task.phase === "release" && task.status === "release_failed" && !archived && currentReleaseStep?.status === "failed";
  const canStartReleaseStep = canDiscussRelease(task) && !canChooseDeployment && currentReleaseStep?.status === "waiting_input";
  const canSkipReleaseStep = canDiscussRelease(task) && ["waiting_input", "failed"].includes(currentReleaseStep?.status);
  const releaseControlsDisabled = task.codexActive || isCodexActive();
  const rounds = task.result?.releaseRounds || [];
  const latestKey = `round-${rounds.length}`;
  const latestOpen = !releaseDetailsOpen.has(`closed-${latestKey}`);
  return `<details class="workspace-panel release-panel" aria-labelledby="releasePanelTitle" ${open ? "open" : ""}>
    <summary class="panel-title" id="releasePanelTitle">自动发布</summary>
    <div class="panel-body release-panel-body">
      <details class="release-round" data-latest-release-round="${latestKey}" ${latestOpen ? "open" : ""}>
        <summary>第 ${rounds.length + 1} 轮 · 最新</summary>
        ${renderReleaseCards(task, releaseDetailsOpen)}
      </details>
      ${renderReleaseConflict(task)}
      ${renderDeploymentRepair(task, releaseDetailsOpen)}
      ${canChooseDeployment && task.status === "waiting_user" && task.result?.deploymentParameterCheck
        ? `<div class="result-action-buttons"><button type="button" class="button primary" id="openDeploymentParameters">选择部署方式</button></div>
          <dialog id="deploymentParametersDialog" aria-labelledby="deploymentParametersTitle">
            <div class="usage-panel">
              <h2 id="deploymentParametersTitle">确认部署启动参数</h2>
              <p>${escapeHTML(task.result.deploymentParameterCheck.reason)}</p>
              ${renderDeploymentControls(task)}
              <button type="button" class="button" id="closeDeploymentParameters">稍后处理</button>
            </div>
          </dialog>`
        : canChooseDeployment ? renderDeploymentControls(task) : ""}
      ${canRetry || canStartReleaseStep || canSkipReleaseStep ? `<div class="result-action-buttons">
        ${canRetry || canStartReleaseStep ? `<button type="button" class="button primary" id="runReleaseStep" data-action="${canRetry ? "retry" : "start_release_step"}" data-step-id="${escapeHTML(currentReleaseStep.id)}" ${releaseControlsDisabled ? "disabled" : ""}>${canRetry ? "重试失败步骤" : "继续旧发布"}</button>` : ""}
        ${canSkipReleaseStep ? `<button type="button" class="button" id="skipReleaseStep" data-step-id="${escapeHTML(currentReleaseStep.id)}" data-step-name="${escapeHTML(currentReleaseStep.name)}" ${releaseControlsDisabled ? "disabled" : ""}>跳过当前步骤</button>` : ""}
      </div>` : ""}
      ${rounds.map((round, index) => {
        const key = `round-${index}`;
        const time = round.finishedAt ? new Date(round.finishedAt).toLocaleString() : "";
        return `<details class="release-round" data-release-details="${key}" ${releaseDetailsOpen.has(key) ? "open" : ""}>
          <summary>第 ${index + 1} 轮${time ? ` · ${escapeHTML(time)}` : ""}</summary>
          ${renderReleaseCards({ ...task, result: round }, releaseDetailsOpen, index)}
        </details>`;
      }).reverse().join("")}
    </div>
  </details>`;
}

let releaseStepsObserver;

function syncReleaseCardHeights(steps) {
  releaseStepsObserver?.disconnect();
  releaseStepsObserver = null;
  if (!steps) return;
  let previousWidth = -1;
  const updateBaseline = () => {
    const width = steps.clientWidth;
    if (width === previousWidth) return;
    previousWidth = width;
    if (!width) return;
    steps.classList.add("measuring-release-steps");
    const height = Math.max(...[...steps.children].map((card) => card.getBoundingClientRect().height));
    steps.style.setProperty("--release-collapsed-card-height", `${height}px`);
    steps.classList.remove("measuring-release-steps");
  };
  updateBaseline();
  releaseStepsObserver = new ResizeObserver(updateBaseline);
  releaseStepsObserver.observe(steps);
}

function renderRuntimeEvents(events = []) {
  const timeline = $(".event-scrollbox");
  const time = $(".event-panel-title time");
  if (!timeline || !time) return;
  const scrollTop = timeline.scrollTop;
  let latestTimestamp = -Infinity;
  timeline.innerHTML = (events || []).map((event) => {
    const icon = runtimeEventIcon(event);
    const date = new Date(event.createdAt);
    const timestamp = date.getTime();
    const valid = Number.isFinite(timestamp);
    if (valid && timestamp > latestTimestamp) latestTimestamp = timestamp;
    return `<div class="event"><span class="event-icon ${icon.style}" role="img" aria-label="${icon.label}">${icon.symbol}</span>
    <div><p>${escapeHTML(event.message)}</p><time>${valid ? date.toLocaleString() : "时间未知"}</time></div></div>`;
  }).join("") || '<div class="task-sub">暂无运行事件</div>';
  time.textContent = Number.isFinite(latestTimestamp) ? new Date(latestTimestamp).toLocaleString() : "暂无事件";
  timeline.scrollTop = scrollTop;
}

function renderDevelopmentSummary(report) {
  if (!report) return "";
  const focus = report.reviewFocus || [];
  const functions = report.newFunctions || [];
  return `
    ${report.why ? `<div class="result-plan"><strong>为什么这样改</strong><p>${escapeHTML(report.why)}</p></div>` : ""}
    ${focus.length ? `<div><strong>建议重点查看</strong><ul>${focus.map(({ file, summary }) =>
      `<li><code>${escapeHTML(file)}</code> · ${escapeHTML(summary)}</li>`).join("")}</ul></div>` : ""}
    ${functions.length ? `<div><strong>新增函数</strong><ul>${functions.map(({ name, file, purpose }) =>
      `<li><code>${escapeHTML(name)}</code> · <code>${escapeHTML(file)}</code><br>${escapeHTML(purpose)}</li>`).join("")}</ul></div>` : ""}
  `;
}

function setupSQLMigrationDialog(task, wasOpen) {
  const popup = $("#sqlMigrationDialog");
  if (!popup) return;
  const trigger = $("#openSQLMigration");
  const input = $("#sqlMigrationChanges");
  const changesButton = $("#confirmSQLChanges");
  const migrateButton = $("#confirmSQLMigration");
  const feedback = $("#sqlMigrationFeedback");
  const files = $("#sqlMigrationFiles");
  let preview;
  let previewRequest = 0;
  let busy = false;
  const updateButtons = () => {
    changesButton.disabled = busy || !input.value.trim();
    migrateButton.disabled = busy || !preview?.digest;
  };
  const position = () => {
    const anchor = trigger.getBoundingClientRect();
    const panel = trigger.closest(".conversation-panel").getBoundingClientRect();
    popup.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - popup.offsetWidth - 8))}px`;
    const top = Math.max(panel.top + 8, anchor.top - popup.offsetHeight - 8);
    popup.style.top = `${Math.max(8, Math.min(top, window.innerHeight - popup.offsetHeight - 8))}px`;
  };
  const observer = new ResizeObserver(position);
  const close = () => {
    popup.hidePopover();
    trigger.focus({ preventScroll: true });
  };
  const show = async (restore = false) => {
    if (popup.matches(":popover-open")) return;
    popup.showPopover();
    trigger.setAttribute("aria-expanded", "true");
    if (!restore) $("#closeSQLMigration").focus({ preventScroll: true });
    observer.observe(popup);
    position();
    const request = ++previewRequest;
    preview = null;
    updateButtons();
    files.replaceChildren();
    feedback.textContent = "正在读取 SQL 文件…";
    try {
      const result = await api(`/api/tasks/${encodeURIComponent(task.id)}/sql-migration`);
      if (request !== previewRequest || !popup.matches(":popover-open")) return;
      preview = result;
      files.innerHTML = preview.files.map(({ path, content }) => `<section><h3>${escapeHTML(path)}</h3><pre><code>${escapeHTML(content)}</code></pre></section>`).join("");
      feedback.textContent = "";
    } catch (error) {
      if (request === previewRequest) feedback.textContent = error.message;
    } finally {
      if (request === previewRequest) updateButtons();
    }
  };
  popup.addEventListener("toggle", (event) => {
    if (event.newState !== "closed") return;
    observer.disconnect();
    trigger.setAttribute("aria-expanded", "false");
  });
  popup.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$(".speed-confirm")) close();
  });
  trigger.addEventListener("click", () => {
    if (popup.matches(":popover-open")) close();
    else void show();
  });
  $("#closeSQLMigration").addEventListener("click", close);
  input.value = state.sqlMigrationDrafts.get(task.id) || "";
  input.addEventListener("input", () => {
    state.sqlMigrationDrafts.set(task.id, input.value);
    updateButtons();
  });
  updateButtons();

  const submit = async (path, body, message) => {
    if (state.submittingApproval === task.id) return;
    state.submittingApproval = task.id;
    busy = true;
    updateButtons();
    feedback.textContent = message;
    try {
      await api(`/api/tasks/${encodeURIComponent(task.id)}/${path}`, { method: "POST", body: JSON.stringify(body) });
      state.sqlMigrationDrafts.delete(task.id);
      if (popup.isConnected && popup.matches(":popover-open")) close();
      await refreshSelectedTask(task.id);
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      if (state.submittingApproval === task.id) state.submittingApproval = null;
      busy = false;
      updateButtons();
    }
  };

  changesButton.addEventListener("click", () => {
    const changes = input.value.trim();
    if (!changes) return;
    void submit("messages", {
      mode: "default",
      message: `请只修改本次 SQL 迁移文件并更新迁移说明。修改要求：
${changes}`,
      ...turnPreferences(),
    }, "正在提交 SQL 修改意见…");
  });
  migrateButton.addEventListener("click", async () => {
    const digest = preview?.digest;
    if (!digest || busy) return;
    const confirmed = await confirmNearButton("#confirmSQLMigration", "执行测试库 SQL 迁移？", "确认后由 Codex 通过 talkin_mysql MCP 在测试库执行并回读验证。", "执行迁移");
    if (!confirmed || !popup.isConnected || !popup.matches(":popover-open") || preview?.digest !== digest) return;
    await submit("approvals", { action: "confirm_sql_migration", sqlMigrationDigest: digest, ...turnPreferences() }, "正在执行测试库 SQL 迁移…");
  });
  if (wasOpen) void show(true);
}

function renderWorkspace({ entering = false } = {}) {
  const task = state.selected;
  if (!task) return;
  const inRelease = task.phase === "release" || (task.phase === "done" && ["success", "skipped"].includes(task.result?.releaseStatus));
  const workspacePhase = inRelease ? "release" : task.phase;
  const selectedCodexMode = selectedWorkMode(task);
  const inPlan = displayPhase(task.phase) === "plan";
  const canChooseMode = (inPlan || task.phase === "development" || task.phase === "dev_review") && !isArchived(task);
  const defaultModeLabel = inPlan ? "默认问答" : "默认";
  const modeControl = canChooseMode
    ? `<button type="button" id="codexWorkMode" class="codex-mode-badge ${selectedCodexMode}" title="切换至${selectedCodexMode === "plan" ? defaultModeLabel : " Plan"}"><span class="mode-indicator" aria-hidden="true"></span>Codex · ${selectedCodexMode === "plan" ? "Plan" : defaultModeLabel}</button>`
    : '<span class="codex-mode-badge default"><span class="mode-indicator"></span>Codex · 默认</span>';
  const previousCenter = $(".workspace-center");
  const deploymentDialogWasOpen = $("#deploymentParametersDialog")?.open;
  const migrationDialogWasOpen = !entering && previousCenter?.dataset.taskId === task.id && $("#sqlMigrationDialog")?.matches(":popover-open");
  const sameWorkspace = !entering && previousCenter?.dataset.taskId === task.id;
  const centerScrollTop = sameWorkspace ? previousCenter.scrollTop : 0;
  const centerWasAtBottom = sameWorkspace && previousCenter.scrollHeight > previousCenter.clientHeight &&
    previousCenter.scrollHeight - previousCenter.clientHeight - centerScrollTop < 16;
  const enteringDevelopment = task.phase === "development" && previousCenter?.dataset.phase !== "development";
  const enteringRelease = inRelease && (!sameWorkspace || previousCenter.dataset.phase !== "release");
  const conversationOpen = !enteringRelease && (enteringDevelopment || !sameWorkspace ||
    !previousCenter.querySelector(".conversation-panel")?.classList.contains("is-collapsed"));
  const previousResults = $(".task-results");
  const previousReleasePanel = sameWorkspace ? previousCenter.querySelector(".release-panel") : null;
  const releaseOpen = previousReleasePanel?.open ?? true;
  const releaseDetailsOpen = new Set(Array.from(previousReleasePanel?.querySelectorAll("[data-release-details][open]:not([data-release-auto-open])") || [],
    (details) => details.dataset.releaseDetails));
  const previousLatestRound = previousReleasePanel?.querySelector("[data-latest-release-round]");
  if (previousLatestRound && !previousLatestRound.open) {
    releaseDetailsOpen.add(`closed-${previousLatestRound.dataset.latestReleaseRound}`);
  }
  const resultsOpen = sameWorkspace && previousResults?.dataset.phase === task.phase ? previousResults.open : undefined;
  const currentPlanOpen = resultsOpen === undefined ? true : previousResults.querySelector(".result-original-plan")?.open ?? true;
  const detailsOpen = $(".workspace-details")?.classList.contains("is-open");
  const sidebarScrollTop = $(".workspace-details")?.scrollTop || 0;
  const eventScrollTop = sameWorkspace ? $(".event-scrollbox")?.scrollTop || 0 : 0;
  const previousList = $(".conversation-list");
  const conversationTop = previousList && previousList.scrollHeight - previousList.clientHeight - previousList.scrollTop >= 16
    ? previousList.scrollTop : null;
  const currentIndex = phases.indexOf(displayPhase(task.phase));
  const repairFlow = task.result?.deploymentRepairPendingReview || task.result?.deploymentRepairReviewSkipped;
  const completed = isCompleted(task);
  const skippedReviewPhases = ["code_review", "risk_review"];
  const visiblePhases = repairFlow && !completed ? phases.filter((phase) => !skippedReviewPhases.includes(phase)) : phases;
  const phaseName = phaseLabels[displayPhase(task.phase)];
  const phaseBusy = task.status === "running" || task.codexActive || isCodexActive();
  const canControlPhase = !isArchived(task) && !completed && Boolean(phaseName) && task.status !== "persistence_error";
  const phaseRetry = ["ready", "stage_failed", "codex_error", "needs_review", "paused"].includes(task.status);
  const skippedPhases = new Set(task.result?.skippedPhases || []);
  const phaseSteps = visiblePhases.map((phase, index) => {
    const skipped = skippedPhases.has(phase) && phase !== displayPhase(task.phase);
    const done = completed || phases.indexOf(phase) < currentIndex;
    return `<div class="phase-step ${skipped ? "skipped" : done ? "done" : phase === displayPhase(task.phase) ? "active" : ""}">
      <span class="num">${skipped ? "–" : done ? "✓" : index + 1}</span>${phaseLabels[phase]}${skipped ? " · 已跳过" : ""}
    </div>${index < visiblePhases.length - 1 ? '<div class="phase-line"></div>' : ""}`;
  }).join("");

  const blocker = task.status === "persistence_error"
    ? '<div class="error-banner">任务状态未能可靠保存。请检查 MySQL 后重新加载任务。</div>' : "";
  const archivedNotice = isArchived(task)
    ? '<div class="archive-notice">任务已归档。Codex 会话没有停止；恢复任务后可以继续操作。</div>' : "";
  const releaseChatAvailable = canDiscussRelease(task);
  const completedChat = releaseChatAvailable && task.phase === "done";
  const messagePlaceholder = task.result?.sqlMigrationInProgress ? "Codex 正在执行测试库 SQL 迁移…" : isArchived(task) ? "请先恢复任务再继续会话"
    : completedChat ? "向 Codex 提问，或说明需要修复的问题…"
    : releaseChatAvailable ? "向 Codex 询问当前发布情况…"
    : task.phase === "release" ? "当前发布步骤正在处理，暂停或完成后可以发送消息"
    : task.phase === "development" ? "Codex 执行中，可发送补充要求或引导…"
    : "继续向 Codex 提交任务指令…";
  const accessControl = '<span class="composer-option" title="仅在收到明确写入指令或接口验收要求时执行写操作">完全访问</span>';
  const canConfigureCodex = releaseChatAvailable || (!isArchived(task) && !task.result?.sqlMigrationInProgress &&
    task.status !== "ready" && ["plan", "development", "dev_review", "risk_review"].includes(displayPhase(task.phase)) &&
    !["persistence_error", "release_failed"].includes(task.status) &&
    (task.status !== "needs_review" || task.phase === "development"));
  const gated = !canConfigureCodex || (inPlan && Boolean(task.approval) && selectedCodexMode === "plan" && !deferredPlanApproval(task));
  const model = selectedCodexModel();
  const fastTier = fastServiceTier(model);
  const fastActive = Boolean(fastTier) && state.speedMode === "priority";
  const modelPicker = modelPickerHTML(model, !canConfigureCodex || state.codexModelsLoading || !state.codexModels.length);
  const inRiskReview = task.phase === "risk_review";
  const canRequestRevision = task.phase === "dev_review" && !isArchived(task);
  const canReviewRisks = inRiskReview && !isArchived(task);
  const risks = task.result?.risks || [];
  const pendingRisks = risks.filter(isPendingRisk);
  const riskDrafts = state.riskDrafts.get(task.id);
  const riskSubmit = riskSubmitState(pendingRisks, riskDrafts);
  const riskControlsDisabled = task.status === "running" || task.codexActive || isCodexActive() || state.submittingApproval === task.id;
  const developmentReport = task.result?.developmentReport;
  const sqlMigration = task.result?.sqlMigration;
  const canReviewSQL = sqlMigration?.required && !task.result?.sqlMigrationApplied &&
    (task.phase === "risk_review" || (task.phase === "dev_review" && task.result?.sqlMigrationPendingAcceptance)) &&
    task.status === "waiting_user" && !isArchived(task) && !phaseBusy;
  const sqlDialog = canReviewSQL ? `<div class="conversation-sql-actions">
    <button type="button" class="button" id="openSQLMigration" aria-controls="sqlMigrationDialog" aria-expanded="false">SQL 迁移</button>
    <div id="sqlMigrationDialog" class="sql-migration-popover" popover="manual" role="dialog" aria-labelledby="sqlMigrationTitle">
      <header><h2 id="sqlMigrationTitle">测试库 SQL 迁移</h2><button type="button" class="icon-button" id="closeSQLMigration" aria-label="关闭 SQL 预览">×</button></header>
      ${sqlMigration.summary ? `<p>${escapeHTML(sqlMigration.summary)}</p>` : ""}
      <div id="sqlMigrationFiles" class="sql-migration-files"></div>
      <label for="sqlMigrationChanges">修改意见<textarea id="sqlMigrationChanges" rows="3" placeholder="填写需要调整的内容"></textarea></label>
      <div id="sqlMigrationFeedback" role="status"></div>
      <div class="modal-actions">
        <button type="button" class="button" id="confirmSQLChanges" disabled>确认修改</button>
        <button type="button" class="button primary" id="confirmSQLMigration" disabled>确认迁移</button>
      </div>
    </div>
  </div>` : "";

  const currentPlan = task.result?.approvedPlan || task.result?.summary;
  const result = inRelease ? renderReleasePanel(task, releaseOpen, releaseDetailsOpen) : `<details class="workspace-panel task-results" data-phase="${escapeHTML(task.phase)}"><summary class="panel-title">${inRiskReview ? "CR结果与审核" : "任务结果与审核"}</summary><div class="panel-body result-summary">
    ${!inRiskReview && task.result?.developmentSummary ? `<p><strong>开发总结：</strong>${escapeHTML(task.result.developmentSummary)}</p>` : ""}
    ${!inRiskReview && developmentReport?.implementation ? `<div class="result-plan"><strong>当前实现</strong><div class="conversation-text">${renderMarkdown(developmentReport.implementation, { hideResultHeadings: true })}</div></div>` : ""}
    ${!inRiskReview ? renderDevelopmentSummary(developmentReport) : ""}
    ${!inRiskReview && developmentReport?.checks?.length ? `<div><strong>本轮验证</strong><ul>${developmentReport.checks.map((item) => `<li>${escapeHTML(item)}</li>`).join("")}</ul></div>` : ""}
    ${!inRiskReview && developmentReport?.limitations?.length ? `<div><strong>已知限制</strong><ul>${developmentReport.limitations.map((item) => `<li>${escapeHTML(item)}</li>`).join("")}</ul></div>` : ""}
    ${inRiskReview && task.result?.reviewSummary ? `<div class="result-plan"><strong>Code Review 报告</strong><div class="conversation-text">${renderMarkdown(task.result.reviewSummary)}</div></div>` : ""}
    ${!inRiskReview && (task.result?.changes || []).length ? `<div><strong>改动</strong><ul>${task.result.changes.map((item) => `<li>${escapeHTML(item.file)}：${escapeHTML(item.summary)}</li>`).join("")}</ul></div>` : ""}
    ${inRiskReview && (task.result?.checks || []).length ? `<div><strong>检查结果</strong><ul>${task.result.checks.map((item) => `<li>${escapeHTML(item)}</li>`).join("")}</ul></div>` : ""}
    ${inRiskReview && risks.length ? `<div><strong>风险与处置</strong>${risks.map((risk) => renderRiskCard(
      risk, canReviewRisks && isPendingRisk(risk), riskDrafts?.get(risk.id), riskControlsDisabled
    )).join("")}</div>` : ""}
    ${canReviewRisks ? `<div class="result-action-buttons risk-review-actions">
      ${pendingRisks.length
        ? `<button type="button" class="button primary result-accept ${riskSubmit.alignLeft ? "risk-fix-button" : ""}" id="submitRiskDecisions" ${riskControlsDisabled || !riskSubmit.enabled ? "disabled" : ""}>${riskSubmit.label}</button>`
        : `<button type="button" class="button primary result-accept" data-approval="confirm" ${riskControlsDisabled ? "disabled" : ""}>确认风险并开始发布</button>`}
    </div>` : ""}
    ${task.result?.report ? `<details><summary>完整执行报告</summary><pre>${escapeHTML(JSON.stringify(task.result.report, null, 2))}</pre></details>` : ""}
    ${!inRiskReview && currentPlan ? (task.result?.deploymentRepairPendingReview
      ? `<div class="conversation-text">${renderMarkdown(currentPlan, { hideResultHeadings: true, hidePlanTitle: true })}</div>`
      : `<details class="result-original-plan" ${currentPlanOpen ? "open" : ""}><summary>当前方案</summary><div class="conversation-text">${renderMarkdown(currentPlan, { hideResultHeadings: true, hidePlanTitle: true })}</div></details>`) : ""}
    ${canRequestRevision ? `<div class="result-actions">
      <form id="developmentRevisionForm" class="result-revision-form">
        <label for="developmentRevisionInput">修改意见</label>
        <textarea id="developmentRevisionInput" rows="3" required placeholder="填写本轮需要修改的内容">${escapeHTML(state.revisionDrafts.get(task.id) || "")}</textarea>
      </form>
      <div class="result-action-buttons">
        <button type="button" class="button primary result-accept" data-approval="accept" ${canReviewSQL ? "disabled" : ""}>${canReviewSQL ? "已验收，等待测试库迁移" : sqlMigration?.required && !task.result?.sqlMigrationApplied ? "验收并确认测试库迁移" : task.result?.deploymentRepairPendingReview ? "验收并开始自动发布" : "验收并启动 Code Review"}</button>
        <button type="submit" id="submitDevelopmentRevision" form="developmentRevisionForm" class="button result-accept">确认修改意见</button>
      </div>
    </div>` : ""}
  </div></details>`;
  const resultVisible = inRelease
    ? (completed || !["ready", "stage_failed"].includes(task.status))
    : !phaseBusy && ["dev_review", "risk_review"].includes(task.phase) &&
      (task.status === "waiting_user" || isArchived(task));
  const phaseActions = canControlPhase ? `
    ${phaseRetry ? `<button type="button" class="button primary" id="retryPhase" ${phaseBusy ? "disabled" : ""}>重试当前阶段</button>` : ""}
    <button type="button" class="button" id="skipPhase" ${phaseBusy ? 'disabled title="请先结束当前执行"' : ""}>跳过当前阶段</button>` : "";

  $("#workspace").innerHTML = `<div class="workspace-head"><div class="workspace-heading"><h2>${escapeHTML(task.title)}</h2><p>${escapeHTML(task.repositoryPath)}</p></div><div class="workspace-actions">${phaseActions}<button type="button" class="button" id="releaseSessionLock" title="关闭当前任务的 Codex 会话并释放写入锁" ${!task.codexThreadId || task.codexActive || isCodexActive() ? "disabled" : ""}>释放会话写入锁</button><button type="button" class="button refresh-workspace-button" id="refreshWorkspace" aria-label="刷新" title="刷新"><span class="refresh-icon" aria-hidden="true">↻</span></button><button type="button" class="button" id="toggleWorkspaceDetails" aria-expanded="false" aria-controls="workspaceDetails">运行事件</button>${isArchived(task) ? '<button type="button" class="button" id="moveArchivedTask">移动分组</button>' : ""}<button class="button ${isArchived(task) ? "" : "archive-button"}" id="toggleArchive">${isArchived(task) ? "恢复任务" : "归档任务"}</button></div></div><div class="phasebar">${phaseSteps}</div>${archivedNotice}
    <div class="workspace-grid"><div><div id="approvalSlot">${blocker}</div>${resultVisible ? result : ""}
      <section class="workspace-panel conversation-panel ${conversationOpen ? "" : "is-collapsed"}"><button type="button" class="panel-title conversation-toggle" aria-controls="conversationBody" aria-expanded="${conversationOpen}">Codex 会话</button><div id="conversationUsageNotice" class="conversation-usage-notice" role="status" hidden>${usageLimitMessage}</div><div class="panel-body conversation-list" id="conversationBody">
        ${state.conversationError ? `<div class="form-error">无法从 Codex 读取会话：${escapeHTML(state.conversationError)}</div>` : '<div class="task-sub">会话中暂无消息</div>'}
      </div>${sqlDialog}</section>
      <div class="composer"><div class="attachment-list">${state.attachments.map(attachmentChip).join("")}</div><textarea id="messageInput" required placeholder="${messagePlaceholder}" ${gated ? "disabled" : ""}>${escapeHTML(state.draft)}</textarea>
      <div class="composer-settings"><div class="composer-add-wrap"><button type="button" class="composer-plus" id="toggleAttachmentMenu" aria-label="更多选项" ${gated ? "disabled" : ""}>＋</button>${state.attachmentMenuOpen ? '<div class="attachment-menu"><button type="button" id="chooseImage">选择图片</button></div>' : ""}</div><input id="fileInput" type="file" accept="${messageImageTypes.join(",")}" multiple hidden>${accessControl}${modeControl}<span class="composer-separator"></span>${modelPicker}<button type="button" id="toggleSpeed" class="speed-button ${fastActive ? "active" : ""}" aria-pressed="${fastActive}" title="${fastTier ? `${fastModeDescription(fastTier)}下一轮生效。` : "当前模型不支持快速模式"}" ${!canConfigureCodex || state.codexModelsLoading || !fastTier ? "disabled" : ""}><span aria-hidden="true">${fastActive ? "⚡" : "◷"}</span><span>${fastActive ? "快速" : "普通"}</span></button><button class="button primary" id="sendMessage" aria-label="发送消息" ${gated ? "disabled" : ""}>↑</button></div></div>
    </div><aside class="workspace-details" id="workspaceDetails"><section class="workspace-panel event-side-card"><div class="panel-title event-panel-title"><span>运行事件</span><time></time></div><div class="panel-body timeline event-scrollbox"></div></section></aside></div>`;

  renderConversationUsageNotice();
  const workspace = $("#workspace");
  workspace.dataset.phase = workspacePhase;
  const composer = workspace.querySelector(".composer");
  const resizeHandle = document.createElement("div");
  resizeHandle.className = "composer-resize-handle";
  resizeHandle.tabIndex = 0;
  resizeHandle.setAttribute("role", "separator");
  resizeHandle.setAttribute("aria-orientation", "horizontal");
  resizeHandle.setAttribute("aria-label", "拖动调整输入框高度，向上增大");
  resizeHandle.title = "向上拖动可展开输入框";
  composer.prepend(resizeHandle);
  const messageInput = composer.querySelector("#messageInput");
  if (state.composerInputHeight) messageInput.style.height = `${state.composerInputHeight}px`;
  const resizeInput = (height) => {
    const maxHeight = Math.max(42, Math.min(window.innerHeight * 0.45, workspace.clientHeight - 160));
    state.composerInputHeight = Math.round(Math.max(42, Math.min(maxHeight, height)));
    messageInput.style.height = `${state.composerInputHeight}px`;
    resizeHandle.setAttribute("aria-valuenow", String(state.composerInputHeight));
  };
  resizeHandle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = messageInput.getBoundingClientRect().height;
    resizeHandle.setPointerCapture(event.pointerId);
    composer.classList.add("resizing");
    const move = (event) => resizeInput(startHeight + startY - event.clientY);
    const finish = () => {
      composer.classList.remove("resizing");
      resizeHandle.removeEventListener("pointermove", move);
      resizeHandle.removeEventListener("lostpointercapture", finish);
    };
    resizeHandle.addEventListener("pointermove", move);
    resizeHandle.addEventListener("lostpointercapture", finish);
  });
  resizeHandle.addEventListener("keydown", (event) => {
    if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    resizeInput(messageInput.getBoundingClientRect().height + (event.key === "ArrowUp" ? 24 : -24));
  });
  const center = document.createElement("div");
  center.className = "workspace-center";
  center.dataset.taskId = task.id;
  center.dataset.phase = workspacePhase;
  const grid = workspace.querySelector(".workspace-grid");
  const taskResults = grid.querySelector(".task-results");
  if (taskResults) taskResults.open = resultsOpen ?? (sameWorkspace && ["dev_review", "risk_review"].includes(task.phase));
  const details = grid.querySelector(".workspace-details");
  const header = document.createElement("div");
  header.className = "workspace-header";
  composer.remove();
  center.append(...grid.firstElementChild.childNodes);
  grid.remove();
  header.append(...workspace.childNodes);
  workspace.append(header, center, composer, details);
  // Live release updates rebuild the cards. Keep their spinners on the same document clock.
  center.querySelectorAll(".release-step-icon.running, .release-progress-icon.running").forEach((icon) => {
    icon.getAnimations().forEach((animation) => {
      if (animation.animationName === "task-running-spin") animation.startTime = 0;
    });
  });
  syncReleaseCardHeights(center.querySelector(".release-steps"));
  if (inRelease) {
    composer.style.marginInlineEnd = `${center.offsetWidth - center.clientWidth}px`;
  }
  let previousResultsOpen = taskResults?.open;
  taskResults?.addEventListener("toggle", () => {
    if (taskResults.open === previousResultsOpen) return;
    previousResultsOpen = taskResults.open;
    requestAnimationFrame(() => {
      if (!center.isConnected) return;
      center.scrollTop = 0;
      const list = center.querySelector(".conversation-panel:not(.is-collapsed) .conversation-list");
      if (list) list.scrollTop = list.scrollHeight;
    });
  });
  const conversationToggle = center.querySelector(".conversation-toggle");
  conversationToggle.addEventListener("click", () => {
    const panel = conversationToggle.closest(".conversation-panel");
    const collapsed = panel.classList.toggle("is-collapsed");
    conversationToggle.setAttribute("aria-expanded", String(!collapsed));
    if (!collapsed) renderConversation(true);
    else if (inRelease) center.scrollTop = 0;
  });
  gitExplorer.setTask(task);
  const detailsButton = $("#toggleWorkspaceDetails");
  const setDetailsOpen = (open) => {
    details.classList.toggle("is-open", open);
    detailsButton.setAttribute("aria-expanded", String(open));
    detailsButton.textContent = open ? "关闭运行事件" : "运行事件";
  };
  setDetailsOpen(Boolean(detailsOpen));
  details.scrollTop = sidebarScrollTop;
  renderRuntimeEvents(task.events);
  details.querySelector(".event-scrollbox").scrollTop = eventScrollTop;
  detailsButton.addEventListener("click", () => {
    const open = !details.classList.contains("is-open");
    setDetailsOpen(open);
    if (open) void refreshVisibleTasks();
  });

  $("#codexWorkMode")?.addEventListener("click", () => {
    if (selectedCodexMode === "plan" && task.approval?.id) {
      localStorage.setItem(`workflow.deferredPlanApproval.${task.id}`, task.approval.id);
    }
    localStorage.setItem(workModeKey(task), selectedCodexMode === "plan" ? "default" : "plan");
    renderWorkspace();
    $("#codexWorkMode")?.focus();
  });
  $("#sendMessage").dataset.gated = String(gated);
  $("#messageInput").dataset.phaseGated = String(gated);
  renderConversation(entering && conversationOpen, conversationTop);
  if (resultsOpen || (inRelease && previousReleasePanel)) {
    center.scrollTop = centerWasAtBottom ? center.scrollHeight : centerScrollTop;
  }
  $("#toggleSpeed")?.addEventListener("click", async () => {
    const taskID = state.selected?.id;
    const nextMode = state.speedMode === "priority" ? "default" : "priority";
    if (nextMode === "priority" && !await confirmNearButton("#toggleSpeed", "开启快速模式？", fastModeDescription(fastTier), "开启快速")) return;
    if (state.selected?.id !== taskID || selectedCodexModel() !== model) return;
    state.speedMode = nextMode;
    localStorage.setItem("workflow.speedMode", nextMode);
    const button = $("#toggleSpeed");
    if (!button) return;
    const active = nextMode === "priority";
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
    button.innerHTML = `<span aria-hidden="true">${active ? "⚡" : "◷"}</span><span>${active ? "快速" : "普通"}</span>`;
  });
  const sendButton = $("#sendMessage");
  bindRequestClick(sendButton, () => isCodexActive() ? stopCodex() : sendMessage(), `${task.id}:send-message`);
  $("#toggleAttachmentMenu")?.addEventListener("click", () => { state.attachmentMenuOpen = !state.attachmentMenuOpen; renderWorkspace(); });
  $("#chooseImage")?.addEventListener("click", () => $("#fileInput")?.click());
  const addMessageImages = async (files) => {
    const added = await readAttachmentImages(files, () => state.attachments.length);
    if (!added.length || state.selected?.id !== task.id) return;
    state.attachments.push(...added);
    state.attachmentMenuOpen = false;
    renderWorkspace();
    $("#messageInput")?.focus();
  };
  $("#fileInput")?.addEventListener("change", (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    void addMessageImages(files);
  });
  messageInput.addEventListener("paste", (event) => pasteAttachmentImages(event, addMessageImages));
  $("#workspace").querySelectorAll("[data-remove-attachment]").forEach((button) => button.addEventListener("click", () => { state.attachments.splice(Number(button.dataset.removeAttachment), 1); renderWorkspace(); }));
  $("#toggleModelMenu")?.addEventListener("click", () => setModelMenuOpen(!state.modelMenuOpen));
  $("#modelPickerMenu")?.querySelectorAll("[data-model]").forEach((button) => {
    button.addEventListener("click", () => {
      state.selectedModel = button.dataset.model;
      localStorage.setItem("workflow.codexModel", state.selectedModel);
      renderWorkspace();
      const slider = $("#modelReasoningEffort");
      (slider && !slider.disabled ? slider : $("#toggleModelMenu"))?.focus();
    });
  });
  bindModelEffortSlider(model);
  positionModelMenu();
  $("#messageInput")?.addEventListener("input", (event) => { state.draft = event.target.value; event.target.setCustomValidity(""); });
  $("#messageInput")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void runButtonRequest(sendButton, () => sendMessage());
    }
  });
  $("#workspace").querySelectorAll("[data-risk-accept]:enabled").forEach((button) => {
    const riskID = button.dataset.riskAccept;
    const comment = document.getElementById(`riskComment-${riskID}`);
    const adopt = button.parentElement.querySelector("[data-adopt-risk-suggestion]");
    const saveDraft = (accepted) => {
      const drafts = state.riskDrafts.get(task.id) || new Map();
      drafts.set(riskID, { accepted, comment: comment.value });
      state.riskDrafts.set(task.id, drafts);
      const submit = $("#submitRiskDecisions");
      const next = riskSubmitState(pendingRisks, drafts);
      submit.textContent = next.label;
      submit.classList.toggle("risk-fix-button", next.alignLeft);
      submit.disabled = riskControlsDisabled || !next.enabled;
    };
    button.addEventListener("click", () => {
      const accepted = button.getAttribute("aria-pressed") !== "true";
      button.setAttribute("aria-pressed", String(accepted));
      button.textContent = accepted ? "已接受风险" : "接受风险";
      comment.hidden = accepted;
      if (adopt) adopt.hidden = accepted;
      saveDraft(accepted);
    });
    adopt?.addEventListener("click", () => {
      comment.value = pendingRisks.find((risk) => risk.id === riskID).suggestion;
      saveDraft(false);
      comment.focus();
    });
    comment.addEventListener("input", () => saveDraft(false));
  });
  bindRequestClick($("#submitRiskDecisions"), sendRiskDecisions, `${task.id}:risk-decisions`);
  const revisionForm = $("#developmentRevisionForm");
  const revisionInput = $("#developmentRevisionInput");
  revisionInput?.addEventListener("input", () => {
    state.revisionDrafts.set(task.id, revisionInput.value);
    revisionInput.setCustomValidity("");
  });
  const revisionButton = $("#submitDevelopmentRevision");
  trackRequestButton(revisionButton, `${task.id}:development-revision`);
  revisionForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    void runButtonRequest(revisionButton, () => sendMessage({ revision: true }));
  });
  setupSQLMigrationDialog(task, migrationDialogWasOpen);
  const deploymentParametersDialog = $("#deploymentParametersDialog");
  if (deploymentParametersDialog) {
    const open = () => { if (!deploymentParametersDialog.open) deploymentParametersDialog.showModal(); };
    $("#openDeploymentParameters").addEventListener("click", open);
    $("#closeDeploymentParameters").addEventListener("click", () => deploymentParametersDialog.close());
    const checkKey = JSON.stringify([task.id, task.result?.releaseRounds?.length || 0, task.result.deploymentParameterCheck]);
    if (deploymentDialogWasOpen || state.deploymentCheckShown !== checkKey) {
      state.deploymentCheckShown = checkKey;
      open();
    }
  } else {
    state.deploymentCheckShown = null;
  }
  $("#releaseDeploymentArgs")?.addEventListener("input", (event) => {
    event.target.setCustomValidity("");
    state.deploymentDrafts.set(task.id, event.target.value);
    $('[data-approval="deploy_with_args"]').disabled = !event.target.value.trim();
  });
  const repairInput = $("#deploymentRepairInput");
  repairInput?.addEventListener("input", () => {
    repairInput.setCustomValidity("");
    state.deploymentRepairDrafts.set(task.id, repairInput.value);
  });
  $("#adoptDeploymentRepair")?.addEventListener("click", () => {
    repairInput.value = task.deploymentFailure.suggestion;
    repairInput.dispatchEvent(new Event("input"));
    repairInput.focus();
  });
  const repairForm = $("#deploymentRepairForm");
  const repairButton = repairForm?.querySelector('button[type="submit"]');
  trackRequestButton(repairButton, `${task.id}:fix-deployment`);
  repairForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    const comment = repairInput.value.trim();
    if (!comment) {
      repairInput.setCustomValidity("请填写修复意见或采纳建议");
      repairInput.reportValidity();
      return;
    }
    void runButtonRequest(repairButton, () => sendApproval("fix_deployment", comment));
  });
  $("#workspace").querySelectorAll("[data-approval]").forEach((button) => {
    bindRequestClick(button, () => sendApproval(button.dataset.approval), `${task.id}:approval:${button.dataset.approval}`);
  });
  bindRequestClick($("#retryPhase"), () => sendApproval("retry_phase", phaseName, undefined, task.phase), `${task.id}:retry-phase`);
  const skipPhaseButton = $("#skipPhase");
  trackRequestButton(skipPhaseButton, `${task.id}:skip-phase`);
  skipPhaseButton?.addEventListener("click", async () => {
    const confirmed = await confirmNearButton("#skipPhase", `跳过「${phaseName}」？`,
      task.phase === "release" ? "剩余发布步骤将标为已跳过，任务将结束。" :
        task.phase === "risk_review" ? "跳过风险审核并自动开始发布。" : "当前阶段将标为已跳过，工作台会自动进入下一阶段。",
      "确认跳过");
    const current = $("#skipPhase");
    if (!confirmed || state.selected?.id !== task.id || state.selected.phase !== task.phase || !current || current.disabled || isCodexActive()) return;
    void runButtonRequest(current, () => sendApproval("skip_phase", phaseName, undefined, task.phase));
  });
  const runReleaseButton = $("#runReleaseStep");
  bindRequestClick(runReleaseButton, () => sendApproval(runReleaseButton.dataset.action, "", runReleaseButton.dataset.stepId), `${task.id}:run-release-step`);
  const skipReleaseButton = $("#skipReleaseStep");
  trackRequestButton(skipReleaseButton, `${task.id}:skip-release-step`);
  skipReleaseButton?.addEventListener("click", async () => {
    const { stepId, stepName } = skipReleaseButton.dataset;
    const confirmed = await confirmNearButton("#skipReleaseStep", `跳过「${stepName}」？`,
      "工作台会将此步骤标为已跳过，然后进入下一步。若这是最后一步，任务将标为已完成。",
      "确认跳过");
    const current = $("#skipReleaseStep");
    if (!confirmed || state.selected?.id !== task.id || current?.dataset.stepId !== stepId || current.disabled || isCodexActive()) return;
    void runButtonRequest(current, () => sendApproval("skip_release_step", stepName, stepId));
  });
  $("#workspace").querySelectorAll("[data-open-deployment-log]").forEach((button) => {
    const { openDeploymentLog: stepID, releaseRoundIndex, releaseAttemptIndex } = button.dataset;
    bindRequestClick(button, () => openDeploymentLog(task, stepID, releaseRoundIndex, releaseAttemptIndex), `${task.id}:deployment-log:${releaseRoundIndex}:${stepID}:${releaseAttemptIndex}`);
  });
  bindRequestClick($("#releaseSessionLock"), async () => {
    try {
      await api(`/api/tasks/${task.id}/release-session-lock`, {method:"POST"});
      await refreshSelectedTask(task.id);
    } catch (error) {
      alert(error.message);
    }
  }, `${task.id}:release-session-lock`);
  bindRequestClick($("#refreshWorkspace"), refreshWorkspace, `${task.id}:refresh-workspace`);
  const archiveButton = $("#toggleArchive");
  trackRequestButton(archiveButton, `${task.id}:archive`);
  archiveButton.addEventListener("click", () => void toggleArchive());
  $("#moveArchivedTask")?.addEventListener("click", () => void openArchiveTask(true));
}

async function sendMessage({ revision = false } = {}) {
  if (state.codexRestarting || state.sendingMessage || state.pendingUserInput) return;
  const input = $(revision ? "#developmentRevisionInput" : "#messageInput");
  if (!input || input.disabled) return;
  const draft = input.value.trim();
  const attachments = revision ? [] : state.attachments;
  const message = draft;
  if (!message && !attachments.length) {
    input.setCustomValidity("请输入消息内容后再发送");
    input.reportValidity();
    input.focus();
    return;
  }
  input.setCustomValidity("");
  const task = state.selected;
  const taskID = task.id;
  const mode = revision ? "default" : selectedWorkMode(task);
  const approvalID = mode === "plan" && displayPhase(task.phase) === "plan" ? deferredPlanApproval(task) : "";
  if (approvalID && attachments.length) {
    alert("方案审批意见仅支持文字。请切换到默认问答模式发送图片。");
    return;
  }
  const wasActive = isCodexActive();
  const releaseChat = canDiscussRelease(task);
  if (releaseChat && wasActive) return;
  sendUsageLimits.delete(taskID);
  renderConversationUsageNotice();
  state.sendingMessage = true;
  let pendingSteering = null;
  if (wasActive && !approvalID && message) {
    const pending = pendingSteeringMessages(taskID);
    const count = state.conversation.filter((item) => item.role === "user" && conversationText(item) === message).length;
    const highestPending = Math.max(0, ...pending.filter((item) => item.text === message).map((item) => item.occurrence));
    pendingSteering = { text: message, createdAt: new Date().toISOString(), occurrence: Math.max(count, highestPending) + 1 };
    savePendingSteeringMessages(taskID, [...pending, pendingSteering]);
  }
  const previousReply = wasActive && !approvalID ? state.activeStreamMessage : null;
  if (previousReply) {
    previousReply.streaming = false;
  }
  const optimisticMessage = appendUserMessage(message, attachments);
  if (releaseChat) {
    const panel = $(".conversation-panel");
    panel?.classList.remove("is-collapsed");
    panel?.querySelector(".conversation-toggle")?.setAttribute("aria-expanded", "true");
    renderConversation(true);
  }
  let continuedReply = null;
  if (wasActive && !approvalID) {
    const previousText = previousReply?.rawText || previousReply?.text || "";
    const priorTurnText = [previousReply?.priorTurnText, previousText].filter(Boolean).join("\n\n");
    continuedReply = { role: "codex", createdAt: new Date().toISOString(), text: "", rawText: "", streaming: true, priorTurnText };
    state.activeStreamMessage = continuedReply;
    state.conversation.push(continuedReply);
    renderConversation(true);
  }
  updateSendButton();
  if (revision) {
    state.revisionDrafts.delete(taskID);
  } else {
    state.draft = "";
    state.attachments = [];
    if (attachments.length) renderWorkspace();
  }
  input.value = "";
  try {
    if (approvalID) {
      await api(`/api/tasks/${taskID}/approvals`, {
        method: "POST",
        body: JSON.stringify({ action: "request_changes", comment: message, approvalId: approvalID, ...turnPreferences() }),
      });
      if (state.selected?.id === taskID) state.approvalDraft = "";
    } else {
      const sent = await api(`/api/tasks/${taskID}/messages`, { method: "POST", body: JSON.stringify({ message, ...(attachments.length ? { images: attachments.map((image) => image.dataURL) } : {}), mode, ...turnPreferences() }) });
      if (sent?.images?.length) {
        optimisticMessage.images = sent.images;
        delete optimisticMessage.imagePreviews;
        if (state.selected?.id === taskID) renderConversation();
      }
    }
    if (wasActive) {
      state.sendingMessage = false;
      renderConversation();
    } else {
      window.setTimeout(() => {
        if (state.selected?.id === taskID && state.sendingMessage && !isCodexActive()) {
          state.sendingMessage = false;
          renderConversation();
        }
      }, 30000);
    }
    await refreshSelectedTask(taskID);
  } catch (error) {
    state.sendingMessage = false;
    if (pendingSteering) {
      savePendingSteeringMessages(taskID, pendingSteeringMessages(taskID).filter(({ text, occurrence }) =>
        text !== pendingSteering.text || occurrence !== pendingSteering.occurrence));
    }
    if (previousReply && continuedReply && state.activeStreamMessage === continuedReply) {
      previousReply.rawText = [previousReply.rawText, continuedReply.rawText].filter(Boolean).join("\n\n");
      previousReply.text = visibleStreamText(previousReply.rawText);
      const steps = new Map([...(previousReply.steps || []), ...(continuedReply.steps || [])].map((step) => [step.id, step]));
      previousReply.steps = [...steps.values()];
      previousReply.streaming = true;
      state.activeStreamMessage = previousReply;
      removeConversationMessage(continuedReply);
    }
    removeConversationMessage(optimisticMessage);
    if (revision) state.revisionDrafts.set(taskID, message);
    else if (state.selected?.id === taskID) {
      state.draft = draft;
      if (attachments.length) {
        state.attachments = [...attachments, ...state.attachments].slice(0, 4);
        renderWorkspace();
      }
    }
    if (state.selected?.id === taskID) {
      const restoredInput = $(revision ? "#developmentRevisionInput" : "#messageInput");
      if (restoredInput) restoredInput.value = draft;
    }
    if (/usage limit|usage_limit_reached/i.test(error.message)) {
      sendUsageLimits.add(taskID);
      renderConversationUsageNotice();
    } else {
      alert(error.message);
    }
  }
}

async function submitUserInput(form) {
  const request = state.pendingUserInput;
  const taskID = state.selected?.id;
  if (!request || !taskID || state.answeringUserInput) return;
  const answers = {};
  for (const [index, question] of (request.questions || []).entries()) {
    const selected = form.querySelector(`input[name="answer-${index}"]:checked`)?.value;
    if ((question.options || []).length === 0 && !question.isOther) {
      const text = form.querySelector(`[data-free-answer="${index}"]`)?.value.trim() || "";
      if (!text) return showUserInputError(form, `请回答：${question.question}`);
      answers[question.id] = [`user_note: ${text}`];
    } else if (selected === "__other__") {
      const text = form.querySelector(`[data-other-answer="${index}"]`)?.value.trim() || "";
      if (!text) return showUserInputError(form, "请填写自定义答案");
      answers[question.id] = [`user_note: ${text}`];
    } else if (selected) {
      answers[question.id] = [selected];
    } else {
      return showUserInputError(form, `请选择：${question.question}`);
    }
  }
  state.answeringUserInput = true;
  form.querySelectorAll("input, textarea, button").forEach((element) => { element.disabled = true; });
  form.querySelector("[role=alert]").textContent = "";
  try {
    await api(`/api/tasks/${taskID}/user-input`, {
      method: "POST",
      body: JSON.stringify({ requestId: request.requestId, answers }),
    });
  } catch (error) {
    if (state.selected?.id !== taskID || state.pendingUserInput?.requestId !== request.requestId) return;
    state.answeringUserInput = false;
    form.querySelectorAll("input, textarea, button").forEach((element) => { element.disabled = false; });
    showUserInputError(form, error.message);
  }
}

function showUserInputError(form, message) {
  const error = form.querySelector("[role=alert]");
  if (error) error.textContent = message;
}

async function sendApproval(action, conflictComment, releaseStepId, expectedPhase) {
  const taskID = state.selected.id;
  if (state.submittingApproval === taskID) return;
  const field = $("#approvalComment");
  const comment = conflictComment ?? (field?.value.trim() || "");
  if (action === "request_changes" && !comment) {
    field?.setCustomValidity("请填写方案修改意见");
    field?.reportValidity();
    return;
  }
  let deploymentArgs;
  if (action === "deploy_with_args") {
    const field = $("#releaseDeploymentArgs");
    if (!field) return;
    try {
      deploymentArgs = parseDeploymentArgs(field.value);
    } catch {
      field.setCustomValidity("请输入启动命令或参数，并检查引号是否成对");
      field.reportValidity();
      return;
    }
  } else if (action === "deploy_default") {
    deploymentArgs = [];
  }
  const planReply = recoverablePlanReply(state.selected);
  state.submittingApproval = taskID;
  try {
    await api(`/api/tasks/${taskID}/approvals`, {
      method: "POST",
      body: JSON.stringify({
        action,
        comment,
        planReply,
        deploymentArgs,
        releaseStepId,
        expectedPhase,
        ...(["retry_phase", "approve", "request_changes", "accept", "fix_deployment"].includes(action) ? turnPreferences() : {}),
      }),
    });
    if (state.selected?.id === taskID) state.approvalDraft = "";
    if (deploymentArgs) state.deploymentDrafts.delete(taskID);
    if (action === "fix_deployment") state.deploymentRepairDrafts.delete(taskID);
    await refreshSelectedTask(taskID);
    if (action === "accept" && state.selected?.id === taskID && $("#openSQLMigration")) {
      renderConversation(true);
      $("#openSQLMigration").scrollIntoView({ block: "nearest" });
    }
  } catch (error) {
    if (state.selected?.id === taskID) {
      if (["approve", "accept", "retry", "retry_phase", "skip_phase", "start_release_step", "resolve_conflict"].includes(action)) await refreshSelectedTask(taskID);
    }
    alert(error.message);
  } finally {
    if (state.submittingApproval === taskID) state.submittingApproval = null;
    if (state.selected?.id === taskID) renderConversation();
  }
}

async function sendRiskDecisions() {
  const task = state.selected;
  if (!task || state.submittingApproval === task.id) return;
  const pendingRisks = (task.result?.risks || []).filter(isPendingRisk);
  const drafts = state.riskDrafts.get(task.id);
  if (!riskSubmitState(pendingRisks, drafts).enabled) return;
  const riskDecisions = collectRiskDecisions(pendingRisks, drafts);
  const action = riskDecisions.some((decision) => decision.action === "fix") ? "submit_risks" : "confirm";
  state.submittingApproval = task.id;
  renderWorkspace();
  try {
    await api(`/api/tasks/${task.id}/approvals`, {
      method: "POST",
      body: JSON.stringify({ action, riskDecisions, ...turnPreferences() }),
    });
    state.riskDrafts.delete(task.id);
    await refreshSelectedTask(task.id);
  } catch (error) {
    alert(error.message);
  } finally {
    if (state.submittingApproval === task.id) state.submittingApproval = null;
    if (state.selected?.id === task.id) renderWorkspace();
  }
}

function positionLiquidSelection(container, selector) {
  const selected = container.querySelector(selector);
  if (!selected || !selected.offsetWidth) {
    container.classList.remove("has-liquid-selection");
    return;
  }
  container.style.setProperty("--selection-x", `${selected.offsetLeft}px`);
  container.style.setProperty("--selection-y", `${selected.offsetTop}px`);
  container.style.setProperty("--selection-width", `${selected.offsetWidth}px`);
  container.style.setProperty("--selection-height", `${selected.offsetHeight}px`);
  container.classList.add("has-liquid-selection");
}

function positionTaskSelections() {
  positionLiquidSelection($("#filters"), '[aria-selected="true"]');
  positionLiquidSelection($("#taskPages"), '[aria-current="page"]');
}
window.addEventListener("resize", positionTaskSelections);

function renderTaskPages(pageCount) {
  const pages = $("#taskPages");
  if (Number(pages.dataset.count) === pageCount && Number(pages.dataset.current) === state.taskPage) return;
  const focusedPage = pages.contains(document.activeElement);
  pages.dataset.count = String(pageCount);
  pages.dataset.current = String(state.taskPage);
  pages.innerHTML = pageCount > 1 ? Array.from({ length: pageCount }, (_, i) => {
    const page = i + 1;
    return `<button type="button" class="page-button" data-task-page="${page}" aria-label="第 ${page} 页"${page === state.taskPage ? ' aria-current="page"' : ""}>${page}</button>`;
  }).join("") : "";
  if (focusedPage) (pages.querySelector("[aria-current]") || $("#taskPageSize")).focus();
}

$("#taskPageSize").value = String(state.taskPageSize);
$("#taskPageSize").addEventListener("change", (event) => {
  state.taskPageSize = Number(event.target.value);
  state.taskPage = 1;
  localStorage.setItem("workflow.taskPageSize", String(state.taskPageSize));
  renderRows();
});
$("#taskPages").addEventListener("click", (event) => {
  const button = event.target.closest("[data-task-page]");
  if (!button) return;
  state.taskPage = Number(button.dataset.taskPage);
  renderRows();
});

function archiveGroupPath(id) {
  const group = state.archiveGroups.find((item) => item.id === id);
  if (!group) return "";
  const parent = state.archiveGroups.find((item) => item.id === group.parentId);
  return parent ? `${parent.name} / ${group.name}` : group.name;
}

function archiveSiblings(parentId = "") {
  return state.archiveGroups.filter((group) => (group.parentId || "") === parentId)
    .toSorted((a, b) => (a.position || 0) - (b.position || 0) || a.name.localeCompare(b.name, "zh-CN"));
}

function orderedArchiveGroups() {
  return archiveSiblings().flatMap((group) => [group, ...archiveSiblings(group.id)]);
}

function renderArchiveGroupOptions(targetID) {
  const options = orderedArchiveGroups().map(({ id }) =>
    `<option value="${escapeHTML(id)}">${escapeHTML(archiveGroupPath(id))}</option>`).join("");
  const filter = $("#archiveGroupFilter");
  filter.innerHTML = options;
  if (!state.archiveGroups.some(({ id }) => id === state.archiveGroupFilter)) state.archiveGroupFilter = defaultArchiveGroup.id;
  filter.value = state.archiveGroupFilter;
  const target = $("#archiveTargetGroup");
  const selection = targetID ?? target.value;
  target.innerHTML = options;
  target.value = state.archiveGroups.some(({ id }) => id === selection) ? selection : defaultArchiveGroup.id;
}

let archiveGroupsRevision = 0;
async function refreshArchiveGroups() {
  const revision = ++archiveGroupsRevision;
  const result = await api("/api/archive-groups");
  if (revision !== archiveGroupsRevision) return;
  state.archiveGroups = result.list;
  renderArchiveGroupOptions();
  if (state.filter === "archived") renderRows();
}

$("#archiveGroupFilter").addEventListener("change", (event) => {
  state.archiveGroupFilter = event.target.value;
  state.taskPage = 1;
  renderRows();
});
renderArchiveGroupOptions();

const archiveGroupsDialog = $("#archiveGroupsDialog");
const archiveTaskDialog = $("#archiveTaskDialog");
const archiveGroupForm = $("#archiveGroupForm");
let archiveGroupEdit = null;
let taskToArchive = null;
let movingArchivedTask = false;

const archiveGroupIcons = {
  createChild: '<path d="M8 3v10M3 8h10"/>',
  deleteGroup: '<path d="M3 8h10"/>',
  renameGroup: '<path d="m10.5 3.5 2 2M3 13l3-.6 7-7a1.4 1.4 0 0 0-2-2l-7 7L3 13Z"/>',
  dragGroup: '<path d="M5 4h6M5 8h6M5 12h6"/>',
};
function archiveGroupIcon(action, label, id) {
  const attribute = action.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
  return `<button type="button" class="archive-group-icon${action === "dragGroup" ? ' archive-drag-handle" draggable="true' : ""}" data-${attribute}="${escapeHTML(id)}" aria-label="${escapeHTML(label)}" title="${escapeHTML(label)}"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${archiveGroupIcons[action]}</svg></button>`;
}

function renderArchiveGroupList() {
  const siblingCounts = new Map();
  for (const { parentId = "" } of state.archiveGroups) {
    siblingCounts.set(parentId, (siblingCounts.get(parentId) || 0) + 1);
  }
  $("#archiveGroupList").innerHTML = orderedArchiveGroups().map(({ id, parentId, name }) =>
    `<div class="archive-group-row${parentId ? " is-child" : ""}" data-group-id="${escapeHTML(id)}" data-parent-id="${escapeHTML(parentId || "")}"><span title="${escapeHTML(archiveGroupPath(id))}">${escapeHTML(name)}</span>
      <div class="archive-group-actions">
        ${parentId ? "" : archiveGroupIcon("createChild", `在「${name}」下新建二级分组`, id)}
        ${id === defaultArchiveGroup.id ? "" : archiveGroupIcon("deleteGroup", `删除「${name}」`, id)}
        ${archiveGroupIcon("renameGroup", `重命名「${name}」`, id)}
        ${siblingCounts.get(parentId || "") > 1 ? archiveGroupIcon("dragGroup", `排序「${name}」，拖动或按上下方向键`, id) : ""}
      </div>
    </div>`).join("");
}

async function deleteArchiveGroup(group, button) {
  const removedIDs = new Set([group.id, ...archiveSiblings(group.id).map(({ id }) => id)]);
  const message = removedIDs.size > 1 ? "此分组及其二级分组将被删除，其中的任务会移到默认分组。" : "此分组中的任务会移到默认分组。";
  if (!await confirmNearButton(`[data-delete-group="${CSS.escape(group.id)}"]`, `删除「${group.name}」？`, message, "确认删除")) return;
  trackRequestButton(button, `delete-archive-group:${group.id}`);
  await runButtonRequest(button, async () => {
    try {
      await api(`/api/archive-groups/${encodeURIComponent(group.id)}`, { method: "DELETE" });
      if (removedIDs.has(archiveGroupEdit?.parentId)) archiveGroupForm.classList.add("hidden");
      state.tasks = state.tasks.map((task) => removedIDs.has(task.archiveGroupId) ? { ...task, archiveGroupId: defaultArchiveGroup.id } : task);
      await refreshArchiveGroups();
      if (state.filter === "archived") await refreshTasks();
      renderArchiveGroupList();
      $("#archiveGroupError").textContent = "";
    } catch (error) {
      $("#archiveGroupError").textContent = error.message;
    }
  });
}

let draggedArchiveGroup = null;
let archiveSortPending = false;
const archiveGroupList = $("#archiveGroupList");

async function reorderArchiveGroup(groupId, targetId, after) {
  if (archiveSortPending || groupId === targetId) return;
  const group = state.archiveGroups.find(({ id }) => id === groupId);
  const target = state.archiveGroups.find(({ id }) => id === targetId);
  if (!group || !target || (group.parentId || "") !== (target.parentId || "")) return;
  const parentId = group.parentId || "";
  const ids = archiveSiblings(parentId).map(({ id }) => id).filter((id) => id !== groupId);
  ids.splice(ids.indexOf(targetId) + Number(after), 0, groupId);
  archiveSortPending = true;
  try {
    await api("/api/archive-groups/order", { method: "PUT", body: JSON.stringify({ parentId, ids }) });
    await refreshArchiveGroups();
    renderArchiveGroupList();
    archiveGroupList.querySelector(`[data-drag-group="${CSS.escape(groupId)}"]`)?.focus();
    $("#archiveGroupError").textContent = "";
  } catch (error) {
    $("#archiveGroupError").textContent = error.message;
  } finally {
    archiveSortPending = false;
  }
}

function clearArchiveDropMarker() {
  archiveGroupList.querySelector("[data-drop-position]")?.removeAttribute("data-drop-position");
}
archiveGroupList.addEventListener("dragstart", (event) => {
  const handle = event.target.closest("[data-drag-group]");
  if (!handle || archiveSortPending) {
    event.preventDefault();
    return;
  }
  draggedArchiveGroup = handle.closest("[data-group-id]");
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", draggedArchiveGroup.dataset.groupId);
});
archiveGroupList.addEventListener("dragover", (event) => {
  const row = event.target.closest("[data-group-id]");
  clearArchiveDropMarker();
  if (!draggedArchiveGroup || !row || row === draggedArchiveGroup || row.dataset.parentId !== draggedArchiveGroup.dataset.parentId) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  const rect = row.getBoundingClientRect();
  row.dataset.dropPosition = event.clientY >= rect.top + rect.height / 2 ? "after" : "before";
});
archiveGroupList.addEventListener("drop", (event) => {
  const row = event.target.closest("[data-drop-position]");
  if (!draggedArchiveGroup || !row) return;
  event.preventDefault();
  void reorderArchiveGroup(draggedArchiveGroup.dataset.groupId, row.dataset.groupId, row.dataset.dropPosition === "after");
  clearArchiveDropMarker();
});
archiveGroupList.addEventListener("dragend", () => {
  draggedArchiveGroup = null;
  clearArchiveDropMarker();
});
archiveGroupList.addEventListener("keydown", (event) => {
  const handle = event.target.closest("[data-drag-group]");
  if (!handle || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  const row = handle.closest("[data-group-id]");
  const siblings = archiveSiblings(row.dataset.parentId);
  const index = siblings.findIndex(({ id }) => id === row.dataset.groupId);
  const after = event.key === "ArrowDown";
  const target = siblings[index + (after ? 1 : -1)];
  if (target) void reorderArchiveGroup(row.dataset.groupId, target.id, after);
});

function editArchiveGroup({ parent } = {}) {
  archiveGroupEdit = { parentId: parent?.id };
  $("#archiveGroupName").value = "";
  $("#archiveGroupError").textContent = "";
  archiveGroupForm.classList.remove("hidden");
  $("#archiveGroupName").focus();
}

function renameArchiveGroupInline(group, row) {
  const previous = archiveGroupList.querySelector(".archive-inline-rename");
  if (previous) {
    if (previous.closest("[data-group-id]") === row) {
      previous.querySelector("input").focus();
      return;
    }
    previous.querySelector("[data-cancel-rename]").click();
  }
  const nameLabel = row.querySelector("span");
  const form = document.createElement("form");
  form.className = "archive-inline-rename";
  form.innerHTML = '<input aria-label="分组名称" maxlength="80" required><button type="submit" class="archive-group-icon" aria-label="保存名称" title="保存名称">✓</button><button type="button" class="archive-group-icon" data-cancel-rename aria-label="取消修改" title="取消修改">×</button>';
  const input = form.querySelector("input");
  input.value = group.name;
  const cancel = () => {
    form.replaceWith(nameLabel);
    row.querySelector("[data-rename-group]").focus();
  };
  form.querySelector("[data-cancel-rename]").addEventListener("click", cancel);
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) {
      $("#archiveGroupError").textContent = "请输入分组名称";
      return;
    }
    const button = form.querySelector("[type=submit]");
    trackRequestButton(button, `rename-archive-group:${group.id}`);
    void runButtonRequest(button, async () => {
      try {
        await api(`/api/archive-groups/${encodeURIComponent(group.id)}`, { method: "PATCH", body: JSON.stringify({ name }) });
        archiveGroupsRevision++;
        state.archiveGroups = state.archiveGroups.map((item) => item.id === group.id ? { ...item, name } : item);
        renderArchiveGroupOptions();
        renderArchiveGroupList();
        archiveGroupList.querySelector(`[data-rename-group="${CSS.escape(group.id)}"]`)?.focus();
        if (state.filter === "archived") renderRows();
        $("#archiveGroupError").textContent = "";
      } catch (error) {
        $("#archiveGroupError").textContent = error.message;
      }
    });
  });
  $("#archiveGroupError").textContent = "";
  nameLabel.replaceWith(form);
  input.focus();
  input.select();
}

async function openArchiveGroups() {
  if (archiveGroupsDialog.open) return;
  archiveGroupForm.classList.add("hidden");
  $("#archiveGroupError").textContent = "";
  renderArchiveGroupList();
  archiveGroupsDialog.showModal();
  try {
    await refreshArchiveGroups();
    renderArchiveGroupList();
  } catch (error) {
    $("#archiveGroupError").textContent = error.message;
  }
}

$("#manageArchiveGroups").addEventListener("click", openArchiveGroups);
$("#manageArchiveTarget").addEventListener("click", openArchiveGroups);
$("#closeArchiveGroups").addEventListener("click", () => archiveGroupsDialog.close());
$("#createRootArchiveGroup").addEventListener("click", () => editArchiveGroup());
$("#cancelArchiveGroup").addEventListener("click", () => archiveGroupForm.classList.add("hidden"));
$("#archiveGroupList").addEventListener("click", (event) => {
  const button = event.target.closest("[data-create-child], [data-rename-group], [data-delete-group]");
  if (!button) return;
  const { createChild, renameGroup, deleteGroup } = button.dataset;
  const group = state.archiveGroups.find(({ id }) => id === (createChild || renameGroup || deleteGroup));
  if (!group) return;
  if (deleteGroup) void deleteArchiveGroup(group, button);
  else if (createChild) editArchiveGroup({ parent: group });
  else renameArchiveGroupInline(group, button.closest("[data-group-id]"));
});
archiveGroupForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const edit = archiveGroupEdit;
  const name = $("#archiveGroupName").value.trim();
  if (!name) {
    $("#archiveGroupError").textContent = "请输入分组名称";
    return;
  }
  void runButtonRequest($("#saveArchiveGroup"), async () => {
    try {
      const group = await api("/api/archive-groups", {
        method: "POST", body: JSON.stringify({ name, parentId: edit.parentId }),
      });
      archiveGroupsRevision++;
      const siblings = archiveSiblings(edit.parentId);
      group.position = (siblings.at(-1)?.position || 0) + 1;
      state.archiveGroups.push(group);
      renderArchiveGroupOptions(archiveTaskDialog.open ? group.id : undefined);
      renderArchiveGroupList();
      if (state.filter === "archived") renderRows();
      if (archiveGroupEdit === edit) archiveGroupForm.classList.add("hidden");
      $("#archiveGroupError").textContent = "";
    } catch (error) {
      $("#archiveGroupError").textContent = error.message;
    }
  });
});

$("#cancelArchiveTask").addEventListener("click", () => archiveTaskDialog.close());
$("#archiveTaskForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const taskID = taskToArchive;
  if (!taskID || state.selected?.id !== taskID) return;
  void runButtonRequest($("#confirmArchiveTask"), async () => {
    try {
      const moving = movingArchivedTask;
      await api(`/api/tasks/${encodeURIComponent(taskID)}/archive`, {
        method: moving ? "PATCH" : "POST", body: JSON.stringify({ groupId: $("#archiveTargetGroup").value }),
      });
      if (taskToArchive === taskID && archiveTaskDialog.open) archiveTaskDialog.close();
      if (state.selected?.id === taskID) {
        if (moving) await refreshSelectedTask(taskID);
        else $("#backToTasks").click();
      }
    } catch (error) {
      $("#archiveTaskError").textContent = error.message;
    }
  });
});

async function openArchiveTask(moving = false) {
  const task = state.selected;
  if (!task || archiveTaskDialog.open) return;
  taskToArchive = task.id;
  movingArchivedTask = moving;
  $("#archiveTaskTitle").textContent = moving ? "移动归档分组" : "归档任务";
  $("#confirmArchiveTask").textContent = moving ? "确认移动" : "确认归档";
  const groupID = task.archiveGroupId || defaultArchiveGroup.id;
  renderArchiveGroupOptions(groupID);
  $("#archiveTaskError").textContent = "";
  archiveTaskDialog.showModal();
  try {
    await refreshArchiveGroups();
    if (moving && archiveTaskDialog.open && taskToArchive === task.id) renderArchiveGroupOptions(groupID);
  } catch (error) {
    $("#archiveTaskError").textContent = error.message;
  }
}

async function toggleArchive() {
  const task = state.selected;
  if (!task) return;
  if (!isArchived(task)) return openArchiveTask();
  return runButtonRequest($("#toggleArchive"), async () => {
    try {
      await api(`/api/tasks/${encodeURIComponent(task.id)}/archive`, { method: "DELETE" });
      await openTask(task.id);
    } catch (error) {
      alert(error.message);
    }
  });
}

let directoryListing = null;
let directoryRequest = 0;
async function loadDirectory(path = "") {
  const request = ++directoryRequest;
  const list = $("#directoryList");
  const error = $("#directoryError");
  if (!directoryListing) list.innerHTML = '<div class="directory-list-empty">正在读取目录…</div>';
  error.classList.add("hidden");
  try {
    const result = await api(`/api/directories?path=${encodeURIComponent(path)}`);
    if (request !== directoryRequest) return;
    directoryListing = result;
    $("#directoryCurrent").textContent = result.current;
    $("#directoryUp").disabled = !result.parent;
    list.innerHTML = result.entries.length ? result.entries.map((entry, index) => `<div class="directory-entry"><button type="button" class="directory-entry-name" data-enter-directory="${index}" title="${escapeHTML(entry.path)}">📁 ${escapeHTML(entry.name)}</button><button type="button" class="directory-entry-select" data-select-directory="${index}">选择</button></div>`).join("") : '<div class="directory-list-empty">此目录下没有子目录</div>';
  } catch (failure) {
    if (request !== directoryRequest) return;
    directoryListing = null;
    list.innerHTML = "";
    error.textContent = failure.message;
    error.classList.remove("hidden");
  }
}

function chooseDirectory(path) {
  $("#createForm [name=repositoryPath]").value = path;
  $("#directoryDialog").close();
  $("#createForm [name=repositoryPath]").focus();
}

bindRequestClick($("#chooseDirectory"), () => {
  $("#directoryDialog").showModal();
  return loadDirectory();
});
bindRequestClick($("#directoryUp"), () => {
  if (directoryListing?.parent) return loadDirectory(directoryListing.parent);
});
$("#selectDirectory").addEventListener("click", () => {
  if (directoryListing?.current) chooseDirectory(directoryListing.current);
});
$("#directoryList").addEventListener("click", (event) => {
  const enter = event.target.closest("[data-enter-directory]");
  const select = event.target.closest("[data-select-directory]");
  const index = Number(enter?.dataset.enterDirectory ?? select?.dataset.selectDirectory);
  const entry = directoryListing?.entries[index];
  if (!entry) return;
  if (select) chooseDirectory(entry.path);
  else {
    trackRequestButton(enter, `directory:${entry.path}`);
    void runButtonRequest(enter, () => loadDirectory(entry.path));
  }
});
$("#closeDirectoryDialog").addEventListener("click", () => $("#directoryDialog").close());
$("#cancelDirectory").addEventListener("click", () => $("#directoryDialog").close());
$("#directoryDialog").addEventListener("click", (event) => { if (event.target === $("#directoryDialog")) $("#directoryDialog").close(); });

let stableReleasePoll;
let stableReleaseRunning = false;
const stableReleaseButton = $("#updateStable");

function displayStableRelease(status, message) {
  const panel = $("#stableReleaseStatus");
  panel.dataset.status = status;
  panel.classList.toggle("hidden", status === "idle");
  $("#stableReleaseMessage").textContent = message || "";
  stableReleaseRunning = status === "running";
  stableReleaseButton.disabled = stableReleaseRunning;
}

async function refreshStableRelease() {
  window.clearTimeout(stableReleasePoll);
  try {
    const release = await api("/api/stable-release");
    displayStableRelease(release.status, release.message);
  } catch {
    if (stableReleaseRunning) displayStableRelease("running", "等待工作台服务恢复，更新仍在执行。");
  }
  if (stableReleaseRunning) stableReleasePoll = window.setTimeout(refreshStableRelease, 1800);
}

bindRequestClick(stableReleaseButton, async () => {
  if (stableReleaseRunning) return;
  displayStableRelease("running", "正在启动稳定版更新…");
  try {
    const release = await api("/api/stable-release", { method: "POST", body: "{}" });
    displayStableRelease(release.status, release.message);
    if (stableReleaseRunning) void refreshStableRelease();
  } catch (error) {
    displayStableRelease("failed", error.message);
  }
});
void refreshStableRelease();

const settingsDialog = $("#settingsDialog");
$("#openSettings").addEventListener("click", (event) => {
  themeSelect.value = theme === "dark" ? "1" : "0";
  updateThemeSelection();
  settingsDialog.showModal();
  event.currentTarget.setAttribute("aria-expanded", "true");
});
$("#saveSettings").addEventListener("click", () => {
  theme = updateThemeSelection();
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("workflow.theme", theme);
  settingsDialog.close();
});
settingsDialog.addEventListener("close", () => {
  $("#openSettings").setAttribute("aria-expanded", "false");
});

settingsDialog.querySelector(".settings-menu").addEventListener("click", (event) => {
  const item = event.target.closest("[data-settings-section]");
  if (!item) return;
  settingsDialog.querySelectorAll("[data-settings-section]").forEach((button) => {
    if (button === item) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
    document.getElementById(button.dataset.settingsSection).hidden = button !== item;
  });
});

$("#newTask").addEventListener("click", () => $("#createDialog").showModal());
$("#cancelCreate").addEventListener("click", () => $("#createDialog").close());
$("#emptyNew").addEventListener("click", () => {
  $("#createDialog").showModal();
});
bindRequestClick($("#backToTasks"), () => {
  state.pendingCreation = null;
  stopConversationStream();
  setModelMenuOpen(false);
  document.body.classList.remove("workspace-active");
  gitExplorer.setTask(null);
  $("#workspacePage").classList.add("hidden"); $("#listPage").classList.remove("hidden");
  $("#pageTitle").textContent = "开发工作流"; state.selected = null; state.draft = ""; state.approvalDraft = "";
  return refreshTasks();
});
$("#filters").addEventListener("click", (event) => {
  const button = event.target.closest("[data-filter]"); if (!button) return;
  if (state.filter !== "archived" && button.dataset.filter === "archived") {
    state.archiveGroupFilter = defaultArchiveGroup.id;
    $("#archiveGroupFilter").value = defaultArchiveGroup.id;
  }
  state.filter = button.dataset.filter;
  state.taskPage = 1;
  if (state.filter === "archived") void refreshArchiveGroups().catch((error) => {
    $("#globalError").textContent = error.message;
    $("#globalError").classList.remove("hidden");
  });
  document.querySelectorAll(".filter").forEach((item) => item.classList.toggle("active", item === button));
  renderRows();
});

function renderPendingCreation(data, startedAt) {
  const workspace = $("#workspace");
  delete workspace.dataset.phase;
  workspace.innerHTML = `<div class="workspace-header"><div class="workspace-head">
    <div class="workspace-heading"><h2>正在创建任务</h2><p>${escapeHTML(data.repositoryPath)}</p></div>
    <button type="button" class="button" id="toggleWorkspaceDetails" aria-expanded="false">运行事件</button>
  </div></div>
  <div class="workspace-center">
    <section class="workspace-panel conversation-panel">
      <div class="panel-title">Codex 会话</div>
      <div class="panel-body conversation-list">
        ${conversationHTML()}
        <div class="conversation-message codex" role="status">
          <div class="codex-activity"><span class="activity-orb"></span><span>正在创建任务</span><span class="activity-dots"><i></i><i></i><i></i></span></div>
        </div>
      </div>
    </section>
  </div>
  <aside class="workspace-details"><section class="workspace-panel event-side-card">
    <div class="panel-title event-panel-title"><span>运行事件</span><time></time></div>
    <div class="panel-body timeline event-scrollbox"></div>
  </section></aside>`;
  const detailsButton = $("#toggleWorkspaceDetails");
  detailsButton.addEventListener("click", () => {
    const expanded = $(".workspace-details").classList.toggle("is-open");
    detailsButton.setAttribute("aria-expanded", String(expanded));
    detailsButton.textContent = expanded ? "关闭运行事件" : "运行事件";
  });
  renderRuntimeEvents([{ kind: "system", message: "正在创建任务", createdAt: startedAt }]);
  const conversation = $(".conversation-list");
  conversation.scrollTop = conversation.scrollHeight;
}

$("#createForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget, data = Object.fromEntries(new FormData(form));
  const button = $("#createSubmit"), errorBox = $("#formError");
  void runButtonRequest(button, async () => {
    errorBox.classList.add("hidden");
    const images = [...createAttachments];
    if (images.length) data.images = images.map((image) => image.dataURL);
    const creation = { startedAt: new Date().toISOString() };
    state.pendingCreation = creation;
    $("#createDialog").close();
    stopConversationStream();
    gitExplorer.setTask(null);
    state.selected = null;
    state.conversation = [{ role: "user", text: initialTaskMessage(data), imagePreviews: images, createdAt: creation.startedAt }];
    state.conversationError = "";
    state.sendingMessage = false;
    showTaskWorkspace();
    renderPendingCreation(data, creation.startedAt);
    try {
      const task = await api("/api/tasks", { method: "POST", body: JSON.stringify(data) });
      if (state.pendingCreation !== creation) {
        void refreshTasks();
        return;
      }
      form.reset();
      createAttachments.length = 0;
      renderCreateAttachments();
      state.selected = task;
      state.conversation[0].createdAt = task.createdAt;
      state.activeStreamMessage = null;
      state.attachments = [];
      state.draft = "";
      state.approvalDraft = "";
      state.codexModelsLoading = !state.codexModels.length;
      startConversationStream(task.id);
      if (task.codexActive) {
        state.activeStreamMessage = { role: "codex", createdAt: new Date().toISOString(), streaming: true, activity: "思考中" };
        state.conversation.push(state.activeStreamMessage);
      }
      renderWorkspace({ entering: true });
      void loadTaskConversation(task.id);
      if (!state.codexModels.length) void loadCodexModels();
      void refreshTasks();
    } catch (error) {
      if (state.pendingCreation !== creation) return;
      $("#backToTasks").click();
      errorBox.textContent = error.message;
      errorBox.classList.remove("hidden");
      $("#createDialog").showModal();
    } finally {
      if (state.pendingCreation === creation) state.pendingCreation = null;
    }
  });
});

const createAttachments = [];
const createAttachmentList = $("#createAttachments");
function renderCreateAttachments() {
  createAttachmentList.innerHTML = createAttachments.map(attachmentChip).join("");
}
$("#createForm").querySelectorAll("textarea").forEach((field) => {
  field.addEventListener("paste", (event) => {
    pasteAttachmentImages(event, async (files) => {
      createAttachments.push(...await readAttachmentImages(files, () => createAttachments.length));
      renderCreateAttachments();
    });
  });
});
createAttachmentList.addEventListener("click", (event) => {
  const remove = event.target.closest("[data-remove-attachment]");
  if (!remove) return;
  createAttachments.splice(Number(remove.dataset.removeAttachment), 1);
  renderCreateAttachments();
});
$("#openUsage").addEventListener("click", openUsageDialog);
bindRequestClick($("#refreshUsage"), refreshAccountUsage);
refreshAccountUsage();
window.setInterval(refreshAccountUsage, usageRefreshIntervalMs);
window.setInterval(() => {
  if ($("#usageDialog").open) renderAccountUsage();
  else renderSidebarQuota();
}, 60 * 1000);
$("#closeUsageDialog").addEventListener("click", () => $("#usageDialog").close());
$("#usageDialog").addEventListener("click", (event) => { if (event.target === $("#usageDialog")) $("#usageDialog").close(); });
const imagePreviewDialog = $("#imagePreviewDialog");
const enlargedImage = $("#enlargedImage");
document.addEventListener("click", (event) => {
  const preview = event.target.closest("[data-image-preview]");
  if (!preview) return;
  const image = preview.querySelector("img");
  enlargedImage.src = image.currentSrc || image.src;
  enlargedImage.alt = image.alt;
  imagePreviewDialog.showModal();
});
$("#closeImagePreview").addEventListener("click", () => imagePreviewDialog.close());
imagePreviewDialog.addEventListener("click", (event) => {
  if (event.target === imagePreviewDialog) imagePreviewDialog.close();
});
imagePreviewDialog.addEventListener("close", () => {
  enlargedImage.removeAttribute("src");
  enlargedImage.alt = "";
});
const deploymentLogDialog = $("#deploymentLogDialog");
$("#closeDeploymentLog").addEventListener("click", () => deploymentLogDialog.close());
deploymentLogDialog.addEventListener("click", (event) => {
  if (event.target === deploymentLogDialog) deploymentLogDialog.close();
});
deploymentLogDialog.addEventListener("close", () => {
  window.clearInterval(deploymentLogView?.timer);
  deploymentLogView = null;
});
refreshTasks();
refreshStatus();

