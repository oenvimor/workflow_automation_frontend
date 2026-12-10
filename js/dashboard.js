import { dashboardTrend } from "./dashboard-chart.js";

const dateTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
export function dashboardView({ api, refreshStatus }) {
  const get = (id) => document.getElementById(id);
  const summary = get("dashboardSummary");
  const updated = get("dashboardUpdated");
  const errorMessage = get("dashboardError");
  const refresh = get("refreshDashboard");
  const showTrend = dashboardTrend(get("dashboardTrend"), get("dashboardTrendDetail"));
  let request;
  let lastUpdated;

  function link(label, href) {
    const element = document.createElement("a");
    element.href = href;
    element.dataset.pageLink = "";
    element.textContent = label;
    return element;
  }

  function metrics(id, entries) {
    const target = get(id);
    target.replaceChildren(...entries.map(([label, count, href]) => {
      const metric = href ? link("", href) : document.createElement("div");
      metric.className = "dashboard-metric";
      const name = document.createElement("span");
      name.textContent = label;
      const value = document.createElement("strong");
      value.textContent = count.toLocaleString("zh-CN");
      metric.append(name, value);
      return metric;
    }));
  }

  function render(data) {
    const { requirements, tasks } = data;
    metrics("dashboardRequirementMetrics", [
      ["需求总数", requirements.total, "#/requirements?status=all"],
      ["近 7 天新建", requirements.new],
      ["待转开发", requirements.pending, "#/requirements?status=pending"],
      ["已转开发", requirements.converted, "#/requirements?status=converted"],
      ["待转开发中已逾期", requirements.overdue],
    ]);
    metrics("dashboardTaskMetrics", [
      ["任务总数（含归档）", tasks.total],
      ["近 7 天新建", tasks.new],
      ["等待人工", tasks.waiting, "#/tasks?status=attention"],
      ["执行失败", tasks.failed, "#/tasks?status=failed"],
      ["已归档", tasks.archived, "#/archives?group=all"],
    ]);
    summary.hidden = false;
    showTrend(data.creationTrend || []);
  }

  function load(replayOnError = true) {
    if (request) return request;
    refresh.disabled = true;
    errorMessage.hidden = true;
    if (!lastUpdated) updated.textContent = "正在读取统计数据…";
    void refreshStatus();
    request = api("/api/dashboard/summary", { cache: "no-store" }).then((data) => {
      render(data);
      lastUpdated = dateTime.format(new Date(data.asOf));
      updated.textContent = "数据更新于 " + lastUpdated;
    }).catch(() => {
      updated.textContent = lastUpdated ? "数据更新于 " + lastUpdated : "暂无统计数据";
      errorMessage.textContent = lastUpdated ? "刷新失败，当前显示上次成功读取的数据。" : "读取失败，请点击「刷新数据」重试。";
      errorMessage.hidden = false;
      if (lastUpdated && replayOnError) showTrend();
    }).finally(() => {
      refresh.disabled = false;
      request = undefined;
    });
    return request;
  }

  refresh.addEventListener("click", () => load(false));
  return { load };
}
