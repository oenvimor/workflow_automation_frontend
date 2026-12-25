const labels = {
  user: "人工", automatic: "自动", unknown: "未知", user_request: "用户指令", approval: "人工审核",
  workflow_advance: "流程推进", retry: "重试", stage_control: "阶段控制", plan_continuation: "方案续跑",
  development_continuation: "开发续跑", start: "新建", reuse: "复用", resume: "恢复",
  task_created: "创建任务", follow_up: "追问", plan_revision: "修改方案", phase_approved: "审核通过",
  risk_fix: "风险整改", release_apifox: "发布接口文档", release_conflict: "处理发布冲突",
  deployment_repair: "部署修复", revision_requested: "收到修改要求", confirm_sql: "确认迁移",
  sql_verified: "迁移验证完成", stage_start: "开始阶段", retry_phase: "重试阶段", release_retry: "重试发布",
  skip_then_start: "跳过后继续", next_split_item: "子项审核后推进", missing_workflow_event: "未收到有效事件",
  empty_plan_body: "方案正文为空", development_incomplete: "开发未完成",
  complete: "完整", partial: "部分", collecting: "采集中", completed: "完成", running: "执行中",
  failed: "失败", interrupted: "中止", unverified_baseline: "累计差值无法核实", counter_regression: "计数回退",
  invalid_counter: "计数异常", invalid_cache: "缓存异常", tool_coverage: "工具计数不全", late_sample: "迟到通知",
  missing_identity: "缺少身份", completion_missing: "缺少结束通知", missing_sample: "缺少用量", dropped: "采集丢失",
};
const number = n => Number.isSafeInteger(n) ? n.toLocaleString("zh-CN") : "—";
const percent = n => Number.isFinite(n) ? (100 * n).toFixed(1) + "%" : "—";
const fields = ["inputTokens", "cachedInputTokens", "outputTokens", "reasoningOutputTokens", "totalTokens"];
const names = ["输入", "缓存输入", "输出", "推理输出", "总量"];

