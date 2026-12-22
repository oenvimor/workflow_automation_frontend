const effortLabels = {
  low: "轻度", medium: "中", high: "高", xhigh: "极高",
};

export function effortLabel(effort) {
  return Object.hasOwn(effortLabels, effort) ? effortLabels[effort] : effort;
}

export function modelEfforts(model) {
  const supported = model?.supportedReasoningEfforts || [];
  return Object.keys(effortLabels).filter((level) => supported.some((option) => option.reasoningEffort === level));
}

function effortPosition(index, count) {
  return `${count > 1 ? (index / (count - 1)) * 100 : 50}%`;
}

export function effortSliderHTML(efforts, selected, inputID, escapeHTML) {
  if (!efforts.length) return "";
  const selectedIndex = efforts.indexOf(selected);
  const label = escapeHTML(effortLabel(selected));
  const stops = efforts.map((_, index) =>
    `<i class="model-effort-stop${index < selectedIndex ? " filled" : ""}" style="left: ${effortPosition(index, efforts.length)}"></i>`
  ).join("");
  return `<div class="model-effort">
    <div class="model-effort-heading"><label for="${inputID}">推理强度</label><strong>${label}</strong></div>
    <div class="model-effort-track" style="--effort-progress: ${effortPosition(selectedIndex, efforts.length)}">
      <div class="model-effort-scale" aria-hidden="true">${stops}</div>
      <input type="range" id="${inputID}" min="0" max="${efforts.length - 1}" step="any" value="${selectedIndex}" aria-valuetext="${label}" ${efforts.length === 1 ? "disabled" : ""}>
    </div>
  </div>`;
}

export function bindEffortSlider(root, efforts, onSelect) {
  const slider = root?.querySelector('input[type="range"]');
  if (!slider || slider.disabled) return;
  const valueLabel = root.querySelector(".model-effort-heading strong");
  const stops = root.querySelectorAll(".model-effort-stop");
  let selectedIndex = slider.valueAsNumber;
  let snapFrame = 0;

  const cancelSnap = () => {
    cancelAnimationFrame(snapFrame);
    snapFrame = 0;
  };
  const paintTrack = () => {
    const position = slider.valueAsNumber;
    slider.parentElement.style.setProperty("--effort-progress", effortPosition(position, efforts.length));
    stops.forEach((stop, index) => stop.classList.toggle("filled", index < position));
  };
  const paintStop = (index) => {
    const effort = efforts[index];
    const label = effortLabel(effort);
    slider.setAttribute("aria-valuetext", label);
    valueLabel.textContent = label;
  };
  const setPosition = (position) => {
    slider.valueAsNumber = position;
    paintTrack();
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
      const elapsed = Math.max(0, Math.min(1, (now - start) / 180));
      const progress = 1 - (1 - elapsed) ** 3;
      setPosition(position + (index - position) * progress);
      if (elapsed < 1) snapFrame = requestAnimationFrame(settle);
    };
    snapFrame = requestAnimationFrame(settle);
  };
  const chooseStop = (index, animate) => {
    if (slider.disabled) return;
    snapTo(index, animate);
    paintStop(index);
    selectedIndex = index;
    onSelect(efforts[index]);
  };

  const scale = root.querySelector(".model-effort-scale");
  const positionAt = (clientX) => {
    const { left, width } = scale.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (clientX - left) / width));
    return fraction * (efforts.length - 1);
  };
  let pointer = null;
  // Touch ranges can also update on touchstart after a cancelled pointerdown.
  slider.addEventListener("touchstart", (event) => {
    if (event.cancelable) event.preventDefault();
  }, { passive: false });
  slider.addEventListener("pointerdown", (event) => {
    if (slider.disabled || event.button !== 0 || pointer) return;
    // Suppress the native range jump until we can distinguish a tap from a drag.
    event.preventDefault();
    slider.focus({ preventScroll: true });
    slider.setPointerCapture(event.pointerId);
    pointer = { id: event.pointerId, startX: event.clientX, dragging: false };
  });
  slider.addEventListener("pointermove", (event) => {
    if (pointer?.id !== event.pointerId) return;
    if (!pointer.dragging && Math.abs(event.clientX - pointer.startX) < 4) return;
    pointer.dragging = true;
    cancelSnap();
    const position = positionAt(event.clientX);
    setPosition(position);
    paintStop(Math.round(position));
  });
  slider.addEventListener("pointerup", (event) => {
    if (pointer?.id !== event.pointerId) return;
    const position = positionAt(pointer.dragging ? event.clientX : pointer.startX);
    pointer = null;
    chooseStop(Math.round(position), true);
  });
  slider.addEventListener("lostpointercapture", (event) => {
    if (pointer?.id !== event.pointerId) return;
    pointer = null;
    paintStop(selectedIndex);
    snapTo(selectedIndex, true);
  });
  slider.addEventListener("input", () => {
    cancelSnap();
    paintTrack();
    paintStop(Math.round(slider.valueAsNumber));
  });
  slider.addEventListener("change", () => {
    chooseStop(Math.round(slider.valueAsNumber), true);
  });
  slider.addEventListener("keydown", (event) => {
    const current = selectedIndex;
    const last = efforts.length - 1;
    const targets = {
      ArrowLeft: current - 1, ArrowDown: current - 1, ArrowRight: current + 1, ArrowUp: current + 1,
      PageDown: current - 2, PageUp: current + 2, Home: 0, End: last,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    chooseStop(Math.max(0, Math.min(last, targets[event.key])), false);
  });
}
