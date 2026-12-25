import { mountAssistant } from "./assistant.js";
import { bindEffortSlider, effortLabel, effortSliderHTML, modelEfforts } from "./model-effort.js";
import { taskUsagePanel } from "./task-usage.js";
import { iterationView } from "./iterations.js";
import { dashboardView } from "./dashboard.js";
import { requirementEditor, requirementTaskContent } from "./requirement-content.js";
import { requirementViews } from "./requirements.js";
import { codeBlock, copyButton } from "./copy.js";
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
const messageDocumentExtensions = [".docx", ".xlsx"];
const trashArchiveGroupID = "trash";
const defaultArchiveGroup = { id: "default", name: "默认分组" };
const trashArchiveGroup = { id: trashArchiveGroupID, name: "垃圾箱" };
const creationDirectory = "/Users/zhangcheng/Private/zysd";
const recentCommandDuration = 650;
const taskPageSizes = [10, 20, 50, 100];
const savedTaskPageSize = Number(localStorage.getItem("workflow.taskPageSize"));

const state = {
  historyPhase: null, pendingUserMessages: new Map(), archiveGroups: [defaultArchiveGroup], archiveGroupFilter: defaultArchiveGroup.id, taskPage: 1, taskPagesByFilter: new Map(),
  taskPageSize: taskPageSizes.includes(savedTaskPageSize) ? savedTaskPageSize : 10,
  speedMode: localStorage.getItem("workflow.speedMode") || "default",
  tasks: [], filter: "all", selected: null, conversation: [],
  deploymentDrafts: new Map(), sqlMigrationDrafts: new Map(),
  conversationError: "", draft: "", approvalDraft: "", revisionDrafts: new Map(), riskDrafts: new Map(), deploymentRepairDrafts: new Map(),
  startingDevelopmentTaskID: null, approvalSubmission: null,
  codexModels: [], codexDefaultModel: "", codexModelsLoading: false, selectedModel: localStorage.getItem("workflow.codexModel") || "",
  conversationStream: null, activeStreamMessage: null, pendingUserInput: null, answeringUserInput: false, sendingMessage: false, attachments: [],
};
const gitExplorer = createGitExplorer({ api, confirm: confirmNearButton });
function bindRequestClick(button, request, key = button?.id) {
  if (!button) return;
  trackRequestButton(button, key);
  button.addEventListener("click", () => void runButtonRequest(button, request));
}
const sidebarResizeHandle = $("#sidebarResizeHandle");
function restoreSidebarWidth() {
  const rememberedWidth = Number(localStorage.getItem("workflow.sidebarWidth"));
  setWorkspaceSidebarWidth(rememberedWidth > 0 ? rememberedWidth : 280);
}

function setWorkspaceSidebarWidth(width) {
  const max = Math.max(280, Math.min(460, window.innerWidth - 420));
  const value = Math.round(Math.max(220, Math.min(max, width)));
  document.body.style.setProperty("--workspace-sidebar-width", `${value}px`);
  sidebarResizeHandle.setAttribute("aria-valuenow", String(value));
  return value;
}
restoreSidebarWidth();
window.addEventListener("resize", restoreSidebarWidth);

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

const usagePanel = taskUsagePanel({ api, taskURL, taskTitle: () => state.selected?.title, selected: () => state.selected?.id, phaseLabels, escapeHTML });
document.addEventListener("click", event => {
  const button = event.target.closest("[data-usage-turn]");
  if (button) usagePanel.open(button.dataset.usageTurn);
});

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

function taskURL(endpoint, taskId, params = {}) {
  return `/api/tasks/${endpoint}?${new URLSearchParams({ taskId, ...params })}`;
}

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

const stageActionText = {
  development: "确认方案，开始开发",
  review: "确认开发结果，开始 Code Review",
  release: "确认发布，更新 Apifox 接口文档",
  riskFix: "提交风险整改意见，请开始整改",
  sql: "已确认由 Codex 执行测试库 SQL 迁移",
};

function replyTextWithoutProgress(text, activities = []) {
  let lines = text.replace(/\r\n/g, "\n").split("\n");
  for (const { text: progress } of activities) {
    const block = visibleStreamText(progress || "").trim().replace(/\r\n/g, "\n");
    if (!block) continue;
    const parts = block.split("\n").map((line) => line.trim());
    for (let start = 0; start + parts.length <= lines.length;) {
      if (parts.every((line, index) => line === lines[start + index].trim())) {
        lines.splice(start, parts.length);
      } else {
        start++;
      }
    }
  }
  return lines.join("\n").trim();
}

