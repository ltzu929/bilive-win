/* Real manual workbench. Drafts stay local until explicitly saved. */
const review = {
  recordings: [],
  task: null,
  segments: [],
  segment: null,
  offset: 0,
  evidenceOffset: 0,
  tab: "content",
  media: "source",
  unsaved: false,
  styleUnsaved: false,
  savingSubtitles: false,
  rangeUnsaved: false,
  largePlayer: false,
  pickerCollapsed: true,
};
const recordingPicker = { query: "", up: "", from: "", to: "", group: "date", sort: "newest", offset: 0, scrollTop: 0 };
function captureRecordingPickerScroll() {
  const list = document.getElementById("recording-results");
  if (list) recordingPicker.scrollTop = list.scrollTop;
}
function recordingMeta(recording) {
  const path = recording.source_relpath.replaceAll("\\", "/");
  const parts = path.split("/"), name = parts.at(-1);
  const folder = parts.length > 1 ? parts.at(-2) : "";
  const room = folder.match(/^(\d+)(?:\s*-|_|$)/)?.[1] ||
    name.match(/^(?:blive_)?(\d+)[_-]/)?.[1] || "";
  const upName = folder.match(/^\d+\s*-\s*(.+)$/)?.[1] || (room ? `房间 ${room}` : folder || "未知 UP");
  const match = name.match(/(20\d{2})[-_]?(\d{2})[-_]?(\d{2})[-_](\d{2})[-_]?(\d{2})[-_]?(\d{2})(?=[_.-]|$)/);
  let date = "", time = "", epoch = null;
  if (match) {
    date = `${match[1]}-${match[2]}-${match[3]}`;
    time = `${match[4]}:${match[5]}:${match[6]}`;
    const parsed = Date.parse(`${date}T${time}+08:00`);
    if (Number.isFinite(parsed) && new Date(parsed + 8*3600000).toISOString().slice(0, 19) === `${date}T${time}`) epoch = parsed;
    else { date = ""; time = ""; }
  }
  return { ...recording, name, room, upName, upKey: room || folder || "unknown", date, time, epoch };
}
function sortedRecordings(items, sort = recordingPicker.sort) {
  return [...items].sort((a, b) => {
    if (sort.startsWith("up")) {
      const up = a.upName.localeCompare(b.upName, "zh-CN") || a.upKey.localeCompare(b.upKey);
      if (up) return sort === "up-desc" ? -up : up;
    }
    if (a.epoch == null && b.epoch != null) return 1;
    if (b.epoch == null && a.epoch != null) return -1;
    const delta = (a.epoch ?? 0) - (b.epoch ?? 0);
    return (sort === "oldest" ? delta : -delta) || a.source_relpath.localeCompare(b.source_relpath, "zh-CN");
  });
}
function recordingPickerHTML() {
  const ups = new Map(review.recordings.map(recordingMeta).map(r => [r.upKey, r.upName]));
  return `<div class="recording-filters"><label class="field recording-search">搜索<input id="recording-search" type="search" aria-label="搜索场次" placeholder="搜索 UP、房间号或文件名" value="${htmlEscape(recordingPicker.query)}"></label>
    <label class="field">UP<select id="recording-up" aria-label="按 UP 筛选"><option value="">全部 UP</option>${[...ups].sort((a,b)=>a[1].localeCompare(b[1],"zh-CN")).map(([key,name])=>`<option value="${htmlEscape(key)}" ${key===recordingPicker.up?"selected":""}>${htmlEscape(name)}</option>`).join("")}</select></label>
    <label class="field">分类<select id="recording-group" aria-label="场次分类"><option value="date">按录制日期</option><option value="up">按 UP</option><option value="none">不分组</option></select></label>
    <label class="field">排序<select id="recording-sort" aria-label="场次排序"><option value="newest">时间：最新在前</option><option value="oldest">时间：最早在前</option><option value="up-asc">UP：名称正序</option><option value="up-desc">UP：名称倒序</option></select></label>
    <label class="field">开始日期<input id="recording-from" type="date" aria-label="开始日期" value="${recordingPicker.from}"></label><label class="field">结束日期<input id="recording-to" type="date" aria-label="结束日期" value="${recordingPicker.to}"></label>
    <button class="btn btn-secondary btn-sm" id="recording-reset">清除筛选</button></div>
    <p class="hint">录制时间来自文件名；无法识别的时间单独显示为未知。</p><div id="recording-results" class="recording-results"></div><div class="recording-pagination"><button id="recording-prev" class="btn btn-secondary btn-sm">上一页场次</button><span id="recording-count" role="status"></span><button id="recording-next" class="btn btn-secondary btn-sm">下一页场次</button></div>`;
}
function drawRecordingResults(scrollTop = 0) {
  const host = document.getElementById("recording-results");
  if (!host) return;
  recordingPicker.scrollTop = scrollTop;
  if (recordingPicker.from && recordingPicker.to && recordingPicker.from > recordingPicker.to) {
    host.innerHTML = emptyState("开始日期不能晚于结束日期");
    setMessage("recording-count", "请调整日期范围");
    for (const id of ["recording-prev", "recording-next"]) document.getElementById(id).disabled = true;
    return;
  }
  const query = recordingPicker.query.trim().toLocaleLowerCase();
  let items = sortedRecordings(review.recordings.map(recordingMeta).filter(r =>
    (!recordingPicker.up || r.upKey === recordingPicker.up) &&
    (!recordingPicker.from || r.date && r.date >= recordingPicker.from) &&
    (!recordingPicker.to || r.date && r.date <= recordingPicker.to) &&
    (!query || `${r.upName} ${r.room} ${r.source_relpath}`.toLocaleLowerCase().includes(query))));
  const groups = new Map();
  for (const r of items) {
    const key = recordingPicker.group === "up" ? r.upKey : recordingPicker.group === "date" ? r.date || "unknown" : "all";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const entries = [...groups].sort(([a, left], [b, right]) => {
    if (recordingPicker.group === "date") {
      if (a === "unknown") return 1;
      if (b === "unknown") return -1;
      return recordingPicker.sort === "oldest" ? a.localeCompare(b) : b.localeCompare(a);
    }
    if (recordingPicker.group === "up") {
      const delta = left[0].upName.localeCompare(right[0].upName, "zh-CN") || a.localeCompare(b);
      return recordingPicker.sort === "up-desc" ? -delta : delta;
    }
    return 0;
  });
  items = entries.flatMap(([,rows])=>rows);
  recordingPicker.offset = Math.min(recordingPicker.offset, Math.max(0, Math.floor((items.length-1)/20)*20));
  const visible = items.slice(recordingPicker.offset, recordingPicker.offset+20);
  let previous = null;
  host.innerHTML = visible.map(r => {
    const group = recordingPicker.group === "up" ? r.upKey : r.date || "unknown";
    const heading = recordingPicker.group !== "none" && group !== previous ?
      `<h3 class="recording-group-title">${htmlEscape(recordingPicker.group === "up" ? r.upName : r.date || "录制时间未知")}</h3>` : "";
    previous = group;
    const selected = r.task_id === review.task?.task_id;
    return `${heading}<button class="recording-option ${selected?"selected":""}" data-recording="${htmlEscape(r.task_id)}" aria-pressed="${selected}"><span class="recording-option-title"><strong>${htmlEscape(r.upName)}</strong><span>${htmlEscape(r.date ? `${r.date} ${r.time}` : "录制时间未知")}</span>${selected?statusBadge("当前场次","blue"):""}</span><span class="recording-file" title="${htmlEscape(r.source_relpath)}">${htmlEscape(r.name)}</span><span class="recording-meta">${htmlEscape(r.room?`房间 ${r.room} · `:"")}${bytesLabel(r.size)}</span></button>`;
  }).join("") || emptyState("没有符合条件的场次，请调整或清除筛选");
  host.scrollTop = scrollTop;
  setMessage("recording-count", `筛选 ${items.length} / 全部 ${review.recordings.length} 场${items.length?` · ${recordingPicker.offset+1}–${recordingPicker.offset+visible.length}`:""}`);
  document.getElementById("recording-prev").disabled = recordingPicker.offset === 0;
  document.getElementById("recording-next").disabled = recordingPicker.offset+20 >= items.length;
  host.querySelectorAll("[data-recording]").forEach(button => button.onclick = () => {
    if (button.dataset.recording === review.task?.task_id) {
      document.getElementById("source-dialog")?.close();
      return;
    }
    location.hash = pageLink("library", { source_task_id: button.dataset.recording });
  });
}
function bindRecordingPicker() {
  for (const [id,key] of [["recording-search","query"],["recording-up","up"],["recording-from","from"],["recording-to","to"],["recording-group","group"],["recording-sort","sort"]]) {
    const control = document.getElementById(id);
    control.value = recordingPicker[key];
    control.addEventListener(id === "recording-search" ? "input" : "change", () => {
      recordingPicker[key] = control.value;
      recordingPicker.offset = 0;
      drawRecordingResults();
    });
  }
  document.getElementById("recording-reset").onclick = () => {
    for (const [id,key] of [["recording-search","query"],["recording-up","up"],["recording-from","from"],["recording-to","to"]]) {
      recordingPicker[key] = "";
      document.getElementById(id).value = "";
    }
    recordingPicker.offset = 0;
    drawRecordingResults();
  };
  document.getElementById("recording-prev").onclick = () => { recordingPicker.offset -= 20; drawRecordingResults(); };
  document.getElementById("recording-next").onclick = () => { recordingPicker.offset += 20; drawRecordingResults(); };
  drawRecordingResults(recordingPicker.scrollTop);
}
const bytesLabel = (n) =>
  Number.isFinite(n)
    ? n >= 1073741824
      ? `${(n / 1073741824).toFixed(2)} GiB`
      : `${(n / 1048576).toFixed(2)} MiB`
    : "未知";
const reviewStates = {
  needs_review: "待人工审核",
  needs_finalize: "需要生成成片",
  staging_failed: "成片暂存失败",
  awaiting_publish: "待发布确认",
  queued: "已批准，等待上传",
  uploading: "上传中",
  uploaded: "已上传，等待投稿",
  publishing: "投稿中",
  unconfirmed: "投稿待核对",
  published: "已发布",
  failed: "发布失败",
  dropped: "已废弃",
};
const reviewJobStates = {
  pending: "等待处理",
  processing: "正在处理",
  done: "已完成",
  failed: "处理失败",
};
const actionLabels = {
  refine_chat: "聊天精剪预览",
  transcribe_subtitles: "字幕识别",
  finalize: "成片生成",
  reburn: "成片重烧",
  render: "成片生成",
  generate_metadata: "文案生成",
  retry_judge: "重新判断",
  approve_publish: "发布批准",
};
let reviewTimer;
const autoChatPreviews = new Set();
const stageLabels = {
  candidate_cut: "候选裁剪",
  auxiliary_asr: "辅助转写",
  judgment: "内容判断",
  formal_asr: "正式转写",
  correction: "校正尝试",
  subtitles_save: "字幕保存",
  finalize: "成片生成",
  manual_finalize: "人工成片生成",
  stage: "暂存",
};
function stageTimings(timings) {
  return (
    Object.entries(timings || {})
      .map(
        ([name, v]) =>
          `${htmlEscape(stageLabels[name] || name)}：${Number.isFinite(v.elapsed_seconds) ? v.elapsed_seconds.toFixed(2) + " 秒" : "耗时未知"}${v.status === "failed" ? "（失败）" : v.status === "processing" ? "（处理中）" : ""}`,
      )
      .join(" · ") || "暂无阶段耗时记录"
  );
}
const draftKey = () =>
  `bilive:subtitle:${review.task?.task_id}:${review.segment?.segment_id}`;
const styleDraftKey = () =>
  `bilive:style:${review.task?.task_id}:${review.segment?.segment_id}`;
const rangeDrafts = new Map();
function captureRangeDraft() {
  const s = review.segment;
  const start = document.getElementById("review-start"), end = document.getElementById("review-end");
  if (!s || !start || !end || document.getElementById("review-source")?.dataset.segment !== s.segment_id) return;
  if (start.value === timecode(s.source_start) && end.value === timecode(s.source_end))
    rangeDrafts.delete(s.segment_id);
  else rangeDrafts.set(s.segment_id, {start: start.value, end: end.value,
    reason: document.getElementById('review-range-reason')?.value || ''});
}
function rangePoint(id, saved) {
  const input = document.getElementById(id).value.trim();
  return input === timecode(saved) ? saved : parseTimecode(input);
}
function reviewMessage(text) {
  const e = document.getElementById("review-message");
  if (e) e.textContent = text;
  setMessage("context-feedback", text);
}
function collectReviewLines(raw = false) {
  return [...document.querySelectorAll("#review-lines tr")].map((tr) => ({
    start: raw ? 0 : parseTimecode(tr.querySelector("[data-start]").value),
    end: raw ? 0 : parseTimecode(tr.querySelector("[data-end]").value),
    text: tr.querySelector("[data-text]").value,
    ...(raw
      ? {
          startText: tr.querySelector("[data-start]").value,
          endText: tr.querySelector("[data-end]").value,
        }
      : {}),
  }));
}
async function saveReviewSubtitles(s, mutateReview) {
  const subtitleKey = draftKey(), styleKey = styleDraftKey();
  const saveStyle = review.styleUnsaved;
  const style = saveStyle ? JSON.parse(document.getElementById("review-style").value) : null;
  if (review.unsaved || s.subtitles_revision !== s.revision || !s.subtitles?.length) {
    const lines = collectReviewLines();
    const saved = await mutateReview("/api/subtitles/save", {
      segment_id: s.segment_id,
      expected_revision: s.revision,
      duration: s.source_end - s.source_start,
      lines,
    });
    Object.assign(s, saved, {subtitles: lines, final_valid: false});
    review.unsaved = false;
    localStorage.removeItem(subtitleKey);
  }
  if (saveStyle) {
    const saved = await mutateReview(`/api/segments/${s.segment_id}/style`, {
      expected_revision: s.revision, style,
    });
    Object.assign(s, saved, {final_valid: false});
    review.styleUnsaved = false;
    localStorage.removeItem(styleKey);
  }
}
function writeReviewDraft() {
  if (!review.segment) return;
  document.querySelectorAll("#review-lines tr").forEach((row, index) => {
    const seek = row.querySelector("[data-subtitle-seek]");
    seek.textContent = index + 1;
    seek.setAttribute("aria-label", `定位第${index + 1}行字幕`);
    row
      .querySelector("[data-start]")
      .setAttribute("aria-label", `第${index + 1}行开始时间`);
    row
      .querySelector("[data-end]")
      .setAttribute("aria-label", `第${index + 1}行结束时间`);
    row
      .querySelector("[data-text]")
      .setAttribute("aria-label", `第${index + 1}行字幕`);
  });
  review.unsaved = true;
  updateSubtitleEmptyState();
  updateReviewActions();
  try {
    localStorage.setItem(
      draftKey(),
      JSON.stringify({
        revision: review.segment.revision,
        lines: collectReviewLines(true),
      }),
    );
    reviewMessage("有未保存字幕 · 草稿保存在此浏览器");
  } catch {
    reviewMessage("有未保存字幕 · 浏览器草稿存储不可用，请保留文本");
  }
}
function updateSubtitleEmptyState() {
  const empty = document.getElementById("subtitle-empty");
  const hasLines = !!document.querySelector("#review-lines tr");
  if (empty) empty.hidden = hasLines;
  const table = document.querySelector(".subtitle-scroll");
  if (table) table.hidden = !hasLines;
}
function subtitleRows(lines) {
  return lines
    .map(
      (l, i) =>
        `<tr><td><button class="subtitle-seek text-button" data-subtitle-seek aria-label="定位第${i + 1}行字幕" title="定位到此行字幕">${i + 1}</button></td><td><input aria-label="第${i + 1}行开始时间" data-start value="${htmlEscape(l.startText ?? timecode(l.start, true, true))}"></td><td><input aria-label="第${i + 1}行结束时间" data-end value="${htmlEscape(l.endText ?? timecode(l.end, true, true))}"></td><td><textarea aria-label="第${i + 1}行字幕" data-text rows="2">${htmlEscape(l.text)}</textarea></td><td><button class="icon-button" data-delete-line aria-label="删除字幕行">${icon("trash")}</button></td></tr>`,
    )
    .join("");
}
function capturePlayback() {
  const source = document.getElementById("review-source");
  const final = document.getElementById("review-final");
  if (source)
    review.playback = {
      task: source.dataset.task,
      segment: source.dataset.segment,
      time: source.currentTime,
      paused: source.paused,
      finalTime: final?.currentTime,
      finalPaused: final?.paused,
    };
}
function metadataSuggestionHTML(s) {
  const job = s?.metadata_job;
  if (!job) return "";
  if (job.status === "failed")
    return `<p role="alert">文案生成失败：${htmlEscape(job.result?.error || "请重试")}。原投稿资料保留。</p>`;
  if (["pending", "processing"].includes(job.status))
    return '<p role="status">正在根据当前已保存字幕生成文案建议…</p>';
  if (job.payload?.revision !== s.revision || job.result?.revision !== s.revision)
    return '<p class="hint">片段已修改，旧文案建议不再适用，请重新生成。</p>';
  const metadata = job.result?.metadata;
  if (!metadata) return "";
  return `<h4>文案建议</h4><p><strong>${htmlEscape(metadata.title)}</strong></p><p>${htmlEscape(metadata.description)}</p><p class="hint">TAG：${htmlEscape(metadata.tags.join("，"))}</p><button id="review-metadata-apply" class="btn btn-secondary" type="button">采用建议</button><p class="hint">建议尚未保存，请对照片段核对；采用后仍可修改。</p>`;
}

async function renderManualWorkbench() {
  captureRangeDraft();
  clearTimeout(reviewTimer);
  clearTimeout(analysisTimer);
  capturePlayback();
  captureRecordingPickerScroll();
  const current = beginPage("library");
  document.getElementById("main").innerHTML =
    pageHead("录播库") + emptyState("正在读取本机录播…");
  try {
    const params = pageParams(),
      sourceLink = params.get("source_task_id"),
      segmentLink = params.get("segment_id"),
      room = params.get("room");
    let selected = review.task;
    const signature = params.toString(),
      newLink = review.linkSignature !== signature;
    if (newLink && ["content", "subtitles", "final"].includes(params.get("mode"))) review.tab = params.get("mode");
    const all = await readAllPages("/api/recordings", current);
    if (!current()) return;
    const ordered = sortedRecordings(all.map(recordingMeta), "newest");
    if (newLink && sourceLink && sourceLink !== review.task?.task_id) {
      review.tab = ["subtitles","final"].includes(params.get("mode")) ? params.get("mode") : "content";
      review.media = "source";
    }
    const scoped = room ? ordered.filter(r => r.room === room) : ordered;
    if (newLink && room) {
      Object.assign(recordingPicker, { query: "", up: room, from: "", to: "", offset: 0, scrollTop: 0 });
    }
    if (sourceLink && newLink) {
      selected = ordered.find(r => r.task_id === sourceLink);
      if (!selected) throw new Error("该场次已不在录播库中，请从场次列表重新选择");
    } else if (!selected || !scoped.some(r => r.task_id === selected.task_id)) {
      selected = scoped[0] || null;
      review.evidenceOffset = 0;
    }
    if (selected?.task_id !== review.task?.task_id) review.evidenceOffset = 0;
    let segments = [],
      analysisJob = null,
      evidence = null,
      lifecycle = null,
      segment = null;
    if (selected) {
      const [data, ev, life] = await Promise.all([
        reviewAPI(`/api/recordings/${selected.task_id}/segments`),
        reviewAPI(
          `/api/recordings/${selected.task_id}/evidence?limit=20&offset=${review.evidenceOffset}`,
        ),
        reviewAPI(`/api/recordings/${selected.task_id}/lifecycle`),
      ]);
      segments = data.items.sort((a, b) => a.source_start - b.source_start);
      analysisJob = data.analysis_job;
      review.analysisWorker = data.worker;
      review.autoAnalysis = data.auto_analysis_enabled === true;
      evidence = ev;
      lifecycle = life.record;
      const chosen =
        segments.find(
          (r) =>
            r.segment_id ===
            (newLink && segmentLink ? segmentLink : review.segment?.segment_id),
        ) || segments[0];
      if (chosen)
        segment = await reviewAPI(`/api/segments/${chosen.segment_id}`);
    }
    if (!current()) return;
    Object.assign(review, {
      task: selected,
      recordings: all,
      total: all.length,
      segments,
      analysisSegments: segments,
      analysisProgress: null,
      analysisJob,
      evidence,
      lifecycle,
      segment,
      linkSignature: signature,
    });
    if (selected) {
      const meta = recordingMeta(selected);
      rememberRoom(meta.room,meta.upName);
      if (!segment) { review.tab="content"; review.media="source"; }
      params.set("source_task_id", selected.task_id);
      if (segment) params.set("segment_id", segment.segment_id);
      else params.delete("segment_id");
      params.set("mode", review.tab);
      history.replaceState(null, "", `#/library?${params}`);
      review.linkSignature = params.toString();
    }
    drawManualWorkbench();
    if (params.has("manual") && selected) {
      params.delete("manual");
      history.replaceState(null,"",`#/library?${params}`);
      review.linkSignature=params.toString();
      byId("review-start").focus();
      byId("review-start").select();
    }
  } catch (e) {
    if (current()) pageError("录播库", e, renderManualWorkbench);
  }
}
function candidateNeedsReview(s) {
  return !s.human_reviewed && !s.publish_approval && s.state !== "dropped";
}

function drawManualWorkbench() {
  captureRecordingPickerScroll();
  const main = document.getElementById("main");
  const s = review.segment,
    task = review.task;
  const preserveAnalysisPlayback = review.analysisPlaybackTask === task?.task_id;
  review.analysisPlaybackTask = null;
  const subtitleKey = draftKey(),
    styleKey = styleDraftKey(),
    viewEpoch = pageEpoch;
  const stillHere = () =>
    pageEpoch === viewEpoch &&
    pageKey() === "library" &&
    review.task?.task_id === task?.task_id &&
    review.segment?.segment_id === s?.segment_id;
  const mutateReview = async (path, body) => {
    const result = await reviewAPI(path, body);
    if (!stillHere()) throw new Error("View changed");
    return result;
  };
  let lines = s?.subtitles || [],
    draft = null;
  try {
    draft = s && JSON.parse(localStorage.getItem(subtitleKey));
  } catch {
    /* unavailable draft storage */
  }
  if (draft) lines = draft.lines;
  const transcript = !draft && s?.transcription_job?.status === "done" &&
    s.transcription_job.payload.revision === s.revision &&
    s.transcription_job.result?.lines?.length ? s.transcription_job.result.lines : null;
  if (transcript) lines = transcript;
  const initial = s?.state === "dropped" ? `已废弃：${s.drop_reason || "人工判断无需切片"}` : draft
    ? draft.revision === s.revision
      ? "已恢复未保存草稿"
      : "草稿版本与服务端不同，请核对后保存；原草稿已保留"
    : s && s.subtitles_revision === s.revision && lines.length
      ? "服务端已保存字幕版本"
      : s ? "等待补充 / 确认当前片段字幕" : "";
  review.unsaved = !!draft;
  review.styleUnsaved = false;
  review.rangeUnsaved = false;
  main.innerHTML = reviewMarkup(s, task, lines, initial);
  arrangeReviewWorkbench();
  if (hasChatPreview(s)) {
    const media = document.createElement('div');
    media.id = 'chat-media';
    media.hidden = true;
    const player = document.createElement('video');
    player.id = 'review-chat';
    player.controls = true;
    player.preload = 'metadata';
    player.src = apiURL(`/api/media/chat-preview/${s.segment_id}/${s.chat_draft.id}`);
    media.append(player);
    document.getElementById('final-media').after(media);
  }
  updateRecordingAnalysis();
  if (!s) updateReviewActions();
  restorePageScroll("library");
  bindDialogs();
  bindTabKeyboard(main);
  const switchTab = bindReviewNavigation(s, task);
  document.getElementById("review-refresh").onclick = renderManualWorkbench;
  bindRecordingPicker();
  if (!task) return;
  const editor = {task, s, subtitleKey, styleKey, mutateReview, stillHere};
  bindRecordingActions(editor);
  const {source, final} = bindReviewPlayback(s, task, preserveAnalysisPlayback);
  bindReviewRange(editor, source);
  review.analysisInputs = analysisInputSnapshot();
  const analysisPollDelay = recordingPollDelay(review.analysisJob, review.evidence);
  if (analysisPollDelay) analysisTimer = setTimeout(() => watchRecordingAnalysis(task.task_id, viewEpoch), analysisPollDelay);
  if (!s) {
    document.querySelector('[data-media-tab="final"]').disabled = true;
    return;
  }
  const chatPlayer = document.getElementById('review-chat');
  bindCandidateReview(editor);
  bindReviewStyle(editor);
  bindReviewSubtitles(editor, source, final, chatPlayer);
  bindRenderActions(editor, chatPlayer);
  updateReviewActions();
  switchTab(review.tab);
  if (transcript) {
    writeReviewDraft();
    reviewMessage("本地识别完成，字幕已填入草稿。请试听核对后保存字幕。");
  }
  if (s.active_job) watchReviewJob(s.active_job.job_id);
}

function bindReviewNavigation(s, task) {
  const largePlayer = document.getElementById("review-large-player");
  if (largePlayer) largePlayer.onclick = () => {
    review.largePlayer = !review.largePlayer;
    document.querySelector(".workbench-grid").classList.toggle("large-player", review.largePlayer);
    largePlayer.textContent = review.largePlayer ? "标准画面" : "大画面";
    largePlayer.setAttribute("aria-pressed", review.largePlayer);
  };
  const switchTab = (tab) => {
    review.tab = tab;
    const params = pageParams();
    params.set("mode", tab);
    history.replaceState(null, "", `#/library?${params}`);
    review.linkSignature = params.toString();
    document.getElementById("subtitle-panel").hidden = tab !== "subtitles";
    document.getElementById("content-panel").hidden = tab !== "content";
    document.getElementById("final-panel").hidden = tab !== "final";
    document.querySelector(".recording-workspace").dataset.mode = tab;
    document.querySelectorAll("[data-review-tab]").forEach((b) => {
      b.classList.toggle("active", b.dataset.reviewTab === tab);
      b.setAttribute("aria-selected", b.dataset.reviewTab === tab);
      b.tabIndex = b.dataset.reviewTab === tab ? 0 : -1;
    });
    if (tab === "final") {
      const media = hasChatPreview(s) && (chatChanges(s) || !s.final_valid) ? 'chat' : 'final';
      document.querySelector(`[data-media-tab="${media}"]`)?.click();
    }
    else document.querySelector('[data-media-tab="source"]')?.click();
    updateReviewActions();
    const build = document.getElementById('chat-build');
    const key = s && s.segment_id + '/' + s.revision;
    if (tab === 'final' && s?.chat_kind === 'chat' && build && !build.disabled && build.onclick &&
        !autoChatPreviews.has(key) && !(s.last_job?.action === 'refine_chat' && s.last_job.revision === s.revision) &&
        !['pending', 'processing'].includes(review.analysisJob?.status)) {
      autoChatPreviews.add(key);
      build.click();
    }
  };
  document
    .querySelectorAll("[data-review-tab]")
    .forEach((b) => (b.onclick = () => switchTab(b.dataset.reviewTab)));
  document.querySelectorAll("[data-media-tab]").forEach(
    (b) =>
      (b.onclick = () => {
        review.media = b.dataset.mediaTab;
        document.getElementById("source-media").hidden =
          review.media !== "source";
        document.getElementById("final-media").hidden =
          review.media !== "final";
        const chat = document.getElementById('chat-media');
        if (chat) chat.hidden = review.media !== 'chat';
        document.querySelectorAll("[data-media-tab]").forEach((t) => {
          t.classList.toggle("active", t === b);
          t.setAttribute("aria-selected", t === b);
        });
        document
          .querySelectorAll(".player-body video")
          .forEach((v) => v.pause());
      }),
  );
  if (task) {
    document.getElementById("show-evidence").onclick = () => {
      switchTab("content");
      document.getElementById("recording-evidence").open = true;
      document.getElementById("recording-evidence").scrollIntoView({block:"start"});
    };
    const strip = document.querySelector(".candidate-strip");
    document.getElementById("candidate-prev").onclick = () =>
      strip.scrollBy({ left: -300, behavior: "smooth" });
    document.getElementById("candidate-next").onclick = () =>
      strip.scrollBy({ left: 300, behavior: "smooth" });
    const selectedCard = strip.querySelector('.selected');
    if (selectedCard) strip.scrollLeft = Math.max(0,
      selectedCard.offsetLeft - strip.offsetLeft - (strip.clientWidth - selectedCard.clientWidth) / 2);
    for (const id of ["review-start", "review-end"])
      document.getElementById(id).oninput = () => {
        setMessage(
          id === "review-start" ? "source-range-start" : "source-range-end",
          document.getElementById(id).value,
        );
      };
  }
  return switchTab;
}

function bindReviewPlayback(s, task, preserveAnalysisPlayback) {
  const source = document.getElementById("review-source");
  if (!s) source.ontimeupdate = () => setMessage("context-position",timecode(source.currentTime));
  source.onloadedmetadata = () => {
    setMessage("recording-duration", Number.isFinite(source.duration) ? `时长 ${timecode(Math.floor(source.duration))}` : "时长未知");
    const saved = review.playback,
      same =
        saved?.task === task.task_id && (preserveAnalysisPlayback || saved.segment === (s?.segment_id || ""));
    source.currentTime = same ? saved.time : s?.source_start || 0;
    if (same && !saved.paused && review.media === "source")
      source.play().catch(() => {});
  };
  const final = document.getElementById("review-final");
  if (final)
    final.onloadedmetadata = () => {
      const saved = review.playback;
      if (
        saved?.task === task.task_id &&
        saved.segment === s.segment_id &&
        saved.finalTime != null
      ) {
        final.currentTime = saved.finalTime;
        if (!saved.finalPaused && review.media === "final")
          final.play().catch(() => {});
      }
    };
  return {source, final};
}

function bindReviewRange({task, s, mutateReview, stillHere}, source) {
  const setRangePoint = (id, value) => {
    const input = document.getElementById(id);
    input.value = timecode(value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  document.getElementById("review-in").onclick = () =>
    setRangePoint("review-start", source.currentTime);
  document.getElementById("review-out").onclick = () =>
    setRangePoint("review-end", source.currentTime);
  const points = async (update, rangeReason) => {
    try {
      if (update && (review.unsaved || review.styleUnsaved))
        throw new Error("请先保存字幕、样式和投稿资料草稿，再修改范围");
      const requested = {
        source_relpath: task.source_relpath,
        source_start: rangePoint("review-start", s?.source_start),
        source_end: rangePoint("review-end", s?.source_end),
        title: document.getElementById("review-title").value,
        note: rangeReason ?? document.getElementById("review-note").value,
        uncertain: rangeReason === undefined && document.getElementById('review-points-uncertain').checked,
        ...(update
          ? { segment_id: s.segment_id, expected_revision: s.revision }
          : {}),
      };
      const out = await mutateReview("/api/segments/point", requested);
      review.segment = out;
      await renderManualWorkbench();
      const saved = review.segment;
      const matches = saved?.segment_id === out.segment_id &&
        Math.abs(saved.source_start - requested.source_start) < .005 &&
        Math.abs(saved.source_end - requested.source_end) < .005;
      if (!matches) {
        reviewMessage(`范围未按输入保存。请求范围 ${timecode(requested.source_start)} – ${timecode(requested.source_end)}；请核对上方已保存范围后重试。`);
        return;
      }
      reviewMessage(`${update ? "当前片段范围已保存" : "补选片段已保存"}：${timecode(saved.source_start)} – ${timecode(saved.source_end)}。请检查内容，补充当前范围的字幕并生成成片。`);
    } catch (e) {
      if (!stillHere()) return;
      alert(e.message);
    }
  };
  document.getElementById("review-create").onclick = () => points(false);
  if (s) {
    const rangeChanged = () => {
      try {
        review.rangeUnsaved = Math.abs(rangePoint("review-start", s.source_start) - s.source_start) > .005 ||
          Math.abs(rangePoint("review-end", s.source_end) - s.source_end) > .005;
      } catch { review.rangeUnsaved = true; }
      updateReviewActions();
    };
    for (const id of ["review-start", "review-end"]) document.getElementById(id).oninput = rangeChanged;
    const rangeDraft = rangeDrafts.get(s.segment_id);
    if (rangeDraft) {
      document.getElementById("review-start").value = rangeDraft.start;
      document.getElementById("review-end").value = rangeDraft.end;
      document.getElementById('review-range-reason').value = rangeDraft.reason || '';
      rangeChanged();
    }
    document.getElementById("review-range-save").onclick = () => {
      points(true, document.getElementById('review-range-reason').value);
    };
  }
  document.querySelectorAll("button.candidate-card[data-segment]").forEach(
    (b) =>
      (b.onclick = () => {
        captureRangeDraft();
        capturePlayback();
        review.segment = { segment_id: b.dataset.segment };
        review.tab = "content";
        review.media = "source";
        renderManualWorkbench();
      }),
  );
  if (!s) return;
  document.querySelectorAll("[data-rejudge-range]").forEach(
    (b) =>
      (b.onclick = () => {
        const r = s.latest_rejudgment.results[Number(b.dataset.rejudgeRange)],
          trim = r.suggested_trim;
        if (
          typeof trim.trim_start !== "number" ||
          typeof trim.trim_end !== "number"
        ) {
          reviewMessage("判断区间无效，原编辑保留");
          return;
        }
        const start =
            Number(s.latest_rejudgment.candidate_start) +
            Number(trim.trim_start),
          end =
            Number(s.latest_rejudgment.candidate_start) + Number(trim.trim_end);
        if (
          !Number.isFinite(start) ||
          !Number.isFinite(end) ||
          start < s.latest_rejudgment.candidate_start ||
          end <= start ||
          end > s.latest_rejudgment.candidate_end + 0.01
        ) {
          reviewMessage("判断区间无效，原编辑保留");
          return;
        }
        setRangePoint("review-start", start);
        setRangePoint("review-end", end);
        showDialog("points-dialog");
        document.getElementById("review-title").value = r.title;
        reviewMessage("建议已填入草稿，尚未保存范围或授权发布");
      }),
  );
  document.getElementById("review-range").onclick = () => points(true);
}

function bindCandidateReview({task, s, subtitleKey, styleKey, mutateReview, stillHere}) {
  const advanceCandidate = async () => {
    const refreshed = await mutateReview(`/api/recordings/${task.task_id}/segments`);
    const ordered = refreshed.items.sort((a, b) => a.source_start - b.source_start);
    const index = ordered.findIndex(x => x.segment_id === s.segment_id);
    const next = [...ordered.slice(index + 1), ...ordered.slice(0, index)].find(candidateNeedsReview);
    review.segment = next || ordered.find(x => x.segment_id === s.segment_id && x.state !== "dropped") || ordered.find(x => x.state !== "dropped") || null;
    review.tab = next ? "content" : "subtitles";
    review.media = "source";
    await renderManualWorkbench();
    reviewMessage(next ? "决定已保存，已选择下一个未审核候选。" : "候选已处理完成，可以检查保留片段的字幕。");
  };
  document.getElementById("review-keep").onclick = async event => {
    event.currentTarget.disabled = true;
    reviewMessage("正在保存保留决定…");
    try {
      await mutateReview(`/api/segments/${s.segment_id}/keep`, {expected_revision: s.revision, ...editorialInput()});
      clearEditorialDraft(s);
      await advanceCandidate();
    } catch (error) { if (stillHere()) { updateReviewActions(); reviewMessage(`保留未保存：${error.message}`); } }
  };
  document.getElementById('content-panel').insertAdjacentHTML('beforeend', `<div id="review-editorial-history">${editorialHistoryHTML(s)}</div>`);
  for (const id of ['review-human-reason', 'review-human-uncertain', 'review-human-kind']) document.getElementById(id).oninput = () => {
    try {
      localStorage.setItem(editorialDraftKey(s), JSON.stringify({revision: s.revision, ...editorialInput()}));
      setMessage('editorial-feedback-status', '备注尚未保存，保留时一起保存，也可单独保存。');
    } catch { setMessage('editorial-feedback-status', '浏览器草稿不可用，请先保存备注。'); }
  };
  document.getElementById('review-feedback-save').onclick = async event => {
    event.currentTarget.disabled = true;
    try {
      const saved = await mutateReview(`/api/segments/${s.segment_id}/feedback`, {expected_revision: s.revision, ...editorialInput()});
      Object.assign(s, saved);
      clearEditorialDraft(s);
      document.getElementById('review-editorial-history').innerHTML = editorialHistoryHTML(s);
      setMessage('editorial-feedback-status', '取舍备注已保存。');
    } catch (error) { if (stillHere()) setMessage('editorial-feedback-status', `保存失败：${error.message}`); }
    finally { if (stillHere()) updateReviewActions(); }
  };
  document.getElementById("review-drop-open").onclick = () => {
    document.getElementById("drop-dialog").showModal();
  };
  document.getElementById("review-drop").onclick = async () => {
    try {
      await mutateReview(`/api/segments/${s.segment_id}/drop`, {
        expected_revision: s.revision,
        reason: document.getElementById("review-drop-reason").value.trim(),
        kind: document.getElementById('review-drop-kind').value,
        uncertain: document.getElementById('review-drop-uncertain').checked,
      });
      clearEditorialDraft(s);
      for (const key of [subtitleKey, styleKey, submissionDraftKey(s)]) localStorage.removeItem(key);
      await advanceCandidate();
    } catch (e) {
      if (!stillHere()) return;
      document.getElementById("drop-dialog").close();
      reviewMessage(e.message);
    }
  };
}

function bindReviewStyle({s, subtitleKey, styleKey, mutateReview, stillHere}) {
  const styleEditor = document.getElementById("review-style");
  document.getElementById('review-style-default').onclick = async () => {
    try {
      if (review.unsaved || review.styleUnsaved) throw new Error('请先保存字幕、样式和投稿资料草稿');
      const config = await reviewAPI('/api/config/summary');
      await mutateReview(`/api/segments/${s.segment_id}/style`, {
        expected_revision: s.revision, style: subtitleStyleFromSettings(config.settings.edit),
      });
      await renderManualWorkbench();
      reviewMessage('已应用全局字幕设置，请重新生成成片以更新字幕外观。');
    } catch (error) { if (stillHere()) reviewMessage(`应用失败：${error.message}`); }
  };
  try {
    const cached = JSON.parse(localStorage.getItem(styleKey));
    if (cached) {
      review.styleUnsaved = true;
      styleEditor.value = cached.style;
      reviewMessage(
        cached.revision === s.revision
          ? "已恢复未保存样式草稿"
          : "样式草稿版本冲突，请核对后保存",
      );
    }
  } catch {}
  const presetSelect = document.getElementById('review-style-preset');
  const refreshStylePreview = () => {
    try {
      const style = JSON.parse(styleEditor.value);
      presetSelect.value = subtitlePresetId(style);
      updateSubtitlePresetSample(document.getElementById('review-preset-picker'), style);
    } catch { presetSelect.value = ''; }
  };
  presetSelect.onchange = () => {
    if (!presetSelect.value) return;
    try {
      styleEditor.value = JSON.stringify(applySubtitlePreset(JSON.parse(styleEditor.value), presetSelect.value), null, 2);
      styleEditor.oninput();
    } catch { reviewMessage('当前样式 JSON 无效，请先修正后选择预设。'); }
  };
  refreshStylePreview();
  styleEditor.oninput = () => {
    refreshStylePreview();
    review.styleUnsaved = true;
    updateReviewActions();
    try {
      localStorage.setItem(
        styleKey,
        JSON.stringify({ revision: s.revision, style: styleEditor.value }),
      );
      reviewMessage("有未保存样式草稿");
    } catch {
      reviewMessage("草稿缓存不可用，请保留样式文本");
    }
  };
  document.getElementById("review-style-save").onclick = async () => {
    try {
      if (localStorage.getItem(subtitleKey))
        throw new Error("请先保存字幕草稿");
      await mutateReview(`/api/segments/${s.segment_id}/style`, {
        expected_revision: s.revision,
        style: JSON.parse(styleEditor.value),
      });
      localStorage.removeItem(styleKey);
      await renderManualWorkbench();
      reviewMessage("样式已保存，需要重烧成片");
    } catch (e) {
      if (!stillHere()) return;
      reviewMessage(`样式保存失败：${e.message}。草稿保留。`);
    }
  };
  document.getElementById('review-style-apply').onclick = () => document.getElementById('review-style-save').click();
}

function bindReviewSubtitles({s, stillHere, mutateReview}, source, final, chatPlayer) {
  const tbody = document.getElementById("review-lines");
  tbody.oninput = writeReviewDraft;
  tbody.onclick = (e) => {
    const remove = e.target.closest("[data-delete-line]");
    if (remove && !remove.disabled) {
      remove.closest("tr").remove();
      writeReviewDraft();
    }
    if (e.target.closest("[data-subtitle-seek]") || (e.target.closest("tr") && !e.target.closest("input,textarea,button"))) {
      try {
        const relative = parseTimecode(
          e.target.closest("tr").querySelector("[data-start]").value,
        );
        if (relative >= s.source_end - s.source_start)
          throw new Error("开始时间必须在当前片段内");
        const video = document.getElementById('review-' + review.media);
        if (!video || video.readyState < 1)
          throw new Error("当前视频尚未就绪，请等待加载或切换到源录播");
        video.currentTime = review.media === 'source' ? relative + s.source_start
          : chatOutputTime(relative, review.media === 'chat' ? draftCuts(s.chat_draft) : s.chat_cuts);
        reviewMessage(`已定位到第${e.target.closest("tr").rowIndex}行字幕`);
      } catch (error) {
        reviewMessage(`无法定位：${error.message}`);
      }
    }
  };
  const highlightSubtitle = video => {
    setMessage("context-position", timecode(video.currentTime));
    const relative = video === source ? video.currentTime - s.source_start
      : chatSourceTime(video.currentTime, video === final ? s.chat_cuts : draftCuts(s.chat_draft));
    tbody.querySelectorAll("tr").forEach(row => {
      try {
        row.classList.toggle("playing", relative >= parseTimecode(row.querySelector("[data-start]").value) && relative < parseTimecode(row.querySelector("[data-end]").value));
      } catch { row.classList.remove("playing"); }
    });
  };
  source.ontimeupdate = () => highlightSubtitle(source);
  if (chatPlayer) chatPlayer.ontimeupdate = () => highlightSubtitle(chatPlayer);
  if (final) {
    final.ontimeupdate = () => highlightSubtitle(final);
    let savingPreview = false;
    const persistPreview = async () => {
      if (savingPreview || !final.played.length) return;
      const ranges = Array.from({length: final.played.length}, (_, i) => [final.played.start(i), final.played.end(i)]).filter(([a,b]) => b > a);
      if (!ranges.length) return;
      savingPreview = true;
      try {
        const result = await reviewAPI(`/api/segments/${s.segment_id}/preview`, {expected_revision:s.revision, ranges});
        if (stillHere()) setMessage('final-preview-status', `${result.complete ? '已完整预览' : '尚未完整预览'} · 预览记录不影响人工批准`);
      } catch (error) {
        if (stillHere()) setMessage('final-preview-status', `预览记录未保存：${error.message}。仍可人工批准。`);
      } finally { savingPreview = false; }
    };
    final.onpause = persistPreview;
    final.onended = persistPreview;
  }
  document.getElementById("review-add-line").onclick = () => {
    tbody.insertAdjacentHTML(
      "beforeend",
      subtitleRows([
        { start: 0, end: Math.min(1, s.source_end - s.source_start), text: "" },
      ]),
    );
    writeReviewDraft();
    const row = tbody.lastElementChild;
    row.querySelector("[data-text]").focus();
    row.scrollIntoView({ block: "nearest" });
  };
  document.getElementById("review-save").onclick = async () => {
    if (review.savingSubtitles) return;
    const saveStyle = review.styleUnsaved;
    review.savingSubtitles = true;
    updateReviewActions();
    try {
      await saveReviewSubtitles(s, mutateReview);
      review.savingSubtitles = false;
      await renderManualWorkbench();
      reviewMessage(`${saveStyle ? "字幕和样式" : "字幕"}已保存，需要生成 / 重烧成片`);
    } catch (e) {
      if (!stillHere()) return;
      reviewMessage(`${!review.unsaved && review.styleUnsaved ? "字幕已保存，样式保存失败" : "保存失败"}：${e.message}。未保存的草稿保留。`);
    } finally {
      review.savingSubtitles = false;
      if (pageKey() === "library" && document.getElementById("review-source")?.dataset.segment === review.segment?.segment_id)
        updateReviewActions();
    }
  };
}

function bindRenderActions({s, subtitleKey, styleKey, mutateReview, stillHere}, chatPlayer) {
  const submit = async (action, payload = {}, revision = s.revision) => {
    try {
      if (review.rangeUnsaved) throw new Error("请先保存当前范围，再执行后台任务");
      if (review.unsaved || localStorage.getItem(subtitleKey)) {
        reviewMessage("请先保存字幕草稿，再执行成片或发布");
        return;
      }
      if (review.styleUnsaved || localStorage.getItem(styleKey)) {
        reviewMessage("请先保存样式草稿");
        return;
      }
      const j = await mutateReview("/api/actions", {
        action,
        target: s.segment_id,
        revision, payload,
      });
      s.active_job = { job_id: j.job_id, status: j.status, action };
      updateReviewActions();
      reviewMessage(action === "transcribe_subtitles"
        ? "已提交本地字幕识别，完成后会填入草稿。" : action === "generate_metadata"
        ? "已提交文案生成，结果仅作为建议，不自动保存。" : "后台任务已提交。");
      watchReviewJob(j.job_id);
    } catch (e) {
      if (!stillHere()) return;
      reviewMessage(e.message);
      if (action === 'refine_chat' || action === 'finalize') setMessage('chat-status', e.message);
    }
  };
  const chatBuild = document.getElementById('chat-build');
  const chatAction = async operation => {
    if (review.chatSubmitting) return;
    review.chatSubmitting = true;
    updateReviewActions();
    try { await operation(); }
    catch (error) { if (stillHere()) setMessage('chat-status', error.message); }
    finally { review.chatSubmitting = false; if (stillHere()) updateReviewActions(); }
  };
  if (chatBuild) chatBuild.onclick = () => chatAction(() => submit('refine_chat'));
  function playAt(media, at) {
    document.querySelector(`[data-media-tab="${media}"]`)?.click();
    const player = document.getElementById('review-' + media);
    if (!player) return;
    player.currentTime = Math.max(0, at);
    player.play().catch(() => {});
  }
  if (chatPlayer) {
    document.getElementById('chat-play')?.addEventListener('click', () => playAt('chat', 0));
    for (const button of document.querySelectorAll('[data-chat-toggle], [data-chat-listen], [data-chat-source]')) {
      button.onclick = () => {
        const index = Number(button.dataset.chatToggle ?? button.dataset.chatListen ?? button.dataset.chatSource);
        const cut = s.chat_draft.cuts[index];
        if (button.hasAttribute('data-chat-toggle')) return chatAction(() =>
          submit('refine_chat', {preview_id:s.chat_draft.id, toggle:index}));
        if (button.hasAttribute('data-chat-source')) playAt('source', s.source_start + Math.max(0, cut.start-1));
        else playAt('chat', chatOutputTime(cut.start, draftCuts(s.chat_draft))-1);
      };
    }
    document.getElementById('chat-apply')?.addEventListener('click', () => chatAction(async () => {
      const saved = await mutateReview(`/api/segments/${s.segment_id}/chat-edit`,
        {expected_revision:s.revision, preview_id:s.chat_draft.id});
      Object.assign(s, saved);
      await submit('finalize', {}, saved.revision);
      if (stillHere() && !s.active_job) await renderManualWorkbench();
    }));
  }
  document.getElementById("review-finalize").onclick = () => submit("finalize");
  document.getElementById("review-transcribe").onclick = () => {
    if (collectReviewLines(true).length &&
        !confirm("重新识别会替换当前字幕草稿，服务端已保存的字幕将保留到你点击保存。继续识别？")) return;
    submit("transcribe_subtitles");
  };
  document.getElementById("review-approve").onclick = () => {
    if (document.getElementById("review-approve").disabled) return;
    captureRangeDraft();
    capturePlayback();
    location.hash = pageLink(s.publish_approval ? 'publish' : 'submission', {segment_id: s.segment_id});
  };
  if (document.getElementById("review-rejudge"))
    document.getElementById("review-rejudge").onclick = () =>
      submit("retry_judge");
}

async function watchReviewJob(id) {
  clearTimeout(reviewTimer);
  if (pageKey() !== "library") return;
  const epoch = pageEpoch,
    segmentId = review.segment?.segment_id;
  try {
    const j = await reviewAPI(`/api/actions/${id}`);
    if (
      pageKey() !== "library" ||
      epoch !== pageEpoch ||
      segmentId !== review.segment?.segment_id
    )
      return;
    setMessage(
      "review-job",
      `${actionLabels[j.action] || "后台任务"}：${reviewJobStates[j.status] || j.status}${j.progress?.reason ? " · " + j.progress.reason : ""}${j.result?.error ? " · " + j.result.error : ""}`,
    );
    setMessage("context-job", document.getElementById("review-job")?.textContent || "");
    if (["pending", "processing"].includes(j.status)) {
      review.segment.active_job = { job_id: id, status: j.status, action: j.action };
      updateReviewActions();
      reviewTimer = setTimeout(() => watchReviewJob(id), 2000);
    } else if (j.action === "generate_metadata") {
      review.segment.active_job = null;
      review.segment.metadata_job = {status: j.status, payload: j.payload, result: j.result};
      const suggestion = document.getElementById("review-metadata-suggestion");
      if (suggestion) suggestion.innerHTML = metadataSuggestionHTML(review.segment);
      updateReviewActions();
      reviewMessage(j.status === "done" ? "文案建议已生成。查看后可采用，原投稿资料保留。"
        : `文案生成失败：${j.result?.error || "请重试"}。原投稿资料保留。`);
    } else if (review.unsaved || review.styleUnsaved || review.rangeUnsaved) {
      review.segment.active_job = null;
      updateReviewActions();
      reviewMessage("后台任务已结束；当前编辑保留，请保存草稿后刷新查看结果。");
    } else {
      await renderManualWorkbench();
      if (pageKey() === "library")
        reviewMessage(
          j.status === "done"
            ? j.action === "transcribe_subtitles"
              ? "本地识别完成，字幕已填入草稿。请试听核对后保存字幕。" : "任务完成"
            : `任务失败：${j.result?.error || "请查看处理记录"}`,
        );
    }
  } catch (e) {
    if (pageKey() === "library" && epoch === pageEpoch)
      reviewMessage(
        `任务查询失败：${e.message}。已提交任务仍保留，可刷新查询。`,
      );
  }
}