export function taskUsagePanel({ api, taskURL, taskTitle, selected, phaseLabels, escapeHTML: esc }) {
  const dialog = document.createElement("dialog");
  dialog.className = "task-usage";
  dialog.setAttribute("aria-label", "任务用量诊断");
  document.body.append(dialog);
  let task, seq = 0, request, timer, filter, group, cursor;
  const label = key => esc(labels[key] || phaseLabels[key] || key || "未知");
  const settings = s => [s?.model, s?.reasoningEffort, s?.serviceTier].map(x => esc(x ?? "未知")).join(" / ");
  const input = v => `文本 ${number(v?.promptBytes)} B · 附件 ${number(v?.attachmentCount)} 个 / ${number(v?.attachmentBytes)} B`;
  function detail(t, open) {
    const c = t.continuationCounts;
    return `<details data-turn="${esc(t.turnId)}" ${open ? "open" : ""}>
      <summary><b>${number(t.totalTokens)} Token</b> · ${label(t.phase)} · ${label(t.initiator)} / ${label(t.source)} · ${label(t.reasonCode)} · ${label(t.quality)}</summary>
      <p>${esc(new Date(t.startedAt).toLocaleString("zh-CN"))} · ${label(t.status)} · ${label(t.threadAction)}线程 · ${number(t.turnDurationMs)} ms · 工具 ${number(t.toolCallCount)} 次${t.qualityReason ? " · "+label(t.qualityReason) : ""}</p>
      <p>${fields.map((k,i)=>names[i]+" "+number(t[k])).join(" · ")}</p>
      <p>初始输入　${input(t.initial)}${t.steer ? "<br>追加输入　"+input(t.steer) : ""}</p>
      <p>累计续跑 ${c.total} 次（方案 ${c.plan}，开发 ${c.development}）${t.attempt ? " · 当前 attempt "+number(t.attempt) : ""}${t.splitItem ? " · 子项 "+number(t.splitItem) : ""}</p>
      <p>模型 / 推理等级 / 服务档位<br>请求　${settings(t.requested)}<br>线程　${settings(t.threadSettings)}<br>服务端报告　${settings(t.confirmed)}
      ${(t.modelRoutes||[]).map(r=>"<br>路由　"+esc(r.fromModel)+" → "+esc(r.toModel)).join("")}</p>
      <small>Thread　${esc(t.threadId)}<br>Turn　${esc(t.turnId)}</small></details>`;
  }
  function overview(data) {
    const s=data.summary, c=data.continuationCounts;
    const cards=[["已观测 Token",number(s.totalTokens)],["缓存命中率",percent(s.cacheHitRate)],["自动触发占比",percent(s.automaticTokenShare)],["续跑占比",percent(s.continuationTokenShare)]];
    return `<div class="tu-cards">${cards.map(([k,v])=>`<div>${k}<strong>${v}</strong></div>`).join("")}</div>
      <p>共 ${s.turnCount} 轮 · 方案续跑 ${c.plan} 次 · 开发续跑 ${c.development} 次 · 缓存覆盖 ${s.cacheCoverage} 轮</p>
      <p>${data.since ? esc(new Date(data.since).toLocaleString("zh-CN"))+" 起 · " : ""}${Object.entries(data.coverage).map(([k,n])=>label(k)+" "+number(n)).join(" · ")}</p>
      ${data.processDroppedEvents ? '<p class="form-error">本服务已丢失 '+number(data.processDroppedEvents)+' 条诊断事件，部分任务统计可能不完整。</p>' : ""}`;
  }
  const note = "<p>仅统计已采集的原始 Token，无法换算订阅额度。异常退出可能丢失未提交事件。— 表示未知。文档提取文本也计入文本字节，附件大小与文本不可相加。</p>";
  const groupsFor = data => ({phase:["阶段",data.byPhase],source:["来源",data.bySource],initiator:["发起者",data.byInitiator]});
  function table(title, rows, s, interactive) {
    return `<div class="tu-table"><table><thead><tr><th>${title}</th><th>轮次</th>${names.map(n=>"<th>"+n+"</th>").join("")}<th>占比</th></tr></thead>
      <tbody>${[["",s],...Object.entries(rows).sort((a,b)=>b[1].totalTokens-a[1].totalTokens)].map(([k,v])=>`<tr><td>${interactive ? `<button data-filter="${esc(k)}">${k ? label(k) : "全任务"}</button>` : `${k ? label(k) : "全任务"}`}</td><td>${v.turnCount}</td>${fields.map(f=>"<td>"+number(v[f])+"</td>").join("")}<td>${percent(s.totalTokens && v.totalTokens!=null ? v.totalTokens/s.totalTokens : null)}</td></tr>`).join("")}</tbody></table></div>`;
  }
  function reportHTML(data, title) {
    const top = data.turns.filter(t => Number.isSafeInteger(t.totalTokens) && t.totalTokens > 0)
      .sort((a,b) => b.totalTokens - a.totalTokens).slice(0, 5);
    const total = data.summary.totalTokens;
    const analysis = top.length ? `<h2>用量最高的轮次</h2>
      <ol>${top.map(t => `<li>${label(t.phase)} · ${label(t.reasonCode)} · ${esc(new Date(t.startedAt).toLocaleString("zh-CN"))}
      · <b>${number(t.totalTokens)} Token</b>（占已观测总量 ${percent(t.totalTokens / total)}）</li>`).join("")}</ol>` : "";
    return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <title>用量诊断分析报告 · ${esc(title)}</title>
      <style>
        body{max-width:1040px;margin:auto;padding:24px;font:15px/1.65 system-ui;color:#203047;overflow-wrap:anywhere}
        h1,h2,b,strong{color:#164c89}h2{font-size:19px;margin-top:2em}
        .tu-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
        .tu-cards div,details{border:1px solid #ccd8e5;padding:12px;border-radius:8px;margin:8px 0}
        strong{display:block;font-size:22px}.tu-table{overflow:auto}table{border-collapse:collapse;width:100%}
        td,th{padding:6px;text-align:right;border-bottom:1px solid #ccd8e5}td:first-child,th:first-child{text-align:left}
        summary{cursor:pointer}small{color:#536378}.form-error{color:#ac3216}
        @media print{body{padding:0;font-size:11px}details,tr{break-inside:avoid}.tu-table{overflow:visible}}
      </style><body><h1>用量诊断分析报告</h1><h2>${esc(title)}</h2>
      <p>任务 ID　${esc(data.taskId)} · 导出时间　${esc(new Date().toLocaleString("zh-CN"))}</p>
      ${overview(data)}${analysis}
      ${Object.values(groupsFor(data)).map(([name, rows]) => `<h2>按${name}统计</h2>${table(name, rows, data.summary, false)}`).join("")}
      <h2>逐轮明细</h2>${data.turns.map(t => detail(t, true)).join("") || "<p>暂无采集记录。</p>"}
      ${note}</body></html>`;
  }

  let download;
  async function downloadReport(button) {
    if (download) return;
    const id = task, title = taskTitle() || id;
    const controller = download = new AbortController();
    const message = dialog.querySelector("[data-download-status]");
    const valid = () => dialog.open && download === controller && id === selected();
    button.disabled = true;
    message.textContent = "正在生成全任务报告…";
    try {
      const page = cursor => api(taskURL("usage", id, { cursor, limit: 100 }), { signal: controller.signal });
      const data = await page(0);
      if (!valid()) return;
      if (data.taskId !== id) throw new Error("任务不匹配");
      // The cursor counts earlier turns. Keep the first page's summary as the cutoff.
      let next = data.nextCursor;
      while (next) {
        const earlier = await page(next);
        if (!valid()) return;
        if (earlier.taskId !== id || !(earlier.nextCursor == null || earlier.nextCursor < next)) throw new Error("分页异常");
        data.turns.push(...earlier.turns);
        next = earlier.nextCursor;
      }
      if (data.turns.length !== data.summary.turnCount) throw new Error("轮次不完整");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([reportHTML(data, title)], { type: "text/html;charset=utf-8" }));
      link.download = "用量诊断分析报告-" + title.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 60) + ".html";
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      link.click();
      message.textContent = "";
    } catch {
      if (valid()) message.textContent = "报告生成失败，请重试。";
    } finally {
      if (download === controller) download = null;
      button.disabled = false;
    }
  }
  function stopDownload() {
    download?.abort();
    download = null;
  }
  function render(data) {
    const groups = groupsFor(data);
    const [title, rows] = groups[group];
    const expanded = new Set(Array.from(dialog.querySelectorAll("details[open]"), el=>el.dataset.turn));
    dialog.querySelector("article").innerHTML=`
      ${overview(data)}
      <div class="tu-row">${Object.entries(groups).map(([key,[name]])=>`<button class="button" data-group="${key}" aria-pressed="${group===key}">按${name}</button>`).join("")}</div>
      ${table(title, rows, data.summary, true)}
      <div class="tu-row"><h3>逐轮明细 · ${filter.turnId ? "指定轮次" : filter[group] ? label(filter[group]) : "全部"}</h3>
      ${cursor || Object.keys(filter).length ? '<button class="button" data-filter="">返回全部</button>' : ""}</div>
      ${data.turns.map(t => detail(t, !!filter.turnId)).join("") || "<p>暂无匹配记录。历史缓存仅在原消息中显示。</p>"}
      ${data.nextCursor ? `<button class="button" data-next="${data.nextCursor}">更早的轮次</button>` : ""}
      ${note}`;
    dialog.querySelectorAll("details").forEach(el=>{ if(expanded.has(el.dataset.turn)) el.open=true; });
  }
  function cancel() {
    seq++; request?.abort(); clearTimeout(timer); timer=null;
  }
  async function load() {
    cancel();
    const id=task, token=seq;
    request=new AbortController();
    const valid=()=>dialog.open && token===seq && id===selected();
    const status=dialog.querySelector("[role=status]");
    try {
      const data=await api(taskURL("usage",id,{...filter,cursor}),{signal:request.signal});
      if (!valid() || data.taskId!==id) return;
      render(data);
      status.textContent="更新于 "+new Date().toLocaleTimeString("zh-CN");
    } catch {
      if(valid()) status.textContent="刷新失败，已保留上次结果";
    }
  }
  dialog.onclose=()=>{cancel(); stopDownload();};
  dialog.onclick=e=>{
    const btn=e.target.closest("button");
    if(!btn)return;
    const d=btn.dataset;
    if("close" in d)return dialog.close();
    if("download" in d)return void downloadReport(btn);
    if(d.group){group=d.group; filter={};cursor=0;}
    if("filter" in d){filter=d.filter?{[group]:d.filter}:{};cursor=0;}
    if(d.next)cursor=Number(d.next);
    void load();
  };
  return {
    open(turnId) {
      task=selected(); if(!task)return;
      filter=turnId?{turnId}:{};group="phase";cursor=0;
      dialog.innerHTML='<header class="tu-row"><h2>任务用量诊断</h2><small role="status">读取中…</small><button class="button">刷新</button><button class="button" data-download title="下载全任务 HTML 报告，包含所有轮次">下载分析报告</button><button class="button" data-close>关闭</button></header><small role="status" data-download-status></small><article></article>';
      dialog.showModal(); void load();
    },
    invalidate(id) {
      if(dialog.open && id===task && !timer)timer=setTimeout(load,700);
    },
    close(){stopDownload();cancel();dialog.close();},
  };
}
