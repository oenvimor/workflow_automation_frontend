const imageReference = /!\[([^\]\r\n]*)\]\(requirement-image:([a-f0-9-]{36})\)/g;
const imageDataURL = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

const imageSizeLimit = 5 * 1024 * 1024;
const bodyImageSizeLimit = 10 * 1024 * 1024;
const imageCountLimit = 4;
const supportedImageTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

function dataImageSize(url) {
  const encoded = url.length - url.indexOf(",") - 1;
  const padding = url.endsWith("==") ? 2 : url.endsWith("=") ? 1 : 0;
  return Math.floor(encoded * 3 / 4) - padding;
}

async function shrinkImage(blob, limit) {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  try {
    let scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 8; attempt++, scale *= 0.7) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const compressed = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.86));
      if (compressed?.size && compressed.size <= limit) return compressed;
      if (canvas.width === 1 && canvas.height === 1) break;
    }
    return null;
  } finally {
    bitmap.close();
  }
}

// Store spans in Markdown cells so existing requirement bodies need no schema change.
const spanMarker = /^\{\{requirement-cell:(\d+)x(\d+)\}\}/;
const coveredCell = "{{requirement-cell:covered}}";
const richCell = "{{requirement-cell:rich}}";
const cellBreak = "{{requirement-cell:line}}";

function tableGrid(table) {
  const rows = [...table.rows];
  const grid = rows.map(() => []);
  const cells = [];
  for (const [row, tr] of rows.entries()) {
    let column = 0;
    for (const cell of tr.cells) {
      while (grid[row][column]) column++;
      const height = Math.min(cell.rowSpan || rows.length, rows.length - row);
      const width = cell.colSpan;
      const entry = { cell, row, column, height, width };
      cells.push(entry);
      for (let y = row; y < row + height; y++) {
        for (let x = column; x < column + width; x++) grid[y][x] = entry;
      }
      column += width;
    }
  }
  return { grid, cells, width: grid.reduce((max, row) => Math.max(max, row.length), 0) };
}

function writeTable(table, cells, count) {
  const section = document.createElement("tbody");
  const rows = Array.from({ length: count }, () => section.insertRow());
  cells.sort((a, b) => a.row - b.row || a.column - b.column);
  for (const { cell, row, height, width } of cells) {
    cell.rowSpan = height;
    cell.colSpan = width;
    rows[row].append(cell);
  }
  table.replaceChildren(section);
}

function restoreTableSpans(table) {
  let hasSpans = false;
  const cells = [];
  const rows = [...table.rows];
  for (const [row, tr] of rows.entries()) {
    for (const [column, cell] of [...tr.cells].entries()) {
      const text = cell.firstChild;
      if (cell.textContent === coveredCell) {
        hasSpans = true;
        continue;
      }
      const match = text?.nodeType === Node.TEXT_NODE && text.data.match(spanMarker);
      if (match) {
        hasSpans = true;
        text.deleteData(0, match[0].length);
      }
      cells.push({
        cell, row, column,
        height: match ? Math.max(1, Math.min(Number(match[1]), rows.length - row)) : 1,
        width: match ? Math.max(1, Math.min(Number(match[2]), tr.cells.length - column)) : 1,
      });
    }
  }
  if (hasSpans) writeTable(table, cells, rows.length);
}

function renderCellContent(cell, content, renderMarkdown) {
  const lines = content.split("\n");
  const listItem = /^( *)(-|\d+\.) (.*)$/;
  const fragment = document.createElement("template");
  const appendMarkdown = (target, markdown) => {
    fragment.innerHTML = renderMarkdown(markdown);
    const soleParagraph = target.tagName === "LI" && fragment.content.childElementCount === 1 &&
      fragment.content.firstElementChild.tagName === "P";
    target.append(...(soleParagraph ? fragment.content.firstElementChild.childNodes : fragment.content.childNodes));
  };
  let index = 0;
  function appendList(target, depth) {
    let list;
    let item;
    while (index < lines.length) {
      const match = lines[index].match(listItem);
      if (!match || match[1].length < depth) break;
      if (match[1].length > depth && item) {
        appendList(item, match[1].length);
        continue;
      }
      const tag = match[2] === "-" ? "UL" : "OL";
      if (list?.tagName !== tag) {
        list = document.createElement(tag);
        target.append(list);
      }
      item = document.createElement("li");
      appendMarkdown(item, match[3]);
      list.append(item);
      index++;
    }
  }
  cell.replaceChildren();
  while (index < lines.length) {
    const match = lines[index].match(listItem);
    if (match) {
      appendList(cell, match[1].length);
      continue;
    }
    const start = index++;
    while (index < lines.length && !listItem.test(lines[index])) index++;
    appendMarkdown(cell, lines.slice(start, index).join("\n"));
  }
}