function conversationText(message) {
  let text = message.role === "codex" ? visibleStreamText(String(message.finalText ?? message.text ?? "")).trim() : String(message.text || "").trim();

  if (message.role === "codex") text = replyTextWithoutProgress(text, message.activities);

  const chinesePrompt = text.startsWith("你正在 Codex 工作流工作台中处理任务。");
  if (message.role === "user" && (chinesePrompt || text.startsWith("You are working inside Codex Workflow Workbench."))) {
    const contextMarker = chinesePrompt ? "\n用户请求或上下文：\n" : "\nUser request or context:\n";
    const contextIndex = text.indexOf(contextMarker);
    if (contextIndex < 0) return "";
    const instructions = text.slice(0, contextIndex);
    const phase = chinesePrompt
      ? ({ "方案规划": "plan", "SQL 迁移": "sql_migration", "Apifox 文档更新": "release_apifox" }[instructions.match(/^工作流阶段：([^。]+)。/m)?.[1]])
      : instructions.match(/^Phase: ([a-z_]+)/m)?.[1];
    if (phase === "sql_migration") return stageActionText.sql;
    text = text.slice(contextIndex + contextMarker.length).trim();

    if (text.startsWith("按任务上下文中的用户确认意见修复测试部署失败")) return "确认修复部署失败";
    if (text.startsWith("用户已确认启动开发")) return stageActionText.development;
    if (text.startsWith("只读总审查：")) return "全部子需求已审核，开始总 Code Review";
    if (text.startsWith("请审查本任务当前代码差异。")) return stageActionText.review;
    if (text.startsWith("工作台自动发布指令：") && phase === "release_apifox") return stageActionText.release;
    if (text.startsWith("本轮风险整改意见：") || text.startsWith("重试本轮风险整改：")) return stageActionText.riskFix;
    if (text.startsWith("继续处理当前阶段。") && phase && phaseLabels[phase]) return `继续${phaseLabels[phase]}`;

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
      "工作台发布重试指令：",
    ];
    if (internalPrompts.some((prefix) => text.startsWith(prefix))) return "";

    if (phase === "plan" && (text.startsWith("请根据以下审核意见调整方案：") ||
      text.startsWith("当前是总需求拆分，保持只读。") && text.includes("\n\n请根据以下审核意见调整方案：") ||
      text.startsWith("当前子需求 ") && text.includes("\n请根据以下审核意见调整方案："))) {
      return "按照要求修改方案";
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

function markdownFence(line, openFence) {
  const match = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
  if (!match) return "";
  const [, fence, suffix] = match;
  if (!openFence) return fence;
  return fence[0] === openFence[0] && fence.length >= openFence.length && !suffix.trim() ? fence : "";
}

function visibleStreamText(text) {
  const marker = "WORKFLOW_EVENT:";
  let inWorkflowPayload = false;
  let openFence = "";
  return text.split("\n").filter((line, index, lines) => {
    const content = line.trimStart();
    const fence = markdownFence(content, openFence);
    if (fence) {
      openFence = openFence ? "" : fence;
      inWorkflowPayload = false;
      return true;
    }
    if (openFence) return true;
    if (content.startsWith(marker)) {
      inWorkflowPayload = true;
      return false;
    }
    const fragment = /^(?:\/?[\w./-]+","(?:summary|purpose)"\s*:|[",{}\[\]\s]*"(?:type|summary|revisedPlan|implementation|changes|file|checks|risks|apiChange|sqlMigration)"\s*:)/.test(content);
    if (fragment || /^(?:.*["}\]],?)?\s*"(?:limitations|reviewFocus|newFunctions|repositories)"\s*:/.test(content)) return false;
    if (inWorkflowPayload && /^(?:[{}\[\],"]|$)/.test(content)) return false;
    inWorkflowPayload = false;
    return index !== lines.length - 1 || !content || !marker.startsWith(content);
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

function isExecutionCommand(step) {
  return step.kind === "commandExecution" || (!step.kind && Boolean(step.command));
}

function executionStepKind(step) {
  return step.readPaths?.length ? "read" : step.kind || (step.command ? "commandExecution" : step.label?.startsWith("调用工具") ? "mcpToolCall" : "");
}

function executionStepIcon(step) {
  const kind = executionStepKind(step);
  const shapes = {
    read: '<path d="M8 4c-2-2-4-2-6-1v9c2-1 4-1 6 1 2-2 4-2 6-1V3c-2-1-4-1-6 1Zm0 0v9"/>',
    commandExecution: '<rect x="2" y="3" width="12" height="10" rx="2"/><path d="m5 6 2 2-2 2m4 0h2"/>',
    mcpToolCall: '<path d="M13 3a4 4 0 0 1-5 5l-4 5a1.3 1.3 0 0 1-2-2l5-4a4 4 0 0 1 5-5l-2 2 2 1Z"/>',
    dynamicToolCall: '<path d="M13 3a4 4 0 0 1-5 5l-4 5a1.3 1.3 0 0 1-2-2l5-4a4 4 0 0 1 5-5l-2 2 2 1Z"/>',
    fileChange: '<path d="M4 2h5l3 3v9H4Zm5 0v4h3M6 9h4m-4 2h3"/>',
    webSearch: '<circle cx="7" cy="7" r="4"/><path d="m10 10 4 4"/>',
  };
  return `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes[kind] || '<circle cx="8" cy="8" r="5"/><path d="M8 5v3l2 1"/>'}</svg>`;
}

function executionStepLabel(step) {
  if (step.readPaths?.length) {
    const verb = step.status === "completed" || step.status === "success" ? "已读取" : step.status === "failed" ? "读取失败" : "正在读取";
    return `${verb} ${step.readPaths.join("、")}`;
  }
  return step.command?.trim().replace(/\r?\n/g, " ") || step.label || "执行步骤";
}

function executionStepHTML(step, groupKey, live = false) {
  const key = `${groupKey}:step:${step.id}`;
  const running = live && step.status === "running";
  const failed = step.status === "failed";
  const completed = step.status === "completed" || step.status === "success";
  const statusClass = failed ? "failed" : completed ? "completed" : "other";
  const statusLabel = running ? "正在执行" : failed ? "失败" : completed ? "成功" : "未完成";
  const sweeping = live;
  const fields = [
    ["命令", step.command],
    ["调用参数", step.arguments],
    ["输出", step.output],
    ["错误", step.error],
    ["退出码", step.exitCode == null ? "" : String(step.exitCode)],
  ].filter(([, value]) => value);
  const details = fields.length
    ? fields.map(([label, value]) => `<div class="execution-step-field"><span>${label}</span>${codeBlock(`<pre class="execution-command-card"><code>${escapeHTML(value)}</code></pre>`)}</div>`).join("")
    : `<div class="execution-step-field">${fileChangeLabelHTML(step.label) || escapeHTML(step.label)}</div>`;
  const command = step.command?.trim().replace(/\s*\r?\n\s*/g, " ") || step.label || "命令";
  const summary = escapeHTML(live && isExecutionCommand(step)
    ? `${running ? "正在执行" : failed ? "执行失败" : "已执行"} ${command}`
    : executionStepLabel(step));
  return `<details class="execution-command-step${live ? " codex-live-step" : ""}" data-execution-commands="${escapeHTML(key)}" ${expandedExecutionCommands.has(key) ? "open" : ""}>
    <summary><span class="execution-step-icon ${statusClass}" role="img" aria-label="${statusLabel}">${executionStepIcon(step)}</span><span${sweeping ? ` class="sweeping" style="animation-delay:-${Date.now() % 1150}ms"` : ""} title="${summary}">${summary}</span></summary>
    ${details}
  </details>`;
}

function formatTurnElapsed(seconds, label = "用时") {
  const total = Math.max(0, Math.floor(seconds));
  return `${label} ${total < 60 ? "" : Math.floor(total / 60) + "分"}${total % 60} 秒`;
}

function turnElapsed(start, end = Date.now()) {
  return Math.max(0, Math.floor((end - new Date(start).getTime()) / 1000)) || 0;
}

function thinkingHTML(label = "思考中") {
  return `<div class="codex-activity" role="status"><span class="activity-orb" aria-hidden="true"></span><span class="activity-label">${escapeHTML(label)}</span><span class="activity-dots" aria-hidden="true"><i></i><i></i><i></i></span></div>`;
}

function progressTextHTML(text) {
  const visible = visibleStreamText(text || "").trim();
  return visible ? `<div class="turn-progress-text conversation-text">${renderMarkdown(visible)}</div>` : "";
}

function executionActivityHTML(steps, activities, key, activeStep) {
  const labels = {
    read: "已查看文件",
    commandExecution: "已执行命令",
    mcpToolCall: "已调用工具",
    dynamicToolCall: "已调用工具",
    fileChange: "已修改文件",
    webSearch: "已搜索网页",
  };
  const byID = new Map(steps.map((step) => [step.id, step]));
  const entries = [];
  const addStep = (step) => {
    if (step.id === activeStep?.id) return;
    const label = labels[executionStepKind(step)] || "执行记录";
    const previous = entries.at(-1);
    if (previous?.label === label) previous.steps.push(step);
    else entries.push({ label, steps: [step] });
  };
  for (const { stepId, text } of activities) {
    if (stepId) {
      const step = byID.get(stepId);
      if (step) addStep(step);
      byID.delete(stepId);
    } else {
      const html = progressTextHTML(text);
      if (html) entries.push({ html });
    }
  }
  for (const step of byID.values()) addStep(step);
  return entries.map((entry) => {
    if (entry.html) return entry.html;
    const groupKey = `${key}:category:${entry.steps[0].id}`;
    return `<details class="execution-category" data-execution-commands="${escapeHTML(groupKey)}"${expandedExecutionCommands.has(groupKey) ? " open" : ""}>
      <summary>${entry.label}</summary>${entry.steps.map((step) => executionStepHTML(step, key)).join("")}
    </details>`;
  }).join("");
}

function applyExecutionStep(message, step) {
  const steps = message.steps ||= [];
  const index = steps.findIndex(item => item.id === step.id);
  if (index >= 0) steps[index] = step;
  else {
    steps.push(step);
    (message.activities ||= []).push({ stepId: step.id });
  }
  if (!isExecutionCommand(step) || step.status === "running") return 0;
  message.recentCommandID = step.id;
  message.recentCommandUntil = Date.now() + recentCommandDuration;
  return recentCommandDuration;
}

function executionCommandsHTML(message, live = false) {
  const steps = message.steps || [];
  const activities = message.activities || [];
  const started = message.startedAt;
  const elapsed = message.elapsedSeconds ?? (started ? turnElapsed(started) : null);
  const key = `${state.selected?.id}:${steps[0]?.id || started || message.turnId || message.createdAt}`;

  if (live) {
    if (message.finalAnswer) {
      const prior = message.priorElapsedSeconds || 0;
      return `<div class="execution-commands execution-duration" data-live-elapsed="${escapeHTML(started || message.createdAt)}" data-prior-elapsed="${prior}">${formatTurnElapsed(prior + (elapsed ?? turnElapsed(message.createdAt)), "已用时")}</div>`;
    }
    const liveSteps = message.liveSteps || steps;
    const runningSteps = liveSteps.filter((step) => step.status === "running");
    const recentCommand = message.recentCommandUntil > Date.now()
      ? liveSteps.find((step) => step.id === message.recentCommandID)
      : null;
    const activeStep = runningSteps.findLast(isExecutionCommand) || recentCommand || runningSteps.at(-1);
    const history = executionActivityHTML(steps, activities, key, activeStep);
    if (activeStep) return history + executionStepHTML(activeStep, key, true);
    return message.reconnect || state.pendingUserInput ? history : history + thinkingHTML(message.activity);
  }

  if (message.streaming || (!steps.length && !activities.length && elapsed == null)) return "";
  const items = executionActivityHTML(steps, activities, key);
  const timing = elapsed == null ? "执行过程" : formatTurnElapsed(elapsed);
  if (!items) return elapsed == null ? "" : `<div class="execution-commands execution-duration">${timing}</div>`;
  return `<details class="execution-commands" data-execution-commands="${escapeHTML(key)}"${expandedExecutionCommands.has(key) ? " open" : ""}>
    <summary>${timing}</summary>${items}
  </details>`;
}

function reconnectHTML(reconnect) {
  return reconnect ? `<details class="conversation-reconnect"><summary>Codex 正在重连 · 第 ${Number(reconnect.attempt) || 1} 次</summary><p>${escapeHTML(reconnect.reason || "未提供具体原因。")}</p></details>` : "";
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

function documentChip(name) {
  return `<span class="document-chip" title="${escapeHTML(name)}">${escapeHTML(name)}</span>`;
}

function attachmentChip(attachment, index) {
  return `<span class="attachment-chip"><button type="button" class="attachment-remove" data-remove-attachment="${index}" aria-label="移除附件" title="移除附件">×</button>${attachment.document ? documentChip(attachment.name) : imagePreviewButton(attachment)}</span>`;
}

async function readAttachments(files, existingCount, allowDocuments = false) {
  if (!files.length) return [];
  if (existingCount() + files.length > 4) {
    alert("每条消息最多添加 4 个附件");
    return [];
  }
  const isDocument = (file) => allowDocuments && messageDocumentExtensions.some((extension) => file.name.toLowerCase().endsWith(extension));
  if (files.some((file) => (!isDocument(file) && !messageImageTypes.includes(file.type)) || file.size > 5 * 1024 * 1024)) {
    alert(allowDocuments
      ? "请选择不超过 5 MB 的图片、Word (.docx) 或 Excel (.xlsx) 文件"
      : "请选择不超过 5 MB 的 PNG、JPEG、GIF 或 WebP 图片");
    return [];
  }
  try {
    const attachments = await Promise.all(files.map((file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ name: file.name, dataURL: reader.result, document: isDocument(file) });
      reader.onerror = reject;
      reader.readAsDataURL(file);
    })));
    if (existingCount() + attachments.length <= 4) return attachments;
    alert("每条消息最多添加 4 个附件");
  } catch {
    alert("无法读取附件");
  }
  return [];
}

function conversationDocumentsHTML(message) {
  return message.documents?.length
    ? `<div class="conversation-images">${message.documents.map(documentChip).join("")}</div>` : "";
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
      dataURL: taskURL("conversation/images", state.selected.id, { image: name }),
    }));
  if (!images.length) return "";
  return `<div class="conversation-images">${images.map((image) => imagePreviewButton(image, true)).join("")}</div>`;
}

const messageTimeFormat = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
});

function conversationFooterHTML(message, text) {
  if (message.streaming) return "";
  const stamp = message.createdAt ? new Date(message.createdAt) : null;
  const time = stamp && !Number.isNaN(stamp.getTime())
    ? `<time datetime="${stamp.toISOString()}">${messageTimeFormat.format(stamp)}</time>`
    : '<span>时间未记录</span>';
  const tokens = Number.isSafeInteger(message.tokens) ? message.tokens.toLocaleString("zh-CN") : "暂无数据";
  const cached = Number.isSafeInteger(message.cachedInputTokens) ? message.cachedInputTokens.toLocaleString("zh-CN") : "暂无数据";
  const quota = Number.isInteger(message.quotaPercent)
    ? (message.quotaPercent === 0 ? "未观察到整数百分点变化" : `约 ${message.quotaPercent}%`) : "暂无数据";
  const usage = message.role === "codex"
    ? `<span class="conversation-token-usage" title="Token 总量包含命中缓存的输入。按本轮执行前后账户 5 小时额度的变化估算，并发任务可能影响结果">消耗 Token ${tokens} · 命中缓存 ${cached} · 账户 5 小时窗口变化（估算） ${quota}</span>${message.turnId ? `<button type="button" class="tu-link" data-usage-turn="${escapeHTML(message.turnId)}">本轮诊断</button>` : ""}` : "";
  return `<div class="conversation-meta"${text ? ` data-copy-text="${escapeHTML(text)}"` : ""}>${time}${text ? copyButton("复制消息文本", "copy-message") : ""}${usage}</div>`;
}

function conversationBodyHTML(message, text, index) {
  if (!text || (message.streaming && !message.finalAnswer)) return "";
  const content = `<div class="conversation-text">${renderMarkdown(text)}</div>`;
  if (message.role !== "user" || !text.startsWith("需求：\n") ||
      (text.length <= 500 && text.split("\n").length <= 14)) return content;
  return `<div class="conversation-long-requirement" data-requirement-message="${index}">
    <div id="requirement-body-${index}" class="requirement-message-body">${content}</div>
    <button type="button" class="requirement-message-toggle" aria-controls="requirement-body-${index}" aria-expanded="false">显示更多</button>
  </div>`;
}

function setRequirementExpanded(entry, expanded) {
  entry.classList.toggle("is-expanded", expanded);
  const button = entry.querySelector(".requirement-message-toggle");
  button.setAttribute("aria-expanded", String(expanded));
  button.textContent = expanded ? "收起" : "显示更多";
}

document.addEventListener("click", (event) => {
  const button = event.target.closest(".requirement-message-toggle");
  if (!button) return;
  const entry = button.closest(".conversation-long-requirement");
  const body = entry.querySelector(".requirement-message-body");
  const start = body.getBoundingClientRect().height;
  body.getAnimations().forEach((animation) => animation.cancel());
  setRequirementExpanded(entry, button.getAttribute("aria-expanded") !== "true");
  const end = body.getBoundingClientRect().height;
  if (start !== end && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    body.animate([{ maxHeight: `${start}px` }, { maxHeight: `${end}px` }], { duration: 260, easing: "ease-in-out" });
  }
});

function conversationHTML(conversation = state.conversation, historical = false) {
  let conflictResolution = false;
  const messages = [];
  for (const message of conversation) {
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
  const task = state.selected;
  const savedPlan = !historical && task?.approval && displayPhase(task.phase) === "plan"
    ? task.result?.summary?.trim() : "";
  if (savedPlan && !isCodexActive()) {
    const latest = messages.at(-1);
    if (latest?.message.role === "codex" && !latest.text) {
      latest.text = savedPlan;
    } else if (latest?.message.role !== "codex") {
      messages.push({ message: { role: "codex", createdAt: task.approval.createdAt }, text: savedPlan });
    }
  }
  const grouped = [];
  for (const item of messages) {
    const { message, text } = item;
    if (message.role === "system" && text === "工作台自动续跑开发") continue;
    if (!text && !message.failure && !message.streaming && !message.steps?.length && !message.images?.length && !message.imagePreviews?.length && !message.documents?.length && !message.activities?.length && message.elapsedSeconds == null) continue;
    const previous = grouped.at(-1);
    if (message.role === "codex" && previous?.message.role === "codex" &&
        previous.message.turnId === message.turnId) {
      const parts = text.startsWith(previous.text) ? text : previous.text.endsWith(text) ? previous.text : [previous.text, text].filter(Boolean).join("\n\n");
      const steps = new Map([...(previous.message.steps || []), ...(message.steps || [])].map((step) => [step.id, step]));
      previous.text = replyTextWithoutProgress(parts, [...(previous.message.activities || []), ...(message.activities || [])]);
      const prior = previous.message;
      previous.message = {
        ...message, tokens: message.tokens ?? prior.tokens, cachedInputTokens: message.cachedInputTokens ?? prior.cachedInputTokens, quotaPercent: message.quotaPercent ?? prior.quotaPercent, failure: message.failure || prior.failure, steps: [...steps.values()], liveSteps: message.steps || [],
        activities: [...(prior.activities || []), ...(message.activities || [])],
        priorElapsedSeconds: prior.elapsedSeconds,
        elapsedSeconds: message.streaming || (prior.elapsedSeconds == null && message.elapsedSeconds == null)
          ? undefined : (prior.elapsedSeconds ?? 0) + (message.elapsedSeconds ?? 0),
      };
    } else {
      grouped.push(item);
    }
  }
  const replies = grouped
    .filter(({ message, text }) => text || message.failure || message.images?.length || message.imagePreviews?.length || message.documents?.length || message.streaming || message.steps?.length || message.activities?.length || message.elapsedSeconds != null)
    .map(({ message, text }, index) => message.role === "system" ? `<div class="conversation-notice" role="status">${escapeHTML(text)}</div>` : `<div class="conversation-entry ${message.role === "user" ? "user" : "codex"}">
    ${message.role === "codex" ? reconnectHTML(message.reconnect) + executionCommandsHTML(message, message.streaming) : ""}
    <div class="conversation-message ${message.role === "user" ? "user" : "codex"}">
      ${conversationBodyHTML(message, text, index)}${conversationImagesHTML(message)}${conversationDocumentsHTML(message)}
      ${message.failure ? `<div class="form-error" role="status">${message.failure === "usage_limit" ? "本轮失败：Codex 返回用量受限" : "Codex 本轮执行失败"}</div>` : ""}
    </div>${conversationFooterHTML(message, text)}
  </div>`).join("");
  return historical ? replies : replies + userInputHTML();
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

function reviewingSplitPlan(task) {
  return ["planning", "review"].includes(task.result?.splitWorkflow?.state);
}

function splitProgressHTML(task) {
  const split = task.result?.splitWorkflow;
  if (!split) return "";
  const items = split.items || [];
  const completed = items.filter((item) => item.review).length;
  const active = split.state === "executing" ? items[split.current] : null;
  const status = active ? `正在处理第 ${split.current + 1} / ${items.length} 项`
    : split.state === "overall_review" ? "总体验收与代码审查"
    : split.state === "ready_to_release" ? (split.overallApproved ? "待统一发布" : "待总审查")
      : split.state === "releasing" ? "子需求已全部审核"
        : items.length ? `共 ${items.length} 项，等待确认拆分` : "正在分析如何拆分";
  return `<details class="workspace-panel split-progress" data-workspace-card="split">
    <summary class="panel-title"><strong>需求拆分</strong><span>${status}${items.length ? ` · 已审核 ${completed} / ${items.length}` : ""}</span></summary>
    <div class="panel-body">
    ${active ? `<p class="split-current">当前子需求：${escapeHTML(active.title)}</p>` : ""}
    ${items.length ? `<ol>${items.map((item, index) => {
      const review = item.review;
      const field = (label, value) => value
        ? `<section class="split-item-field"><h4>${label}</h4><div class="split-item-field-content">${renderMarkdown(value)}</div></section>` : "";
      const list = (label, entries, tag) => entries?.length
        ? `<section class="split-item-field"><h4>${label}</h4><${tag} class="split-item-field-content">${entries.map((entry) => `<li>${renderMarkdown(entry)}</li>`).join("")}</${tag}></section>` : "";
      return `<li><details class="split-item"><summary><strong>${escapeHTML(item.title)}</strong>
        <span class="split-item-status">${review ? "已审核" : index === split.current && active ? "处理中" : "待开发"}</span></summary>
        <div class="conversation-text split-item-body">
        ${field("拆分原因", item.splitReason)}
        ${field("原实现", item.analysis)}
        ${field("需求实现", item.targetBehavior)}
        ${field("影响范围", item.scope)}
        ${list("如何实现", item.steps, "ol")}
        ${list("风险与边界", item.risks, "ul")}
        ${field("验收场景与预期", item.acceptance)}
        ${review ? `${field("开发总结", review.developmentSummary)}
          ${review.approvedPlan ? `<details open><summary>已批准方案</summary>${renderMarkdown(review.approvedPlan)}</details>` : ""}
          ${review.reviewSummary ? `<details open><summary>代码审核</summary>${renderMarkdown(review.reviewSummary)}</details>` : ""}
          ${list("改动文件", review.changes?.map(({ file, summary }) => `${file} · ${summary}`), "ul")}
          ${list("验证", review.checks, "ul")}
          ${list("风险处置", review.risks?.map((risk) => `${risk.title} · ${risk.status === "fixed" ? "已整改" : "已接受"}`), "ul")}` : ""}
        </div></details></li>`;
    }).join("")}</ol>` : ""}
    </div>
  </details>`;
}

function planReviewHTML() {
  const task = state.selected;
  if (!task || displayPhase(task.phase) !== "plan" || isArchived(task) || task.sessionOccupied || selectedWorkMode(task) !== "plan") return "";
  if (state.startingDevelopmentTaskID === task.id || state.sendingMessage || isCodexActive()) return "";
  if (deferredPlanApproval(task)) return "";
  if (!task.approval && !recoverablePlanReply(task)) return "";
  const disabled = state.submittingApproval === task.id ? "disabled" : "";
  return `<section class="approval-card plan-review-card" aria-label="方案审核">
    <h3>${reviewingSplitPlan(task) ? "确认拆分清单，还是需要修改？" : "确认此方案，还是需要修改？"}</h3>
    <textarea id="approvalComment" aria-label="方案修改意见" rows="2" placeholder="要求修改时，请填写修改意见" ${disabled}>${escapeHTML(state.approvalDraft)}</textarea>
    <div class="modal-actions"><button type="button" class="button" data-plan-approval="request_changes" ${disabled}>要求修改</button>
    <button type="button" class="button primary" data-plan-approval="approve" ${disabled}>${reviewingSplitPlan(task) ? "确认拆分并分析第一项" : "确认并开始开发"}</button></div>
  </section>`;
}

const userInputDrafts = new WeakMap();

function userInputHTML() {
  const request = state.pendingUserInput;
  if (!request) return "";
  const questions = request.questions || [];
  const index = userInputDrafts.get(request)?.index ?? 0;
  const question = questions[index];
  if (!question) return "";
  const answer = userInputDrafts.get(request)?.answers[question.id]?.[0] ?? "";
  const custom = answer.startsWith("user_note: ");
  const customText = custom ? escapeHTML(answer.slice("user_note: ".length)) : "";
  const hasNext = index < questions.length - 1;
  const disabled = state.answeringUserInput ? "disabled" : "";
  const approval = request.kind === "approval";
  return `<form id="userInputForm" class="user-input-card">
    ${approval ? '<div class="user-input-title">Codex 请求确认</div>' : ""}
    ${questions.length > 1 ? `<div class="user-input-navigation" aria-label="题目导航">
      <button type="button" class="button" data-previous-question aria-label="上一题" title="上一题" ${index === 0 || disabled ? "disabled" : ""}>‹</button>
      <span aria-live="polite">第 ${index + 1} 题，共 ${questions.length} 题</span>
      <button type="button" class="button" data-next-question aria-label="下一题" title="下一题" ${!hasNext || disabled ? "disabled" : ""}>›</button>
    </div>` : ""}
    ${`<fieldset class="user-input-question"><legend>${question.header ? `<span class="user-input-header">${escapeHTML(question.header)}</span>` : ""}${escapeHTML(question.question)}</legend>
      ${(question.options || []).map((option) => `<label class="user-input-option"><input type="radio" name="answer-${index}" value="${escapeHTML(option.label)}" ${answer === option.label ? "checked" : ""} ${state.answeringUserInput ? "disabled" : ""}><span><strong>${escapeHTML(option.label)}</strong>${option.description ? `<small>${escapeHTML(option.description)}</small>` : ""}</span></label>`).join("")}
      ${question.isOther ? `<label class="user-input-option"><input type="radio" name="answer-${index}" value="__other__" ${custom ? "checked" : ""} ${state.answeringUserInput ? "disabled" : ""}><span><strong>${approval ? "提交表单" : "其他"}</strong><small>${approval ? "填写 JSON 对象" : "填写自己的答案"}</small></span></label><textarea data-other-answer="${index}" rows="2" placeholder="${approval ? "输入 JSON 对象" : "输入其他答案"}" ${custom ? "" : "hidden"} ${disabled}>${customText}</textarea>` : ""}
      ${(question.options || []).length === 0 && !question.isOther ? `<textarea data-free-answer="${index}" rows="2" placeholder="填写答案" ${disabled}>${customText}</textarea>` : ""}
    </fieldset>`}
    <div class="user-input-actions"><span class="user-input-error" role="alert"></span>
      <button type="submit" class="button primary" ${disabled}>${state.answeringUserInput ? "正在提交…" : "提交选择"}</button>
    </div></form>`;
}

function renderConversation(forceBottom = false, restoredTop = null, restoredRequirements = null) {
  updateSendButton();
  const riskConfirm = $('.task-results [data-approval="confirm"]');
  if (riskConfirm) riskConfirm.disabled = state.sendingMessage || state.codexRestarting || isCodexActive();
  const mode = $("#codexWorkMode");
  if (mode) mode.disabled = isCodexActive() || state.sendingMessage || state.codexRestarting || Boolean(state.pendingUserInput);
  const list = $("#conversationBody");
  if (!list) return;
  const center = list.closest(".workspace-center");
  const centerAtBottom = center && center.scrollHeight > center.clientHeight &&
    center.scrollHeight - center.clientHeight - center.scrollTop < 16;
  if (forceBottom) {
    if (center?.classList.contains("card-workspace")) {
      selectWorkspaceCard(center, "conversation");
    } else {
      const panel = list.closest(".conversation-panel");
      panel.classList.remove("is-collapsed");
      panel.querySelector(".conversation-toggle").setAttribute("aria-expanded", "true");
    }
  }
  const previousTop = list.scrollTop;
  const atBottom = list.scrollHeight - list.clientHeight - previousTop < 16;
  const expandedRequirements = restoredRequirements || new Set([...list.querySelectorAll(".conversation-long-requirement.is-expanded")]
    .map((entry) => entry.dataset.requirementMessage));
  const occupied = state.selected?.sessionOccupied;
  const environment = { stable: "稳定版", iteration: "迭代版" }[state.selected?.sessionEnvironment] || "其他版本环境";
  const warning = occupied ? `已有会话占用（${environment}），请退出其他会话后继续`
    : state.conversationError && `无法从 Codex 读取会话：${state.conversationError}`;
  list.innerHTML = warning
    ? `${conversationHTML()}<div class="form-error">${escapeHTML(warning)}</div>`
    : conversationHTML() || (state.conversationLoading ? '<div class="task-sub">正在加载会话…</div>' : '<div class="task-sub">会话中暂无消息</div>');
  if (!state.activeStreamMessage?.streaming) {
    if (state.codexRestarting) list.insertAdjacentHTML("beforeend", thinkingHTML("正在恢复会话"));
    else if (isStartingDevelopment()) {
      list.insertAdjacentHTML("beforeend", thinkingHTML("正在启动 Codex 开发会话"));
    } else if (state.sendingMessage) list.insertAdjacentHTML("beforeend", thinkingHTML("正在连接 Codex"));
  }
  for (const entry of list.querySelectorAll(".conversation-long-requirement")) {
    setRequirementExpanded(entry, expandedRequirements.has(entry.dataset.requirementMessage));
  }
  list.insertAdjacentHTML("beforeend", planReviewHTML());
  const approvalComment = list.querySelector("#approvalComment");
  approvalComment?.addEventListener("input", () => {
    state.approvalDraft = approvalComment.value;
    approvalComment.setCustomValidity("");
  });
  list.querySelectorAll("[data-plan-approval]").forEach((button) => {
    bindRequestClick(button, () => sendApproval(button.dataset.planApproval), `${state.selected.id}:plan:${button.dataset.planApproval}`);
  });
  const userInputForm = list.querySelector("#userInputForm");
  const userInputButton = userInputForm?.querySelector('button[type="submit"]');
  trackRequestButton(userInputButton, `${state.selected.id}:user-input`);
  userInputForm?.querySelector("[data-previous-question]")?.addEventListener("click", () => {
    void submitUserInput(userInputForm, true);
  });
  userInputForm?.querySelector("[data-next-question]")?.addEventListener("click", () => {
    userInputForm.requestSubmit();
  });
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
  usagePanel.close();
  stopConversationStream();
  const stream = new EventSource(taskURL("conversation/events", taskID));
  state.conversationStream = stream;
  let pendingRender = 0;
  let recentCommandTimer;
  let hasOpened = false;
  stream.onopen = () => {
    if (hasOpened && state.selected?.id === taskID && state.conversationStream === stream) {
      void loadTaskConversation(taskID);
      void refreshSelectedTask(taskID, { background: true });
    }
    usagePanel.invalidate(taskID);
    hasOpened = true;
  };
  stream.addEventListener("conversation", (event) => {
    if (state.selected?.id !== taskID || state.conversationStream !== stream) return;
    let update;
    try {
      update = JSON.parse(event.data)?.data;
    } catch {
      return;
    }
    if (!update) return;
    if (update.type === "usage_changed") return usagePanel.invalidate(taskID);
    if (state.selected?.sessionOccupied) void refreshSelectedTask(taskID, { background: true });
    if (update.type === "release_updated" || update.type === "task_updated") {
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
      state.conversation.forEach((message) => {
        if (message.streaming && message.startedAt) message.elapsedSeconds = turnElapsed(message.startedAt);
        message.streaming = false;
        message.reconnect = null;
      });
      state.activeStreamMessage = null;
      state.conversation.push({ role: "codex", createdAt: messageTime, text: update.text || "Codex 进程已退出，发送消息以恢复" });
      void refreshSelectedTask(taskID);
    } else if (update.type === "restarting") {
      state.codexRestarting = update.restarting;
    } else if (update.type === "reconnect") {
      if (state.activeStreamMessage) state.activeStreamMessage.reconnect = update.reconnect;
    } else if (update.type === "user_input_requested") {
      state.pendingUserInput = update.userInput || null;
      state.answeringUserInput = false;
    } else if (update.type === "user_input_answered") {
      state.pendingUserInput = null;
      state.answeringUserInput = false;
    } else if (update.type === "turn_started") {
      if (state.startingDevelopmentTaskID === taskID) state.startingDevelopmentTaskID = null;
      state.sendingMessage = false;
      state.codexRestarting = false;
      state.codexActive = true;
      if (state.activeStreamMessage?.streaming) {
        state.activeStreamMessage.activity ||= "思考中";
        state.activeStreamMessage.startedAt ||= messageTime;
      } else {
        state.conversation.forEach((message) => {
          if (message.role === "codex" && message.streaming) message.streaming = false;
        });
        state.activeStreamMessage = {
          role: "codex",
          createdAt: messageTime,
          startedAt: messageTime,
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
      const rawText = update.text || "";
      const visibleText = textAfterSteering(rawText, activeMessage);
      if (lastMessage?.role === "codex" && (activeMessage || lastMessage.text === visibleText || (visibleText && visibleText.startsWith(lastMessage.text)))) {
        lastMessage.rawText = rawText;
        lastMessage.text = visibleText;
        lastMessage.streaming = !update.completed;
        lastMessage.finalAnswer = update.finalAnswer;
        lastMessage.commentaryDone = update.commentaryDone;
        if (update.finalText != null || update.completed && lastMessage.activities?.length) lastMessage.finalText = update.finalText ?? visibleText;
        lastMessage.startedAt ||= update.startedAt || (!update.completed ? messageTime : undefined);
        lastMessage.activities = update.activities || lastMessage.activities;
        lastMessage.reconnect = update.reconnect;
        if (update.failure) lastMessage.failure = update.failure;
        if (update.completed && lastMessage.startedAt) lastMessage.elapsedSeconds ??= turnElapsed(lastMessage.startedAt, new Date(messageTime).getTime());
        if (update.createdAt && (update.completed || !lastMessage.createdAt)) lastMessage.createdAt = update.createdAt;
        lastMessage.steps = update.steps || lastMessage.steps || [];
        state.activeStreamMessage = update.completed ? null : lastMessage;
      } else if (visibleText || update.failure || update.steps?.length || update.activities?.length || update.startedAt || !update.completed) {
        state.activeStreamMessage = {
          role: "codex",
          createdAt: messageTime,
          text: visibleText,
          rawText: update.text || "",
          failure: update.failure,
          steps: update.steps || [],
          activities: update.activities || [],
          reconnect: update.reconnect,
          startedAt: update.startedAt || (update.completed ? undefined : messageTime),
          elapsedSeconds: update.completed && update.startedAt ? turnElapsed(update.startedAt, new Date(messageTime).getTime()) : undefined,
          finalAnswer: update.finalAnswer,
          commentaryDone: update.commentaryDone,
          finalText: update.finalText ?? (update.completed && update.activities?.length ? visibleText : undefined),
          streaming: !update.completed,
        };
        state.conversation.push(state.activeStreamMessage);
      }
    } else if (update.type === "commentary_done") {
      if (state.activeStreamMessage) state.activeStreamMessage.commentaryDone = true;
    } else if (update.type === "final_answer") {
      if (state.activeStreamMessage) {
        state.activeStreamMessage.finalAnswer = true;
        state.activeStreamMessage.reconnect = null;
        state.activeStreamMessage.finalText = "";
      }
    } else if (update.type === "step") {
      if (!state.activeStreamMessage) {
        state.activeStreamMessage = { role: "codex", createdAt: messageTime, text: "", rawText: "", streaming: true, steps: [] };
        state.conversation.push(state.activeStreamMessage);
      }
      if (update.step) {
        const active = state.activeStreamMessage;
        active.startedAt ||= messageTime;
        active.reconnect = null;
        if (applyExecutionStep(active, update.step)) {
          clearTimeout(recentCommandTimer);
          recentCommandTimer = setTimeout(() => {
            if (state.conversationStream === stream && state.activeStreamMessage === active && !active.finalAnswer) renderConversation();
          }, recentCommandDuration);
        }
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
      const active = state.activeStreamMessage;
      active.startedAt ||= messageTime;
      active.reconnect = null;
      if (active.finalAnswer) active.finalText = (active.finalText || "") + (update.text || "");
      else if (update.text) {
        const activities = active.activities ||= [];
        const last = activities.at(-1);
        if (last && !last.stepId && !active.commentaryDone) last.text += update.text;
        else activities.push({ text: update.text });
        active.commentaryDone = false;
      }
      state.activeStreamMessage.rawText = (state.activeStreamMessage.rawText || "") + (update.text || "");
      state.activeStreamMessage.text = textAfterSteering(state.activeStreamMessage.rawText, state.activeStreamMessage);
      active.activity = update.activity || "思考中";
    } else if (update.type === "turn_completed") {
      state.codexActive = false;
      state.sendingMessage = false;
      state.stoppingTaskID = null;
      state.pendingUserInput = null;
      state.answeringUserInput = false;
      if (!state.activeStreamMessage && (update.failure || visibleStreamText(update.text || ""))) {
        state.activeStreamMessage = { role: "codex", createdAt: messageTime };
        state.conversation.push(state.activeStreamMessage);
      }
      if (state.activeStreamMessage) {
        state.activeStreamMessage.createdAt = messageTime;
        state.activeStreamMessage.failure = update.failure;
        state.activeStreamMessage.turnId = update.turnId;
        state.activeStreamMessage.tokens = update.tokens;
        state.activeStreamMessage.cachedInputTokens = update.cachedInputTokens;
        state.activeStreamMessage.quotaPercent = update.quotaPercent;
        state.activeStreamMessage.streaming = false;
        state.activeStreamMessage.reconnect = null;
        if (state.activeStreamMessage.startedAt) state.activeStreamMessage.elapsedSeconds = turnElapsed(state.activeStreamMessage.startedAt, new Date(messageTime).getTime());
        if (!update.text && !state.activeStreamMessage.finalAnswer && state.activeStreamMessage.activities?.some(({ text }) => text)) state.activeStreamMessage.finalText = "";
        if (update.text) state.activeStreamMessage.finalText = textAfterSteering(update.text, state.activeStreamMessage);
        if (update.text) {
          const rawText = textAfterSteering(update.text, state.activeStreamMessage);
          if (rawText || !state.activeStreamMessage.text) {
            const streamed = visibleStreamText(state.activeStreamMessage.rawText || "");
            if (!streamed.endsWith(rawText)) {
              state.activeStreamMessage.rawText = rawText;
              state.activeStreamMessage.text = rawText;
            }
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
  stream.onerror = () => {
    if (state.selected?.id === taskID && state.conversationStream === stream) {
      if (state.selected.sessionOccupied) {
        state.conversationError = "已有会话占用，请退出其他会话后继续";
        renderWorkspace(state.selected);
      }
      void refreshSelectedTask(taskID, { background: true });
    }
  };
}

function isCodexActive() {
  return state.codexActive ?? (state.selected?.codexActive === true);
}

function isStartingDevelopment() {
  return state.startingDevelopmentTaskID === state.selected?.id && !isCodexActive() && state.selected?.status !== "codex_error";
}

function shouldStopCodex() {
  return isCodexActive() && (conversationUsageBlocked() || (!$("#messageInput")?.value.trim() && !state.attachments.length));
}

function updateSendButton() {
  const blocked = conversationUsageBlocked();
  const active = isCodexActive();
  const messageInput = $("#messageInput");
  if (messageInput) messageInput.disabled = blocked || isStartingDevelopment() || (messageInput.dataset.phaseGated === "true" && !active) || Boolean(state.pendingUserInput);
  const revisionInput = $("#developmentRevisionInput");
  if (revisionInput) revisionInput.disabled = blocked;
  const revisionSubmit = $("#submitDevelopmentRevision");
  if (revisionSubmit) revisionSubmit.disabled = blocked || state.sendingMessage || state.codexRestarting || Boolean(state.pendingUserInput);
  const button = $("#sendMessage");
  if (!button) return;
  if (blocked && !active) {
    button.disabled = true;
    button.textContent = "↑";
    button.setAttribute("aria-label", usageLimitMessage);
    button.title = usageLimitMessage;
    return;
  }
  if (!blocked && state.codexRestarting) {
    button.disabled = true;
    button.textContent = "↑";
    button.setAttribute("aria-label", "Codex 服务正在重新启动");
    button.title = "Codex 服务正在重新启动…";
    return;
  }
  if (isStartingDevelopment()) {
    button.disabled = true;
    button.setAttribute("aria-label", "正在启动 Codex 开发会话");
    button.title = "正在启动 Codex 开发会话";
    return;
  }
  if (!blocked && state.sendingMessage) {
    button.disabled = true;
    button.textContent = "↑";
    button.setAttribute("aria-label", state.codexRestarting ? "正在恢复 Codex 会话" : "正在连接 Codex");
    button.title = state.codexRestarting ? "正在恢复 Codex 会话，消息已提交" : "消息已提交，正在等待 Codex 开始处理";
    return;
  }
  if (shouldStopCodex()) {
    button.disabled = state.stoppingTaskID === state.selected?.id;
    button.innerHTML = '<span class="stop-icon" aria-hidden="true"></span>';
    button.setAttribute("aria-label", button.disabled ? "正在终止 Codex" : "终止 Codex 执行");
    button.title = button.disabled ? "正在终止…" : "终止 Codex 执行";
  } else {
    button.disabled = button.dataset.gated === "true" && !active;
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
    await api("/api/tasks/stop", { method: "POST", body: JSON.stringify({ taskId: taskID }) });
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

function userMessageKey(message) {
  return JSON.stringify([conversationText(message), (message.imagePreviews || message.images || []).length, message.documents || []]);
}

function stageUserMessage(taskID, message) {
  const key = userMessageKey(message);
  const occurrence = state.conversation.filter((item) => item.role === "user" && userMessageKey(item) === key).length;
  const pending = state.pendingUserMessages.get(taskID) || [];
  state.pendingUserMessages.set(taskID, [...pending, { key, occurrence, message }]);
}

function dropStagedUserMessage(taskID, message) {
  const remaining = state.pendingUserMessages.get(taskID)?.filter((item) => item.message !== message) || [];
  if (remaining.length) state.pendingUserMessages.set(taskID, remaining);
  else state.pendingUserMessages.delete(taskID);
}

function reconcileStagedUserMessages(taskID, conversation) {
  const pending = state.pendingUserMessages.get(taskID);
  if (!pending?.length) return;
  const counts = new Map();
  for (const message of conversation) {
    if (message.role === "user") {
      const key = userMessageKey(message);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  for (const { key, occurrence, message } of pending) {
    if ((counts.get(key) || 0) >= occurrence) dropStagedUserMessage(taskID, message);
    else {
      const after = conversation.findIndex((item) => item.createdAt && new Date(item.createdAt) > new Date(message.createdAt));
      if (after < 0) conversation.push(message);
      else conversation.splice(after, 0, message);
    }
  }
}

function textAfterSteering(text, message) {
  const clean = visibleStreamText(text);
  const prior = message?.priorTurnText && visibleStreamText(message.priorTurnText);
  return prior && clean.startsWith(prior) ? clean.slice(prior.length).trimStart() : clean;
}

function appendUserMessage(text, imagePreviews = [], documents = [], keepWorkspaceCard = false) {
  const message = {
    role: "user",
    createdAt: new Date().toISOString(),
    text,
    imagePreviews,
    documents,
  };
  state.conversation.push(message);
  renderConversation(!keepWorkspaceCard && !$('#workspace[data-phase="release"] .conversation-panel.is-collapsed'));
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
  let openFence = "";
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
    const fence = markdownFence(line, openFence);
    if (fence) {
      flushParagraph();
      flushList();
      if (openFence) {
        blocks.push(codeBlock(`<pre><code>${escapeHTML(code.join("\n"))}</code></pre>`));
        code = [];
      }
      openFence = openFence ? "" : fence;
      continue;
    }
    if (openFence) {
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
  if (openFence) blocks.push(codeBlock(`<pre><code>${escapeHTML(code.join("\n"))}</code></pre>`));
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
  if (isArchived(task)) return task.archiveGroupId === trashArchiveGroupID ? ["已回收", "recycled", "↺"] : ["已归档", "archived", "—"];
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
    if ($("#requirementsPage").classList.contains("hidden") && $("#iterationsPage").classList.contains("hidden")) {
      $("#globalError").textContent = `无法读取工作台数据：${error.message}`;
      $("#globalError").classList.remove("hidden");
    }
    setConnection("mysql", "error");
  } finally {
    state.tasksRefreshing = false;
  }
}

async function refreshVisibleTasks() {
  if (document.hidden || !$("#requirementsPage").classList.contains("hidden") ||
      !$("#dashboardPage").classList.contains("hidden") || !$("#iterationsPage").classList.contains("hidden")) return;
  if (!state.selected) {
    await refreshTasks();
    return;
  }
  const { id, phase, status } = state.selected;
  const releaseRunning = phase === "release" && status === "running";
  const eventsVisible = $("#workspaceDetails")?.getClientRects().length;
  const startingSession = phase === "plan" && status === "running" && !state.selected.codexThreadId;
  if ((!startingSession && !releaseRunning && !eventsVisible) || state.taskPollID === id) return;
  state.taskPollID = id;
  try {
    await refreshSelectedTask(id, { background: true });
  } finally {
    if (state.taskPollID === id) state.taskPollID = null;
  }
}

window.setInterval(refreshVisibleTasks, 3000);
window.setInterval(() => {
  for (const timer of document.querySelectorAll("[data-live-elapsed]")) {
    const label = formatTurnElapsed(Number(timer.dataset.priorElapsed) + turnElapsed(timer.dataset.liveElapsed), "已用时");
    if (timer.textContent !== label) timer.textContent = label;
  }
}, 250);
document.addEventListener("visibilitychange", refreshVisibleTasks);

let statusRequest;
const connectionNames = ["codex", "mysql", "apifox"];

function refreshStatus() {
  statusRequest ??= api("/api/status", { cache: "no-store" })
    .then(({ connections }) => {
      for (const name of connectionNames) setConnection(name, connections[name]);
    })
    .catch(() => {
      for (const name of connectionNames) setConnection(name, "error");
    })
    .finally(() => { statusRequest = undefined; });
  return statusRequest;
}

function setConnection(name, value) {
  const label = $(`#${name}State`);
  const dot = $(`#${name}Dot`);
  label.textContent = value === "available" ? "可用"
    : value === "unavailable" ? "不可用" : "检测失败";
  dot.className = value === "available" ? "" : "fail";
}

window.setInterval(() => { if (!document.hidden) void refreshStatus(); }, 60_000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refreshStatus();
});

function setupColumnResizing(table, storageKey, defaults) {
  const handles = [...table.querySelectorAll("[data-task-column]")];
  const widths = new Map();
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
    for (const handle of handles) {
      const key = handle.dataset.taskColumn;
      const width = saved[key];
      if (Number.isFinite(width) && width >= 64 && width <= 1200) widths.set(key, width);
    }
  } catch {}
  function applyWidths() {
    let minimum = 24 + 8 * (handles.length - 1);
    for (const [index, handle] of handles.entries()) {
      const key = handle.dataset.taskColumn;
      const width = widths.get(key);
      if (width) table.style.setProperty(`--task-column-${key}`, `${width}px`);
      minimum += width || defaults[index];
    }
    table.style.setProperty("--task-table-min-width", `${minimum}px`);
    for (const handle of handles) handle.setAttribute("aria-valuenow", String(handle.parentElement.offsetWidth));
  }
  function setWidth(handle, width) {
    widths.set(handle.dataset.taskColumn, Math.max(64, Math.min(1200, Math.round(width))));
    applyWidths();
  }
  const save = () => localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(widths)));
  for (const handle of handles) {
    let drag;
    handle.addEventListener("pointerdown", (event) => {
      if (drag || event.button !== 0) return;
      drag = { id: event.pointerId, x: event.clientX, width: handle.parentElement.offsetWidth };
      handle.setPointerCapture(event.pointerId);
      table.classList.add("is-column-resizing");
      handle.classList.add("is-resizing");
    });
    handle.addEventListener("pointermove", (event) => {
      if (drag?.id === event.pointerId) setWidth(handle, drag.width + event.clientX - drag.x);
    });
    handle.addEventListener("lostpointercapture", () => {
      if (!drag) return;
      drag = null;
      handle.classList.remove("is-resizing");
      table.classList.remove("is-column-resizing");
      save();
    });
    handle.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      setWidth(handle, handle.parentElement.offsetWidth + (event.key === "ArrowRight" ? 12 : -12));
      save();
    });
  }
  applyWidths();
  new ResizeObserver(() => {
    for (const handle of handles) {
      const width = handle.parentElement.offsetWidth;
      if (width) handle.setAttribute("aria-valuenow", String(width));
    }
  }).observe(table);
}
setupColumnResizing($("#listPage .task-table"), "workflow.taskColumns", [170, 145, 84, 86, 82, 78]);
setupColumnResizing($("#requirementTable"), "workflow.requirementColumns", [170, 72, 96, 130, 78, 126]);

function taskPageKey() {
  return state.filter === "archived" ? `archived:${state.archiveGroupFilter}` : state.filter;
}

const selectedArchives = new Set();
let selectedArchiveGroup;
let archiveSelectionMode = false;
let visibleArchiveIDs = [];

function renderArchiveSelection() {
  const count = selectedArchives.size;
  const action = $("#moveSelectedArchives");
  action.textContent = archiveSelectionMode ? "批量移动" : "批量操作";
  action.disabled = archiveSelectionMode && count === 0;
  $("#archiveSelectionBar").hidden = !archiveSelectionMode;
  $("#cancelArchiveSelection").hidden = !archiveSelectionMode;
  $("#archiveSelectPageControl").hidden = !archiveSelectionMode;
  const selectPage = $("#archiveSelectPage");
  const checked = visibleArchiveIDs.filter((id) => selectedArchives.has(id)).length;
  selectPage.checked = visibleArchiveIDs.length > 0 && checked === visibleArchiveIDs.length;
  selectPage.indeterminate = checked > 0 && !selectPage.checked;
  selectPage.disabled = !visibleArchiveIDs.length || (!selectPage.checked && count + visibleArchiveIDs.length - checked > 200);
  $("#archiveSelectionCount").textContent = archiveSelectionMode && count ? `已选 ${count} 个任务` : "";
}

function renderRows() {
  const keyword = $("#taskNameSearch").value.trim().toLowerCase();
  const tasks = state.tasks.filter((task) => {
    if (state.filter === "archived") {
      if (!isArchived(task)) return false;
      if (keyword && !task.title.toLowerCase().includes(keyword)) return false;
      if (state.archiveGroupFilter === "all") return true;
      const group = task.archiveGroupId || defaultArchiveGroup.id;
      return group === state.archiveGroupFilter ||
        state.archiveGroups.some(({ id, parentId }) => id === group && parentId === state.archiveGroupFilter);
    }
    if (isArchived(task) || (keyword && !task.title.toLowerCase().includes(keyword))) return false;
    if (state.filter === "created") return displayPhase(task.phase) === "plan";
    if (state.filter === "waiting") return needsUserAction(task);
    if (state.filter === "done") return isCompleted(task);
    if (state.filter === "running") return !isCompleted(task) && !needsUserAction(task);
    return true;
    }).sort((a, b) => {
      const aWaiting = needsUserAction(a) ? 1 : 0;
      const bWaiting = needsUserAction(b) ? 1 : 0;
    return bWaiting - aWaiting || (new Date(b.updatedAt).getTime() || 0) - (new Date(a.updatedAt).getTime() || 0);
	});
  const showingArchives = state.filter === "archived";
  const showingTrash = showingArchives && state.archiveGroupFilter === trashArchiveGroupID;
  $("#archivePage").dataset.archiveGroup = showingTrash ? "trash" : "other";
  $("#archiveFilterPicker").hidden = showingTrash;
  $("#manageArchiveGroups").hidden = showingTrash;
  $("#moveSelectedArchives").hidden = showingTrash;
  const trashShortcut = $("#archiveTrashShortcut");
  trashShortcut.textContent = showingTrash ? "返回" : "回收站";
  trashShortcut.setAttribute("aria-label", showingTrash ? "返回归档分组" : "打开回收站");
  trashShortcut.title = showingTrash ? "返回归档分组" : "回收站";
  const archiveHeadings = $("#taskListContent .table-head")?.children;
  if (archiveHeadings?.length >= 6) {
    archiveHeadings[3].firstChild.textContent = showingTrash ? "待回收剩余时间" : "当前阶段";
    archiveHeadings[4].hidden = showingTrash;
  }
  if (!showingArchives || selectedArchiveGroup !== state.archiveGroupFilter) {
    archiveSelectionMode = false;
    selectedArchives.clear();
  }
  selectedArchiveGroup = showingArchives ? state.archiveGroupFilter : undefined;
  if (showingArchives) {
    const available = new Set(tasks.map((task) => task.id));
    for (const id of selectedArchives) if (!available.has(id)) selectedArchives.delete(id);
  }
  $(showingArchives ? "#archivedTaskCount" : "#taskCount").textContent = `${tasks.length} 个任务`;
  const pageCount = Math.ceil(tasks.length / state.taskPageSize);
  const pageKey = `${taskPageKey()}:${keyword}`;
  state.taskPage = Math.min(state.taskPagesByFilter.get(pageKey) || 1, Math.max(1, pageCount));
  if (state.taskPagesByFilter.has(pageKey)) state.taskPagesByFilter.set(pageKey, state.taskPage);
  const pageStart = (state.taskPage - 1) * state.taskPageSize;
  renderTaskPages(pageCount);
  const rows = $("#taskRows");
  rows.style.setProperty("--task-slots", String(pageCount > 1 ? state.taskPageSize : 0));
  const existing = new Map([...rows.querySelectorAll(".task-row")].map((row) => [row.dataset.id, row]));
  const visibleTasks = tasks.slice(pageStart, pageStart + state.taskPageSize);
  visibleArchiveIDs = showingArchives ? visibleTasks.filter((task) => task.archiveGroupId !== trashArchiveGroupID).map((task) => task.id) : [];
  for (const task of state.tasks) {
    if (task.archiveGroupId === trashArchiveGroupID) selectedArchives.delete(task.id);
  }
  renderArchiveSelection();
  visibleTasks.forEach((task, index) => {
    const canSelectArchive = showingArchives && archiveSelectionMode && task.archiveGroupId !== trashArchiveGroupID;
    const [label, style, icon] = taskState(task);
    let row = existing.get(task.id);
    if (!row) {
      const template = document.createElement("template");
      template.innerHTML = '<div class="task-row" role="button" tabindex="0"><span><div class="task-name"></div><div class="task-sub"></div></span><span class="repo"></span><span class="task-group"></span><span class="phase"></span><span class="state"><i></i><span class="state-label"></span></span><span class="time"></span></div>';
      row = template.content.firstElementChild;
      row.dataset.id = task.id;
      const open = () => {
        if (state.filter !== "archived" || !archiveSelectionMode) return openTask(row.dataset.id);
      };
      bindRequestClick(row, open, `open-task:${task.id}`);
      row.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        if (state.filter === "archived" && archiveSelectionMode) row.querySelector(".archive-task-checkbox")?.click();
        else void runButtonRequest(row, open);
      });
    }
    let checkbox = row.querySelector(".archive-task-checkbox");
    if (canSelectArchive && !checkbox) {
      checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "archive-task-checkbox";
      checkbox.addEventListener("click", (event) => event.stopPropagation());
      checkbox.addEventListener("keydown", (event) => event.stopPropagation());
      checkbox.addEventListener("change", () => {
        if (checkbox.checked && selectedArchives.size >= 200) {
          checkbox.checked = false;
          return;
        }
        if (checkbox.checked) selectedArchives.add(task.id);
        else selectedArchives.delete(task.id);
        renderArchiveSelection();
      });
      row.firstElementChild.prepend(checkbox);
    }
    if (canSelectArchive) {
      checkbox.checked = selectedArchives.has(task.id);
      checkbox.setAttribute("aria-label", "选择归档任务 " + task.title);
    } else checkbox?.remove();
    row.setAttribute("aria-label", `打开任务：${task.title}`);
    row.querySelector(".task-name").textContent = task.title;
    const groupName = isArchived(task) ? archiveGroupPath(task.archiveGroupId || defaultArchiveGroup.id) : "";
    row.querySelector(".task-sub").textContent = `创建于 ${timeAgo(task.createdAt)}`;
    const groupColumn = row.querySelector(".task-group");
    groupColumn.textContent = groupName || "—";
    groupColumn.title = groupName;
    const repository = row.querySelector(".repo");
    repository.textContent = task.repositoryPath;
    repository.title = task.repositoryPath;
    row.querySelector(".phase").textContent = showingTrash ? trashRetentionRemaining(task.archivedAt) : phaseLabels[displayPhase(task.phase)] || task.phase;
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
  $("#emptyNew").hidden = showingArchives;
  if (showingArchives) {
    $("#empty h3").textContent = "当前分组没有已归档任务";
    $("#empty p").textContent = "可以切换分组，或从任务工作区归档任务。";
  } else if (tasks.length === 0 && state.tasks.length > 0) {
    $("#empty h3").textContent = "没有符合条件的任务";
    $("#empty p").textContent = "换一个筛选条件，或创建任务。";
    $("#emptyNew").textContent = "创建任务";
  } else {
    $("#empty h3").textContent = "从一个开发任务开始";
    $("#empty p").textContent = "选择本地仓库并描述需求，工作台会把任务交给 Codex。";
    $("#emptyNew").textContent = "创建任务";
  }
  positionTaskSelections();
}

function trashRetentionRemaining(archivedAt) {
  const startedAt = new Date(archivedAt).getTime();
  if (!Number.isFinite(startedAt)) return "时间未知";
  const remaining = Math.max(0, 7 * 24 * 60 * 60 * 1000 - (Date.now() - startedAt));
  const days = Math.floor(remaining / 86400000);
  const hours = Math.floor((remaining % 86400000) / 3600000);
  return days ? `还剩 ${days} 天 ${hours} 小时` : `还剩 ${hours} 小时`;
}

function openTask(id, section = state.filter === "archived" ? "archives" : "tasks") {
  const query = section === "archives"
    ? (state.archiveGroupFilter === "all" ? "?group=all" : state.archiveGroupFilter === trashArchiveGroupID ? archiveTrashQuery() : "")
    : "?status=" + encodeURIComponent(activeTaskFilter);
  return navigate("#/" + section + "/" + encodeURIComponent(id) + query);
}

async function loadRoutedTask(id, signal) {
  $("#workspace").replaceChildren(Object.assign(document.createElement("p"), { textContent: "正在读取任务…" }));
  try {
    const task = await api(taskURL("detail", id), { signal });
    if (signal.aborted) return;
    const archived = isArchived(task);
    if (archived !== (state.filter === "archived")) {
      state.filter = archived ? "archived" : activeTaskFilter;
      activeRouteHash = "#/" + (archived ? "archives" : "tasks") + "/" + encodeURIComponent(id);
      history.replaceState(null, "", activeRouteHash);
      showTaskWorkspace(archived);
    }
    state.selected = task;
    state.attachments = [];
    state.conversation = initialConversation(task);
    state.conversationError = "";
    state.conversationLoading = true;
    state.codexModelsLoading = !state.codexModels.length;
    renderWorkspace({ entering: true });
    startConversationStream(id);
    void loadTaskConversation(id);
    if (!state.codexModels.length) void loadCodexModels();
  } catch (error) {
    if (signal.aborted) return;
    const message = document.createElement("p");
    message.setAttribute("role", "alert");
    message.textContent = error.message;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "button";
    retry.textContent = "重试";
    retry.addEventListener("click", () => openTask(id));
    $("#workspace").replaceChildren(message, retry);
  }
}

async function readTaskConversation(id) {
  const retryDelays = [750, 1500];
  for (let attempt = 0; ; attempt++) {
    try {
      return await api(taskURL("conversation", id));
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
    const initial = initialConversation(state.selected, state.conversation[0])[0];
    if (initial) {
      const firstUser = conversation.find((message) => message.role === "user");
      const firstText = firstUser ? conversationText(firstUser) : "";
      if (firstText.startsWith(initial.text + "\n\n这是新任务的首次方案回合。") ||
        (firstText.startsWith("当前是总需求拆分，保持只读。") && firstText.includes("\n\n" + initial.text))) {
        firstUser.text = initial.text;
      }
      if (!conversation.some((message) => message.role === "user" && conversationText(message) === initial.text)) {
        conversation.unshift(initial);
      }
    }
    const active = state.activeStreamMessage;
    if (active?.streaming && active.priorTurnText !== undefined) return;
    reconcileStagedUserMessages(id, conversation);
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
    state.conversationError = error.message;
  } finally {
    if (state.selected?.id === id) {
      state.conversationLoading = false;
      if (state.historyPhase) renderHistoricalConversation();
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

function selectedCodexModel() {
  return state.codexModels.find((model) => (model.model || model.id) === state.selectedModel);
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

function modelPickerHTML(model, disabled) {
  const efforts = modelEfforts(model);
  const effort = selectedReasoningEffort(model, efforts);
  const label = escapeHTML(effortLabel(effort));
  const modelLabel = state.codexModelsLoading ? "模型正在加载…" : (model?.displayName || model?.name || model?.model || model?.id || "Codex 默认模型");
  if (disabled) state.modelMenuOpen = false;
  const menu = disabled ? "" : `<div class="model-picker-menu" id="modelPickerMenu" ${state.modelMenuOpen ? "" : "hidden"}>
    ${effortSliderHTML(efforts, effort, "modelReasoningEffort", escapeHTML)}
    <div class="model-picker-list" role="group" aria-label="可用模型">${state.codexModels.map((entry) => {
      const id = entry.model || entry.id;
      const label = entry.displayName || entry.name || id;
      return `<button type="button" class="model-picker-item" data-model="${escapeHTML(id)}" aria-pressed="${id === state.selectedModel}">${escapeHTML(label)}${entry.isDefault ? " · 默认" : ""}</button>`;
    }).join("")}</div>
  </div>`;
  return `<div class="model-picker"><button type="button" class="model-picker-button" id="toggleModelMenu" title="选择模型和推理强度" aria-expanded="${Boolean(state.modelMenuOpen)}" ${disabled ? "disabled" : 'aria-controls="modelPickerMenu"'}><span class="model-picker-icon" aria-hidden="true">✦</span><span>${escapeHTML(modelLabel)}</span>${effort ? `<span class="model-picker-effort" id="selectedModelEffort">${label}</span>` : ""}</button>${menu}</div>`;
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

document.addEventListener("pointerdown", (event) => {
  if (state.modelMenuOpen && !event.target.closest(".model-picker, .speed-confirm")) setModelMenuOpen(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !state.modelMenuOpen || $(".speed-confirm:popover-open")) return;
  setModelMenuOpen(false);
  $("#toggleModelMenu")?.focus();
});
window.addEventListener("resize", positionModelMenu);

function initialTaskMessage(data) {
  const requirement = `需求：\n${String(data.requirement || "").trim()}`;
  const approach = String(data.implementationApproach || "").trim();
  return approach ? `${requirement}\n\n用户期望的实现方式：\n${approach}` : requirement;
}

function initialConversation(task, existingMessage) {
  if (!task.description) return [];
  const text = initialTaskMessage({ requirement: task.description, implementationApproach: task.implementationApproach });
  if (existingMessage?.role === "user" && existingMessage.text === text) return [existingMessage];
  return [{ role: "user", text, images: task.result?.initialImageNames || [], createdAt: task.createdAt }];
}

let routeTaskRequest;
let originatingRequirement = null;
const createRequirementEditor = requirementEditor($("#createForm"), renderMarkdown, readAttachments);
let activeRouteHash;
let activeTaskFilter = state.filter;
const dashboard = dashboardView({ api, refreshStatus });
const iterations = iterationView({
  api,
  onSelect(iterationId) {
    const query = new URLSearchParams({ iterationId });
    void navigate("#/iterations?" + query);
  },
  onRequirementsChanged: () => requirements.reload(),
});

function setPage(section, title, archiveNavigation = section === "archivePage") {
  document.body.classList.toggle("workspace-active", section === "workspacePage");
  for (const id of ["dashboardPage", "listPage", "archivePage", "workspacePage", "requirementsPage", "iterationsPage"]) {
    document.getElementById(id).classList.toggle("hidden", id !== section);
  }
  const showingRequirements = section === "requirementsPage";
  $("#pageTitle").textContent = title;
  const current = section === "dashboardPage" ? $("#navDashboard")
    : section === "iterationsPage" ? $("#navIterations")
    : showingRequirements ? $("#navRequirements") : archiveNavigation ? $("#navArchives") : $("#navTasks");
  for (const link of document.querySelectorAll(".workbench-nav a")) {
    if (link === current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

function settleInitialRoute(promise, route = activeRouteHash) {
  return Promise.resolve(promise).finally(() => {
    if (activeRouteHash === route) document.body.classList.remove("route-loading");
  });
}

function showTaskWorkspace(archiveNavigation = false) {
  $("#backToTasks").textContent = archiveNavigation ? "← 归档管理" : "← 所有任务";
  setPage("workspacePage", "任务工作区", archiveNavigation);
}

let assistant;
function setAssistantTask(task) {
  if (assistant?.taskID === task?.id && assistant?.cwd === task?.repositoryPath) return;
  assistant?.dispose();
  assistant = task?.repositoryPath ? mountAssistant({
    taskID: task.id, cwd: task.repositoryPath, api, renderMarkdown, readAttachments, thinkingHTML, applyExecutionStep, executionCommandsHTML, escapeHTML
  }) : null;
}

function leaveTaskWorkspace() {
  setAssistantTask(null);
  usagePanel.close();
  state.pendingCreation = null;
  state.historyPhase = null;
  stopConversationStream();
  setModelMenuOpen(false);
  gitExplorer.setTask(null);
  state.selected = null;
  state.draft = "";
  state.approvalDraft = "";
  state.attachments = [];
}

function navigate(hash, { replace = false } = {}) {
  if (location.hash !== hash) {
    if (replace) {
      history.replaceState(null, "", hash);
    } else {
      if (!location.hash) history.replaceState(null, "", "#/dashboard");
      history.pushState(null, "", hash);
    }
    window.scrollTo(0, 0);
  }
  return renderRoute();
}

function renderRoute() {
  const initialRoute = activeRouteHash === undefined;
  if (!location.hash) history.replaceState(null, "", "#/dashboard");
  activeRouteHash = location.hash;
  routeTaskRequest?.abort();
  requirements.leave();
  iterations.leave();
  if (archiveTaskDialog.open) archiveTaskDialog.close();
  leaveTaskWorkspace();
  if ($("#createDialog").open) $("#createDialog").close();
  const [path, query] = location.hash.split("?");
  const [, section, id] = path.match(/^#\/(tasks|archives|requirements|iterations)(?:\/([A-Za-z0-9_-]+))?$/) || [];
  const params = new URLSearchParams(query);
  if (path === "#/dashboard" || !section) {
    if (path !== "#/dashboard") {
      activeRouteHash = "#/dashboard";
      history.replaceState(null, "", activeRouteHash);
    }
    setPage("dashboardPage", "仪表盘");
    $("#globalError").classList.add("hidden");
    return settleInitialRoute(dashboard.load());
  }
  if (section === "requirements" || section === "iterations") {
    const iterationPage = section === "iterations";
    const page = iterationPage ? "iterationsPage" : "requirementsPage";
    const iterationId = params.get("iterationId") || "";
    document.getElementById(page).append($("#requirementsListView"));
    setPage(page, iterationPage ? "迭代管理" : "需求列表");
    if (id) {
      activeRouteHash = "#/" + section + (query ? "?" + query : "");
      history.replaceState(null, "", activeRouteHash);
    }
    $("#globalError").classList.add("hidden");
    if (!iterationPage) return settleInitialRoute(requirements.show(id, params.get("status"), iterationId));
    if (!params.has("iterationId")) {
      const route = activeRouteHash;
      $("#iterationToolbar").hidden = false;
      $("#requirementListFilters").hidden = true;
      $("#requirementTable").hidden = true;
      $("#requirementPagination").hidden = true;
      $("#newRequirement").hidden = true;
      return settleInitialRoute(iterations.load("").then((items) => {
        if (activeRouteHash !== route) return;
        const latest = items?.[0]?.id || "";
        const loading = requirements.show(id, params.get("status") || "all", latest, true);
        iterations.setSelection(latest);
        if (items) {
          params.set("iterationId", latest);
          activeRouteHash = "#/iterations?" + params;
          history.replaceState(null, "", activeRouteHash);
        }
        return loading;
      }));
    }
    return settleInitialRoute(Promise.all([requirements.show(id, params.get("status"), iterationId, true), iterations.load(iterationId)]));
  }
  const showingArchives = section === "archives";
  if (showingArchives && initialRoute && params.get("group") === trashArchiveGroupID) {
    return navigate(archiveListHash(params.get("returnGroup")), { replace: true });
  }
  if (showingArchives && ["all", trashArchiveGroupID].includes(params.get("group"))) {
    if (params.get("group") === trashArchiveGroupID) {
      archiveReturnGroup = params.get("returnGroup") === "all" ? "all" : localStorage.getItem("workflow.archiveRootGroup") || defaultArchiveGroup.id;
    }
    state.archiveGroupFilter = params.get("group");
    archiveSelectionInitialized = true;
  }
  if (!showingArchives && params.has("status")) {
    const status = params.get("status");
    const select = $("#taskStatusFilter");
    activeTaskFilter = [...select.options].some((option) => option.value === status) ? status : "all";
    select.value = activeTaskFilter;
    $("#taskNameSearch").value = "";
    state.taskPagesByFilter.delete(activeTaskFilter);
  }
  state.filter = showingArchives ? "archived" : activeTaskFilter;
  if ((section === "tasks" || showingArchives) && id) {
    showTaskWorkspace(showingArchives);
    routeTaskRequest = new AbortController();
    return settleInitialRoute(loadRoutedTask(id, routeTaskRequest.signal));
  }
  const listSection = showingArchives ? "archivePage" : "listPage";
  const container = document.getElementById(listSection);
  const listContent = $("#taskListContent");
  if (listContent.parentElement !== container) container.append(listContent);
  if (showingArchives) {
    const requestedRoute = activeRouteHash;
    $("#archivePage").classList.add("hidden");
    return settleInitialRoute(Promise.all([refreshTasks(), refreshArchiveGroups()]).then(() => {
      if (activeRouteHash !== requestedRoute) return;
      renderArchiveGroupOptions();
      setPage("archivePage", "归档管理");
      renderRows();
    }));
  }
  setPage(listSection, showingArchives ? "归档管理" : "任务列表");
  renderRows();
  return settleInitialRoute(refreshTasks());
}

function openCreateTask(item) {
  const dialog = $("#createDialog");
  const form = $("#createForm");
  if (item || originatingRequirement) {
    form.reset();
    createAttachments.length = 0;
    renderCreateAttachments();
  }
  originatingRequirement = item || null;
  $("#formError").classList.add("hidden");
  createRequirementEditor.reset(item);
  $("#createRequirementPreview").hidden = !item;
  $("#createRequirementInput").hidden = Boolean(item);
  form.elements.requirement.disabled = Boolean(item);
  dialog.showModal();
}

const requirements = requirementViews({
  api, setStatusRoute: (value, iterationId, iterationPage) => {
    const query = new URLSearchParams({ status: value });
    if (iterationPage || iterationId) query.set("iterationId", iterationId || "");
    activeRouteHash = (iterationPage ? "#/iterations?" : "#/requirements?") + query;
    history.replaceState(null, "", activeRouteHash);
  }, createTask: openCreateTask, positionLiquidSelection, renderNumberedPages, timeAgo, renderMarkdown, readAttachments,
  describeTask(item) {
    const phase = phaseLabels[displayPhase(item.taskPhase)] || item.taskPhase;
    const status = item.taskStatus || item.taskArchived
      ? taskState({ phase: item.taskPhase, status: item.taskStatus, archivedAt: item.taskArchived, archiveGroupId: item.taskArchiveGroupId })
      : [];
    return { phase, status };
  },
});

let completionAudio;
let knownCompletedTasks;
let completionPollPending = false;
let completionAudioUnlocked = false;

function playTaskCompletionSound() {
  if (completionAudio?.state !== "running") return;
  const start = completionAudio.currentTime;
  [523.25, 659.25, 783.99].forEach((frequency, index) => {
    const time = start + index * 0.12;
    const tone = completionAudio.createOscillator();
    const volume = completionAudio.createGain();
    tone.type = "sine";
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0, time);
    volume.gain.linearRampToValueAtTime(0.12, time + 0.025);
    volume.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
    tone.connect(volume).connect(completionAudio.destination);
    tone.start(time);
    tone.stop(time + 0.19);
  });
}

async function pollTaskCompletion() {
  if (completionPollPending || completionAudio?.state !== "running") return;
  completionPollPending = true;
  try {
    const { list } = await api("/api/tasks");
    const completed = new Set(list.filter(isCompleted).map((task) => task.id));
    if (knownCompletedTasks && [...completed].some((id) => !knownCompletedTasks.has(id))) playTaskCompletionSound();
    knownCompletedTasks = completed;
  } catch {
    // Keep the last successful snapshot across temporary API failures.
  } finally {
    completionPollPending = false;
  }
}

function unlockCompletionAudio() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  completionAudio ||= new Audio();
  void completionAudio.resume().then(() => {
    if (completionAudioUnlocked) return;
    completionAudioUnlocked = true;
    document.removeEventListener("pointerdown", unlockCompletionAudio);
    document.removeEventListener("keydown", unlockCompletionAudio);
    void pollTaskCompletion();
    window.setInterval(pollTaskCompletion, 3000);
  }).catch(() => {});
}
document.addEventListener("pointerdown", unlockCompletionAudio);
document.addEventListener("keydown", unlockCompletionAudio);

function celebrateTaskCompletion() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const firework = document.createElement("div");
  firework.className = "completion-firework";
  firework.setAttribute("aria-hidden", "true");
  const colors = ["#f9a7c5", "#ffd0b5", "#ffe6a1", "#b6e7a9", "#9ee9d8", "#a8ddfa", "#cbb8fa", "#f5b6eb"];
  const bursts = [
    { x: "50%", y: "36%", delay: 0, count: 52 },
    { x: "38%", y: "46%", delay: 180, count: 40 },
    { x: "62%", y: "42%", delay: 360, count: 44 },
  ];
  for (const [burstIndex, { x, y, delay, count }] of bursts.entries()) {
    const burst = document.createElement("div");
    burst.className = "completion-firework-burst";
    burst.style.setProperty("--burst-x", x);
    burst.style.setProperty("--burst-y", y);
    burst.style.setProperty("--burst-delay", `${delay}ms`);
    burst.innerHTML = '<span class="completion-firework-rocket"></span>';
    for (let index = 0; index < count; index++) {
      const spark = document.createElement("span");
      const angle = (index / count) * Math.PI * 2;
      const distance = 40 + Math.random() * 105;
      spark.className = "completion-firework-spark";
      spark.style.setProperty("--spark-x", `${Math.cos(angle) * distance}px`);
      spark.style.setProperty("--spark-y", `${Math.sin(angle) * distance}px`);
      spark.style.setProperty("--spark-color", colors[(index + burstIndex * 3) % colors.length]);
      spark.style.setProperty("--spark-size", `${4 + Math.random() * 4}px`);
      spark.style.setProperty("--spark-duration", `${1250 + Math.random() * 520}ms`);
      burst.append(spark);
    }
    firework.append(burst);
  }
  document.body.append(firework);
  window.setTimeout(() => firework.remove(), 2800);
}

async function refreshSelectedTask(taskID, { manual = false, background = false } = {}) {
  const previousTask = state.selected;
  if (previousTask?.id !== taskID) return;
  try {
    const task = await api(taskURL("detail", taskID));
    if (state.selected?.id !== taskID) return;
    if (background && (state.selected !== previousTask || JSON.stringify(task) === JSON.stringify(previousTask))) return;
    const justCompleted = state.selected.phase !== "done" && task.phase === "done";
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
    if (!previousTask.codexThreadId && task.codexThreadId) void loadTaskConversation(taskID);
    if (justCompleted) celebrateTaskCompletion();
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

function accountQuotaStatus(limits) {
  const snapshot = limits?.rateLimits;
  if (!snapshot) return "unknown";
  if (limits.ordinaryUsageAllowed === false || snapshot.rateLimitReachedType === "rate_limit_reached") return "blocked";
  if (limits.ordinaryUsageAllowed === true) return "available";

  const usage = [snapshot.primary?.usedPercent, snapshot.secondary?.usedPercent].filter(Number.isFinite);
  if (usage.some((percent) => percent >= 100)) return "blocked";
  return usage.length ? "available" : "unknown";
}

function rateLimitsHTML(limits) {
  const snapshot = limits?.rateLimits;
  if (!snapshot) return '<div class="usage-empty">暂无配额数据</div>';
  const quota = accountQuotaStatus(limits);
  const status = quota === "unknown"
    ? '<span class="quota-status unknown">额度状态未知</span>'
    : quota === "blocked"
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

function quotaResetCountdown(resetsAt, label = "重置时间") {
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
  return `<time class="sidebar-usage-reset" datetime="${reset.toISOString()}" title="${escapeHTML(label)} ${escapeHTML(resetTime)}"><span aria-hidden="true">◷</span> ${countdown}</time>`;
}

function quotaHighlight(window, exhaustedLabel = "0%") {
  const remaining = Math.max(0, Math.min(100, 100 - window.usedPercent));
  const level = remaining <= 10 ? "low" : remaining <= 30 ? "warning" : "healthy";
  return `<b class="quota-highlight ${level}">${remaining === 0 ? exhaustedLabel : `${remaining}%`}</b>`;
}

function resetCreditsDetailsHTML(summary, secondary) {
  if (!summary) return "";
  const existing = $("#sidebarResetCredits")?.open;
  const expiries = new Map();
  for (const credit of summary.credits || []) {
    if (credit.status && credit.status !== "available") continue;
    const at = Number.isFinite(credit.expiresAt) ? credit.expiresAt : null;
    expiries.set(at, (expiries.get(at) || 0) + 1);
  }
  const rows = [...expiries].sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity))
    .map(([at, count]) => {
      const date = at == null ? "无到期时间" : new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" }).format(at * 1000);
      return `<li><span>${escapeHTML(date)}${at == null ? "" : ` · <span class="reset-relative-time">${quotaResetCountdown(at, "到期时间")}<span>后</span></span>`}</span><span>${count} 次</span></li>`;
    }).join("");
  const resetTime = quotaResetCountdown(secondary?.resetsAt);
  return `<details class="sidebar-reset-credits" id="sidebarResetCredits"${existing ? " open" : ""}>
    <summary><span class="reset-label">重置 <span class="reset-disclosure" aria-hidden="true"></span></span> <span><b>${Number(summary.availableCount) || 0}</b> 次</span></summary>
    <div class="sidebar-reset-panel"><div class="sidebar-reset-heading"><strong>存下的限额重置</strong><span>剩余 ${Number(summary.availableCount) || 0} 次</span></div>
      ${rows ? `<ul aria-label="重置额度到期时间">${rows}</ul>` : `<p>${summary.availableCount ? "暂无逐笔到期时间。" : "暂无可用重置次数。"}</p>`}
      ${resetTime ? `<p class="sidebar-reset-next">周期额度重置 · <span class="reset-relative-time">${resetTime}<span>后</span></span></p>` : ""}
    </div></details>`;
}

function renderSidebarQuota() {
  const snapshot = accountLimits?.rateLimits;
  const primary = snapshot?.primary;
  const secondary = snapshot?.secondary;
  const shortLabel = windowDurationLabel(primary?.windowDurationMins) || "短周期";
  const resets = resetCreditsDetailsHTML(accountLimits?.rateLimitResetCredits, secondary);
  $("#sidebarUsageData").innerHTML = [
    primary ? `<div class="sidebar-usage-row"><span class="sidebar-usage-value">${escapeHTML(shortLabel)}${primary.usedPercent < 100 ? "剩 " : " "}${quotaHighlight(primary, "用完")}</span>${quotaResetCountdown(primary.resetsAt)}</div>` : "",
    secondary || resets ? `<div class="sidebar-usage-row"><div class="sidebar-usage-value sidebar-usage-secondary">${secondary ? `<span>额度 ${quotaHighlight(secondary)}</span>` : ""}${resets}</div>${quotaResetCountdown(secondary?.resetsAt)}</div>` : "",
  ].join("");
}

const usageLimitMessage = "已达到用量上限";
const sendUsageLimits = new Set();

function conversationUsageBlocked() {
  return accountQuotaStatus(accountLimits) === "blocked" || sendUsageLimits.has(state.selected?.id);
}

function renderConversationUsageNotice() {
  const notice = $("#conversationUsageNotice");
  if (!notice) return;
  const task = state.selected;
  const quota = accountQuotaStatus(accountLimits);
  const lastError = task?.events?.find((event) => event.kind === "error");
  const lastTurnHitLimit = task?.status === "codex_error" && lastError?.message === usageLimitMessage;
  const blocked = conversationUsageBlocked();
  notice.hidden = !(blocked || (quota === "unknown" && lastTurnHitLimit));
  notice.closest(".conversation-panel")?.toggleAttribute("data-usage-blocked", blocked);
  updateSendButton();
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

let usageRefreshTask;
function refreshAccountUsage() {
  usageRefreshTask ||= readAccountUsage().finally(() => { usageRefreshTask = null; });
  return usageRefreshTask;
}

async function readAccountUsage() {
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
      if (accountQuotaStatus(accountLimits) === "available") sendUsageLimits.clear();
    } else usageRequestFailures.push("配额");
    if (usage.status === "fulfilled") accountUsage = usage.value;
    else usageRequestFailures.push("用量");
  } finally {
    usageRefreshPending = false;
    $("#refreshUsage").disabled = false;
    renderAccountUsage();
  }
}

let codexReloadStatusTimer;
async function reloadCodex() {
  clearTimeout(codexReloadStatusTimer);
  const status = $("#codexReloadStatus");
  status.textContent = "正在重启 Codex 服务…";
  try {
    await api("/api/codex/reload", { method: "POST" });
  } catch (error) {
    status.textContent = /active turn/i.test(error.message)
      ? "Codex 有任务正在执行，请等本轮结束后重启。"
      : `重启失败：${error.message}`;
    return;
  }

  // A request started before the restart can still return the previous quota.
  await usageRefreshTask;
  await Promise.all([refreshStatus(), loadCodexModels(), refreshAccountUsage()]);
  if (usageRequestFailures.includes("配额")) {
    status.textContent = "Codex 已重启，配额刷新失败。";
    return;
  }
  status.textContent = "Codex 已重启，配额已刷新。";
  codexReloadStatusTimer = setTimeout(() => { status.textContent = ""; }, 2000);
}

function openUsageDialog() {
  $("#usageDialog").showModal();
  void refreshAccountUsage();
}

function runtimeEventIcon(event) {
  const message = event.message || "";
  if (event.kind === "error" || /失败|遇到阻塞|已暂停|已终止|进程已退出|已停止自动续跑|尚未输出/.test(message)) {
    return { style: "failed", symbol: "!", label: "失败或已停止" };
  }
  if (!/未完成|等待.*完成/.test(message) && /(?:完成|完毕|通过|成功|已就绪|已生成)(?:$|[，。；！、,.!;\s])/.test(message)) {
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
  const stored = task.result?.deploymentArgs;
  const value = state.deploymentDrafts.get(task.id) ??
    (stored?.length ? JSON.stringify(stored) : "");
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

function newDeploymentTerminal() {
  return { lines: [], positions: new Map(), partial: "", carriageReturn: false, decoder: new TextDecoder() };
}

function appendTerminalOutput(terminal, chunk) {
  if (terminal.carriageReturn && !terminal.partial && chunk.startsWith("\n")) {
    terminal.carriageReturn = false;
    chunk = chunk.slice(1);
  }
  const text = terminal.partial + chunk;
  const rows = text.split(/(\r\n|\r|\n)/);
  terminal.partial = rows.pop() || "";
  for (let i = 0; i < rows.length; i += 2) {
    const line = rows[i];
    const separator = rows[i + 1];
    if (/^(?:\$ |={5,})/.test(line)) terminal.positions.clear();
    const build = line.match(/^\s*(#\d+)\s+(?:\d+(?:\.\d+)?[sm]?\s+)?(.*)$/);
    const changingProgress = build?.[2].match(/^(.*?)(?:\s+\d+(?:\.\d+)?\s*(?:[kKmMgG]?[bB]\s*\/|%|s\s+done\b))/);
    const key = changingProgress ? `${build[1]}:${changingProgress[1]}` : "";
    const duplicate = build && terminal.positions.get(build[1] + ":last")?.text === build[2];
    if (!duplicate || terminal.carriageReturn) {
      const previous = key && terminal.positions.get(key);
      const target = terminal.carriageReturn ? terminal.lines.at(-1) : previous;
      if (target) target.text = line;
      else {
        const entry = { text: line };
        terminal.lines.push(entry);
        if (key) terminal.positions.set(key, entry);
      }
      if (build) terminal.positions.set(build[1] + ":last", { text: build[2] });
    }
    terminal.carriageReturn = separator === "\r";
  }
  if (terminal.lines.length > 4000) {
    const removed = new Set(terminal.lines.splice(0, terminal.lines.length - 4000));
    for (const [key, entry] of terminal.positions) {
      if (removed.has(entry)) terminal.positions.delete(key);
    }
  }
}

function deploymentTerminalText(terminal) {
  const lines = terminal.lines.map(({ text }) => text);
  if (terminal.partial && terminal.carriageReturn && lines.length) lines[lines.length - 1] = terminal.partial;
  else if (terminal.partial) lines.push(terminal.partial);
  return lines.join("\n");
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
  deploymentLogView = { taskId: task.id, stepId, roundIndex, attemptIndex, logId, offset: 0, loading: false, terminal: newDeploymentTerminal() };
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
  const currentLogID = view.attemptIndex === "" ? result?.deploymentLogID : step?.deploymentLogID;
  if (currentLogID && view.logId !== currentLogID) {
    view.logId = currentLogID;
    view.offset = 0;
    view.terminal = newDeploymentTerminal();
  }
  const running = !historical && (step?.status === "running" || task.status === "running");
  const status = $("#deploymentTerminalStatus");
  status.dataset.live = String(running);
  status.textContent = running ? "实时更新" : "历史记录";
  const body = $("#deploymentLogContent");
  const notice = $("#deploymentLogNotice");
  const atBottom = body.scrollHeight - body.clientHeight - body.scrollTop < 18;
  const showNotice = (message) => {
    notice.hidden = !message;
    notice.textContent = message;
  };
  const showSavedTail = () => {
    const terminal = newDeploymentTerminal();
    appendTerminalOutput(terminal, step?.output || "");
    const text = deploymentTerminalText(terminal);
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
    const response = await fetch(taskURL("deployment-logs", view.taskId, { log: view.logId }), {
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
      view.offset = 0;
      view.terminal = newDeploymentTerminal();
    }
    appendTerminalOutput(view.terminal, view.terminal.decoder.decode(chunk, { stream: running }));
    const text = deploymentTerminalText(view.terminal);
    if (body.textContent !== text) {
      const scrollTop = body.scrollTop;
      body.textContent = text;
      if (!atBottom) body.scrollTop = scrollTop;
    }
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
  }).join("")}</ol>` : `<p class="task-sub">${task.result?.releaseStatus === "skipped" ? "发布阶段已跳过。" : completed ? "没有留存的发布记录。" : "等待发布步骤初始化"}</p>`;
}

function renderReleasePanel(task, releaseDetailsOpen = new Set()) {
  const steps = savedReleaseSteps(task);
  const deployStep = releasePanelSteps(steps).find((step) => step.name === "构建与部署");
  const archived = isArchived(task);
  const completed = isCompleted(task);
  const canChooseDeployment = !completed && !archived && !task.sessionOccupied && ["waiting_input", "failed"].includes(deployStep?.status);
  const currentReleaseStep = steps.find((step) => !["success", "skipped"].includes(step.status));
  const canRetry = task.phase === "release" && task.status === "release_failed" && !archived && !task.sessionOccupied && currentReleaseStep?.status === "failed";
  const canStartReleaseStep = !completed && !task.sessionOccupied && canDiscussRelease(task) && !canChooseDeployment && currentReleaseStep?.status === "waiting_input";
  const canSkipReleaseStep = !completed && !task.sessionOccupied && canDiscussRelease(task) && ["waiting_input", "failed"].includes(currentReleaseStep?.status);
  const releaseControlsDisabled = task.sessionOccupied || task.codexActive || isCodexActive();
  const rounds = task.result?.releaseRounds || [];
  const latestKey = `round-${rounds.length}`;
  const latestOpen = !releaseDetailsOpen.has(`closed-${latestKey}`);
  return `<details class="workspace-panel release-panel" aria-labelledby="releasePanelTitle" data-workspace-card="release">
    <summary class="panel-title" id="releasePanelTitle">自动发布</summary>
    <div class="panel-body release-panel-body">
      <details class="release-round" data-latest-release-round="${latestKey}" ${latestOpen ? "open" : ""}>
        <summary>第 ${rounds.length + 1} 轮 · 最新</summary>
        ${renderReleaseCards(task, releaseDetailsOpen)}
      </details>
      ${completed ? "" : renderReleaseConflict(task)}
      ${completed ? "" : renderDeploymentRepair(task, releaseDetailsOpen)}
      ${canChooseDeployment ? renderDeploymentControls(task) : ""}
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
  const submission = state.approvalSubmission;
  if (submission && submission.taskID === state.selected?.id && !(events || []).some((event) =>
    event.message === submission.event.message && !submission.knownEvents.has(event.id || event.createdAt))) {
    events = [submission.event, ...events];
  }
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
      const result = await api(taskURL("sql-migration", task.id));
      if (request !== previewRequest || !popup.matches(":popover-open")) return;
      preview = result;
      files.innerHTML = preview.files.map(({ path, content }) => `<section><h3>${escapeHTML(path)}</h3>${codeBlock(`<pre><code>${escapeHTML(content)}</code></pre>`)}</section>`).join("");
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
    const conversationMessage = appendApprovalMessage(task, body.action ? visibleApprovalMessage(task, body.action) : body.message);
    try {
      await api(`/api/tasks/${path}`, { method: "POST", body: JSON.stringify({ ...body, taskId: task.id }) });
      state.sqlMigrationDrafts.delete(task.id);
      if (popup.isConnected && popup.matches(":popover-open")) close();
      await refreshSelectedTask(task.id);
    } catch (error) {
      removeApprovalMessage(task.id, conversationMessage);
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

function splitStageResultHTML(task, phase) {
  const split = task.result?.splitWorkflow;
  const items = split?.items || [];
  const count = items.length;
  const rows = items.map((item) => {
    const review = item.review || {};
    let body = "";
    if (phase === "plan") {
      body = review.approvedPlan || review.initialApprovedPlan || "";
    } else if (phase === "development" || phase === "dev_review") {
      const report = review.developmentReport || {};
      const changes = review.changes || report.changes || [];
      const checks = review.checks || report.checks || [];
      body = [
        review.developmentSummary && `开发总结：${review.developmentSummary}`,
        report.implementation && `实现说明：${report.implementation}`,
        changes.length && `改动：${changes.map(({ file, summary }) => `${file}${summary ? `：${summary}` : ""}`).join("；")}`,
        checks.length && `验证：${checks.join("；")}`,
      ].filter(Boolean).join("\n\n");
    } else if (phase === "code_review") {
      body = [review.reviewSummary, review.checks?.length && `检查结果：${review.checks.join("；")}`].filter(Boolean).join("\n\n");
    } else if (phase === "risk_review") {
      const risks = review.risks || [];
      body = [review.reviewSummary, risks.length && `风险处置：${risks.map((risk) => `${risk.title}（${risk.status === "fixed" ? "已整改" : risk.status === "accepted" ? "已接受" : "待处理"}）`).join("；")}`].filter(Boolean).join("\n\n");
    } else if (phase === "release" || phase === "done") {
      body = review.releaseSteps?.length
        ? review.releaseSteps.map((step) => `${step.name || step.id}（${step.status || "无记录"}）`).join("；")
        : "统一发布流程在所有子需求审核完成后执行。";
    }
    return `<section class="split-stage-summary"><h3>${escapeHTML(item.title)}</h3>${body
      ? `<div class="conversation-text">${renderMarkdown(body)}</div>`
      : '<p class="task-sub">此需求没有留存该阶段总结。</p>'}</section>`;
  }).join("");
  const overallSummary = phase === "code_review"
    ? task.result?.codeReviewResult?.summary || task.result?.reviewSummary
    : phase === "risk_review" ? task.result?.reviewSummary : "";
  const overall = overallSummary
    ? `<section class="split-stage-summary split-overall-summary"><h3>全部 ${count} 个需求 · 总审查</h3><div class="conversation-text">${renderMarkdown(overallSummary)}</div></section>`
    : "";
  return `<div class="split-stage-summaries"><p class="task-sub">共 ${count} 个需求 · ${phaseLabels[phase]}操作总结</p>${rows}${overall}</div>`;
}

function stageResultHTML(task, phase) {
  if (task.result?.splitWorkflow?.items?.length) return splitStageResultHTML(task, phase);
  const result = task.result || {};
  const markdown = (value, options) => value ? `<div class="conversation-text">${renderMarkdown(value, options)}</div>` : "";
  const list = (title, items) => items?.length ? `<div><strong>${title}</strong><ul>${items.map((item) => `<li>${escapeHTML(item)}</li>`).join("")}</ul></div>` : "";
  let content = "";
  if (phase === "plan") {
    content = markdown(result.initialApprovedPlan || result.summary || result.approvedPlan || result.report?.approvedPlan);
  } else if (phase === "development" || phase === "dev_review") {
    const snapshot = result.developmentReviewResult || result.report || result;
    const report = snapshot.developmentReport;
    content = markdown(snapshot.developmentSummary) + markdown(report?.implementation, { hideResultHeadings: true }) +
      renderDevelopmentSummary(report) + list("验证", report?.checks) + list("已知限制", report?.limitations) +
      list("改动", snapshot.changes?.map(({ file, summary }) => `${file}：${summary}`));
  } else if (phase === "code_review" || phase === "risk_review") {
    const codeReview = result.codeReviewResult;
    const review = phase === "code_review" ? codeReview : result;
    const summary = (phase === "code_review" ? codeReview?.summary : result.reviewSummary) ||
      result.report?.reviewSummary || result.reviewSummary || codeReview?.summary;
    const risks = review?.risks ?? result.risks ?? result.report?.risks ?? codeReview?.risks ?? [];
    content = markdown(summary) + list("检查结果", review?.checks ?? result.checks ?? result.report?.checks ?? codeReview?.checks) +
      risks.map((risk) => renderRiskCard(risk, false, null, true)).join("");
  } else if (phase === "release" || phase === "done") {
    const statuses = { success: "已完成", failed: "失败", skipped: "已跳过", pending: "待执行", running: "执行中" };
    content = list("发布步骤", (result.releaseSteps || []).map((step) => `${step.name || step.id} · ${statuses[step.status] || "无记录"}${step.error ? ` · ${step.error}` : ""}`));
  }
  return content || '<p>此阶段没有留存结果。</p>';
}

function completedTaskSummaryHTML(task) {
  const result = task.result || {};
  const report = result.report || {};
  const development = result.developmentReviewResult || report;
  const review = result.codeReviewResult || {};
  const risks = result.risks ?? report.risks ?? review.risks;
  const skipped = new Set(result.skippedPhases || report.skippedPhases || []);
  if (result.deploymentRepairReviewSkipped) {
    skipped.add("code_review");
    skipped.add("risk_review");
  }
  if (result.releaseStatus === "skipped") skipped.add("release");
  const brief = (value) => {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    return text.length > 110 ? `${text.slice(0, 110)}…` : text;
  };
  const releaseStatuses = { success: "完成", skipped: "跳过", failed: "失败" };
  const release = savedReleaseSteps(task)
    .filter((step) => releaseStatuses[step.status] && (step.name || step.id))
    .map((step) => `${step.name || step.id}（${releaseStatuses[step.status]}）`).join("、");
  const riskSummary = risks?.length ? [
    [risks.filter((risk) => risk.status === "fixed").length, "已整改"],
    [risks.filter((risk) => risk.status === "accepted").length, "已接受"],
    [risks.filter(isPendingRisk).length, "未记录最终处置"],
  ].filter(([count]) => count).map(([count, label]) => `${count} 项${label}`).join("，")
    : Array.isArray(risks) ? "未记录需处置的风险。" : "";
  const finalRiskReview = result.reviewSummary || report.reviewSummary;
  const summaries = [
    ["plan", brief(result.approvedPlanSummary) || ((result.initialApprovedPlan || result.approvedPlan || report.approvedPlan) ? "已确定开发方案。" : "")],
    ["development", brief(development.developmentSummary || result.developmentSummary) ||
      (development.changes?.length ? `记录了 ${development.changes.length} 项改动。` : "")],
    ["dev_review", result.developmentReviewResult ? "开发结果已验收。" : ""],
    ["code_review", brief(review.summary || result.reviewSummary || report.reviewSummary)],
    ["risk_review", [finalRiskReview !== review.summary && brief(finalRiskReview), riskSummary].filter(Boolean).join(" ")],
    ["release", release || (result.releaseStatus === "success" ? "发布流程已完成。" : "")],
  ];
  return `<dl class="completed-task-summary">${summaries.map(([phase, text]) => `<div>
    <dt>${phaseLabels[phase]}</dt><dd>${escapeHTML(skipped.has(phase) ? "已跳过。" : text || "没有留存结果。")}</dd>
  </div>`).join("")}</dl>`;
}

function completedResultCardsHTML(task, releaseDetailsOpen) {
  const splitMode = Boolean(task.result?.splitWorkflow?.items?.length);
  const results = [
    ["risk_review", "CR 风险审核结果"],
    ["development", "开发结果"],
    ["plan", "Plan 最终方案"],
  ];
  return `${splitMode ? "" : `<details class="workspace-panel completed-result-card" data-workspace-card="summary">
    <summary class="panel-title">任务总结</summary>
      <div class="panel-body">${completedTaskSummaryHTML(task)}</div>
  </details>`}` + results.map(([phase, title]) => `<details class="workspace-panel completed-result-card" data-workspace-card="${phase}">
    <summary class="panel-title">${title}</summary>
    <div class="panel-body result-summary">${stageResultHTML(task, phase)}</div>
  </details>`).join("") + renderReleasePanel(task, releaseDetailsOpen);
}

function animateExpansion(element) {
  if (!element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  element.animate([{ opacity: 0, transform: "translateY(-5px)" }, { opacity: 1, transform: "translateY(0)" }], {
    duration: 180,
    easing: "ease-out",
  });
}

function selectWorkspaceCard(center, key = "") {
  if (center.dataset.activeCard === key) return;
  center.dataset.activeCard = key;
  for (const card of center.querySelectorAll(":scope > [data-workspace-card]")) {
    const open = card.dataset.workspaceCard === key;
    const completed = card.matches(".completed-result-card");
    card.hidden = Boolean(key) && !open;
    if (completed) card.classList.toggle("is-focused", open);
    if (card.dataset.workspaceCard === "conversation") {
      card.classList.toggle("is-collapsed", !open);
      card.querySelector(".conversation-toggle").setAttribute("aria-expanded", String(open));
    } else {
      card.open = open;
    }
  }
  center.scrollTop = 0;
}

function phaseBarHTML(task, viewing = null) {
  const current = displayPhase(task.phase);
  const currentIndex = phases.indexOf(current);
  const completed = isCompleted(task);
  const repairFlow = task.result?.deploymentRepairPendingReview || task.result?.deploymentRepairReviewSkipped;
  const visiblePhases = repairFlow && !completed ? phases.filter((phase) => !["code_review", "risk_review"].includes(phase)) : phases;
  const skippedPhases = new Set(task.result?.skippedPhases || []);
  return visiblePhases.map((phase, index) => {
    const skipped = skippedPhases.has(phase) && phase !== current;
    const done = completed || phases.indexOf(phase) < currentIndex;
    const active = phase === (viewing || current);
    const cls = `phase-step ${skipped ? "skipped" : done ? "done" : phase === current ? "active" : ""}${viewing && active ? " viewing" : ""}`;
    const label = `<span class="num">${skipped ? "–" : done ? "✓" : index + 1}</span><span class="phase-label">${phaseLabels[phase]}${skipped ? " · 已跳过" : ""}</span>`;
    const linked = !completed && (viewing ? !active && (done || skipped || phase === current) : phase !== current && (done || skipped));
    const item = linked
      ? `<a href="#stage-${phase}" class="${cls}" data-stage-result="${phase}" title="查看阶段：${phaseLabels[phase]}">${label}</a>`
      : `<span class="${cls}"${active ? ' aria-current="step"' : ""}>${label}</span>`;
    return item + (index < visiblePhases.length - 1 ? '<div class="phase-line"></div>' : "");
  }).join("");
}

function historicalConversation(phase) {
  let turnPhase = "";
  return state.conversation.filter((message) => {
    if (message.role === "user") {
      const header = String(message.rawText || message.text || "").split("\nUser request or context:\n", 1)[0];
      const explicitPhase = header.startsWith("You are working inside Codex Workflow Workbench.")
        ? header.match(/^Phase: ([a-z_]+)/m)?.[1]
        : "";
      if (explicitPhase) turnPhase = ({ plan_qa: "plan", plan_review: "plan", fix: "development",
        development_plan: "development", sql_migration: "dev_review", release_apifox: "release",
        release_qa: "release", release_conflict: "release", completed_qa: "done" })[explicitPhase] || explicitPhase;
      else if (!turnPhase && String(message.text).startsWith("需求：")) turnPhase = "plan";
    }
    return turnPhase === phase && !message.streaming;
  });
}

function renderHistoricalConversation() {
  const list = $("#historicalConversation");
  if (!list) return;
  const top = list.scrollTop;
  list.innerHTML = conversationHTML(historicalConversation(state.historyPhase), true) ||
    `<p class="task-sub">${state.conversationLoading ? "正在读取会话…" : "此阶段没有留存会话。"}</p>`;
  list.scrollTop = top;
}

function renderHistoricalWorkspace(task, phase) {
  const workspace = $("#workspace");
  const viewing = workspace.dataset.historyPhase === phase;
  const previousScroll = viewing ? workspace.querySelector(".historical-stage")?.scrollTop || 0 : 0;
  workspace.dataset.phase = phase;
  workspace.dataset.historyPhase = phase;
  workspace.innerHTML = `<div class="workspace-header">
    <div class="workspace-head"><div class="workspace-heading"><h2>${escapeHTML(task.title)}</h2><p>${escapeHTML(task.repositoryPath)}</p></div>
      <a class="stage-return" href="#current-stage" data-current-stage>返回当前阶段</a></div>
    <nav class="phasebar" aria-label="任务阶段">${phaseBarHTML(task, phase)}</nav>
    </div><div class="workspace-center historical-stage">
      <section class="workspace-panel"><h3 class="panel-title">${phaseLabels[phase]} · 执行结果</h3>
        <div class="panel-body result-summary">${stageResultHTML(task, phase)}</div>
      </section>
      <section class="workspace-panel"><h3 class="panel-title">Codex 会话</h3>
        <div class="panel-body conversation-list" id="historicalConversation"></div>
      </section>
    </div>`;
  workspace.querySelector(".historical-stage").scrollTop = previousScroll;
  renderHistoricalConversation();
}

$("#workspace").addEventListener("click", (event) => {
  const link = event.target.closest("[data-stage-result], [data-current-stage]");
  if (!link || !state.selected || isCompleted(state.selected)) return;
  event.preventDefault();
  const phase = link.dataset.stageResult;
  state.historyPhase = !phase || phase === displayPhase(state.selected.phase) ? null : phase;
  renderWorkspace({ entering: true });
  if (state.historyPhase) {
    const heading = $(".historical-stage h3");
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
});

function renderWorkspace({ entering = false } = {}) {
  const selected = state.selected;
  setAssistantTask(document.body.classList.contains("workspace-active") ? selected : null);
  if (!selected) return;
  const submission = state.approvalSubmission;
  const pendingApproval = submission?.taskID === selected.id && selected.phase === submission.phase &&
    (selected.status === "waiting_user" || selected.approval);
  const task = pendingApproval && submission.action === "approve" && !reviewingSplitPlan(selected)
    ? { ...selected, phase: "development", status: "running", approval: null }
    : selected;
  const completed = isCompleted(task);
  if (completed) state.historyPhase = null;
  if (state.historyPhase) return renderHistoricalWorkspace(task, state.historyPhase);
  delete $("#workspace").dataset.historyPhase;
  const inRelease = !completed && task.phase === "release";
  const split = task.result?.splitWorkflow;
  const waitingForSplitRelease = split?.state === "ready_to_release";
  const needsOverallReview = waitingForSplitRelease && !split.overallApproved;
  const splitRiskLabel = split?.state === "executing"
    ? (split.current + 1 < split.items.length ? "确认当前项并分析下一项" : "确认当前项并开始总审查")
    : split?.state === "overall_review" ? "确认总审查并进入待发布" : "";
  const workspacePhase = completed ? "done" : task.phase;
  const selectedCodexMode = selectedWorkMode(task);
  const inPlan = displayPhase(task.phase) === "plan";
  const canChooseMode = (inPlan || task.phase === "development" || task.phase === "dev_review") && !isArchived(task);
  const defaultModeLabel = inPlan ? "默认问答" : "默认";
  const modeControl = canChooseMode
    ? `<button type="button" id="codexWorkMode" class="codex-mode-badge ${selectedCodexMode}" title="切换至${selectedCodexMode === "plan" ? defaultModeLabel : " Plan"}"><span class="mode-indicator" aria-hidden="true"></span>Codex · ${selectedCodexMode === "plan" ? "Plan" : defaultModeLabel}</button>`
    : '<span class="codex-mode-badge default"><span class="mode-indicator"></span>Codex · 默认</span>';
  const previousCenter = $(".workspace-center");
  const migrationDialogWasOpen = !entering && previousCenter?.dataset.taskId === task.id && $("#sqlMigrationDialog")?.matches(":popover-open");
  const sameWorkspace = !entering && previousCenter?.dataset.taskId === task.id;
  const restoredRequirements = sameWorkspace
    ? new Set([...previousCenter.querySelectorAll(".conversation-long-requirement.is-expanded")].map((entry) => entry.dataset.requirementMessage))
    : null;
  const openSplitItems = sameWorkspace
    ? [...previousCenter.querySelectorAll(".split-item")].map((item) => item.open)
    : [];
  const previousReleasePanel = sameWorkspace ? previousCenter.querySelector(".release-panel") : null;
  const releaseDetailsOpen = new Set(Array.from(previousReleasePanel?.querySelectorAll("[data-release-details][open]:not([data-release-auto-open])") || [],
    (details) => details.dataset.releaseDetails));
  const previousLatestRound = previousReleasePanel?.querySelector("[data-latest-release-round]");
  if (previousLatestRound && !previousLatestRound.open) {
    releaseDetailsOpen.add(`closed-${previousLatestRound.dataset.latestReleaseRound}`);
  }
  const currentPlanOpen = sameWorkspace && previousCenter.dataset.phase === workspacePhase &&
    Boolean(previousCenter.querySelector(".result-original-plan")?.open);
  const detailsOpen = $(".workspace-details")?.classList.contains("is-open");
  const sidebarScrollTop = $(".workspace-details")?.scrollTop || 0;
  const eventScrollTop = sameWorkspace ? $(".event-scrollbox")?.scrollTop || 0 : 0;
  const previousList = $(".conversation-list");
  const conversationTop = previousList && previousList.scrollHeight - previousList.clientHeight - previousList.scrollTop >= 16
    ? previousList.scrollTop : null;
  const phaseName = phaseLabels[displayPhase(task.phase)];
  const phaseBusy = task.sessionOccupied || task.status === "running" || task.codexActive || isCodexActive();
  const canControlPhase = !task.sessionOccupied && !isArchived(task) && !completed && Boolean(phaseName) && task.status !== "persistence_error";
  const phaseRetry = ["ready", "stage_failed", "codex_error", "needs_review", "paused"].includes(task.status);
  const phaseSteps = phaseBarHTML(task);

  const blocker = task.status === "persistence_error"
      ? '<div class="error-banner">任务状态未能可靠保存。请检查 MySQL 后重新加载任务。</div>' : "";
  const inArchiveTrash = task.archiveGroupId === trashArchiveGroupID;
  const archivedNotice = inArchiveTrash
    ? '<div class="archive-notice">任务已移入垃圾箱，移入 7 天后自动删除。到期前可恢复。</div>' : isArchived(task)
    ? '<div class="archive-notice">任务已归档。Codex 会话没有停止；恢复任务后可以继续操作。</div>' : "";
  const releaseChatAvailable = canDiscussRelease(task);
  const completedChat = releaseChatAvailable && task.phase === "done";
  const messagePlaceholder = task.sessionOccupied ? "已有会话占用，请退出其他会话后继续" : task.result?.sqlMigrationInProgress ? "Codex 正在执行测试库 SQL 迁移…" : isArchived(task) ? "请先恢复任务再继续会话"
    : completedChat ? "向 Codex 提问，或说明需要修复的问题…"
    : releaseChatAvailable ? "向 Codex 询问当前发布情况…"
    : task.phase === "release" ? "当前发布步骤正在处理，暂停或完成后可以发送消息"
    : task.phase === "development" ? "Codex 执行中，可发送补充要求或引导…"
    : "继续向 Codex 提交任务指令…";
  const accessControl = '<span class="composer-option" title="仅在收到明确写入指令或接口验收要求时执行写操作">完全访问</span>';
  const canConfigureCodex = !task.sessionOccupied && (((!isArchived(task) && isCodexActive()) || releaseChatAvailable ||
    (!isArchived(task) && inPlan && Boolean(task.approval) && selectedCodexMode === "plan") || (!isArchived(task) && !task.result?.sqlMigrationInProgress &&
    task.status !== "ready" && ["plan", "development", "dev_review", "risk_review"].includes(displayPhase(task.phase)) &&
    !["persistence_error", "release_failed"].includes(task.status) &&
    (task.status !== "needs_review" || task.phase === "development"))));
  const gated = !canConfigureCodex;
  const model = selectedCodexModel();
  const fastTier = fastServiceTier(model);
  const fastActive = Boolean(fastTier) && state.speedMode === "priority";
  const modelPicker = modelPickerHTML(model, !canConfigureCodex || state.codexModelsLoading || !state.codexModels.length);
  const inRiskReview = task.phase === "risk_review";
  const canRequestRevision = !task.sessionOccupied && task.phase === "dev_review" && !isArchived(task);
  const canReviewRisks = !task.sessionOccupied && inRiskReview && !isArchived(task);
  const risks = task.result?.risks || [];
  const pendingRisks = risks.filter(isPendingRisk);
  const riskDrafts = state.riskDrafts.get(task.id);
  const riskSubmit = riskSubmitState(pendingRisks, riskDrafts);
  const riskControlsDisabled = task.sessionOccupied || task.status === "running" || task.codexActive || isCodexActive() || state.submittingApproval === task.id;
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
  const result = waitingForSplitRelease
    ? `<details open class="workspace-panel" data-workspace-card="release"><summary class="panel-title">${needsOverallReview ? "待总审查" : "待统一发布"}</summary>
      <div class="panel-body result-summary"><p>全部 ${split.items.length} 项已审核。${needsOverallReview ? "请先审查本次任务的全部改动。" : "总审查已确认，可以统一发布。"}</p>
      ${!isArchived(task) ? `<button type="button" class="button primary" data-approval="start_split_release">${needsOverallReview ? "开始总审查" : "开始统一发布"}</button>` : ""}</div></details>`
    : inRelease ? renderReleasePanel(task, releaseDetailsOpen) : `<details class="workspace-panel task-results" data-workspace-card="result"><summary class="panel-title">${inRiskReview ? "CR结果与审核" : "任务结果与审核"}</summary><div class="panel-body result-summary">
    ${!inRiskReview && task.result?.developmentSummary ? `<p><strong>开发总结：</strong>${escapeHTML(task.result.developmentSummary)}</p>` : ""}
    ${!inRiskReview && developmentReport?.implementation ? `<div class="result-plan result-implementation"><strong>当前实现</strong><div class="conversation-text">${renderMarkdown(developmentReport.implementation, { hideResultHeadings: true })}</div></div>` : ""}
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
        ? `<button type="button" class="button primary result-accept ${riskSubmit.alignLeft ? "risk-fix-button" : ""}" id="submitRiskDecisions" ${riskControlsDisabled || !riskSubmit.enabled ? "disabled" : ""}>${splitRiskLabel && !riskSubmit.alignLeft ? splitRiskLabel : riskSubmit.label}</button>`
        : `<button type="button" class="button primary result-accept" data-approval="confirm" ${riskControlsDisabled ? "disabled" : ""}>${splitRiskLabel || "确认风险并开始发布"}</button>`}
    </div>` : ""}
    ${task.result?.report ? `<details><summary>完整执行报告</summary>${codeBlock(`<pre><code>${escapeHTML(JSON.stringify(task.result.report, null, 2))}</code></pre>`)}</details>` : ""}
    ${!inRiskReview && currentPlan ? (task.result?.deploymentRepairPendingReview
      ? `<div class="conversation-text">${renderMarkdown(currentPlan, { hideResultHeadings: true, hidePlanTitle: true })}</div>`
      : `<details class="result-original-plan" ${currentPlanOpen ? "open" : ""}><summary>当前方案</summary><div class="conversation-text">${renderMarkdown(currentPlan, { hideResultHeadings: true, hidePlanTitle: true })}</div></details>`) : ""}
    ${canRequestRevision ? `<div class="result-actions">
      <form id="developmentRevisionForm" class="result-revision-form">
        <label for="developmentRevisionInput">修改意见</label>
        <textarea id="developmentRevisionInput" rows="3" required placeholder="填写本轮需要修改的内容">${escapeHTML(state.revisionDrafts.get(task.id) || "")}</textarea>
      </form>
      <div class="result-action-buttons">
        <button type="button" class="button primary result-accept" data-approval="accept" ${canReviewSQL ? "disabled" : ""}>${canReviewSQL ? "已验收" : task.result?.deploymentRepairPendingReview && !(sqlMigration?.required && !task.result?.sqlMigrationApplied) ? "验收并开始自动发布" : "验收并启动 Code Review"}</button>
        <button type="submit" id="submitDevelopmentRevision" form="developmentRevisionForm" class="button result-accept">确认修改意见</button>
      </div>
    </div>` : ""}
  </div></details>`;
  const resultVisible = inRelease
    ? !["ready", "stage_failed"].includes(task.status)
    : inRiskReview || (!phaseBusy && task.phase === "dev_review" &&
      (task.status === "waiting_user" || isArchived(task)));
  const cardGroup = completed ? "completed" : resultVisible ? (inRelease ? "release" : "result") : "conversation";
  const sameCardGroup = sameWorkspace && previousCenter.dataset.phase === workspacePhase && previousCenter.dataset.cardGroup === cardGroup;
  const resultReady = resultVisible && !phaseBusy;
  const resultJustReady = resultReady && sameCardGroup && previousCenter.dataset.resultReady === "false";
  const splitCard = splitProgressHTML(task);
  const globalAnalysis = splitCard && split?.globalAnalysis ? `<details class="workspace-panel global-requirement-analysis" data-workspace-card="global-analysis">
    <summary class="panel-title">全局需求分析</summary>
    <div class="panel-body conversation-text">${renderMarkdown(split.globalAnalysis)}</div>
  </details>` : "";
  const defaultCard = completed ? (split?.items?.length ? "risk_review" : "summary")
    : cardGroup === "conversation" && split?.state === "review" && globalAnalysis ? "global-analysis" : cardGroup;
  const previousCard = previousCenter?.dataset.activeCard;
  const previousCardAvailable = previousCard !== "split" && previousCard !== "global-analysis" ||
    (previousCard === "split" ? splitCard : globalAnalysis);
  const analysisJustReady = globalAnalysis && split?.state === "review" &&
    !previousCenter?.querySelector('[data-workspace-card="global-analysis"]');
  const activeCardKey = sameCardGroup && !resultJustReady && !analysisJustReady && previousCardAvailable ? previousCard : defaultCard;
  const activeCardScroll = sameCardGroup && activeCardKey && activeCardKey === previousCenter.dataset.activeCard
    ? previousCenter.querySelector(`[data-workspace-card="${activeCardKey}"]`)?.scrollTop || 0 : 0;
  const phaseActions = canControlPhase ? `
    ${phaseRetry ? `<button type="button" class="button primary" id="retryPhase" ${phaseBusy ? "disabled" : ""}>重试当前阶段</button>` : ""}
    ${!split || split.state === "releasing" ? `<button type="button" class="button" id="skipPhase" ${phaseBusy ? 'disabled title="请先结束当前执行"' : ""}>跳过当前阶段</button>` : ""}` : "";

  $("#workspace").innerHTML = `<div class="workspace-head"><div class="workspace-heading"><h2>${escapeHTML(task.title)}</h2><p>${escapeHTML(task.repositoryPath)}</p></div><div class="workspace-actions">${phaseActions}<button type="button" class="button" id="releaseSessionLock" title="关闭当前任务的 Codex 会话并释放写入锁" ${task.sessionOccupied || !task.codexThreadId || task.codexActive || isCodexActive() || isStartingDevelopment() ? "disabled" : ""}>释放会话写入锁</button><button type="button" class="button refresh-workspace-button" id="refreshWorkspace" aria-label="刷新" title="刷新"><span class="refresh-icon" aria-hidden="true">↻</span></button><button type="button" class="button" data-usage-turn="">用量诊断</button><button type="button" class="button" id="toggleWorkspaceDetails" aria-expanded="false" aria-controls="workspaceDetails">运行事件</button>${isArchived(task) ? `<button type="button" class="button" id="moveArchivedTask">${inArchiveTrash ? "移出垃圾箱" : "移动分组"}</button>` : ""}<button class="button ${isArchived(task) ? "" : "archive-button"}" id="toggleArchive">${isArchived(task) ? "恢复任务" : "归档任务"}</button></div></div><div class="phasebar">${phaseSteps}</div>${archivedNotice}
    <div class="workspace-grid"><div><div id="approvalSlot">${blocker}</div>${completed ? completedResultCardsHTML(task, releaseDetailsOpen) : resultVisible ? result : ""}
      ${globalAnalysis}
      ${splitCard}
      <section class="workspace-panel conversation-panel is-collapsed" data-workspace-card="conversation"><button type="button" class="panel-title conversation-toggle" aria-controls="conversationBody" aria-expanded="false">Codex 会话</button><div id="conversationUsageNotice" class="conversation-usage-notice" role="status" hidden>${usageLimitMessage}</div><div class="panel-body conversation-list" id="conversationBody">
        ${state.conversationError ? `<div class="form-error">无法从 Codex 读取会话：${escapeHTML(state.conversationError)}</div>` : '<div class="task-sub">会话中暂无消息</div>'}
      </div>${sqlDialog}</section>
      <div class="composer"><div class="attachment-list">${state.attachments.map(attachmentChip).join("")}</div><textarea id="messageInput" required placeholder="${messagePlaceholder}" ${gated ? "disabled" : ""}>${escapeHTML(state.draft)}</textarea>
      <div class="composer-settings"><button type="button" class="composer-plus" id="chooseAttachments" aria-label="上传文件" title="添加图片或文档" ${gated ? "disabled" : ""}>＋</button><input id="fileInput" type="file" accept="${[...messageImageTypes, ...messageDocumentExtensions].join(",")}" multiple hidden>${accessControl}${modeControl}<span class="composer-separator"></span>${modelPicker}<button type="button" id="toggleSpeed" class="speed-button ${fastActive ? "active" : ""}" aria-pressed="${fastActive}" title="${fastTier ? `${fastModeDescription(fastTier)}下一轮生效。` : "当前模型不支持快速模式"}" ${!canConfigureCodex || state.codexModelsLoading || !fastTier ? "disabled" : ""}><span aria-hidden="true">${fastActive ? "⚡" : "◷"}</span><span>${fastActive ? "快速" : "普通"}</span></button><button class="button primary" id="sendMessage" aria-label="发送消息" ${gated ? "disabled" : ""}>↑</button></div></div>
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
  center.className = "workspace-center card-workspace";
  center.dataset.cardGroup = cardGroup;
  center.dataset.resultReady = String(resultReady);
  center.dataset.taskId = task.id;
  center.dataset.phase = workspacePhase;
  const grid = workspace.querySelector(".workspace-grid");
  const details = grid.querySelector(".workspace-details");
  const header = document.createElement("div");
  header.className = "workspace-header";
  composer.remove();
  center.append(...grid.firstElementChild.childNodes);
  grid.remove();
  header.append(...workspace.childNodes);
  workspace.append(header, center, composer, details);
  selectWorkspaceCard(center, activeCardKey);
  const activeCard = center.querySelector(`[data-workspace-card="${activeCardKey}"]`);
  if (activeCard) activeCard.scrollTop = activeCardScroll;
  center.addEventListener("click", (event) => {
    const header = event.target.closest("[data-workspace-card] > .panel-title");
    if (!header || header.parentElement.parentElement !== center) return;
    event.preventDefault();
    const key = header.parentElement.dataset.workspaceCard;
    const next = center.dataset.activeCard === key ? "" : key;
    selectWorkspaceCard(center, next);
    if (next === "conversation") renderConversation(true);
    if (next) {
      const card = header.parentElement;
      for (const content of card.children) {
        if (content !== header && content.getClientRects().length) animateExpansion(content);
      }
    }
  });
  // Live release updates rebuild the cards. Keep their spinners on the same document clock.
  center.querySelectorAll(".release-step-icon.running, .release-progress-icon.running").forEach((icon) => {
    icon.getAnimations().forEach((animation) => {
      if (animation.animationName === "task-running-spin") animation.startTime = 0;
    });
  });
  syncReleaseCardHeights(center.querySelector(".release-steps"));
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
    if (open) {
      animateExpansion(details.querySelector(".event-side-card"));
      void refreshVisibleTasks();
    }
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
  center.querySelectorAll(".split-item").forEach((item, index) => {
    item.open = Boolean(openSplitItems[index]);
  });
  renderConversation(!sameCardGroup && activeCardKey === "conversation", sameCardGroup ? conversationTop : null, restoredRequirements);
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
  bindRequestClick(sendButton, () => shouldStopCodex() ? stopCodex() : sendMessage(), `${task.id}:send-message`);
  $("#chooseAttachments")?.addEventListener("click", () => $("#fileInput")?.click());
  const addMessageAttachments = async (files) => {
    const added = await readAttachments(files, () => state.attachments.length, true);
    if (!added.length || state.selected?.id !== task.id) return;
    state.attachments.push(...added);
    renderWorkspace();
    $("#messageInput")?.focus();
  };
  $("#fileInput")?.addEventListener("change", (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    void addMessageAttachments(files);
  });
  messageInput.addEventListener("paste", (event) => pasteAttachmentImages(event, addMessageAttachments));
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
  const effortControl = $("#modelPickerMenu .model-effort");
  bindEffortSlider(effortControl, modelEfforts(model), (effort) => {
    localStorage.setItem(`workflow.reasoningEffort.${model.model || model.id}`, effort);
    $("#selectedModelEffort").textContent = effortLabel(effort);
  });
  positionModelMenu();
  $("#messageInput")?.addEventListener("input", (event) => { state.draft = event.target.value; event.target.setCustomValidity(""); updateSendButton(); });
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
      submit.textContent = splitRiskLabel && !next.alignLeft ? splitRiskLabel : next.label;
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
      await api("/api/tasks/release-session-lock", { method: "POST", body: JSON.stringify({ taskId: task.id }) });
      if (state.selected?.id === task.id) {
        stopConversationStream();
        state.conversationError = "会话占用已释放；可在另一版本环境继续此任务";
      }
      await refreshSelectedTask(task.id);
    } catch (error) {
      alert(error.message);
    }
  }, `${task.id}:release-session-lock`);
  bindRequestClick($("#refreshWorkspace"), refreshWorkspace, `${task.id}:refresh-workspace`);
  const archiveButton = $("#toggleArchive");
  if (archiveButton) {
    trackRequestButton(archiveButton, `${task.id}:archive`);
    archiveButton.addEventListener("click", () => void toggleArchive());
  }
  $("#moveArchivedTask")?.addEventListener("click", () => void openArchiveTask(true));
}

async function sendMessage({ revision = false } = {}) {
  if (conversationUsageBlocked()) return;
  if (state.codexRestarting || state.sendingMessage || state.pendingUserInput || isStartingDevelopment()) return;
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
  const planApproval = !isCodexActive() && mode === "plan" && displayPhase(task.phase) === "plan" ? task.approval?.id : "";
  const approvalID = planApproval || (!isCodexActive() && mode === "plan" && displayPhase(task.phase) === "plan" ? deferredPlanApproval(task) : "");
  if (approvalID && attachments.length) {
    alert("方案审批意见仅支持文字。请切换到默认问答模式发送附件。");
    return;
  }
  const wasActive = isCodexActive();
  const releaseChat = canDiscussRelease(task);
  sendUsageLimits.delete(taskID);
  renderConversationUsageNotice();
  state.sendingMessage = true;
  let pendingSteering = null;
  if (wasActive && !approvalID && message && !attachments.length) {
    const pending = pendingSteeringMessages(taskID);
    const count = state.conversation.filter((item) => item.role === "user" && conversationText(item) === message).length;
    const highestPending = Math.max(0, ...pending.filter((item) => item.text === message).map((item) => item.occurrence));
    pendingSteering = { text: message, createdAt: new Date().toISOString(), occurrence: Math.max(count, highestPending) + 1 };
    savePendingSteeringMessages(taskID, [...pending, pendingSteering]);
  }
  const previousReply = wasActive && !approvalID ? state.activeStreamMessage : null;
  if (previousReply) {
    previousReply.streaming = false;
    if (previousReply.startedAt) previousReply.elapsedSeconds = turnElapsed(previousReply.startedAt);
    if (!previousReply.finalAnswer) previousReply.finalText = "";
  }
  const images = attachments.filter((attachment) => !attachment.document);
  const documents = attachments.filter((attachment) => attachment.document);
  const optimisticMessage = appendUserMessage(message, images, documents.map(({ name }) => name.trim()), Boolean(planApproval));
  if (!pendingSteering || planApproval) stageUserMessage(taskID, optimisticMessage);
  if (releaseChat) {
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
  updateSendButton();
  try {
    if (planApproval) {
      await api("/api/tasks/approvals", {
        method: "POST",
        body: JSON.stringify({ taskId: taskID, action: "request_changes", comment: message, approvalId: planApproval, ...turnPreferences() }),
      });
      if (state.selected?.id === taskID) state.approvalDraft = "";
    } else if (approvalID) {
      await api("/api/tasks/approvals", {
        method: "POST",
        body: JSON.stringify({ taskId: taskID, action: "request_changes", comment: message, approvalId: approvalID, ...turnPreferences() }),
      });
      if (state.selected?.id === taskID) state.approvalDraft = "";
    } else {
      const sent = await api("/api/tasks/messages", { method: "POST", body: JSON.stringify({ taskId: taskID, message, images: images.map(({ dataURL }) => dataURL), documents: documents.map(({ name, dataURL }) => ({ name, dataURL })), mode, ...turnPreferences() }) });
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
      previousReply.activities = [...(previousReply.activities || []), ...(continuedReply.activities || [])];
      previousReply.streaming = true;
      previousReply.elapsedSeconds = undefined;
      if (!previousReply.finalAnswer) previousReply.finalText = undefined;
      state.activeStreamMessage = previousReply;
      removeConversationMessage(continuedReply);
    }
    dropStagedUserMessage(taskID, optimisticMessage);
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
      updateSendButton();
    }
    if (/usage limit|usage_limit_(?:reached|exceeded)/i.test(error.message)) {
      sendUsageLimits.add(taskID);
      renderConversationUsageNotice();
      void refreshAccountUsage();
    } else {
      alert(error.message);
    }
  }
}

async function submitUserInput(form, previous = false) {
  const request = state.pendingUserInput;
  const taskID = state.selected?.id;
  if (!request || !taskID || state.answeringUserInput) return;
  const { index, answers } = userInputDrafts.get(request) ?? { index: 0, answers: Object.create(null) };
  const question = request.questions?.[index];
  if (!question) return;
  const selected = form.querySelector(`input[name="answer-${index}"]:checked`)?.value;
  const freeAnswer = (question.options || []).length === 0 && !question.isOther;
  const custom = freeAnswer || selected === "__other__";
  const field = freeAnswer ? "data-free-answer" : "data-other-answer";
  const text = custom ? form.querySelector(`[${field}="${index}"]`)?.value.trim() : "";
  if (custom && text) answers[question.id] = [`user_note: ${text}`];
  else if (!custom && selected) answers[question.id] = [selected];
  else if (!previous) return showUserInputError(form, custom ? "请填写答案" : `请选择：${question.question}`);
  if (previous) {
    userInputDrafts.set(request, { index: index - 1, answers });
    renderConversation(true);
    return;
  }
  if (index + 1 < request.questions.length) {
    userInputDrafts.set(request, { index: index + 1, answers });
    renderConversation(true);
    return;
  }
  state.answeringUserInput = true;
  form.querySelectorAll("input, textarea, button").forEach((element) => { element.disabled = true; });
  form.querySelector("[role=alert]").textContent = "";
  try {
    await api("/api/tasks/user-input", {
      method: "POST",
      body: JSON.stringify({ taskId: taskID, requestId: request.requestId, answers }),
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

function visibleApprovalMessage(task, action, comment, step) {
  switch (action) {
    case "approve": return reviewingSplitPlan(task) ? "确认拆分清单，分析第一项" : stageActionText.development;
    case "request_changes": return "按照要求修改方案";
    case "accept":
      if (task.result?.sqlMigration?.required && !task.result.sqlMigrationApplied) return "";
      return task.result?.deploymentRepairPendingReview
        ? (task.result.apiChange ? stageActionText.release : "") : stageActionText.review;
    case "confirm": return task.result?.splitWorkflow?.state === "overall_review" ? "确认总审查并进入待发布" : task.result?.splitWorkflow?.state === "executing" ? "确认当前子需求审核" : task.result?.apiChange ? stageActionText.release : "";
    case "start_split_release": return task.result?.splitWorkflow?.overallApproved ? "确认开始统一发布" : "开始总审查";
    case "submit_risks": return stageActionText.riskFix;
    case "confirm_sql_migration": return stageActionText.sql;
    case "resolve_conflict": return conflictConfirmationText;
    case "fix_deployment": return "确认修复部署失败";
    case "start_release_step":
    case "retry": return step === "update_apifox" ? stageActionText.release : "";
    case "retry_phase":
      if (task.phase === "release") return task.result?.apiChange ? stageActionText.release : "";
      if (task.phase === "development") return (task.result?.risks || []).some(({ status }) => status === "fixing")
        ? stageActionText.riskFix : stageActionText.development;
      if (task.phase === "code_review") return stageActionText.review;
      if (task.phase === "plan" && task.result?.pendingPlanRevision) return "按照要求修改方案";
      return phaseLabels[displayPhase(task.phase)] ? `继续${phaseLabels[displayPhase(task.phase)]}` : "";
    case "skip_phase":
      if (["plan", "plan_review"].includes(task.phase)) return stageActionText.development;
      if (task.phase === "dev_review") return task.result?.deploymentRepairPendingReview
        ? (task.result.apiChange ? stageActionText.release : "") : stageActionText.review;
      return task.phase === "risk_review" && task.result?.apiChange ? stageActionText.release : "";
    default: return "";
  }
}

function appendApprovalMessage(task, text, keepWorkspaceCard) {
  if (!text) return null;
  const message = appendUserMessage(text, [], [], keepWorkspaceCard);
  stageUserMessage(task.id, message);
  return message;
}

function removeApprovalMessage(taskID, message) {
  if (!message) return;
  dropStagedUserMessage(taskID, message);
  if (state.selected?.id === taskID) removeConversationMessage(message);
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
  const task = state.selected;
  const planReply = recoverablePlanReply(task);
  const planDecision = ["approve", "request_changes"].includes(action);
  const approvalID = task.approval?.id;
  state.submittingApproval = taskID;
  if (action === "approve" && !reviewingSplitPlan(task)) state.startingDevelopmentTaskID = taskID;
  const message = appendApprovalMessage(task, visibleApprovalMessage(task, action, comment, releaseStepId), action === "request_changes");
  if (planDecision) {
    state.approvalSubmission = {
      taskID, action, phase: task.phase,
      knownEvents: new Set((task.events || []).map((event) => event.id || event.createdAt)),
      event: { kind: "approval", message: "用户已提交审批决定", createdAt: new Date().toISOString() },
    };
    renderWorkspace();
  }
  try {
    await api("/api/tasks/approvals", {
      method: "POST",
      body: JSON.stringify({
        taskId: taskID,
        action,
        comment,
        approvalId: planDecision ? approvalID : undefined,
        planReply,
        deploymentArgs,
        releaseStepId,
        expectedPhase,
        splitIndex: task.result?.splitWorkflow?.current,
        ...(["retry_phase", "approve", "request_changes", "accept", "fix_deployment", "confirm"].includes(action) ? turnPreferences() : {}),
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
    if (state.selected?.id === taskID && (task.result?.splitWorkflow ||
      ["approve", "request_changes", "accept", "retry", "retry_phase", "skip_phase", "start_release_step", "resolve_conflict"].includes(action))) {
      await refreshSelectedTask(taskID);
    }
    if (action !== "approve" || state.selected?.id !== taskID || state.selected.phase !== "development") removeApprovalMessage(taskID, message);
    alert(error.message);
  } finally {
    if (state.submittingApproval === taskID) state.submittingApproval = null;
    if (state.startingDevelopmentTaskID === taskID) state.startingDevelopmentTaskID = null;
    if (state.approvalSubmission?.taskID === taskID) state.approvalSubmission = null;
    if (state.selected?.id === taskID) {
      if (planDecision) renderWorkspace();
      else renderConversation();
    }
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
  const message = appendApprovalMessage(task, visibleApprovalMessage(task, action));
  try {
    await api("/api/tasks/approvals", {
      method: "POST",
      body: JSON.stringify({ taskId: task.id, action, riskDecisions, splitIndex: task.result?.splitWorkflow?.current, ...turnPreferences() }),
    });
    state.riskDrafts.delete(task.id);
    await refreshSelectedTask(task.id);
  } catch (error) {
    removeApprovalMessage(task.id, message);
    if (task.result?.splitWorkflow && state.selected?.id === task.id) await refreshSelectedTask(task.id);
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
  positionLiquidSelection($("#taskPages"), '[aria-current="page"]');
}
window.addEventListener("resize", positionTaskSelections);
function renderNumberedPages(pages, pageCount, currentPage, fallbackFocus) {
  if (Number(pages.dataset.count) === pageCount && Number(pages.dataset.current) === currentPage) return;
  const focusedPage = pages.contains(document.activeElement);
  pages.dataset.count = String(pageCount);
  pages.dataset.current = String(currentPage);
  pages.innerHTML = pageCount > 1 ? Array.from({ length: pageCount }, (_, i) => {
    const page = i + 1;
    return `<button type="button" class="page-button" data-page-number="${page}" aria-label="第 ${page} 页"${page === currentPage ? ' aria-current="page"' : ""}>${page}</button>`;
  }).join("") : "";
  if (focusedPage) (pages.querySelector("[aria-current]") || fallbackFocus)?.focus();
}

function renderTaskPages(pageCount) {
  renderNumberedPages($("#taskPages"), pageCount, state.taskPage, $("#taskPageSize"));
}

$("#taskPageSize").value = String(state.taskPageSize);
$("#taskPageSize").addEventListener("change", (event) => {
  state.taskPageSize = Number(event.target.value);
  state.taskPagesByFilter.clear();
  localStorage.setItem("workflow.taskPageSize", String(state.taskPageSize));
  renderRows();
});
$("#taskPages").addEventListener("click", (event) => {
  const button = event.target.closest("[data-page-number]");
  if (!button) return;
  state.taskPagesByFilter.set(`${taskPageKey()}:${$("#taskNameSearch").value.trim().toLowerCase()}`, Number(button.dataset.pageNumber));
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

function setupArchiveGroupPicker(host, label, onSelect, allowAll = false) {
  const menuID = `${host.id}Menu`;
  host.innerHTML = `<button type="button" class="archive-picker-trigger" aria-label="${label}" aria-controls="${menuID}" aria-expanded="false"><span></span><span aria-hidden="true">▾</span></button><div class="archive-picker-menu" id="${menuID}" popover="auto" aria-label="${label}" role="group"></div>`;
  const trigger = host.querySelector("button");
  const menu = host.querySelector(".archive-picker-menu");
  const expanded = new Set();
  let value = defaultArchiveGroup.id;
  let renderedGroups;
  let menuScrollTop = 0;
  const position = () => {
    const rect = trigger.getBoundingClientRect();
    const availableBelow = window.innerHeight - rect.bottom - 14;
    const above = availableBelow < Math.min(menu.scrollHeight, 250) && rect.top - 14 > availableBelow;
    const space = Math.max(0, above ? rect.top - 14 : availableBelow);
    menu.style.maxHeight = `${Math.min(310, space)}px`;
    menu.style.minWidth = `${Math.max(174, rect.width)}px`;
    menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${above ? rect.top - menu.offsetHeight - 5 : rect.bottom + 5}px`;
  };
  const option = (group) => `<button type="button" class="archive-picker-option" data-choose-group="${escapeHTML(group.id)}" aria-pressed="${group.id === value}">${escapeHTML(group.name)}</button>`;
  function showGroups() {
    if (!menu.matches(":popover-open")) return;
    renderedGroups = state.archiveGroups;
    const allOption = allowAll ? option({ id: "all", name: "全部分组" }) : "";
    const menuGroups = archiveSiblings().filter((group) => allowAll || group.id !== trashArchiveGroupID);
    const renderedOptions = menuGroups.map((group) => {
      const children = group.id === trashArchiveGroupID ? [] : archiveSiblings(group.id).filter((child) => allowAll || child.id !== trashArchiveGroupID);
      const open = expanded.has(group.id);
      return `<div class="archive-picker-root">${option(group)}${children.length ? `<button type="button" class="archive-disclosure" data-expand-picker-group="${escapeHTML(group.id)}" aria-expanded="${open}" aria-label="${escapeHTML(group.name)}的二级分组">▸</button>` : ""}</div>
        ${open ? `<div class="archive-picker-children">${children.map(option).join("")}</div>` : ""}`;
    }).join("");
    const trashOption = allowAll || host.id !== "archiveTargetPicker" ? "" : `<div class="archive-picker-trash">${option(trashArchiveGroup)}</div>`;
    menu.innerHTML = allOption + trashOption + renderedOptions;
    position();
    menu.scrollTop = menuScrollTop;
  }
  menu.addEventListener("scroll", () => {
    if (menu.matches(":popover-open")) menuScrollTop = menu.scrollTop;
  });
  trigger.addEventListener("click", () => {
    if (menu.matches(":popover-open")) {
      menu.hidePopover();
      return;
    }
    menu.showPopover({ source: trigger });
    trigger.setAttribute("aria-expanded", "true");
    showGroups();
  });
  menu.addEventListener("beforetoggle", (event) => {
    if (event.newState === "closed" && menu.matches(":popover-open")) menuScrollTop = menu.scrollTop;
  });
  menu.addEventListener("toggle", () => {
    trigger.setAttribute("aria-expanded", String(menu.matches(":popover-open")));
  });
  menu.addEventListener("click", (event) => {
    const expansion = event.target.closest("[data-expand-picker-group]");
    if (expansion) {
      const id = expansion.dataset.expandPickerGroup;
      menuScrollTop = menu.scrollTop;
      if (!expanded.delete(id)) expanded.add(id);
      showGroups();
      const button = menu.querySelector(`[data-expand-picker-group="${CSS.escape(id)}"]`);
      button?.focus({ preventScroll: true });
      if (expanded.has(id)) animateExpansion(button?.parentElement.nextElementSibling);
      return;
    }
    const option = event.target.closest("[data-choose-group]");
    if (!option) return;
    menu.hidePopover();
    onSelect(option.dataset.chooseGroup);
    trigger.focus();
  });
  window.addEventListener("resize", () => {
    if (menu.matches(":popover-open")) position();
  });
  return (id) => {
    const next = (allowAll && id === "all") || state.archiveGroups.some((group) => group.id === id) ? id : defaultArchiveGroup.id;
    const text = next === "all" ? "全部分组" : archiveGroupPath(next) || defaultArchiveGroup.name;
    const name = trigger.firstElementChild;
    if (value === next && name.textContent === text) {
      if (renderedGroups !== state.archiveGroups) showGroups();
      return;
    }
    value = next;
    name.textContent = text;
    trigger.setAttribute("aria-label", `${label}：${text}`);
    showGroups();
  };
}

let archiveTargetGroup = defaultArchiveGroup.id;
let archiveSelectionInitialized = false;
const setArchiveFilterPicker = setupArchiveGroupPicker($("#archiveFilterPicker"), "筛选归档分组", (id) => {
  archiveSelectionInitialized = true;
  state.archiveGroupFilter = id;
  const group = state.archiveGroups.find((group) => group.id === id);
  if (id !== "all") localStorage.setItem("workflow.archiveRootGroup", id);
  activeRouteHash = id === "all" ? "#/archives?group=all" : "#/archives";
  history.replaceState(null, "", activeRouteHash);
  renderArchiveGroupOptions();
  renderRows();
}, true);
function archiveListHash(group) {
  return group === "all" ? "#/archives?group=all" : "#/archives";
}

function archiveTrashQuery() {
  return archiveReturnGroup === "all" ? "?group=trash&returnGroup=all" : "?group=trash";
}

$("#archiveTrashShortcut").addEventListener("click", () => {
  archiveSelectionInitialized = true;
  if (state.archiveGroupFilter === trashArchiveGroupID) {
    state.archiveGroupFilter = archiveReturnGroup === "all" || state.archiveGroups.some(({ id }) => id === archiveReturnGroup)
      ? archiveReturnGroup : defaultArchiveGroup.id;
    activeRouteHash = archiveListHash(state.archiveGroupFilter);
  } else {
    archiveReturnGroup = state.archiveGroupFilter;
    state.archiveGroupFilter = trashArchiveGroupID;
    activeRouteHash = "#/archives" + archiveTrashQuery();
  }
  history.replaceState(null, "", activeRouteHash);
  renderRows();
});
const setArchiveTargetPicker = setupArchiveGroupPicker($("#archiveTargetPicker"), "选择归档分组", (id) => renderArchiveGroupOptions(id));

function renderArchiveGroupOptions(targetID = archiveTargetGroup) {
  if (state.archiveGroupFilter !== "all" && !state.archiveGroups.some(({ id }) => id === state.archiveGroupFilter)) {
    state.archiveGroupFilter = defaultArchiveGroup.id;
  }
  setArchiveFilterPicker(state.archiveGroupFilter);
  archiveTargetGroup = targetID === trashArchiveGroupID || state.archiveGroups.some(({ id }) => id === targetID) ? targetID : defaultArchiveGroup.id;
  setArchiveTargetPicker(archiveTargetGroup);
}

let archiveGroupsRevision = 0;
let archiveReturnGroup = defaultArchiveGroup.id;
async function refreshArchiveGroups() {
  const revision = ++archiveGroupsRevision;
  const result = await api("/api/archive-groups");
  if (revision !== archiveGroupsRevision) return;
  if (JSON.stringify(state.archiveGroups) !== JSON.stringify(result.list)) state.archiveGroups = result.list;
  if (!archiveSelectionInitialized) {
    archiveSelectionInitialized = true;
    const remembered = localStorage.getItem("workflow.archiveRootGroup");
    if (state.archiveGroups.some(({ id }) => id === remembered)) state.archiveGroupFilter = remembered;
  }
  renderArchiveGroupOptions();
  if (state.filter === "archived") renderRows();
}

renderArchiveGroupOptions();

const archiveGroupsDialog = $("#archiveGroupsDialog");
const archiveTaskDialog = $("#archiveTaskDialog");
const archiveGroupForm = $("#archiveGroupForm");
let archiveGroupEdit = null;
let taskToArchive = null;
let movingArchivedTask = false;
let batchArchiveIDs = null;
const expandedArchiveGroups = new Set();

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
  $("#archiveGroupList").innerHTML = orderedArchiveGroups().filter(({ parentId }) => !parentId || expandedArchiveGroups.has(parentId)).map(({ id, parentId, name }) =>
    `<div class="archive-group-row${parentId ? " is-child" : ""}" data-group-id="${escapeHTML(id)}" data-parent-id="${escapeHTML(parentId || "")}">${!parentId && siblingCounts.get(id)
      ? `<button type="button" class="archive-disclosure" data-expand-archive-group="${escapeHTML(id)}" aria-expanded="${expandedArchiveGroups.has(id)}" aria-label="${escapeHTML(name)}的二级分组">▸</button>` : '<i class="archive-disclosure-space" aria-hidden="true"></i>'}<span title="${escapeHTML(archiveGroupPath(id))}">${escapeHTML(name)}</span>
      <div class="archive-group-actions">
        ${parentId || id === trashArchiveGroupID ? "" : archiveGroupIcon("createChild", `在「${name}」下新建二级分组`, id)}
        ${id === defaultArchiveGroup.id || id === trashArchiveGroupID ? "" : archiveGroupIcon("deleteGroup", `删除「${name}」`, id)}
        ${id === trashArchiveGroupID ? "" : archiveGroupIcon("renameGroup", `重命名「${name}」`, id)}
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
      await api("/api/archive-groups", { method: "DELETE", body: JSON.stringify({ groupId: group.id }) });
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
        await api("/api/archive-groups", { method: "PATCH", body: JSON.stringify({ groupId: group.id, name }) });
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
  expandedArchiveGroups.clear();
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
  const disclosure = event.target.closest("[data-expand-archive-group]");
  if (disclosure) {
    const id = disclosure.dataset.expandArchiveGroup;
    if (!expandedArchiveGroups.delete(id)) expandedArchiveGroups.add(id);
    renderArchiveGroupList();
    archiveGroupList.querySelector(`[data-expand-archive-group="${CSS.escape(id)}"]`)?.focus();
    if (expandedArchiveGroups.has(id)) {
      for (const row of archiveGroupList.querySelectorAll(`[data-parent-id="${CSS.escape(id)}"]`)) animateExpansion(row);
    }
    return;
  }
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
      if (edit.parentId) expandedArchiveGroups.add(edit.parentId);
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
  const batch = batchArchiveIDs;
  if (!batch && (!taskID || state.selected?.id !== taskID)) return;
  const route = activeRouteHash;
  void runButtonRequest($("#confirmArchiveTask"), async () => {
    try {
      const moving = movingArchivedTask;
      const groupID = archiveTargetGroup;
      if (groupID === trashArchiveGroupID && !moving) {
        const confirmed = await confirmNearButton("#confirmArchiveTask", "移入垃圾箱？", "任务将在移入 7 天后自动删除，期间可以恢复或移出垃圾箱。", "确认移入");
        if (!confirmed || !archiveTaskDialog.open || activeRouteHash !== route) return;
      }
      const restoringFromTrash = moving && groupID !== trashArchiveGroupID &&
        (batch ? batch.some((id) => state.tasks.find((item) => item.id === id)?.archiveGroupId === trashArchiveGroupID) : state.selected?.archiveGroupId === trashArchiveGroupID);
      if (moving && restoringFromTrash) {
        const ids = batch || [taskID];
        for (const id of ids) {
          if (state.tasks.find((item) => item.id === id)?.archiveGroupId !== trashArchiveGroupID) continue;
          await api("/api/tasks/archive", { method: "DELETE", body: JSON.stringify({ taskId: id }) });
          await api("/api/tasks/archive", { method: "POST", body: JSON.stringify({ taskId: id, groupId: groupID }) });
        }
      } else {
        await api("/api/tasks/archive", {
          method: moving ? "PATCH" : "POST",
          body: JSON.stringify({ ...(batch ? { taskIds: batch } : { taskId: taskID }), groupId: groupID }),
        });
      }
      if (activeRouteHash !== route) return;
      archiveTaskDialog.close();
      if (batch) {
        archiveSelectionMode = false;
        selectedArchives.clear();
        renderRows();
        await refreshTasks();
      } else if (state.selected?.id === taskID) {
        if (moving && restoringFromTrash) await openTask(taskID, "archives");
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
  batchArchiveIDs = null;
  taskToArchive = task.id;
  movingArchivedTask = moving;
  $("#archiveTaskTitle").textContent = moving ? (task.archiveGroupId === trashArchiveGroupID ? "恢复垃圾箱任务" : "移动归档分组") : "归档任务";
  $("#confirmArchiveTask").textContent = moving ? (task.archiveGroupId === trashArchiveGroupID ? "确认恢复" : "确认移动") : "确认归档";
  const groupID = task.archiveGroupId === trashArchiveGroupID ? defaultArchiveGroup.id : task.archiveGroupId || defaultArchiveGroup.id;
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

const archiveDragRows = $("#taskRows");
let archiveDrag;

function selectArchiveRange(endID) {
  const start = visibleArchiveIDs.indexOf(archiveDrag.startID);
  const end = visibleArchiveIDs.indexOf(endID);
  if (start === -1 || end === -1) return;
  const previous = archiveDrag.previous;
  selectedArchives.clear();
  for (const id of previous) selectedArchives.add(id);
  const direction = start <= end ? 1 : -1;
  for (let index = start; index !== end + direction; index += direction) {
    const id = visibleArchiveIDs[index];
    if (!archiveDrag.selecting) selectedArchives.delete(id);
    else if (selectedArchives.size < 200) selectedArchives.add(id);
  }
  for (const checkbox of archiveDragRows.querySelectorAll(".archive-task-checkbox")) {
    checkbox.checked = selectedArchives.has(checkbox.closest(".task-row").dataset.id);
  }
  renderArchiveSelection();
}

archiveDragRows.addEventListener("pointerdown", (event) => {
  if (event.pointerType !== "mouse" || event.button !== 0 || !archiveSelectionMode || state.filter !== "archived") return;
  const row = event.target.closest(".task-row");
  if (!row) return;
  event.preventDefault();
  archiveDrag = {
    pointer: event.pointerId,
    startID: row.dataset.id,
    selecting: !selectedArchives.has(row.dataset.id),
    previous: new Set(selectedArchives),
  };
  archiveDragRows.setPointerCapture(event.pointerId);
  selectArchiveRange(row.dataset.id);
});
archiveDragRows.addEventListener("pointermove", (event) => {
  if (event.pointerId !== archiveDrag?.pointer || !archiveSelectionMode) return;
  const row = document.elementFromPoint(event.clientX, event.clientY)?.closest(".task-row");
  if (row?.parentElement === archiveDragRows) selectArchiveRange(row.dataset.id);
});
archiveDragRows.addEventListener("lostpointercapture", (event) => {
  if (event.pointerId === archiveDrag?.pointer) archiveDrag = undefined;
});

$("#archiveSelectPage").addEventListener("change", (event) => {
  if (!archiveSelectionMode) return;
  for (const id of visibleArchiveIDs) {
    if (event.target.checked) selectedArchives.add(id);
    else selectedArchives.delete(id);
  }
  renderRows();
});
$("#cancelArchiveSelection").addEventListener("click", () => {
  archiveSelectionMode = false;
  selectedArchives.clear();
  renderRows();
  $("#moveSelectedArchives").focus();
});
$("#moveSelectedArchives").addEventListener("click", () => {
  if (!archiveSelectionMode) {
    archiveSelectionMode = true;
    renderRows();
    $("#archiveSelectPage").focus();
    return;
  }
  if (!selectedArchives.size || archiveTaskDialog.open) return;
  batchArchiveIDs = [...selectedArchives];
  taskToArchive = null;
  movingArchivedTask = true;
  const selectedIncludesTrash = batchArchiveIDs.some((id) => state.tasks.find((item) => item.id === id)?.archiveGroupId === trashArchiveGroupID);
  $("#archiveTaskTitle").textContent = selectedIncludesTrash ? `移动或恢复 ${batchArchiveIDs.length} 个归档任务` : `移动 ${batchArchiveIDs.length} 个归档任务`;
  $("#confirmArchiveTask").textContent = selectedIncludesTrash ? "确认操作" : "确认移动";
  $("#archiveTaskError").textContent = "";
  renderArchiveGroupOptions(selectedIncludesTrash ? defaultArchiveGroup.id : state.archiveGroupFilter);
  archiveTaskDialog.showModal();
});

async function toggleArchive() {
  const task = state.selected;
  if (!task) return;
  if (!isArchived(task)) return openArchiveTask();
  const confirmed = await confirmNearButton("#toggleArchive", "恢复任务？", "任务将移出归档，回到任务列表。", "确认恢复");
  if (!confirmed || state.selected?.id !== task.id || !isArchived(state.selected)) return;
  return runButtonRequest($("#toggleArchive"), async () => {
    try {
      await api("/api/tasks/archive", { method: "DELETE", body: JSON.stringify({ taskId: task.id }) });
      if (state.selected?.id === task.id) await openTask(task.id, "tasks");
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
  directoryListing = null;
  $("#directoryCurrent").textContent = creationDirectory;
  $("#directoryUp").disabled = true;
  $("#directoryDialog").showModal();
  return loadDirectory(creationDirectory);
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
let stableReleaseNoticeKey;
let stableReleaseRunning = false;
const stableReleaseButton = $("#updateStable");
const stableReleasePanel = $("#stableReleaseStatus");
const stableReleaseDismiss = $("#dismissStableRelease");
const stableReleaseStorageKey = "workflow.dismissedStableRelease";

function hideStableRelease() {
  stableReleasePanel.classList.add("hidden");
}

stableReleaseDismiss.addEventListener("click", () => {
  if (stableReleaseNoticeKey) sessionStorage.setItem(stableReleaseStorageKey, stableReleaseNoticeKey);
  hideStableRelease();
  stableReleaseButton.focus();
});

let stableReleaseProgress;

function displayStableRelease(status, message, updatedAt, progress) {
  if (progress) stableReleaseProgress = progress;
  progress = stableReleaseProgress;
  stableReleasePanel.dataset.status = status;
  stableReleaseRunning = status === "running";
  stableReleaseButton.disabled = stableReleaseRunning;
  const isResult = status === "succeeded" || status === "failed";
  stableReleaseNoticeKey = isResult && updatedAt ? JSON.stringify([status, updatedAt]) : "";
  const dismissed = stableReleaseNoticeKey && sessionStorage.getItem(stableReleaseStorageKey) === stableReleaseNoticeKey;
  const visible = status !== "idle" && (!isResult || !dismissed);
  stableReleaseDismiss.hidden = !isResult;
  stableReleasePanel.classList.toggle("hidden", !visible);
  $("#stableReleaseMessage").textContent = visible ? message || "" : "";
  const progressPanel = $("#stableReleaseProgress");
  progressPanel.hidden = !visible || (status !== "running" && !progress);
  const track = $("#stableReleaseTrack");
  const total = progress?.total;
  const step = progress?.step;
  const reachedStep = status === "running" ? step : step - 1;
  const percent = status === "succeeded" ? 100 : total ? Math.max(0, Math.min(100, reachedStep / total * 100)) : null;
  if (percent === null) track.removeAttribute("aria-valuenow");
  else track.setAttribute("aria-valuenow", String(Math.round(percent)));
  track.style.setProperty("--release-progress", (percent ?? 0) + "%");
  $("#stableReleaseStep").textContent = total ? `第 ${step} / ${total} 步` : "";
  const events = $("#stableReleaseEvents");
  const entries = progress?.events || [];
  const signature = JSON.stringify(entries);
  if (events.dataset.signature !== signature) {
    events.dataset.signature = signature;
    events.replaceChildren(...entries.map(({ message: text, at }) => {
      const item = document.createElement("li");
      const stamp = Date.parse(at);
      item.textContent = (Number.isFinite(stamp) ? new Date(stamp).toLocaleTimeString("zh-CN") + "  " : "") + text;
      return item;
    }));
    events.scrollTop = events.scrollHeight;
  }
  events.hidden = !entries.length;
}

async function refreshStableRelease() {
  window.clearTimeout(stableReleasePoll);
  try {
    const release = await api("/api/stable-release");
    displayStableRelease(release.status, release.message, release.updatedAt, release.progress);
  } catch {
    if (stableReleaseRunning) displayStableRelease("running", "等待工作台服务恢复，更新仍在执行。");
  }
  if (stableReleaseRunning) stableReleasePoll = window.setTimeout(refreshStableRelease, 1000);
}

bindRequestClick(stableReleaseButton, async () => {
  if (stableReleaseRunning) return;
  stableReleaseProgress = undefined;
  displayStableRelease("running", "正在启动稳定版更新…");
  try {
    const release = await api("/api/stable-release", { method: "POST", body: "{}" });
    displayStableRelease(release.status, release.message, release.updatedAt, release.progress);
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

$("#newTask").addEventListener("click", () => openCreateTask());
$("#cancelCreate").addEventListener("click", () => $("#createDialog").close());
$("#emptyNew").addEventListener("click", () => openCreateTask());
bindRequestClick($("#backToTasks"), () => {
  const [, query] = location.hash.split("?");
  const list = state.filter === "archived" ? "#/archives" : "#/tasks";
  return navigate(list + (query ? "?" + query : ""));
});
document.addEventListener("click", (event) => {
  const link = event.target.closest?.("a[data-page-link]");
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  void navigate(link.hash);
});
window.addEventListener("hashchange", () => {
  if (activeRouteHash !== location.hash) void renderRoute();
});
$("#taskStatusFilter").addEventListener("change", (event) => {
  activeTaskFilter = state.filter = event.target.value;
  activeRouteHash = "#/tasks?status=" + encodeURIComponent(activeTaskFilter);
  history.replaceState(null, "", activeRouteHash);
  renderRows();
});
function searchTasks() {
  state.taskPagesByFilter.delete(`${taskPageKey()}:${$("#taskNameSearch").value.trim().toLowerCase()}`);
  state.taskPage = 1;
  renderRows();
}
  $("#taskNameSearch").addEventListener("input", searchTasks);
$("#taskListFilters").addEventListener("submit", (event) => {
  event.preventDefault();
  searchTasks();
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
    if (expanded) animateExpansion($(".event-side-card"));
  });
  renderRuntimeEvents([{ kind: "system", message: "正在创建任务", createdAt: startedAt }]);
  const conversation = $(".conversation-list");
  conversation.scrollTop = conversation.scrollHeight;
}

$("#createForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget, data = Object.fromEntries(new FormData(form));
  data.splitMode = form.elements.splitMode.checked;
  const button = $("#createSubmit"), errorBox = $("#formError");
  void runButtonRequest(button, async () => {
    errorBox.classList.add("hidden");
    const source = originatingRequirement;
    const requirementId = source?.id;
    const images = [...createAttachments];
    if (source) {
      await createRequirementEditor.whenReady();
      if (!$("#createDialog").open || originatingRequirement !== source) return;
      const edited = createRequirementEditor.value();
      if (!edited.body.trim()) {
        errorBox.textContent = "请输入需求正文";
        errorBox.classList.remove("hidden");
        createRequirementEditor.focus();
        return;
      }
      const content = requirementTaskContent({ ...source, ...edited });
      data.requirement = content.text;
      data.requirementId = requirementId;
      images.unshift(...content.images);
      if (images.length > 4) {
        errorBox.textContent = "正文图片和附件合计最多 4 张，请移除多余的图片。";
        errorBox.classList.remove("hidden");
        return;
      }
    }
    if (images.length) data.images = images.map((image) => image.dataURL);
    const creation = { startedAt: new Date().toISOString() };
    state.filter = activeTaskFilter;
    state.pendingCreation = creation;
    $("#createDialog").close();
    stopConversationStream();
    setAssistantTask(null);
    gitExplorer.setTask({ id: "pending", pending: true, repositoryPath: data.repositoryPath });
    state.selected = null;
    state.conversation = [{ role: "user", text: initialTaskMessage(data), imagePreviews: images, createdAt: creation.startedAt }];
    state.conversationError = "";
    state.sendingMessage = false;
    showTaskWorkspace();
    renderPendingCreation(data, creation.startedAt);
    try {
      const task = await api("/api/tasks?early=true", { method: "POST", body: JSON.stringify(data) });
      if (state.pendingCreation !== creation) {
        void refreshTasks();
        return;
      }
      const taskHash = "#/tasks/" + encodeURIComponent(task.id);
      if (!location.hash) history.replaceState(null, "", "#/dashboard");
      history.pushState(null, "", taskHash);
      activeRouteHash = taskHash;
      form.reset();
      $("#createRequirementInput").hidden = false;
      $("#createRequirementPreview").hidden = true;
      form.elements.requirement.disabled = false;
      originatingRequirement = null;
      createRequirementEditor.reset();
      createAttachments.length = 0;
      renderCreateAttachments();
      state.selected = task;
      state.conversation = initialConversation(task, state.conversation[0]);
      if (state.conversation[0]) state.conversation[0].createdAt = task.createdAt;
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
      if (requirementId) {
        try {
          const item = await api("/api/requirements/detail?" + new URLSearchParams({ requirementId }));
          if (state.pendingCreation !== creation) return;
          if (item.taskId) {
            await openTask(item.taskId);
            return;
          }
        } catch {
          if (state.pendingCreation !== creation) return;
        }
      }
      void renderRoute();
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
      createAttachments.push(...await readAttachments(files, () => createAttachments.length));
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
document.addEventListener("click", (event) => {
  const resetDetails = $("#sidebarResetCredits[open]");
  if (resetDetails && !resetDetails.contains(event.target)) resetDetails.open = false;
});
bindRequestClick($("#reloadCodex"), reloadCodex);
$("#openUsage").addEventListener("click", openUsageDialog);
bindRequestClick($("#refreshUsage"), refreshAccountUsage);
refreshAccountUsage();
window.setInterval(refreshAccountUsage, usageRefreshIntervalMs);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refreshAccountUsage();
});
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
void renderRoute();
refreshStatus();
