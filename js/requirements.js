import { requirementEditor } from "./requirement-content.js";
import { runButtonRequest } from "./request-button.js";

const priorityLabels = { high: "P0", normal: "P1", low: "P2" };
const inputNames = ["title", "sourceUrl", "dingTalkProjectUrl", "priority", "dueDate"];
const documentLinkIcon = "M10 13a4 4 0 0 0 6 .4l4-4a4 4 0 0 0-6-6l-2 2m2 5a4 4 0 0 0-6-.4l-4 4a4 4 0 0 0 6 6l2-2";
const projectHammerIcon = "M14.5 3.5 20.5 9.5 18.5 11.5 15.5 8.5 8.5 15.5 10.5 17.5 7.5 20.5 3.5 16.5 6.5 13.5 8.5 15.5 15.5 8.5 12.5 5.5 14.5 3.5Z";
const timeFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });

export function requirementViews({ api, setStatusRoute, createTask, describeTask, positionLiquidSelection, renderNumberedPages, timeAgo, renderMarkdown, readAttachments }) {
  const get = (id) => document.getElementById(id);
  const listView = get("requirementsListView");
  const detailView = get("requirementDetailView");
  const dialog = get("requirementDialog");
  const form = get("requirementForm");
  const formError = get("requirementFormError");
  const editor = requirementEditor(form, renderMarkdown, readAttachments);
  const iterationSelect = form.elements.iterationId;
  const iterationHint = get("requirementIterationHint");
  let iterationRequest;
  const deadline = form.elements.dueDate;
  deadline.addEventListener("click", () => {
    try { deadline.showPicker?.(); } catch {}
  });
  const deleteDialog = get("deleteRequirementDialog");
  const deleteError = get("deleteRequirementError");
  const cancelDelete = get("cancelDeleteRequirement");
  const confirmDelete = get("confirmDeleteRequirement");
  const statusSelect = get("requirementStatusFilter");
  const nameSearch = get("requirementNameSearch");
  const pages = get("requirementPages");
  const pageSizeSelect = get("requirementPageSize");
  let location;
  let iterationPage = false;
  let request;
  let detailRequest;
  let detailID;
  let searchTimer;
  let renderedQuery;
  let editing;
  let activeField;
  let editSession;
  let closingDetail = false;
  const fieldsByName = new Map([...form.querySelectorAll("[data-requirement-field]")].map((field) => [field.dataset.requirementField, field]));
  let deletingID;
  const savedPageSize = Number(localStorage.getItem("workflow.requirementPageSize"));
  const pageSize = [10, 20, 50, 100].includes(savedPageSize) ? savedPageSize : 20;
  const filter = { status: "all", keyword: "", page: 1, pageSize };
  pageSizeSelect.value = String(pageSize);

  function endpoint(action = "", id = "") {
    return "/api/requirements" + action + (id ? "?" + new URLSearchParams({ requirementId: id }) : "");
  }

  function link(text, path) {
    const result = document.createElement("a");
    result.textContent = text;
    result.href = path;
    result.setAttribute("data-page-link", "");
    return result;
  }

  function iconAction(label, path, handler) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "requirement-icon-action";
    button.addEventListener("click", handler);
    button.setAttribute("aria-label", label);
    button.title = label;
    button.append(actionIcon(path));
    return button;
  }

  function actionIcon(path) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const stroke = document.createElementNS(svg.namespaceURI, "path");
    stroke.setAttribute("d", path);
    svg.append(stroke);
    return svg;
  }

  function sourceLink(value) {
    if (!/^https?:\/\//i.test(value)) return null;
    const source = document.createElement("a");
    source.href = value;
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    return source;
  }

  function documentAction(url) {
    const source = sourceLink(url);
    const label = "打开原始需求文档";
    if (source) {
      source.className = "requirement-icon-action";
      source.title = label;
      source.setAttribute("aria-label", label);
      source.append(actionIcon(documentLinkIcon));
      return source;
    }
    const unavailable = document.createElement("button");
    unavailable.type = "button";
    unavailable.className = "requirement-icon-action is-unavailable";
    unavailable.disabled = true;
    unavailable.title = "该需求无需求链接";
    unavailable.setAttribute("aria-label", unavailable.title);
    unavailable.append(actionIcon(documentLinkIcon));
    return unavailable;
  }

  function requirementActions(item, fromList = false) {
    const actions = document.createElement("div");
    actions.className = "requirement-actions";
    const source = documentAction(item.sourceUrl);
    actions.append(source);
    const project = sourceLink(item.dingTalkProjectUrl);
    if (project) { project.className = "requirement-icon-action"; project.title = "打开钉钉项目"; project.setAttribute("aria-label", "打开钉钉项目"); project.append(actionIcon(projectHammerIcon)); actions.append(project); }
    const remove = iconAction("删除需求", "M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7m4 4v6m4-6v6", () => openDeleteDialog(item));
    remove.classList.add("requirement-delete-icon");
    if (item.taskId && !item.taskArchived) {
      actions.append(remove);
      return actions;
    }

    function withDetail(handler) {
      if (!fromList) return () => handler(item);
      return (event) => {
        const button = event.currentTarget;
        void runButtonRequest(button, async () => {
          try {
            const fullItem = await api(endpoint("/detail", item.id));
            if (!location || !button.isConnected || dialog.open || deleteDialog.open ||
                document.querySelector("#createDialog").open) return;
            if (fullItem.taskId && !fullItem.taskArchived) {
              await loadList();
              return;
            }
            handler(fullItem);
          } catch (error) {
            if (!location || !button.isConnected) return;
            get("requirementListErrorMessage").textContent = error.message;
            get("requirementListError").hidden = false;
          }
        });
      };
    }

    const startLabel = item.taskArchived ? "重新创建开发任务" : "创建开发任务";
    const start = iconAction(startLabel, "M7 4 20 12 7 20Z", withDetail(async (value) => {
      if (detailView.open) {
        const saved = await closeDetail();
        if (!saved) return;
        value = { ...value, ...saved };
      }
      createTask(value);
    }));
    start.classList.add("requirement-start-icon");
    start.dataset.requestKey = "start-requirement-" + item.id;
    actions.append(start, remove);
    return actions;
  }

  function newRequest() {
    request?.abort();
    request = new AbortController();
    return request.signal;
  }

  function show(id, status, iterationId, inIterations = false) {
    location = true;
    iterationPage = inIterations;
    get("iterationToolbar").hidden = !iterationPage;
    get("requirementListFilters").hidden = iterationPage;
    if (iterationPage) status = "all";
    get("newRequirement").hidden = iterationPage;
    get("emptyNewRequirement").hidden = true;
    get("requirementIterationColumn").hidden = !iterationPage;
    get("requirementActionsColumn").hidden = iterationPage;
    get("requirementTable").hidden = false;
    get("requirementPagination").hidden = false;
    get("requirementTable").classList.toggle("with-iteration-column", iterationPage);
    get("requirementListTitle").textContent = iterationPage ? "版本需求" : "需求";
    get("requirementListDescription").textContent = iterationPage
      ? "选择迭代版本，查看和管理该版本的需求。"
      : "查看和整理手动录入的需求，准备好后转为开发任务。";
    if ((filter.iterationId || "") !== iterationId) {
      filter.page = 1;
      filter.keyword = nameSearch.value = "";
      if (status == null) filter.status = statusSelect.value = "all";
    }
    if (iterationId) filter.iterationId = iterationId;
    else delete filter.iterationId;
    const label = get("requirementIterationFilterLabel");
    get("requirementIterationFilter").hidden = !iterationId || iterationPage;
    if (iterationId && !iterationPage) {
      label.textContent = "当前迭代";
      const signal = new AbortController();
      iterationRequest = signal;
      void api("/api/iterations", { signal: signal.signal }).then(({ list }) => {
        if (!signal.signal.aborted) label.textContent = list.find((item) => item.id === iterationId)?.name || "迭代已不存在";
      }).catch(() => {});
    }
    if (status !== null && status !== undefined) {
      filter.status = ["all", "pending", "converted"].includes(status) ? status : "all";
      filter.page = 1;
      filter.keyword = "";
      statusSelect.value = filter.status;
      nameSearch.value = "";
    }
    positionSelections();
    const loading = loadList();
    if (id) openDetail(id);
    return loading;
  }

  function leave() {
    request?.abort();
    detailRequest?.abort();
    iterationRequest?.abort();
    iterationOptionsRequest?.abort();
    clearTimeout(searchTimer);
    listView.removeAttribute("aria-busy");
    location = undefined;
    detailID = undefined;
    if (detailView.open) detailView.close();
    if (dialog.open) dialog.close();
    if (deleteDialog.open) deleteDialog.close();
  }

  function openDetail(id) {
    detailID = id;
    if (!detailView.open) detailView.showModal();
    void loadDetail(id);
  }

  async function closeDetail() {
    if (closingDetail) return null;
    closingDetail = true;
    try {
      const session = editSession;
      if (session?.id !== detailID) {
        detailView.close();
        return {};
      }
      selectField(undefined, false, false);
      const saved = await saveDetail();
      if (saved && session === editSession && detailView.open) detailView.close();
      return saved;
    } finally {
      closingDetail = false;
    }
  }

  get("closeRequirementDetail").addEventListener("click", () => { void closeDetail(); });
  detailView.addEventListener("cancel", (event) => {
    event.preventDefault();
    void closeDetail();
  });

  detailView.addEventListener("close", () => {
    if (detailView.open) return;
    detailRequest?.abort();
    detailID = undefined;
  });

  function positionSelections() {
    positionLiquidSelection(pages, '[aria-current="page"]');
  }

  const selectionResize = new ResizeObserver(positionSelections);
  selectionResize.observe(pages);

  function appendCell(row, text, className) {
    const cell = document.createElement("span");
    if (className) cell.className = className;
    cell.textContent = text ?? "—";
    row.append(cell);
    return cell;
  }

  function appendPriority(target, priority, fallback = "—") {
    target.replaceChildren();
    if (priorityLabels[priority]) {
      appendCell(target, priorityLabels[priority], "requirement-priority priority-" + priority);
    } else {
      target.textContent = fallback;
    }
  }

  function requirementStatus(item) {
    return item.taskId ? "已转开发" : "待处理";
  }

  function requirementStatusClass(item) {
    return item.taskId ? "state done" : "state waiting";
  }

  function renderRow(item) {
    const params = new URLSearchParams({ status: filter.status });
    if (filter.iterationId) params.set("iterationId", filter.iterationId);
    const path = (iterationPage ? "#/iterations/" : "#/requirements/") + encodeURIComponent(item.id) + "?" + params;
    const row = document.createElement("div");
    row.className = "task-row";
    row.addEventListener("click", (event) => {
      if (!event.target.closest("a, button") && !window.getSelection()?.toString()) openDetail(item.id);
    });
    const title = document.createElement("a");
    title.href = path;
    title.textContent = item.title;
    title.className = "task-name";
    title.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openDetail(item.id);
    });
    const name = appendCell(row, "");
    name.append(title);
    if (!iterationPage && item.iterationName) appendCell(name, item.iterationName, "task-sub");
    appendPriority(appendCell(row, ""), item.priority);
    const statusCell = appendCell(row, "");
    appendCell(statusCell, requirementStatus(item), requirementStatusClass(item));
    appendCell(row, item.dueDate?.replace("T", " ") || "—", "phase");
    appendCell(row, timeAgo(item.createdAt), "time").title = timeFormat.format(new Date(item.createdAt));
    const { phase, status: [statusLabel, style] } = describeTask(item);
    const progress = appendCell(row, item.taskId ? "" : "—", "requirement-task-progress");
    if (item.taskId) {
      if (phase) appendCell(progress, phase, "phase");
      appendCell(progress, item.taskStatus ? statusLabel || "已关联" : "任务已删除", "state " + (style || ""));
    }
    if (iterationPage) appendCell(row, item.iterationName || "—", "phase");
    if (!iterationPage) row.append(requirementActions(item, true));
    return row;
  }

  async function loadList() {
    clearTimeout(searchTimer);
    const signal = newRequest();
    const status = get("requirementListStatus");
    const message = get("requirementListMessage");
    const failure = get("requirementListError");
    const emptyNew = get("emptyNewRequirement");
    const emptyIcon = get("requirementEmptyIcon");
    const emptyDescription = get("requirementEmptyDescription");
    const rows = get("requirementRows");
    const total = get("requirementCount");
    listView.setAttribute("aria-busy", "true");
    failure.hidden = true;
    const query = new URLSearchParams(filter);
    try {
      const result = await api(endpoint() + "?" + query, { signal });
      if (signal.aborted) return;
      filter.page = result.page;
      const pageCount = Math.max(1, Math.ceil(result.total / result.pageSize));
      rows.replaceChildren(...result.list.map(renderRow));
      rows.hidden = !result.list.length;
      message.hidden = Boolean(result.list.length);
      total.textContent = `${result.total} 条需求`;
      status.textContent = "没有符合条件的需求";
      emptyNew.hidden = emptyDescription.hidden = iterationPage || Boolean(result.list.length);
      emptyIcon.hidden = Boolean(result.list.length);
      query.set("page", String(filter.page));
      renderedQuery = query.toString();
      renderNumberedPages(pages, pageCount, filter.page, pageSizeSelect);
      positionSelections();
    } catch (error) {
      if (signal.aborted) return;
      get("requirementListErrorMessage").textContent = error.message;
      failure.hidden = false;
    } finally {
      if (!signal.aborted) listView.removeAttribute("aria-busy");
    }
  }

  async function loadDetail(id) {
    detailRequest?.abort();
    detailRequest = new AbortController();
    const signal = detailRequest.signal;
    const status = get("requirementDetailStatus");
    const retry = get("retryRequirementDetail");
    const card = get("requirementDetailCard");
    status.textContent = "正在读取需求…";
    retry.hidden = card.hidden = true;
    try {
      const item = await api(endpoint("/detail", id), { signal });
      if (signal.aborted) return;
      const header = document.createElement("header");
      header.className = "requirement-record-meta";
      const meta = document.createElement("div");
      meta.className = "requirement-detail-meta";
      appendCell(meta, requirementStatus(item), requirementStatusClass(item));
      appendCell(meta, "更新于 " + timeFormat.format(new Date(item.updatedAt)), "phase");
      if (item.taskId && item.taskStatus) {
        const { phase, status: [statusLabel] } = describeTask(item);
        const description = [phase, statusLabel].filter(Boolean).join(" · ") || "已关联";
        meta.append(link("打开任务 · " + description, "#/tasks/" + encodeURIComponent(item.taskId)));
      }
      if (item.taskId && !item.taskStatus) appendCell(meta, "任务已删除", "phase");
      header.append(meta, requirementActions(item));
      fillForm(item);
      form.querySelector(".requirement-record-meta")?.remove();
      fieldsByName.get("title").after(header);
      card.replaceChildren(form);
      card.hidden = false;
      status.textContent = "";
    } catch (error) {
      if (signal.aborted) return;
      status.textContent = error.message;
      retry.hidden = false;
    }
  }

  function fieldInput(name) {
    return name === "body" ? form.querySelector(".requirement-editor") : form.elements.namedItem(name);
  }

  function showField(name, editable) {
    if (name === "body") {
      editor.setEditable(editable);
      return;
    }
    const field = fieldsByName.get(name);
    const display = field.querySelector(".requirement-field-value");
    const input = fieldInput(name);
    display.hidden = editable;
    input.hidden = !editable;
    if (name === "iterationId") iterationHint.hidden = !editable;
    if (editable) return;
    if (name === "priority") {
      appendPriority(display, input.value, "未设置");
    } else {
      const value = name === "iterationId" ? iterationSelect.selectedOptions[0]?.text
        : name === "dueDate" ? input.value.replace("T", " ") : input.value;
      display.textContent = value || "未填写";
    }
  }

  function selectField(name, focus = true, autoSave = true) {
    if (name === activeField || (name && closingDetail)) return;
    const scrollTop = name === "body" ? detailView.scrollTop : undefined;
    const previous = activeField;
    if (previous === "body") editor.closeMenu();
    if (previous) showField(previous, false);
    activeField = name;
    if (previous && autoSave) void saveDetail();
    if (!name) return;
    showField(name, true);
    if (!focus) return;
    if (name === "body") {
      editor.focus({ preventScroll: true });
      detailView.scrollTop = scrollTop;
    } else {
      const input = fieldInput(name);
      input.focus();
      if (name === "iterationId") {
        try { input.showPicker?.(); } catch {}
      }
      if (name === "dueDate") {
        try { input.showPicker?.(); } catch {}
      }
    }
  }

  const fieldIcons = {
    sourceUrl: documentLinkIcon,
    dingTalkProjectUrl: projectHammerIcon,
    iterationId: "M7 3v4m10-4v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 10 2 2 4-4",
    priority: "M5 21V4m0 1c5-5 9 4 15 0v10c-6 4-10-5-15 0",
    dueDate: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm3-2v4m8-4v4M3 10h18",
  };
  for (const [name, field] of fieldsByName) {
    if (fieldIcons[name]) field.querySelector("label").prepend(actionIcon(fieldIcons[name]));
    if (name === "body") {
      const body = get("requirementBody");
      body.addEventListener("click", (event) => {
        if (body.isContentEditable || event.target.closest("a, button, [data-image-preview]")) return;
        selectField(name);
        if (body.isContentEditable && event.detail > 0) editor.positionCaret(event);
      });
      body.addEventListener("keydown", (event) => {
        if (event.target !== body || body.isContentEditable || !["Enter", " "].includes(event.key)) return;
        event.preventDefault();
        selectField(name);
      });
      continue;
    }
    field.querySelector(".requirement-field-value").addEventListener("click", () => selectField(name));
  }
  let pointerField;
  detailView.addEventListener("pointerdown", (event) => {
    if (event.button === 0) pointerField = event.target.closest("[data-requirement-field]");
  });
  detailView.addEventListener("click", (event) => {
    const field = event.target.closest("[data-requirement-field]");
    if (!field && (event.detail === 0 || pointerField === null)) selectField(undefined);
    pointerField = undefined;
  });

  function fillForm(item) {
    editing = item?.id || "";
    activeField = undefined;
    form.reset();
    iterationOptionsRequest?.abort();
    iterationSelect.replaceChildren(new Option("未归属迭代", ""));
    if (item?.iterationId) iterationSelect.add(new Option(item.iterationName || item.iterationId, item.iterationId));
    iterationSelect.value = item?.iterationId || "";
    iterationSelect.disabled = false;
    iterationHint.textContent = "";
    formError.hidden = true;
    form.classList.toggle("requirement-inline-form", Boolean(editing));
    get("requirementDialogTitle").hidden = Boolean(editing);
    for (const name of inputNames) form.elements.namedItem(name).value = item?.[name] || "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(item?.dueDate || "")) deadline.value = item.dueDate + "T00:00";
    editor.reset(item);
    editSession = item ? { id: item.id, item, saved: JSON.stringify(formInput(item)), pending: Promise.resolve() } : undefined;
    get("requirementCreateActions").hidden = Boolean(item);
    for (const name of fieldsByName.keys()) showField(name, !editing);
    void loadIterationOptions();
  }

  let iterationOptionsRequest;
  async function loadIterationOptions() {
    iterationOptionsRequest?.abort();
    const request = iterationOptionsRequest = new AbortController();
    const current = editing ? iterationSelect.value : filter.iterationId || "";
    const existing = iterationSelect.selectedOptions[0]?.text;
    const save = get("saveRequirement");
    const creating = !editing;
    if (creating) save.disabled = true;
    iterationHint.textContent = "正在读取迭代…";
    try {
      const { list } = await api("/api/iterations", { signal: request.signal });
      if (request.signal.aborted) return;
      const selection = creating ? current : iterationSelect.value;
      iterationSelect.replaceChildren(new Option("未归属迭代", ""));
      for (const item of list) iterationSelect.add(new Option(item.name, item.id));
      const matched = list.some((item) => item.id === selection);
      if (selection && !matched && !creating) iterationSelect.add(new Option(existing || selection, selection));
      iterationSelect.value = matched || !creating ? selection : "";
      iterationHint.textContent = selection && !matched ? "原迭代已不存在，可选择其他迭代。" : "";
      if (!creating && activeField !== "iterationId") showField("iterationId", false);
    } catch {
      if (!request.signal.aborted) iterationHint.textContent = "无法读取迭代列表，可重新打开弹窗重试。";
    } finally {
      if (creating && iterationOptionsRequest === request) save.disabled = false;
    }
  }

  function openEditor() {
    if (iterationPage) return;
    form.querySelector(".requirement-record-meta")?.remove();
    dialog.append(form);
    fillForm();
    dialog.showModal();
    form.elements.title.focus();
  }

  function openDeleteDialog(item) {
    deletingID = item.id;
    deleteError.hidden = true;
    const linked = item.taskId ? "已关联的开发任务会保留。" : "";
    get("deleteRequirementDescription").textContent = `确定删除「${item.title}」？删除后无法恢复。${linked}`;
    deleteDialog.showModal();
    cancelDelete.focus();
  }

  cancelDelete.addEventListener("click", () => deleteDialog.close());
  deleteDialog.addEventListener("cancel", (event) => {
    if (cancelDelete.disabled) event.preventDefault();
  });
  get("deleteRequirementForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const id = deletingID;
    const origin = location;
    if (!id || origin === undefined) return;
    void runButtonRequest(confirmDelete, async () => {
      cancelDelete.disabled = true;
      deleteError.hidden = true;
      try {
        await api(endpoint("/detail", id), { method: "DELETE" });
        if (location !== origin || deletingID !== id || !deleteDialog.open) return;
        deleteDialog.close();
        if (detailView.open && detailID === id) detailView.close();
        await loadList();
      } catch (error) {
        if (location !== origin || deletingID !== id || !deleteDialog.open) return;
        deleteError.textContent = error.message;
        deleteError.hidden = false;
      } finally {
        cancelDelete.disabled = false;
      }
    });
  });

  get("newRequirement").addEventListener("click", () => openEditor());
  get("emptyNewRequirement").addEventListener("click", () => openEditor());
  dialog.addEventListener("close", () => {
    if (!dialog.open) iterationOptionsRequest?.abort();
  });
  iterationSelect.addEventListener("change", () => {
    if (editing && activeField === "iterationId") selectField(undefined);
  });
  detailView.addEventListener("close", () => {
    if (!detailView.open && editing) iterationOptionsRequest?.abort();
  });
  get("closeNewRequirement").addEventListener("click", () => dialog.close());
  form.noValidate = true;

  function formInput(item) {
    const input = { ...Object.fromEntries(new FormData(form)), ...editor.value() };
    if (item?.dingTalkUrl) input.dingTalkUrl = item.dingTalkUrl;
    return input;
  }

  function validateInput(input) {
    for (const name of inputNames) {
      const field = fieldInput(name);
      if (!field.validity.valid) return { name, message: field.validationMessage };
    }
    if (!input.title.trim()) return { name: "title", message: "请输入需求标题" };
    if (!input.body.trim()) return { name: "body", message: "请输入需求正文" };
    return null;
  }

  function showFormError(message) {
    formError.textContent = message;
    formError.hidden = !message;
  }

  async function saveDetail() {
    const session = editSession;
    if (!session || session.id !== detailID) return null;
    await editor.whenReady();
    if (session !== editSession || session.id !== detailID) return null;
    const input = formInput(session.item);
    const serialized = JSON.stringify(input);
    const invalid = validateInput(input);
    const save = session.pending.then(async () => {
      if (serialized === session.saved) {
        if (session === editSession) showFormError("");
        return session.item;
      }
      if (invalid) {
        if (session === editSession) showFormError("未能自动保存。 " + invalid.message);
        return null;
      }
      try {
        const update = { ...input };
        if ((session.item.iterationId || "") === input.iterationId) delete update.iterationId;
        await api(endpoint("/detail", session.id), { method: "PATCH", body: JSON.stringify(update) });
        session.saved = serialized;
        session.item = { ...session.item, ...input };
        if (session === editSession && detailView.open && detailID === session.id) {
          showFormError("");
          const source = form.querySelector('.requirement-record-meta a[aria-label="打开原始需求文档"]');
          const updatedSource = documentAction(session.item.sourceUrl);
          if (source && updatedSource) source.replaceWith(updatedSource);
          else if (source) source.remove();
          else if (updatedSource) form.querySelector(".requirement-record-meta .requirement-actions")?.prepend(updatedSource);
          const project = form.querySelector('.requirement-record-meta a[aria-label="打开钉钉项目"]');
          const updatedProject = sourceLink(session.item.dingTalkProjectUrl);
          if (updatedProject) { updatedProject.className = "requirement-icon-action"; updatedProject.title = "打开钉钉项目"; updatedProject.setAttribute("aria-label", "打开钉钉项目"); updatedProject.append(actionIcon(projectHammerIcon)); }
          if (project && updatedProject) project.replaceWith(updatedProject);
          else if (project) project.remove();
          else if (updatedProject) form.querySelector(".requirement-record-meta .requirement-actions")?.prepend(updatedProject);
        }
        if (location) void loadList();
        return session.item;
      } catch (error) {
        if (session === editSession && detailView.open) showFormError("自动保存失败。 " + error.message);
        return null;
      }
    });
    session.pending = save;
    return save;
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (editing) {
      selectField(undefined, false, false);
      void saveDetail();
      return;
    }
    if (!dialog.open || get("saveRequirement").disabled) return;
    void runButtonRequest(get("saveRequirement"), async () => {
      await editor.whenReady();
      if (!dialog.open || editing) return;
      const input = formInput();
      const invalid = validateInput(input);
      if (invalid) {
        showFormError(invalid.message);
        if (invalid.name === "body") editor.focus();
        else fieldInput(invalid.name).focus();
        return;
      }
      showFormError("");
      try {
        await api(endpoint(), { method: "POST", body: JSON.stringify(input) });
        if (!dialog.open || editing) return;
        dialog.close();
        filter.status = "all";
        filter.keyword = "";
        filter.page = 1;
        statusSelect.value = "all";
        nameSearch.value = "";
        setStatusRoute("all", filter.iterationId, iterationPage);
        await loadList();
      } catch (error) {
        if (dialog.open && !editing) showFormError(error.message);
      }
    });
  });

  statusSelect.addEventListener("change", () => {
    filter.status = statusSelect.value;
    filter.page = 1;
    setStatusRoute(filter.status, filter.iterationId, iterationPage);
    void loadList();
  });
  nameSearch.addEventListener("input", () => {
    clearTimeout(searchTimer);
    request?.abort();
    filter.keyword = nameSearch.value.trim();
    filter.page = 1;
    searchTimer = setTimeout(loadList, 180);
  });
  get("requirementListFilters").addEventListener("submit", (event) => {
    event.preventDefault();
    filter.keyword = nameSearch.value.trim();
    filter.page = 1;
    void loadList();
  });
  pageSizeSelect.addEventListener("change", () => {
    filter.pageSize = Number(pageSizeSelect.value);
    filter.page = 1;
    localStorage.setItem("workflow.requirementPageSize", pageSizeSelect.value);
    void loadList();
  });
  pages.addEventListener("click", (event) => {
    const button = event.target.closest("[data-page-number]");
    if (!button || listView.hasAttribute("aria-busy") ||
        renderedQuery !== new URLSearchParams(filter).toString() ||
        Number(button.dataset.pageNumber) === filter.page) return;
    filter.page = Number(button.dataset.pageNumber);
    void loadList();
  });
  get("retryRequirementList").addEventListener("click", () => loadList());
  get("retryRequirementDetail").addEventListener("click", () => { if (detailID) void loadDetail(detailID); });
  return { show, leave, reload: loadList };
}