const richTags = new Set(["P", "DIV", "SPAN", "BR", "HR", "B", "STRONG", "I", "EM", "U", "S", "DEL",
  "SUB", "SUP", "CODE", "PRE", "UL", "OL", "LI", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6",
  "A", "TABLE", "CAPTION", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD"]);
const ignoredRichTags = new Set(["SCRIPT", "STYLE", "TEMPLATE", "IFRAME", "OBJECT", "SVG", "MATH", "HEAD", "BUTTON"]);
const richStyles = ["color", "background-color", "font-family", "font-size", "font-weight", "font-style",
  "text-decoration-line", "text-align", "vertical-align", "white-space", "letter-spacing", "line-height",
  "list-style-type", "padding-left", "margin-left", "text-indent"];

function copyRichNode(node, target, copyImage) {
  if (node.nodeType === Node.TEXT_NODE) {
    target.append(node.textContent);
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  if (copyImage(node, target) || ignoredRichTags.has(node.tagName)) return;
  const tag = node.tagName;
  const element = richTags.has(tag) ? document.createElement(tag) : null;
  if (element) {
    for (const property of richStyles) {
      const value = node.style?.getPropertyValue(property);
      if (value && !/[();]/.test(value.replace(/^(?:rgba?|hsla?)\([\d.,% /+-]+\)$/i, ""))) {
        element.style.setProperty(property, value);
      }
    }
    if (tag === "A") {
      const href = node.getAttribute("href") || "";
      if (/^(https?:\/\/|mailto:)/i.test(href)) {
        element.setAttribute("href", href);
        element.target = "_blank";
        element.rel = "noopener noreferrer";
      }
    }
    if (node.matches("td, th")) {
      if (node.colSpan !== 1) element.colSpan = node.colSpan;
      if (node.rowSpan !== 1) element.rowSpan = node.rowSpan;
    }
    if (tag === "OL" && node.hasAttribute("start")) element.start = node.start;
    if (tag === "LI" && node.hasAttribute("value")) element.value = node.value;
    if (node.classList.contains("markdown-table")) element.className = "markdown-table";
    for (const align of ["left", "right", "center"]) {
      if (node.classList.contains("align-" + align)) element.classList.add("align-" + align);
    }
    target.append(element);
  }
  const parent = element || target;
  for (const child of node.childNodes) copyRichNode(child, parent, copyImage);
  if (tag === "TABLE" && element && !element.parentElement?.closest(".markdown-table, table")) {
    const wrapper = document.createElement("div");
    wrapper.className = "markdown-table";
    element.replaceWith(wrapper);
    wrapper.append(element);
  }
}

function richFragment(root, copyImage) {
  const fragment = document.createDocumentFragment();
  for (const child of root.childNodes) copyRichNode(child, fragment, copyImage);
  return fragment;
}

export function renderRequirementContent(target, body, images, renderMarkdown) {
  const richContents = [];
  const markdown = (body || "").split("\n").map((line) => {
    if (!line.trimStart().startsWith("|") || !line.includes(richCell)) return line;
    return line.split(/(?<!\\)\|/).map((cell) => {
      const marker = cell.indexOf(richCell);
      if (marker < 0) return cell;
      const prefix = cell.slice(0, marker);
      if (prefix.trim() && !spanMarker.test(prefix.trim())) return cell;
      const content = cell.slice(marker + richCell.length).trim();
      const index = richContents.push(content.replaceAll(cellBreak, "\n").replaceAll("\\|", "|")) - 1;
      return prefix + `{{requirement-cell:content-${index}}} `;
    }).join("|");
  }).join("\n");
  target.innerHTML = renderMarkdown(markdown);
  target.querySelectorAll("table").forEach(restoreTableSpans);
  if (richContents.length) {
    for (const cell of target.querySelectorAll("td, th")) {
      const index = cell.textContent.match(/^\{\{requirement-cell:content-(\d+)\}\}$/)?.[1];
      if (index !== undefined && richContents[index] !== undefined) {
        renderCellContent(cell, richContents[index], renderMarkdown);
      }
    }
  }
  const imagesByID = new Map((images || []).map((image) => [image.id, image]));
  if (!imagesByID.size) return;
  const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    if (node.parentElement.closest("code, pre, a")) continue;
    const content = node.textContent;
    const fragment = document.createDocumentFragment();
    let end = 0;
    for (const match of content.matchAll(imageReference)) {
      const [, label, id] = match;
      const stored = imagesByID.get(id);
      if (!stored || !imageDataURL.test(stored.dataUrl)) continue;
      fragment.append(content.slice(end, match.index));
      const button = document.createElement("button");
      button.type = "button";
      button.className = "image-preview-button";
      button.dataset.imagePreview = "";
      button.setAttribute("aria-label", "放大正文图片");
      const image = document.createElement("img");
      image.src = stored.dataUrl;
      image.alt = label || "正文图片";
      image.dataset.requirementImageId = id;
      if (stored.width) image.style.width = stored.width + "px";
      image.loading = "lazy";
      button.append(image);
      fragment.append(button);
      end = match.index + match[0].length;
    }
    if (end) {
      fragment.append(content.slice(end));
      node.replaceWith(fragment);
    }
  }
}

export function requirementTaskContent(item) {
  const byID = new Map((item.images || []).map((image) => [image.id, image.dataUrl]));
  const images = [];
  const numbers = new Map();
  const body = (item.body || "").replaceAll(cellBreak, " ").replace(/\{\{requirement-cell:(?:\d+x\d+|covered|rich)\}\}/g, "").replace(imageReference, (_, label, id) => {
    const dataURL = byID.get(id);
    if (!dataURL) return label || "图片";
    if (!numbers.has(id)) {
      images.push({ name: label || "正文图片", dataURL });
      numbers.set(id, images.length);
    }
    return `[图片 ${numbers.get(id)}：${label || "正文图片"}]`;
  });
  return { text: [item.title, body].join("\n\n"), images };
}

function requirementPicture(image, item) {
  const picture = document.createElement("span");
  picture.className = "requirement-editor-picture";
  picture.contentEditable = "false";
  picture.dataset.requirementImage = item.id;
  image.draggable = false;
  if (item.width) image.style.width = item.width + "px";
  const frame = document.createElement("span");
  frame.className = "requirement-picture-frame";
  frame.append(image);
  picture.append(frame);
  picture.addEventListener("keydown", (event) => {
    if (event.target !== picture || !picture.hasAttribute("data-image-preview") || !["Enter", " "].includes(event.key)) return;
    event.preventDefault();
    picture.click();
  });
  return { picture, frame };
}

function setPicturePreview(picture, preview) {
  picture.toggleAttribute("data-image-preview", preview);
  if (preview) {
    picture.setAttribute("role", "button");
    picture.setAttribute("aria-label", "放大正文图片");
    picture.tabIndex = 0;
  } else {
    picture.removeAttribute("role");
    picture.removeAttribute("aria-label");
    picture.removeAttribute("tabindex");
  }
  const handle = picture.querySelector(".requirement-image-resize");
  if (handle) handle.hidden = preview;
}

function renderRequirementBody(target, item, images, renderMarkdown, attachImage) {
  if (item?.bodyHtml) {
    const template = document.createElement("template");
    template.innerHTML = item.bodyHtml;
    target.replaceChildren(richFragment(template.content, (node, parent) => {
      if (node.tagName !== "IMG") return false;
      const stored = images.get(node.dataset.requirementImageId);
      if (stored && imageDataURL.test(stored.dataUrl)) {
        const image = document.createElement("img");
        image.src = stored.dataUrl;
        image.alt = node.alt || "图片";
        image.dataset.requirementImageId = stored.id;
        parent.append(attachImage(image, stored));
      } else if (node.alt) parent.append(node.alt);
      return true;
    }));
  } else {
    renderRequirementContent(target, item?.body, [...images.values()], renderMarkdown);
    for (const image of target.querySelectorAll("img[data-requirement-image-id]")) {
      const preview = image.parentElement;
      preview.replaceWith(attachImage(image, images.get(image.dataset.requirementImageId)));
    }
  }
}

function markdownFromEditor(root) {
  const children = (node) => Array.from(node.childNodes, serialize).join("");
  function serialize(node) {
    if (!node) return "";
    if (node.nodeType === Node.TEXT_NODE) return node.textContent.replaceAll("\u00a0", " ");
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const { tagName } = node;
    const imageID = node.dataset.requirementImage;
    if (imageID) {
      const alt = node.querySelector("img").alt.replace(/[\]\r\n]/g, " ");
      return `![${alt}](requirement-image:${imageID})`;
    }
    if (tagName === "TABLE") {
      const { grid, width } = tableGrid(node);
      if (!width) return "";
      const line = (cells) => "| " + cells.join(" | ") + " |";
      const values = (row, y) => Array.from({ length: width }, (_, x) => {
        const entry = row[x];
        if (!entry) return "";
        if (entry.row !== y || entry.column !== x) return coveredCell;
        const prefix = entry.height > 1 || entry.width > 1 ? `{{requirement-cell:${entry.height}x${entry.width}}}` : "";
        const content = children(entry.cell).trim().replace(/(?<!\\)\|/g, "\\|");
        const rich = content.includes("\n") || entry.cell.querySelector("ul, ol");
        return prefix + (rich ? richCell + content.replaceAll("\n", cellBreak) : content);
      });
      const alignments = Array.from({ length: width }, (_, index) => {
        const cell = grid[0][index]?.cell;
        if (cell?.classList.contains("align-center")) return ":---:";
        if (cell?.classList.contains("align-right")) return "---:";
        return "---";
      });
      const rows = grid.map((row, y) => line(values(row, y)));
      rows.splice(1, 0, line(alignments));
      return "\n\n" + rows.join("\n") + "\n\n";
    }
    if (node.classList.contains("copyable-code")) {
      return serialize(node.querySelector("pre")) || "";
    }
    if (tagName === "PRE") return "\n\n```\n" + node.textContent + "\n```\n\n";
    if (tagName === "BR") return "\n";
    const text = children(node);
    if (/^H[1-6]$/.test(tagName)) return "\n\n" + "#".repeat(Number(tagName[1])) + " " + text.trim() + "\n\n";
    if (tagName === "P" || tagName === "DIV") {
      if (node.classList.contains("markdown-table")) return text;
      return "\n" + text + "\n";
    }
    if (tagName === "STRONG" || tagName === "B") return "**" + text + "**";
    if (tagName === "EM" || tagName === "I") return "*" + text + "*";
    if (tagName === "DEL" || tagName === "S") return "~~" + text + "~~";
    if (tagName === "CODE") return "`" + text + "`";
    if (tagName === "A" && node.hasAttribute("href")) return "[" + text + "](" + node.getAttribute("href") + ")";
    if (tagName === "BLOCKQUOTE") return "\n\n" + text.trim().split("\n").map((line) => "> " + line).join("\n") + "\n\n";
    if (tagName === "UL" || tagName === "OL") {
      if (node.closest("td, th")) return "\n\n" + cellList(node, 0) + "\n\n";
      return "\n\n" + [...node.children].map((item, index) =>
        (tagName === "OL" ? `${index + 1}. ` : "- ") + children(item).trim()).join("\n") + "\n\n";
    }
    return text;
  }
  function cellList(list, depth) {
    const indent = "  ".repeat(depth);
    return [...list.children].map((item, index) => {
      const nested = [...item.children].filter((child) => child.matches("ul, ol"));
      const text = [...item.childNodes].filter((child) => !nested.includes(child)).map(serialize)
        .join("").trim().replace(/\n+/g, " ");
      const marker = list.tagName === "OL" ? `${index + 1}. ` : "- ";
      return [indent + marker + text, ...nested.map((child) => cellList(child, depth + 1))].join("\n");
    }).join("\n");
  }
  return children(root).trim();
}

export function requirementEditor(form, renderMarkdown, readAttachments) {
  const body = form.querySelector(".requirement-editable");
  const fileInput = form.querySelector("[data-requirement-image-input]");
  const menu = form.querySelector(".requirement-editor-menu");
  const message = form.querySelector(".requirement-editor-message");
  let history = [];
  let historyIndex = 0;
  let images = new Map();
  let originalBody = "";
  let originalHTML = "";
  let changed = false;
  let selection;
  let revision = 0;
  let pendingMedia = Promise.resolve();

  function queueMedia(action) {
    const marker = revision;
    pendingMedia = pendingMedia.then(() => {
      if (marker === revision) return action();
    }).catch(() => {
      if (marker === revision) notify("无法读取剪贴板或图片内容。");
    });
    return pendingMedia;
  }

  async function whenReady() {
    let pending;
    do {
      pending = pendingMedia;
      await Promise.all([pending, pendingClipboard]);
    } while (pending !== pendingMedia);
  }

  function currentSelection() {
    const selected = document.getSelection();
    if (selected.rangeCount && body.contains(selected.getRangeAt(0).commonAncestorContainer)) {
      return selected.getRangeAt(0);
    }
    return null;
  }

  function insertionRange() {
    const current = currentSelection();
    if (current) return current;
    if (selection && body.contains(selection.commonAncestorContainer)) return selection.cloneRange();
    const range = document.createRange();
    range.selectNodeContents(body);
    range.collapse(false);
    return range;
  }

  function moveCaret(range) {
    selection = range.cloneRange();
    if (!body.isContentEditable || !body.getClientRects().length) return;
    body.focus({ preventScroll: true });
    const selected = document.getSelection();
    selected.removeAllRanges();
    selected.addRange(range);
  }

  function rangeAfterPicture(picture) {
    const range = document.createRange();
    range.setStartAfter(picture);
    range.collapse(true);
    // A trailing break gives the caret a line after a non-editable image.
    let next = picture.nextSibling;
    while (next?.nodeType === Node.TEXT_NODE && !next.textContent) next = next.nextSibling;
    if (!next && body.isContentEditable) picture.after(document.createElement("br"));
    return range;
  }

  function adjacentPicture(range, backward) {
    if (!range?.collapsed) return null;
    const { startContainer, startOffset } = range;
    const sibling = (node) => backward ? node.previousSibling : node.nextSibling;
    let next;
    if (startContainer.nodeType === Node.TEXT_NODE) {
      if (startOffset !== (backward ? 0 : startContainer.length)) return null;
      next = sibling(startContainer);
    } else {
      next = startContainer.childNodes[startOffset - (backward ? 1 : 0)];
    }
    while (next?.nodeType === Node.TEXT_NODE && !next.length) next = sibling(next);
    return next?.nodeType === Node.ELEMENT_NODE && next.matches(".requirement-editor-picture") ? next : null;
  }

  function removePicture(picture) {
    if (!body.isContentEditable || !body.contains(picture)) return;
    const range = document.createRange();
    range.setStartBefore(picture);
    range.collapse(true);
    picture.remove();
    moveCaret(range);
    recordEdit();
  }

  function pictureAtPointer(event) {
    const direct = event.target.closest(".requirement-editor-picture");
    if (direct) return direct;
    const container = event.target;
    if (container !== body && !container.matches("p, div, li, blockquote, td, th")) return null;
    const pictures = [...container.querySelectorAll(".requirement-editor-picture")];
    for (const picture of pictures.reverse()) {
      const rect = picture.getBoundingClientRect();
      if (event.clientY >= rect.top && event.clientY <= rect.bottom && event.clientX >= rect.right) return picture;
    }
    const last = pictures[0];
    if (!last || event.clientY < last.getBoundingClientRect().bottom) return null;
    const tail = document.createRange();
    tail.setStartAfter(last);
    tail.setEnd(container, container.childNodes.length);
    return tail.toString().trim() ? null : last;
  }

  function rangeAtPointer(event) {
    if (!(event instanceof MouseEvent) || (!event.clientX && !event.clientY)) return null;
    const picture = pictureAtPointer(event);
    if (picture) return rangeAfterPicture(picture);
    const point = document.caretPositionFromPoint?.(event.clientX, event.clientY);
    const range = point ? document.createRange() : document.caretRangeFromPoint?.(event.clientX, event.clientY);
    if (point) range.setStart(point.offsetNode, point.offset);
    const targetCell = event.target.closest("td, th");
    if (range && body.contains(range.startContainer) && (!targetCell || targetCell.contains(range.startContainer))) {
      const element = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
      const picture = element?.closest(".requirement-editor-picture");
      if (picture) return rangeAfterPicture(picture);
      range.collapse(true);
      return range;
    }
    if (!targetCell || !body.contains(targetCell)) return null;
    const fallback = document.createRange();
    fallback.selectNodeContents(targetCell);
    fallback.collapse(false);
    return fallback;
  }

  function positionCaret(event) {
    const selected = currentSelection();
    if (selected && !selected.collapsed) return;
    const range = rangeAtPointer(event);
    if (range) moveCaret(range);
  }

  function insert(node) {
    const range = insertionRange();
    range.deleteContents();
    const last = node instanceof DocumentFragment ? node.lastChild : node;
    if (!last) return;
    range.insertNode(node);
    range.setStartAfter(last);
    range.collapse(true);
    moveCaret(range);
    changed = true;
  }

  function setEditable(editable) {
    body.contentEditable = String(editable);
    body.setAttribute("aria-readonly", String(!editable));
    for (const picture of body.querySelectorAll(".requirement-editor-picture")) setPicturePreview(picture, !editable);
  }

  function attachEditorImage(image) {
    const item = images.get(image.dataset.requirementImageId);
    const { picture, frame } = requirementPicture(image, item);
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "requirement-image-resize";
    handle.setAttribute("aria-label", "调整图片大小");
    handle.title = "拖拽调整大小，也可使用左右方向键";

    function resize(width) {
      const cell = picture.closest("td, th");
      const available = cell ? picture.clientWidth : body.clientWidth - 24;
      item.width = Math.max(1, Math.floor(Math.min(1600, available, Math.max(24, width))));
      for (const other of body.querySelectorAll(`img[data-requirement-image-id="${item.id}"]`)) {
        other.style.width = item.width + "px";
      }
    }

    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = image.getBoundingClientRect().width;
      handle.setPointerCapture(event.pointerId);
      const move = (next) => resize(startWidth + next.clientX - startX);
      handle.addEventListener("pointermove", move);
      handle.addEventListener("lostpointercapture", () => {
        handle.removeEventListener("pointermove", move);
        recordEdit();
      }, { once: true });
    });
    handle.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      resize(image.getBoundingClientRect().width + (event.key === "ArrowRight" ? 12 : -12));
      recordEdit();
    });
    frame.append(handle);
    setPicturePreview(picture, !body.isContentEditable);
    return picture;
  }

  function createPicture(dataUrl, alt = "图片") {
    const item = { id: crypto.randomUUID(), dataUrl };
    images.set(item.id, item);
    const image = document.createElement("img");
    image.src = dataUrl;
    image.alt = alt;
    image.dataset.requirementImageId = item.id;
    return attachEditorImage(image);
  }

  function insertTable(rows) {
    const range = insertionRange();
    const table = document.createElement("table");
    const wrapper = document.createElement("div");
    wrapper.className = "markdown-table";
    wrapper.append(table);
    for (const [index, row] of rows.entries()) {
      const tr = table.insertRow();
      for (const value of row) {
        const cell = document.createElement(index === 0 ? "th" : "td");
        cell.append(value || document.createElement("br"));
        tr.append(cell);
      }
    }
    range.deleteContents();
    let block = range.startContainer;
    while (block.parentNode && block.parentNode !== body && block !== body) block = block.parentNode;
    if (block === body) {
      if (range.startContainer === body) body.insertBefore(wrapper, body.childNodes[range.startOffset] || null);
      else body.append(wrapper);
    } else {
      block.after(wrapper);
    }
    const next = document.createElement("p");
    next.append(document.createElement("br"));
    wrapper.after(next);
    range.selectNodeContents(table.rows[0].cells[0]);
    range.collapse(true);
    moveCaret(range);
    changed = true;
  }

  function value() {
    const text = changed ? markdownFromEditor(body) : originalBody;
    const referenced = new Set(Array.from(text.matchAll(imageReference), (match) => match[2]));
    let bodyHtml = originalHTML;
    if (changed) {
      const template = document.createElement("template");
      template.content.append(richFragment(body, (node, target) => {
        if (!node.dataset.requirementImage) return node.tagName === "IMG";
        const image = document.createElement("img");
        image.dataset.requirementImageId = node.dataset.requirementImage;
        image.alt = node.querySelector("img")?.alt || "图片";
        target.append(image);
        return true;
      }));
      bodyHtml = template.innerHTML;
    }
    return { body: text, bodyHtml, images: [...images.values()].filter(({ id }) => referenced.has(id)) };
  }

  function imageImport() {
    const existing = value().images;
    let remainingBytes = bodyImageSizeLimit - existing.reduce((sum, image) => sum + dataImageSize(image.dataUrl), 0);
    let remainingCount = imageCountLimit - existing.length;
    const warnings = new Set();
    async function read(source, file) {
      if (remainingCount <= 0) {
        warnings.add("正文最多可放 4 张图片");
        return "";
      }
      if (remainingBytes <= 0) {
        warnings.add("正文图片合计最多 10 MB");
        return "";
      }
      let url = imageDataURL.test(source) ? source : "";
      try {
        if (!url && !file && source.startsWith("blob:" + location.origin + "/")) {
          file = await fetch(source).then((response) => response.blob());
        }
        if (!url && !file) {
          warnings.add("部分图片仅有链接，剪贴板未提供可读取的图片文件。请单独复制图片或右键选择「插入图片」");
          return "";
        }
        if (!url && !supportedImageTypes.has(file.type)) {
          warnings.add("图片仅支持 PNG、JPEG、GIF 和 WebP");
          return "";
        }
        const limit = Math.min(imageSizeLimit, remainingBytes);
        let size = url ? dataImageSize(url) : file.size;
        if (size > limit) {
          const original = url ? await fetch(url).then((response) => response.blob()) : file;
          file = await shrinkImage(original, limit);
          if (!file) {
            warnings.add("图片缩小后仍超过正文图片容量");
            return "";
          }
          size = file.size;
          url = "";
        }
        if (!url) {
          [{ dataURL: url } = {}] = await readAttachments([file], () => 0);
          if (!url) return "";
        }
        remainingCount--;
        remainingBytes -= size;
        return url;
      } catch {
        warnings.add("部分图片无法读取或缩小。请重新复制原图或选择本地文件");
        return "";
      }
    }
    return { read, warnings };
  }

  async function insertImages(files, range) {
    if (!files.length) return;
    const marker = revision;
    const importer = imageImport();
    const attachments = [];
    for (const file of files) {
      const url = await importer.read("", file);
      if (url) attachments.push(url);
    }
    if (revision !== marker || !form.closest("dialog").open || !body.contains(range.commonAncestorContainer)) return;
    if (importer.warnings.size) notify([...importer.warnings].join("。") + "。");
    if (!attachments.length) return;
    moveCaret(range);
    for (const url of attachments) insert(createPicture(url));
    recordEdit();
  }

  document.addEventListener("selectionchange", () => {
    const range = currentSelection();
    if (range) selection = range.cloneRange();
  });
  function hydrate(item) {
    originalBody = item?.body || "";
    originalHTML = item?.bodyHtml || "";
    changed = false;
    selection = null;
    images = new Map((item?.images || []).map((image) => [image.id, { ...image }]));
    renderRequirementBody(body, item, images, renderMarkdown, attachEditorImage);
  }

  function recordEdit() {
    changed = true;
    const next = value();
    const previous = history[historyIndex];
    if (next.body === previous.body && next.bodyHtml === previous.bodyHtml && next.images.length === previous.images.length &&
        next.images.every((image, index) => image.id === previous.images[index].id && image.width === previous.images[index].width)) return;
    next.images = next.images.map((image) => ({ ...image }));
    history.splice(historyIndex + 1, history.length, next);
    if (history.length > 80) history.shift();
    historyIndex = history.length - 1;
  }

  function stepHistory(delta) {
    const next = historyIndex + delta;
    if (!history[next]) return;
    historyIndex = next;
    hydrate(history[next]);
    moveCaret(insertionRange());
  }

  async function clipboardContent(html, files, marker) {
    const template = document.createElement("template");
    template.innerHTML = html;
    const importer = imageImport();
    const clipboardImages = [...template.content.querySelectorAll("img")];
    const urls = new Map();
    const standalone = [];
    let fileIndex = 0;
    for (const image of clipboardImages) {
      const source = image.getAttribute("src") || "";
      const hasSource = imageDataURL.test(source) || source.startsWith("blob:" + location.origin + "/");
      urls.set(image, await importer.read(source, hasSource ? undefined : files[fileIndex++]));
    }
    if (!clipboardImages.length) {
      for (const file of files) {
        const url = await importer.read("", file);
        if (url) standalone.push(url);
      }
    }
    if (revision !== marker || !form.closest("dialog").open) return null;
    const fragment = richFragment(template.content, (node, target) => {
      if (node.tagName !== "IMG") return false;
      const url = urls.get(node);
      if (url) target.append(createPicture(url, node.alt || "图片"));
      else target.append(node.alt || "");
      return true;
    });
    return { fragment, standalone, warnings: importer.warnings };
  }

  function pasteContent(html, text, files, range = insertionRange().cloneRange()) {
    if (!html && files.length && !text) return queueMedia(() => insertImages(files, range));
    const marker = revision;
    async function paste() {
      const content = await clipboardContent(html, files, marker);
      if (!content || revision !== marker || !form.closest("dialog").open || !body.contains(range.commonAncestorContainer)) return;
      const { fragment, standalone, warnings } = content;
      moveCaret(range);
      if (fragment.textContent.trim() || fragment.querySelector("table, img")) {
        insert(fragment);
      } else {
        const rows = text.replace(/[\r\n]+$/, "").split(/\r?\n/).map((line) => line.split("\t"));
        if (rows.length >= 2 && rows[0].length >= 2 && rows.every((row) => row.length === rows[0].length)) {
          insertTable(rows);
        } else if (text) {
          insert(document.createTextNode(text.replace(/\r\n?/g, "\n")));
        }
      }
      for (const url of standalone) insert(createPicture(url));
      if (warnings.size) notify([...warnings].join("。") + "。");
      recordEdit();
    }
    return queueMedia(paste);
  }

  let pendingClipboard = Promise.resolve();

  async function pasteFromMenu() {
    const marker = revision;
    const range = insertionRange().cloneRange();
    try {
      let html = "";
      let text = "";
      const files = [];
      if (navigator.clipboard.read) {
        for (const item of await navigator.clipboard.read()) {
          if (item.types.includes("text/html")) html += await (await item.getType("text/html")).text();
          if (item.types.includes("text/plain")) text += await (await item.getType("text/plain")).text();
          const type = item.types.find((type) => type.startsWith("image/"));
          if (type) {
            const blob = await item.getType(type);
            files.push(new File([blob], "剪贴板图片", { type }));
          }
        }
      } else {
        text = await navigator.clipboard.readText();
      }
      if (marker !== revision || !form.closest("dialog").open || !body.contains(range.commonAncestorContainer)) return;
      return pasteContent(html, text, files, range);
    } catch {
      if (marker === revision) notify("请使用 Ctrl+V 或 ⌘V 粘贴。");
    }
  }

  function notify(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  function placeTableCaret(cell) {
    const range = document.createRange();
    range.selectNodeContents(cell);
    range.collapse(true);
    moveCaret(range);
    recordEdit();
  }

  function selectedCells(table, range) {
    const findCell = (node) => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest("td, th");
    const { grid, cells } = tableGrid(table);
    const start = cells.find(({ cell }) => cell === findCell(range.startContainer));
    const end = cells.find(({ cell }) => cell === findCell(range.endContainer));
    if (!start || !end || start === end) return null;
    const top = Math.min(start.row, end.row);
    const left = Math.min(start.column, end.column);
    const bottom = Math.max(start.row + start.height, end.row + end.height);
    const right = Math.max(start.column + start.width, end.column + end.width);
    const selected = new Set();
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const entry = grid[y][x];
        if (!entry || entry.row < top || entry.column < left ||
            entry.row + entry.height > bottom || entry.column + entry.width > right) return null;
        selected.add(entry);
      }
    }
    return { table, cells, selected, top, left, bottom, right };
  }

  function mergeCells({ table, cells, selected, top, left, bottom, right }) {
    const first = cells.find(({ row, column }) => row === top && column === left);
    if (!first.cell.textContent.trim() && !first.cell.querySelector("img")) first.cell.replaceChildren();
    for (const entry of selected) {
      if (entry === first || (!entry.cell.textContent.trim() && !entry.cell.querySelector("img"))) continue;
      if (first.cell.hasChildNodes()) first.cell.append(document.createElement("br"));
      first.cell.append(...entry.cell.childNodes);
    }
    if (!first.cell.hasChildNodes()) first.cell.append(document.createElement("br"));
    first.height = bottom - top;
    first.width = right - left;
    writeTable(table, cells.filter((entry) => entry === first || !selected.has(entry)), table.rows.length);
    placeTableCaret(first.cell);
  }

  function editTable(cell, operation, offset = 0) {
    const table = cell.closest("table");
    const { grid, cells, width } = tableGrid(table);
    const anchor = cells.find((entry) => entry.cell === cell);
    const isRow = operation === "row" || operation === "deleteRow";
    const inserting = operation === "row" || operation === "column";
    const axis = isRow ? "row" : "column";
    const span = isRow ? "height" : "width";
    const index = anchor[axis] + (offset ? anchor[span] : 0);
    const delta = inserting ? 1 : -1;
    const heightAfter = grid.length + (isRow ? delta : 0);
    const widthAfter = width + (isRow ? 0 : delta);
    if (!heightAfter || !widthAfter) {
      const wrapper = table.parentElement.classList.contains("markdown-table") ? table.parentElement : table;
      const paragraph = document.createElement("p");
      paragraph.append(document.createElement("br"));
      wrapper.replaceWith(paragraph);
      placeTableCaret(paragraph);
      return;
    }

    const remaining = cells.filter((entry) => {
      if (entry[axis] > index || (inserting && entry[axis] === index)) {
        entry[axis] += delta;
      } else if (entry[axis] + entry[span] > index) {
        entry[span] += delta;
      }
      return entry[span] > 0;
    });
    // Fill only the gaps made by the new row or column. Spanning cells already cover the rest.
    if (inserting) {
      for (let other = 0; other < (isRow ? widthAfter : heightAfter); other++) {
        const row = isRow ? index : other;
        const column = isRow ? other : index;
        if (remaining.some((entry) => entry.row <= row && entry.row + entry.height > row &&
            entry.column <= column && entry.column + entry.width > column)) continue;
        const blank = document.createElement(row === 0 ? "th" : "td");
        blank.append(document.createElement("br"));
        remaining.push({ cell: blank, row, column, height: 1, width: 1 });
      }
    }
    writeTable(table, remaining, heightAfter);
    const result = tableGrid(table);
    const row = Math.min(isRow ? index : anchor.row, heightAfter - 1);
    const column = Math.min(isRow ? anchor.column : index, widthAfter - 1);
    placeTableCaret(result.grid[row]?.[column]?.cell || table.querySelector("th, td") || table);
  }

  function closeMenu() {
    if (menu.matches(":popover-open")) menu.hidePopover();
  }

  function openMenu(event) {
    if (!body.isContentEditable) return;
    event.preventDefault();
    notify("");
    closeMenu();
    let range = currentSelection()?.cloneRange();
    if (!range || range.collapsed) range = rangeAtPointer(event) || range;
    range ??= insertionRange().cloneRange();
    const anchor = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
    const cell = event.target.closest("td, th") || anchor?.closest("td, th");
    const picture = event.target.closest(".requirement-editor-picture") ||
      (!(event instanceof MouseEvent) && adjacentPicture(range, true));
    const merge = cell && selectedCells(cell.closest("table"), range);
    menu.replaceChildren();
    function action(label, run, { disabled = false, shortcut, separate = false } = {}) {
      if (separate) {
        const divider = document.createElement("hr");
        divider.setAttribute("role", "separator");
        menu.append(divider);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.textContent = label;
      button.disabled = disabled;
      if (shortcut) {
        const keys = document.createElement("kbd");
        keys.textContent = shortcut;
        button.append(keys);
      }
      button.addEventListener("click", () => {
        closeMenu();
        moveCaret(range);
        run();
      });
      menu.append(button);
    }
    const mac = navigator.platform.startsWith("Mac");
    const modifier = mac ? "⌘" : "Ctrl+";
    action("撤销", () => stepHistory(-1), { disabled: historyIndex === 0, shortcut: modifier + "Z" });
    action("重做", () => stepHistory(1), { disabled: historyIndex === history.length - 1, shortcut: mac ? "⇧⌘Z" : "Ctrl+Y" });
    action("复制", () => document.execCommand("copy"), { disabled: range.collapsed, shortcut: modifier + "C", separate: true });
    action("剪切", () => {
      if (document.execCommand("cut")) recordEdit();
    }, { disabled: range.collapsed, shortcut: modifier + "X" });
    action("粘贴", () => { pendingClipboard = pasteFromMenu(); }, { shortcut: modifier + "V" });
    action("插入表格", () => {
      insertTable([["列 1", "列 2"], ["", ""]]);
      recordEdit();
    }, { separate: true });
    action("插入图片", () => fileInput.click());
    if (picture) action("删除图片", () => removePicture(picture));
    if (cell && body.contains(cell)) {
      action("合并选中单元格", () => mergeCells(merge), { disabled: !merge, separate: true });
      action("在上方插入行", () => editTable(cell, "row"));
      action("在下方插入行", () => editTable(cell, "row", 1));
      action("在左侧插入列", () => editTable(cell, "column"));
      action("在右侧插入列", () => editTable(cell, "column", 1));
      action("删除当前行", () => editTable(cell, "deleteRow"), { separate: true });
      action("删除当前列", () => editTable(cell, "deleteColumn"));
    }
    const rect = range.getBoundingClientRect();
    menu.showPopover();
    menu.style.left = Math.max(8, Math.min(event.clientX || rect.left, innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(event.clientY || rect.bottom, innerHeight - menu.offsetHeight - 8)) + "px";
    if (!(event instanceof MouseEvent)) menu.querySelector("button:enabled").focus({ preventScroll: true });
  }

  document.addEventListener("pointerdown", (event) => {
    if (!menu.contains(event.target)) closeMenu();
  });
  form.addEventListener("keydown", (event) => {
    if (menu.matches(":popover-open") && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      body.focus({ preventScroll: true });
    }
  });
  menu.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...menu.querySelectorAll("button:enabled")];
    const index = buttons.indexOf(document.activeElement);
    const next = (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  });
  body.addEventListener("pointerdown", (event) => {
    if (!body.isContentEditable || event.button !== 0 || event.target.closest("button")) return;
    const picture = pictureAtPointer(event);
    if (!picture) return;
    event.preventDefault();
    moveCaret(rangeAfterPicture(picture));
  });
  body.addEventListener("contextmenu", openMenu);
  body.addEventListener("keydown", (event) => {
    if (!body.isContentEditable) return;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      openMenu(event);
      return;
    }
    if (!event.isComposing && !event.altKey && !event.metaKey && !event.ctrlKey &&
        (event.key === "Backspace" || event.key === "Delete")) {
      const picture = adjacentPicture(currentSelection(), event.key === "Backspace");
      if (picture) {
        event.preventDefault();
        removePicture(picture);
        return;
      }
    }
    if (event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    event.preventDefault();
    stepHistory(key === "y" || event.shiftKey ? 1 : -1);
  });
  body.addEventListener("beforeinput", (event) => {
    if (!["historyUndo", "historyRedo"].includes(event.inputType)) return;
    event.preventDefault();
    stepHistory(event.inputType === "historyUndo" ? -1 : 1);
  });
  fileInput.addEventListener("change", () => {
    const files = [...fileInput.files];
    const range = insertionRange().cloneRange();
    void queueMedia(() => insertImages(files, range));
    fileInput.value = "";
  });
  body.addEventListener("input", (event) => {
    if (!event.isComposing) recordEdit();
  });
  body.addEventListener("compositionend", recordEdit);
  body.addEventListener("drop", (event) => event.preventDefault());
  body.addEventListener("paste", (event) => {
    if (!body.isContentEditable) return;
    event.preventDefault();
    notify("");
    const data = event.clipboardData;
    if (!data) return;
    const files = [...data.files].filter((file) => file.type.startsWith("image/"));
    if (!files.length) {
      for (const item of data.items) {
        if (item.kind !== "file") continue;
        const file = item.getAsFile();
        if (file?.type.startsWith("image/")) files.push(file);
      }
    }
    pasteContent(data.getData("text/html"), data.getData("text/plain"), files);
  });

  return {
    reset(item) {
      revision++;
      pendingMedia = pendingClipboard = Promise.resolve();
      closeMenu();
      notify("");
      hydrate(item);
      history = [value()];
      history[0].images = history[0].images.map((image) => ({ ...image }));
      historyIndex = 0;
    },
    value,
    whenReady,
    setEditable,
    closeMenu,
    positionCaret,
    focus: (options) => body.focus(options),
  };
}
