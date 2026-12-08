const copyIcon = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><rect x="2" y="5" width="9" height="9" rx="1.8"/><path d="M5 5V3.8A1.8 1.8 0 0 1 6.8 2h5.4A1.8 1.8 0 0 1 14 3.8v5.4A1.8 1.8 0 0 1 12.2 11H11"/></svg>';

export function copyButton(label, className) {
  return `<button type="button" class="copy-button ${className}" data-copy aria-label="${label}" title="${label}">${copyIcon}</button>`;
}

export function codeBlock(preHTML) {
  return `<div class="copyable-code">${copyButton("复制代码", "copy-code")}${preHTML}</div>`;
}

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // The clipboard API can be unavailable or denied, especially over HTTP.
  }

  const input = document.createElement("textarea");
  input.value = text;
  input.readOnly = true;
  input.style.cssText = "position:fixed;left:-9999px;top:0";
  const focused = document.activeElement;
  (button.closest("dialog") || document.body).append(input);
  try {
    input.select();
    if (!document.execCommand("copy")) throw new Error("Copy failed");
  } finally {
    input.remove();
    focused?.focus({ preventScroll: true });
  }
}

const feedbackTimers = new WeakMap();
document.addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-copy]");
  if (!button) return;
  const text = button.closest(".conversation-meta")?.dataset.copyText ??
    button.closest(".copyable-code")?.querySelector("pre")?.textContent;
  clearTimeout(feedbackTimers.get(button));
  try {
    if (!text) throw new Error("Empty clipboard source");
    await copyText(text, button);
    button.dataset.feedback = "已复制";
  } catch {
    button.dataset.feedback = "复制失败";
  }
  button.setAttribute("aria-label", button.dataset.feedback);
  feedbackTimers.set(button, setTimeout(() => {
    delete button.dataset.feedback;
    button.setAttribute("aria-label", button.title);
  }, 1500));
});
