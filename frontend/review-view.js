/* Move existing controls into the shared-player layout without duplicating editors. */
function arrangeReviewWorkbench() {
  const main = document.getElementById("main");
  const layout = document.createElement("div");
  layout.className = `library-layout ${review.pickerCollapsed ? "picker-collapsed" : ""}`;
  const rail = document.createElement("aside");
  rail.className = "recording-rail";
  rail.setAttribute("aria-label", "录播选择");
  rail.innerHTML = '<div class="rail-heading"><div><span class="eyebrow">录制记录</span><h2>选择场次</h2></div><button class="icon-button" id="recording-collapse" aria-label="收起场次列表" title="收起场次列表">' + icon("chevron-left") + '</button></div>';
  const filterButton = document.createElement("button");
  filterButton.className = "text-button recording-filter-toggle";
  filterButton.innerHTML = icon("settings") + '<span>筛选与排序</span>';
  filterButton.setAttribute("aria-expanded", "false");
  filterButton.setAttribute("aria-label", "展开筛选与排序");
  filterButton.onclick = () => {
    const open = rail.classList.toggle("filters-open");
    filterButton.setAttribute("aria-expanded", String(open));
    filterButton.setAttribute("aria-label", `${open ? "收起" : "展开"}筛选与排序`);
  };
  rail.append(filterButton);
  const picker = document.getElementById("source-dialog");
  const pickerParts = [".recording-filters", ".recording-filters + .hint", "#recording-results", ".recording-pagination"].map(selector => picker?.querySelector(selector));
  for (const element of pickerParts) {
    if (element) rail.append(element);
  }
  const workspace = document.createElement("div");
  workspace.className = "recording-workspace";
  workspace.dataset.mode = review.tab;
  const dialogs = [...main.querySelectorAll("dialog")];
  [...main.children].filter(node => !dialogs.includes(node)).forEach(node => workspace.append(node));
  layout.append(rail, workspace);
  main.prepend(layout);
  document.getElementById("recording-collapse").onclick = () => {
    review.pickerCollapsed = true;
    layout.classList.add("picker-collapsed");
  };
  const manage = workspace.querySelector('.head-actions [data-dialog="source-dialog"]');
  if (manage) {
    manage.removeAttribute("data-dialog");
    manage.className = "btn btn-secondary btn-sm";
    manage.textContent = "场次列表";
    manage.onclick = () => { review.pickerCollapsed = !review.pickerCollapsed; layout.classList.toggle("picker-collapsed", review.pickerCollapsed); };
  }
  if (!review.task) return;
  const grid = workspace.querySelector(".workbench-grid");
  const editor = workspace.querySelector(".editor-column");
  const candidates = workspace.querySelector(".candidate-panel");
  const footer = candidates.querySelector(".workbench-actions");
  const job = document.getElementById("review-job");
  const content = document.getElementById("content-panel");
  const metadata = content.querySelector(".submission-summary");
  const finalPanel = document.createElement("div");
  finalPanel.id = "final-panel";
  finalPanel.hidden = review.tab !== "final";
  finalPanel.innerHTML = '<h3>成片确认</h3>';
  if (review.segment) {
    const s = review.segment;
    finalPanel.insertAdjacentHTML('beforeend', chatEditHTML(s));
    finalPanel.insertAdjacentHTML('beforeend', `<p id="final-preview-status" role="status">${s.preview_complete ? "已完整预览" : "尚未完整预览"} · 预览记录不影响人工批准</p>${s.final_valid && s.cover_path ? `<figure><img src="${apiURL(`/api/segments/${s.segment_id}/cover`)}?revision=${s.revision}" alt="当前投稿封面" style="max-width:240px"><figcaption>${s.selected_cover ? "已选投稿封面" : "默认封面"}</figcaption></figure>` : '<p class="muted">生成当前版本成片后，会显示默认封面。</p>'}`);
  }
  if (metadata) finalPanel.append(metadata);
  finalPanel.append(footer);
  footer.querySelector(".hint")?.remove();
  const drop = finalPanel.querySelector("#review-drop-open");
  editor.querySelector(".editor-body").append(finalPanel);
  const stage = document.createElement("section");
  stage.className = "review-stage";
  stage.setAttribute("aria-label", "视频审核与当前操作");
  grid.before(stage);
  stage.append(grid, editor);
  workspace.append(job);
  workspace.querySelector(".workbench-head").after(candidates);
  candidates.hidden = review.segments.length < 2;
  candidates.querySelector("h3").textContent = `片段候选 · ${review.segments.length} 个 · ${review.segments.filter(candidateNeedsReview).length} 个待审核`;
  content.querySelectorAll(".definition-list dt").forEach(dt => {
    if (["质量", "完整度", "置信度"].includes(dt.textContent)) { dt.nextElementSibling.remove(); dt.remove(); }
  });
  const context = document.createElement("aside");
  context.className = "review-context";
  context.innerHTML = `<div class="context-heading"><span class="eyebrow">当前片段</span><span id="context-position" class="num" title="当前播放位置">00:00:00</span></div><h2>${htmlEscape(review.segment?.title || "手动补选")}</h2><p id="context-state" class="context-state"></p><p id="context-version" class="num muted"></p><p id="context-save" class="context-save" role="status"></p><div class="context-range"></div><p class="context-reason">${htmlEscape(review.segment?.quality_reason || review.segment?.note || "播放到想保留的位置，用时间框旁的按钮标记入点和出点。")}</p><div class="context-decisions"><button id="review-keep" class="btn btn-primary">保留并继续</button></div><p id="context-job" role="status"></p><p id="context-feedback" role="status"></p><button id="review-next-step" class="btn btn-secondary btn-block">检查字幕 ${icon("chevron-right")}</button>`;
  const range = grid.querySelector(".range-controls");
  context.querySelector(".context-range").append(range);
  if (drop) context.querySelector(".context-decisions").append(drop);
  context.querySelector('.context-decisions').insertAdjacentHTML('beforebegin', editorialFeedbackHTML(review.segment));
  context.querySelector('.context-range').insertAdjacentHTML('beforeend', '<label class="field" id="review-range-reason-field" hidden>范围调整理由（选填）<input id="review-range-reason" maxlength="1000" placeholder="例如：后面还有一句回应 / 开头无关"></label>');
  grid.append(context);

  workspace.querySelector(".workbench-head").insertAdjacentHTML("afterend",tabsHTML(
    [["content","选择候选"],["subtitles","核对字幕"],["final","确认成片"]],review.tab,"data-review-tab"));
  const steps=workspace.querySelector(":scope > .tabs");
  steps.hidden = !review.segment;
  const evidenceButton = document.getElementById("show-evidence");
  grid.querySelector(".density-empty").remove();
  content.append(evidenceButton);
  const finalActions = document.createElement("div");
  finalActions.className = "context-final-actions";
  finalActions.append(footer);
  context.append(finalActions);
  editor.querySelector(".section-heading > .hint")?.remove();
  const details = content.querySelectorAll("details");
  const style = [...details].find(node => node.querySelector("#review-style"));
  if (style) {
    document.getElementById("subtitle-panel").append(style);
    style.insertAdjacentHTML('beforebegin', `<div class="subtitle-preset-picker" id="review-preset-picker">${subtitlePresetSelectHTML('review-style-preset', review.segment?.subtitle_style)}${subtitlePresetSampleHTML()}<button id="review-style-apply" class="btn btn-secondary">保存所选样式</button><p class="hint">保存样式后重新生成成片。</p></div>`);
  }
  document.getElementById("review-in").title = "将播放位置设为入点";
  document.getElementById("review-out").title = "将播放位置设为出点";
  if (!review.segment) {
    editor.querySelector(".section-heading").hidden = true;
    content.querySelector("p")?.remove();
  }
  if (review.segment) {
    setMessage("review-save-hint", "");
    setMessage("candidate-progress", "");
  }
}
function reviewEvidenceHTML() {
  const e = review.evidence;
  if (!e) return '<p class="muted">暂无分析证据</p>';
  return `<details id="recording-evidence" ${review.evidenceOpen ? "open" : ""}><summary>分析证据与占用 · 源 ${bytesLabel(e.source_size)} · 本场 ${bytesLabel(e.related_files_size)}</summary><p>分析记录：${htmlEscape(e.history_available ? e.status : "尚无")} ${htmlEscape(e.error || e.skip_reason || "")}</p><table class="list"><thead><tr><th>候选源区间</th><th>弹幕数 / 峰值 / 突增倍数</th><th>阶段 / 失败</th></tr></thead><tbody>${e.candidates.map((c, i) => `<tr><td><button class="text-button" data-candidate-seek="${i}">${timecode(c.start)}–${timecode(c.end)}</button></td><td>${htmlEscape(c.danmaku_count ?? "—")} / ${htmlEscape(c.peak_density ?? "—")} / ${htmlEscape(c.burst_ratio ?? "—")}</td><td>${htmlEscape(candidateReturnedEmpty(c) ? "AI 返回空结果，未选出达标片段" : c.state)} ${htmlEscape(candidateReturnedEmpty(c) ? candidateEmptyReason(c) : c.reason || c.error || "")}<p>${stageTimings(c.timings)}</p></td></tr>`).join("") || '<tr><td colspan="3">没有已保存候选</td></tr>'}</tbody></table><div class="action-row"><button class="btn btn-secondary btn-sm" id="evidence-prev" ${review.evidenceOffset === 0 ? "disabled" : ""}>上一页候选</button><span>共 ${e.total} 个</span><button class="btn btn-secondary btn-sm" id="evidence-next" ${review.evidenceOffset + 20 >= e.total ? "disabled" : ""}>下一页候选</button></div>${e.segments.map((v) => `<details><summary>${htmlEscape(v.title)} · ${htmlEscape(v.stage || v.state)} ${htmlEscape(v.error_detail || v.error || "")}</summary><p>${stageTimings(v.timings)}</p><ul>${v.artifacts.map((a) => `<li>${htmlEscape(a.name)} · ${bytesLabel(a.size)}</li>`).join("") || "<li>尚无片段工件</li>"}</ul></details>`).join("")}</details>`;
}
function reviewMarkup(s, task, lines, initial) {
  const name = task ? sourceTitle(task.source_relpath) : "选择场次";
  const lifecycle = review.lifecycle,
    complete = !!lifecycle?.review_result;
  const sourceTools = recordingPickerHTML();
  const meta = task ? recordingMeta(task) : null;
  const header = `<header class="workbench-head"><div class="recording-heading"><div class="breadcrumb"><a href="#/library">录播库</a><span>/</span><span>${htmlEscape(meta?.upName || name)}</span></div>${meta ? `<h1>${htmlEscape(meta.date ? `${meta.date} · ${meta.time}` : "录制时间未知")}</h1><p class="recording-summary"><span>房间 ${htmlEscape(meta.room || "未知")}</span><span id="recording-duration">时长读取中</span><span>${bytesLabel(meta.size)}</span><span>${review.segments.length} 个片段</span>${statusBadge(complete ? "已完成复核" : "未完成复核", complete ? "green" : "orange")}</p><details class="recording-file-details"><summary>源文件信息</summary><p>${htmlEscape(task.source_relpath)}</p></details>` : ""}</div><div class="head-actions"><button class="btn btn-primary" data-dialog="source-dialog">切换场次 / 管理</button>${meta?.room ? `<a class="btn btn-secondary" href="${pageLink("streamer", {room: meta.room})}">主播档案</a>` : ""}${task ? '<button id="review-analyze-now" class="btn btn-secondary">AI 分析本场录播</button><button class="btn" data-dialog="source-dialog">分析管理</button><button class="btn btn-secondary" data-dialog="finish-dialog">整场复核</button>' : ""}<button id="review-refresh" class="icon-button" aria-label="刷新场次">${icon("refresh")}</button></div></header>`;
  if (!task)
    return (
      header +
      emptyState(
        pageParams().get("room")
          ? "没有找到该房间的源录播"
          : "暂无源 MP4，可在直播间配置录制",
      ) +
      dialogHTML("source-dialog", "选择场次", sourceTools)
    );
  const content = s
    ? `${submissionSummaryHTML(s)}<h3>内容与判断</h3>${definitionRows([
        ["片段状态", reviewStates[s.state] || s.state],
        ["人工取舍理由", s.human_feedback?.reason || s.drop_reason || s.missed_reason || "未填写"],
        ["原有判断说明", s.note || "暂无"],
        ...(s.editorial_suggestion ? [["AI 建议看点", s.editorial_suggestion.angle], ["音画依据", s.editorial_suggestion.evidence]] : []),
        ["质量", s.quality ?? s.quality_score ?? "—"],
        ["完整度", s.completeness ?? s.completeness_score ?? "—"],
        ["置信度", s.confidence ?? "—"],
      ])}<div class="action-row">${s.editorial_suggestion ? `<button type="button" class="btn btn-secondary" id="review-evidence-seek">看依据 · ${timecode(s.editorial_suggestion.start)}–${timecode(s.editorial_suggestion.end)}</button>` : ''}<button class="btn btn-secondary" data-dialog="points-dialog">编辑片段范围</button>${s.candidate_path ? '<button id="review-rejudge" class="btn btn-secondary">重新判断原候选</button>' : ""}</div>${s.latest_rejudgment ? `<details open><summary>最近重新判断结果</summary>${s.latest_rejudgment.results.map((r, i) => `<p>${htmlEscape(r.title)} · ${htmlEscape(r.judge_status)} · ${htmlEscape(r.quality_reason || r.judge_error)} ${r.suggested_trim ? `<button class="text-button" data-rejudge-range="${i}">将建议填入范围草稿</button>` : ""}</p>`).join("") || "<p>没有返回片段，仍需人工复核。</p>"}</details>` : ""}<details><summary>当前片段字幕样式</summary><div class="action-row"><a class="btn btn-secondary" href="#/settings?tab=subtitles">调整全局字幕设置</a><button id="review-style-default" class="btn btn-secondary">应用默认样式并使旧成片失效</button></div><p class="hint">应用后需要重新生成成片；也可在下方单独覆盖本片段样式。</p><label class="field">字幕样式 JSON<textarea id="review-style">${htmlEscape(JSON.stringify(s.subtitle_style || {}, null, 2))}</textarea></label><button id="review-style-save" class="btn btn-secondary">保存样式并使旧成片失效</button></details>`
    : "<p>先选定源范围并创建人工片段。</p>";
  return (
    header + '<section id="recording-analysis" class="recording-analysis" role="status" aria-live="polite"><strong id="analysis-title"></strong><p id="analysis-detail"></p><button id="analysis-resume" class="btn btn-primary btn-sm" hidden>恢复分析</button></section>' +
    `<div class="workbench-grid card ${review.largePlayer ? "large-player" : ""}"><section class="player-column"><div class="player-toolbar">${tabsHTML(
      [
        ["source", "源录播"],
        ["final", "当前成片"],
        ...(hasChatPreview(s) ? [["chat", "精剪预览"]] : []),
      ],
      review.media,
      "data-media-tab",
    )}<button id="review-large-player" class="btn btn-secondary btn-sm" aria-pressed="${review.largePlayer}">${review.largePlayer ? "返回并排" : "大画面"}</button></div><div class="player-body"><div id="source-media" ${review.media === "source" ? "" : "hidden"}><video id="review-source" data-task="${task.task_id}" data-segment="${s?.segment_id || ""}" controls preload="metadata" src="${htmlEscape(apiURL("/api/media/source/" + task.task_id))}"></video></div><div id="final-media" ${review.media === "final" ? "" : "hidden"}>${s?.final_valid ? `<video id="review-final" controls preload="metadata" src="${htmlEscape(apiURL("/api/media/final/" + s.segment_id + "?revision=" + s.revision))}"></video>` : emptyState("当前无有效成片，保存后需要重新生成")}</div><div class="density-empty"><span class="muted">暂无连续密度数据</span><button class="text-button" id="show-evidence">查看候选统计</button><div class="range-summary"><span id="source-range-start">${timecode(s?.source_start ?? 0)}</span><span>所选源区间</span><span id="source-range-end">${timecode(s?.source_end ?? 1)}</span></div></div><div class="range-controls"><label>源入点<input id="review-start" aria-label="源入点" value="${timecode(s?.source_start ?? 0)}"></label><button class="icon-button" id="review-in" aria-label="当前位置设为入点">${icon("clock")}</button><label>源出点<input id="review-end" aria-label="源出点" value="${timecode(s?.source_end ?? 1)}"></label><button class="icon-button" id="review-out" aria-label="当前位置设为出点">${icon("clock")}</button>${s ? '<button id="review-range-save" class="btn btn-secondary" aria-describedby="context-save">保存当前范围</button>' : ""}<button class="btn btn-ghost" data-dialog="points-dialog">${icon("scissors")}新建补选片段</button></div></div></section>
    <section class="editor-column"><div class="editor-body"><div class="section-heading"><h2>${htmlEscape(s?.title || "片段编辑")} <span id="review-draft-badge" class="badge orange">草稿未保存</span></h2><span class="hint">时间相对片段起点 ${icon("info-circle")}</span></div><div id="subtitle-panel" ${review.tab === "subtitles" ? "" : "hidden"}>${s ? `<div class="subtitle-empty" id="subtitle-empty" ${lines.length ? "hidden" : ""}>${s.state === "dropped" ? `<strong>当前片段已废弃</strong><p>${htmlEscape(s.drop_reason || "人工判断无需切片")}。源录播保留，本片段不再生成成片或发布。</p>` : `<strong>当前片段还没有字幕</strong><p>点击“本地模型识别字幕”自动转写当前片段，也可试听后手工添加。核对并保存字幕后才能生成成片。</p>`}</div><div class="subtitle-scroll" ${lines.length ? "" : "hidden"}><table class="list subtitle-table"><thead><tr><th>定位</th><th>开始时间</th><th>结束时间</th><th>字幕内容</th><th></th></tr></thead><tbody id="review-lines">${subtitleRows(lines)}</tbody></table></div><div class="subtitle-actions"><button id="review-transcribe" class="btn btn-primary btn-sm">本地模型识别字幕</button><button id="review-add-line" class="btn btn-secondary btn-sm">${icon("plus")}添加字幕行</button><button id="review-save" class="btn btn-primary">保存字幕</button></div><p class="hint subtitle-help">识别当前已保存的片段范围 · 结果填入草稿，核对后保存</p><p class="hint subtitle-help">点击行号定位字幕 · 时间从片段起点 00:00 计时</p><p class="hint save-note">${icon("info-circle")}保存字幕会使旧成片失效，需要重新生成</p>` : emptyState("选择或创建片段后编辑字幕")}</div><div id="content-panel" ${review.tab === "content" ? "" : "hidden"}>${content}<div class="evidence-section">${reviewEvidenceHTML()}</div></div><p id="review-message" role="status">${initial}</p></div></section></div>
    <section class="candidate-panel card"><h3>片段候选 <span class="muted">（共 ${review.segments.length} 个）</span></h3><div class="candidate-navigation"><button class="icon-button" id="candidate-prev" aria-label="向前滚动候选">${icon("chevron-left")}</button><div class="candidate-strip">${review.segments.map((x, i) => `<button class="candidate-card ${x.segment_id === s?.segment_id ? "selected" : ""}" data-segment="${x.segment_id}" aria-pressed="${x.segment_id === s?.segment_id}" title="${htmlEscape(x.title || "人工片段")}"><strong>${i + 1}. ${htmlEscape(x.title || "人工片段")}</strong><span class="num">${timecode(x.source_start)} – ${timecode(x.source_end)}</span>${statusBadge(x.publish_approval ? "已允许发布" : reviewStates[x.state] || x.state, x.publish_approval ? "green" : x.state === "dropped" ? "muted" : x.state === "awaiting_publish" ? "purple" : "blue")}</button>`).join("") || '<p id="candidate-empty" class="muted"></p>'}</div><button class="icon-button" id="candidate-next" aria-label="向后滚动候选">${icon("chevron-right")}</button></div><footer class="workbench-actions"><p class="hint">${icon("info-circle")}可在内容页查看 AI 判断与质量</p><div class="action-row"><span id="review-save-hint" class="muted" role="status"></span>${s ? '<button id="review-drop-open" class="btn btn-secondary">废弃当前片段</button><button id="review-finalize" class="btn btn-muted">重新生成成片</button><button id="review-approve" class="btn btn-primary">去投稿</button>' : ""}</div></footer><p id="review-job" role="status"></p></section>` +
    dialogHTML(
      "source-dialog",
      "场次与分析管理",
      sourceTools +
        `<div class="action-row"><button id="review-analyze" class="btn btn-secondary">AI 分析当前选中的录播</button><button id="review-cancel" class="btn btn-secondary">取消等待分析</button><button id="review-skip" class="btn btn-secondary">跳过本场分析</button></div><p class="hint">主播档案可开启 00:00 批量分析。其他主播${review.autoAnalysis ? "在北京时间 00:00 自动按实时方式分析。" : "在你点击分析按钮后开始实时分析。"} <a href="#/settings?tab=processing">修改自动切片设置</a></p><p class="muted" id="recording-manager-state"></p>`,
    ) +
    (s ? dialogHTML(
      "drop-dialog",
      "废弃当前片段",
      `<p>废弃“${htmlEscape(s.title || "当前片段")}”后，本片段停止成片和发布，并撤回尚未批准的成片暂存。源录播保留。</p><label class="field">废弃类型<select id="review-drop-kind">${editorialKindOptions('content')}</select></label><label class="field">废弃原因（选填）<input id="review-drop-reason" maxlength="1000" placeholder="例如：只是交代经过，没有想看的反应"></label><label class="editorial-check"><input id="review-drop-uncertain" type="checkbox">拿不准，不作为明确好坏样本</label><div class="dialog-actions"><button id="review-drop" class="btn btn-primary">确认废弃</button></div>`,
    ) : "") +
    dialogHTML(
      "points-dialog",
      "人工补选 / 编辑片段",
      `<label class="field">标题<input id="review-title" value="${htmlEscape(s?.title || "")}"></label><label class="field">补选 / 修改理由（选填）<input id="review-note" maxlength="1000" placeholder="哪处值得留下 / 为什么改到这里"></label><label class="editorial-check"><input id="review-points-uncertain" type="checkbox">拿不准</label><p class="muted">入出点使用右侧填写的源时间。“新建人工片段”会增加一条候选；修改当前片段请使用“保存当前片段范围”。</p><div class="dialog-actions"><button id="review-create" class="btn btn-primary">新建人工片段</button>${s ? '<button id="review-range" class="btn btn-secondary">保存当前片段范围</button>' : ""}</div>`,
    ) +
    dialogHTML(
      "finish-dialog",
      "整场审核与回收",
      `<label><input type="checkbox" id="review-no-content">确认本场无可保留内容</label><div class="action-row"><button id="review-finish" class="btn btn-primary">完成整场审核</button></div><p id="source-review-message" role="status">${complete ? "审核记录已保存" : "整场尚未终审"}</p><div class="action-row"><span id="source-drag" draggable="true" tabindex="0">拖动当前源场次到回收区</span><button id="source-recycle-zone" class="btn btn-secondary">源包回收区（也可点击）</button></div><p class="muted">回收沿用整场审核与源包检查，后台会显示阻塞原因。</p>`,
    )
  );
}
