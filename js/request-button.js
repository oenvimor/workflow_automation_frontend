const pending = new Set();

function renderPending(button) {
  const active = pending.has(button.dataset.requestKey);
  button.toggleAttribute("data-request-pending", active);
  if (active) {
    button.setAttribute("aria-busy", "true");
    button.setAttribute("aria-disabled", "true");
  } else {
    button.removeAttribute("aria-busy");
    button.removeAttribute("aria-disabled");
  }
}

export function trackRequestButton(button, key = button?.id) {
  if (!button || !key) return;
  button.dataset.requestKey = key;
  renderPending(button);
}

export function isButtonRequestPending(key) {
  return pending.has(key);
}

export async function runButtonRequest(button, request) {
  if (!button) return request();
  const key = button.dataset.requestKey || button.id;
  if (!key || pending.has(key)) return;
  trackRequestButton(button, key);
  pending.add(key);
  renderPending(button);
  try {
    return await request();
  } finally {
    pending.delete(key);
    renderPending(button);
    document.querySelectorAll("[data-request-key]").forEach((current) => {
      if (current.dataset.requestKey === key) renderPending(current);
    });
  }
}

document.addEventListener("click", (event) => {
  if (event.target.closest?.("[data-request-pending]")) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}, true);
