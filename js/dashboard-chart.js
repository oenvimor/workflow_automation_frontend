export function dashboardTrend(canvas, detail) {
  const context = canvas.getContext("2d");
  const series = [
    { key: "requirements", color: "--dashboard-requirements" },
    { key: "tasks", color: "--dashboard-tasks" },
  ];
  let days = [];
  let selected = null;
  let highlight = null;
  let highlightFrame;
  let reveal = 1;
  let frame;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const gutter = { top: 14, left: 35, right: 20, bottom: 29 };

  function draw() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!context || !width || !height) return;
    const pixelRatio = window.devicePixelRatio || 1;
    const pixelWidth = Math.round(width * pixelRatio);
    const pixelHeight = Math.round(height * pixelRatio);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    const styles = getComputedStyle(canvas);
    const color = (name) => styles.getPropertyValue(name).trim();
    context.font = "11px " + styles.fontFamily;
    const plotWidth = width - gutter.left - gutter.right;
    const plotHeight = height - gutter.top - gutter.bottom;
    if (!days.length || plotWidth <= 0 || plotHeight <= 0) return;
    const maxValue = Math.max(...days.flatMap(({ requirements, tasks }) => [requirements, tasks]), 1);
    const step = Math.ceil(maxValue / 4);
    const ceiling = step * Math.ceil(maxValue / step);
    const x = (index) => gutter.left + (plotWidth * index) / (days.length - 1);
    const y = (value) => gutter.top + plotHeight * (1 - value / ceiling);

    for (let tick = 0; tick <= ceiling; tick += step) {
      const height = y(tick);
      context.strokeStyle = color("--line");
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(gutter.left, height);
      context.lineTo(width - gutter.right, height);
      context.stroke();
      context.fillStyle = color("--muted");
      context.textAlign = "right";
      context.textBaseline = "middle";
      context.fillText(String(tick), gutter.left - 8, height);
    }

    context.textAlign = "center";
    context.textBaseline = "top";
    const tickEvery = width < 400 ? 4 : 3;
    for (const [index, day] of days.entries()) {
      if ((index % tickEvery === 0 && index < days.length - 2) || index === days.length - 1) {
        context.fillText(day.date.slice(5).replace("-", "/"), x(index), height - gutter.bottom + 8);
      }
    }

    const showSelection = highlight !== null && (reveal === 1 || highlight / (days.length - 1) <= reveal);
    const highlightedValue = (key) => {
      const start = Math.floor(highlight);
      const end = Math.ceil(highlight);
      return days[start][key] + (days[end][key] - days[start][key]) * (highlight - start);
    };
    detail.hidden = !showSelection;
    if (showSelection) {
      const day = days[selected];
      const label = `${day.date.slice(5).replace("-", " 月 ")} 日 · 需求 ${day.requirements} · 任务 ${day.tasks}`;
      if (detail.textContent !== label) detail.textContent = label;
      const left = x(highlight);
      const point = y(Math.max(highlightedValue("requirements"), highlightedValue("tasks")));
      const maxLeft = Math.max(0, width - detail.offsetWidth);
      detail.style.left = Math.max(0, Math.min(maxLeft, left + 10)) + "px";
      detail.style.top = Math.max(0, point - detail.offsetHeight - 8) + "px";
      context.strokeStyle = color("--muted");
      context.setLineDash([3, 4]);
      context.beginPath();
      context.moveTo(left, gutter.top);
      context.lineTo(left, height - gutter.bottom);
      context.stroke();
      context.setLineDash([]);
    }

    context.save();
    if (reveal < 1) {
      context.beginPath();
      context.rect(0, 0, gutter.left + plotWidth * reveal, height);
      context.clip();
    }
    for (const { key, color: property } of series) {
      context.strokeStyle = color(property);
      context.lineWidth = 2.5;
      context.lineJoin = "round";
      context.setLineDash(key === "tasks" ? [5, 3] : []);
      context.beginPath();
      for (const [index, day] of days.entries()) {
        if (index === 0) context.moveTo(x(index), y(day[key]));
        else context.lineTo(x(index), y(day[key]));
      }
      context.stroke();
      context.setLineDash([]);
      if (showSelection) {
        context.fillStyle = color("--surface");
        context.beginPath();
        context.arc(x(highlight), y(highlightedValue(key)), 4, 0, Math.PI * 2);
        context.fill();
        context.stroke();
      }
    }
    context.restore();
  }

  function select(index) {
    if (index === selected) return;
    selected = index;
    cancelAnimationFrame(highlightFrame);
    if (index === null || highlight === null || reducedMotion.matches) {
      highlight = index;
      draw();
      return;
    }
    const from = highlight;
    const start = performance.now();
    function advanceHighlight(now) {
      const progress = reducedMotion.matches ? 1 : Math.min(1, Math.max(0, (now - start) / 260));
      highlight = from + (index - from) * (1 - (1 - progress) ** 3);
      draw();
      if (progress < 1) highlightFrame = requestAnimationFrame(advanceHighlight);
    }
    highlightFrame = requestAnimationFrame(advanceHighlight);
  }

  canvas.addEventListener("pointermove", (event) => {
    if (!days.length) return;
    const rect = canvas.getBoundingClientRect();
    const fraction = (event.clientX - rect.left - gutter.left) / (rect.width - gutter.left - gutter.right);
    const index = Math.min(days.length - 1, Math.max(0, Math.round(fraction * (days.length - 1))));
    select(index);
  });
  canvas.addEventListener("pointerleave", () => {
    select(null);
  });
  canvas.addEventListener("blur", () => {
    select(null);
  });
  canvas.addEventListener("keydown", (event) => {
    if (!days.length || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const next = (selected ?? days.length - 1) + (event.key === "ArrowLeft" ? -1 : 1);
    select(Math.min(days.length - 1, Math.max(0, next)));
  });
  new ResizeObserver(draw).observe(canvas);
  new MutationObserver(draw).observe(document.documentElement, { attributeFilter: ["data-theme"] });

  function revealLines() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    reveal = reducedMotion.matches || !days.length ? 1 : 0;
    draw();
    if (reveal === 1) return;

    const start = performance.now();
    function advance(now) {
      frame = undefined;
      const elapsed = Math.min(1, (now - start) / 650);
      reveal = reducedMotion.matches || !canvas.getClientRects().length ? 1 : 1 - Math.pow(1 - elapsed, 2);
      draw();
      if (reveal < 1) frame = requestAnimationFrame(advance);
    }
    frame = requestAnimationFrame(advance);
  }

  return (entries = days) => {
    days = entries;
    cancelAnimationFrame(highlightFrame);
    selected = highlight = null;
    detail.hidden = true;
    revealLines();
  };
}
