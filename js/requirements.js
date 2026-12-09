import { runButtonRequest } from "./request-button.js";

const priorityLabels = { high: "P0", normal: "P1", low: "P2" };
const inputNames = ["title", "body", "sourceUrl", "priority", "dueDate"];
const timeFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });

export function requirementViews({ api, navigate, createTask, describeTask, positionLiquidSelection, renderNumberedPages, timeAgo }) {
  const get = (id) => document.getElementById(id);
  const listView = get("requirementsListView");
  const detailView = get("requirementDetailView");
  const dialog = get("requirementDialog");
  const form = get("requirementForm");
  const formError = get("requirementFormError");
  const deleteDialog = get("deleteRequirementDialog");
  const deleteError = get("deleteRequirementError");
  const cancelDelete = get("cancelDeleteRequirement");
  const confirmDelete = get("confirmDeleteRequirement");
  const statusSelect = get("requirementStatusFilter");
  const nameSearch = get("requirementNameSearch");
  const pages = get("requirementPages");
  const pageSizeSelect = get("requirementPageSize");
  let location;
  let request;
  let searchTimer;
  let renderedQuery;
  let editing;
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

  function requirementActions(item, fromList = false) {
    const actions = document.createElement("div");
    actions.className = "requirement-actions";
    const source = fromList && sourceLink(item.sourceUrl);
    if (source) {
      source.className = "requirement-icon-action";
      source.title = "打开原始链接";
      source.setAttribute("aria-label", "打开原始链接");
      source.append(actionIcon("m9 12 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l8-8m-1 11 6-6"));
      actions.append(source);
    }
    if (item.taskId) return actions;

    function withDetail(handler) {
      if (!fromList) return () => handler(item);
      return (event) => {
        const button = event.currentTarget;
        void runButtonRequest(button, async () => {
          try {
            const fullItem = await api(endpoint("/detail", item.id));
            if (location !== "" || !button.isConnected || dialog.open || deleteDialog.open ||
                document.querySelector("#createDialog").open) return;
            if (fullItem.taskId) {
              await loadList();
              return;
            }
            handler(fullItem);
          } catch (error) {
            if (location !== "" || !button.isConnected) return;
            get("requirementListErrorMessage").textContent = error.message;
            get("requirementListError").hidden = false;
          }
        });
      };
    }

    const start = iconAction("创建开发任务", "M7 4 20 12 7 20Z", withDetail(createTask));
    start.classList.add("requirement-start-icon");
    start.dataset.requestKey = "start-requirement-" + item.id;
    const edit = iconAction("编辑需求", "m4 16-1 5 5-1L20 8a2.8 2.8 0 0 0-4-4L4 16Zm10-10 4 4", withDetail(openEditor));
    edit.dataset.requestKey = "edit-requirement-" + item.id;
    const remove = iconAction("删除需求", "M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7m4 4v6m4-6v6", () => openDeleteDialog(item));
    remove.classList.add("requirement-delete-icon");
    actions.append(start, edit, remove);
    return actions;
  }

  function newRequest() {
    request?.abort();
    request = new AbortController();
    return request.signal;
  }

  function show(id = "") {
    location = id;
    listView.hidden = Boolean(id);
    detailView.hidden = !id;
    positionSelections();
    return id ? loadDetail(id) : loadList();
  }

  function leave() {
    request?.abort();
    clearTimeout(searchTimer);
    listView.removeAttribute("aria-busy");
    location = undefined;
    if (dialog.open) dialog.close();
    if (deleteDialog.open) deleteDialog.close();
  }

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

  function requirementStatus(item) {
    return item.taskId ? "已转开发" : "待处理";
  }

  function renderRow(item) {
    const path = "#/requirements/" + encodeURIComponent(item.id);
    const row = document.createElement("div");
    row.className = "task-row";
    row.addEventListener("click", (event) => {
      if (!event.target.closest("a, button") && !window.getSelection()?.toString()) void navigate(path);
    });
    const title = link(item.title, path);
    title.className = "task-name";
    appendCell(row, "").append(title);
    appendCell(row, priorityLabels[item.priority], "phase");
    const statusCell = appendCell(row, "");
    appendCell(statusCell, requirementStatus(item), item.taskId ? "state done" : "state waiting");
    appendCell(row, item.dueDate || "—", "phase");
    appendCell(row, timeAgo(item.createdAt), "time").title = timeFormat.format(new Date(item.createdAt));
    row.append(requirementActions(item, true));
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
      emptyNew.hidden = emptyIcon.hidden = emptyDescription.hidden = Boolean(result.list.length);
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
    const signal = newRequest();
    const status = get("requirementDetailStatus");
    const retry = get("retryRequirementDetail");
    const card = get("requirementDetailCard");
    status.textContent = "";
    retry.hidden = card.hidden = true;
    try {
      const item = await api(endpoint("/detail", id), { signal });
      if (signal.aborted) return;
      const header = document.createElement("header");
      const title = document.createElement("h2");
      title.textContent = item.title;
      header.append(title);
      if (!item.taskId) header.append(requirementActions(item));
      const fields = document.createElement("dl");
      for (const [name, value] of [
        ["需求状态", requirementStatus(item)],
        ["优先级", priorityLabels[item.priority] || "未设置"],
        ["截止日期", item.dueDate || "未设置"],
        ["更新时间", timeFormat.format(new Date(item.updatedAt))],
      ]) {
        const label = document.createElement("dt");
        const detail = document.createElement("dd");
        label.textContent = name;
        detail.textContent = value;
        fields.append(label, detail);
      }
      if (item.taskId) {
        const label = document.createElement("dt");
        const detail = document.createElement("dd");
        label.textContent = "开发任务";
        const { phase, status: [statusLabel] } = describeTask(item);
        const description = [phase, statusLabel].filter(Boolean).join(" · ") || "已关联";
        detail.append(link("打开任务 · " + description, "#/tasks/" + encodeURIComponent(item.taskId)));
        fields.append(label, detail);
      }
      const source = sourceLink(item.sourceUrl);
      if (source) {
        const label = document.createElement("dt");
        const detail = document.createElement("dd");
        label.textContent = "原始链接";
        source.textContent = "打开原始需求";
        detail.append(source);
        fields.append(label, detail);
      }
      const body = document.createElement("div");
      body.className = "requirement-body";
      body.textContent = item.body;
      card.replaceChildren(header, fields, body);
      card.hidden = false;
      status.textContent = "";
    } catch (error) {
      if (signal.aborted) return;
      status.textContent = error.message;
      retry.hidden = false;
    }
  }

  function openEditor(item) {
    editing = item?.id || "";
    form.reset();
    formError.hidden = true;
    get("requirementDialogTitle").textContent = editing ? "编辑需求" : "新建需求";
    for (const name of inputNames) form.elements.namedItem(name).value = item?.[name] || "";
    dialog.showModal();
    form.elements.title.focus();
  }

  function openDeleteDialog(item) {
    deletingID = item.id;
    deleteError.hidden = true;
    get("deleteRequirementDescription").textContent = `确定删除「${item.title}」？删除后无法恢复。`;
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
        if (origin) await navigate("#/requirements", { replace: true });
        else await loadList();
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
  get("cancelRequirement").addEventListener("click", () => dialog.close());
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const id = editing;
    const input = Object.fromEntries(new FormData(form));
    const route = location;
    void runButtonRequest(get("saveRequirement"), async () => {
      formError.hidden = true;
      try {
        const item = await api(endpoint(id ? "/detail" : "", id), {
          method: id ? "PATCH" : "POST", body: JSON.stringify(input),
        });
        if (route !== location || !dialog.open) return;
        dialog.close();
        if (id && route) await loadDetail(id);
        else if (id) await loadList();
        else await navigate("#/requirements/" + encodeURIComponent(item.id));
      } catch (error) {
        if (route !== location || !dialog.open) return;
        formError.textContent = error.message;
        formError.hidden = false;
      }
    });
  });

  statusSelect.addEventListener("change", () => {
    filter.status = statusSelect.value;
    filter.page = 1;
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
  get("retryRequirementDetail").addEventListener("click", () => loadDetail(location));
  return { show, leave };
}
