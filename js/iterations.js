import { runButtonRequest } from "./request-button.js";

export function iterationView({ api, onSelect, onRequirementsChanged }) {
  const get = (id) => document.getElementById(id);
  const manager = get("manageIterationsDialog");
  const picker = get("iterationPicker");
  const list = get("iterationRows");
  const dialog = get("iterationDialog");
  const removeDialog = get("deleteIterationDialog");
  let request;
  let selected;
  let currentIteration = "";

  function error(element, message) {
    element.textContent = message;
    element.hidden = !message;
  }

  function render(items) {
    list.replaceChildren(...items.map((item) => {
      const row = document.createElement("li");
      const name = document.createElement("span");
      name.className = "iteration-name";
      name.textContent = item.name;
      const count = document.createElement("span");
      count.className = "phase";
      count.textContent = item.requirementCount + " 条需求";
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "button archive-button";
      remove.textContent = "删除";
      remove.setAttribute("aria-label", "删除迭代 " + item.name);
      remove.addEventListener("click", () => {
        selected = item.id;
        get("deleteIterationDescription").textContent = "删除「" + item.name + "」后，所属需求将变为未归属迭代，需求和关联任务仍会保留。";
        error(get("deleteIterationError"), "");
        removeDialog.showModal();
      });
      row.append(name, count, remove);
      return row;
    }));
    picker.replaceChildren(new Option("全部迭代", ""), ...items.map((item) => new Option(item.name, item.id)));
    if (currentIteration && !items.some((item) => item.id === currentIteration)) {
      picker.add(new Option("迭代已不存在", currentIteration));
    }
    picker.value = currentIteration;
    get("iterationEmpty").hidden = items.length !== 0;
  }

  async function load(iterationId = currentIteration) {
    currentIteration = iterationId;
    request?.abort();
    const current = request = new AbortController();
    error(get("iterationError"), "");
    list.setAttribute("aria-busy", "true");
    try {
      const { list: items } = await api("/api/iterations", { signal: current.signal });
      if (current.signal.aborted) return null;
      render(items);
      return items;
    } catch (failure) {
      if (!current.signal.aborted) error(get("iterationError"), failure.message);
      return null;
    } finally {
      if (request === current) list.removeAttribute("aria-busy");
    }
  }

  picker.addEventListener("change", () => onSelect(picker.value));
  get("manageIterations").addEventListener("click", () => {
    manager.showModal();
    void load();
  });
  get("closeManageIterations").addEventListener("click", () => manager.close());

  function openCreateDialog() {
    get("iterationForm").reset();
    error(get("iterationFormError"), "");
    dialog.showModal();
  }
  get("newIteration").addEventListener("click", openCreateDialog);
  get("emptyNewIteration").addEventListener("click", openCreateDialog);
  get("cancelIteration").addEventListener("click", () => dialog.close());
  get("cancelDeleteIteration").addEventListener("click", () => removeDialog.close());

  function submit(form, button, host, errorID, operation) {
    get(form).addEventListener("submit", (event) => {
      event.preventDefault();
      void runButtonRequest(get(button), async () => {
        error(get(errorID), "");
        try {
          await operation();
          if (host.open) host.close();
          if (!get("iterationsPage").classList.contains("hidden")) {
            if (host === removeDialog && selected === currentIteration) onSelect("");
            else {
              await load();
              if (host === removeDialog) onRequirementsChanged();
            }
          }
        } catch (failure) {
          if (host.open) error(get(errorID), failure.message);
        }
      });
    });
  }

  submit("iterationForm", "saveIteration", dialog, "iterationFormError", () => api("/api/iterations", {
    method: "POST", body: JSON.stringify({ name: get("iterationName").value }),
  }));
  submit("deleteIterationForm", "confirmDeleteIteration", removeDialog, "deleteIterationError", () => api(
    "/api/iterations?" + new URLSearchParams({ iterationId: selected }), { method: "DELETE" },
  ));
  return {
    load,
    setSelection(id) {
      currentIteration = picker.value = id;
    },
    leave() {
      request?.abort();
      if (dialog.open) dialog.close();
      if (removeDialog.open) removeDialog.close();
      if (manager.open) manager.close();
      error(get("iterationError"), "");
    },
  };
}
