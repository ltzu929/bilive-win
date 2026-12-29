/* Pure decisions shared by the editor and its next-step shortcut. */
function reviewActionState(view, hasRows) {
  const s = view.segment;
  const batchActive = (view.analysisProgress || view.evidence)?.status === "batch_waiting";
  const locked = !!(s.publish_approval || s.active_job || s.state === "dropped" || view.savingSubtitles || batchActive);
  const subtitleReady = s.subtitles_revision === s.revision && s.subtitles?.length > 0;
  const subtitleDraft = !!(view.unsaved || view.styleUnsaved);
  const rangeUnsaved = !!view.rangeUnsaved;
  const dirty = subtitleDraft || rangeUnsaved;
  const clean = !dirty && !locked;
  const lifecycle = view.lifecycle?.review_state;
  const canFinalize = clean && subtitleReady;
  const canSubmit = clean && !!s.final_valid;
  const saveLabel = view.savingSubtitles ? "保存中…" : view.styleUnsaved
    ? view.unsaved ? "保存字幕和样式" : "保存字幕样式" : "保存字幕";
  const canSave = !locked && hasRows && (!subtitleReady || subtitleDraft);
  let next = "subtitles";
  if (view.tab === "subtitles") next = subtitleDraft ? "save" : subtitleReady ? "final" : "transcribe";
  return {
    locked, dirty, rangeUnsaved, batchActive, subtitleReady, hasRows, next, saveLabel,
    draftNames: [view.unsaved && "字幕", view.styleUnsaved && "样式", view.rangeUnsaved && "范围"].filter(Boolean).join("、"),
    proposed: !!s.chat_draft && chatChanges(s),
    canFeedback: !locked && lifecycle !== "review_complete",
    canChat: canFinalize && !view.chatSubmitting && !["review_complete", "trash_pending"].includes(lifecycle),
    canFinalize, canSubmit,
    // Approved clips link to progress even though editing is locked.
    canOpenSubmission: !!s.publish_approval || canSubmit,
    canKeep: clean && !s.human_reviewed,
    canSaveRange: !locked && rangeUnsaved && !subtitleDraft,
    canSave,
    canTranscribe: clean,
    canApplyStyle: !locked && !!view.styleUnsaved,
  };
}

function reviewSaveHint(s, state) {
  if (s.state === "dropped") return `已废弃：${s.drop_reason || "人工判断无需切片"}`;
  if (s.publish_approval) return "已允许发布，当前成片受保护";
  if (state.batchActive) return "等待本场批量分析结束后继续编辑";
  if (s.active_job) return `后台任务${reviewJobStates[s.active_job.status] || "处理中"}，结束后可继续审核`;
  if (state.rangeUnsaved) return "入出点尚未保存，请先保存当前范围";
  if (state.dirty) return `先保存${state.draftNames}，再生成成片`;
  if (!state.subtitleReady) return "先补充并保存当前片段字幕，再生成成片";
  if (state.proposed) return "精剪方案待采用，可在下方试听或恢复剪点";
  return s.final_valid ? "先播放当前成片，确认后进入投稿页" : "核对内容与字幕后，生成成片预览";
}

function updateNextStep(state) {
  const next = document.getElementById("review-next-step");
  if (!next) return;
  if (state.next === "save" || state.next === "transcribe") {
    const action = document.getElementById("review-" + state.next);
    next.textContent = state.next === "save" ? state.saveLabel : "识别字幕";
    next.disabled = !action || state.rangeUnsaved || !(state.next === "save" ? state.canSave : state.canTranscribe);
    next.onclick = () => action?.click();
    return;
  }
  next.disabled = false;
  next.textContent = state.next === "subtitles" ? "检查字幕" : "进入成片确认";
  next.onclick = () => document.querySelector(`[data-review-tab="${state.next}"]`)?.click();
}

function updateReviewActions() {
  const s = review.segment;
  if (!s) {
    const keep = document.getElementById("review-keep");
    if (keep) { keep.disabled = true; keep.closest(".context-decisions").hidden = true; }
    const next = document.getElementById("review-next-step");
    if (next) { next.disabled = true; next.hidden = true; }
    const supplement = document.querySelector(".context-range .btn");
    if (supplement) supplement.className = "btn btn-primary";
    const badge = document.getElementById("review-draft-badge");
    if (badge) {
      badge.textContent = "未选择片段";
      badge.className = "badge muted";
    }
    setMessage("review-message", "");
    return;
  }
  const state = reviewActionState(review, !!document.querySelector("#review-lines tr"));
  applyReviewButtons(s, state);
  showReviewStatus(s, state);
  updateNextStep(state);
}

function applyReviewButtons(s, state) {
  const {locked, proposed, subtitleReady, hasRows} = state;
  for (const id of ['review-human-reason', 'review-human-uncertain', 'review-human-kind', 'review-feedback-save']) {
    const control = document.getElementById(id);
    if (control) control.disabled = !state.canFeedback;
  }
  const rangeReason = document.getElementById('review-range-reason-field');
  if (rangeReason) rangeReason.hidden = !review.rangeUnsaved;
  document.querySelectorAll('#chat-build, #chat-apply, [data-chat-toggle]').forEach(b => { b.disabled = !state.canChat; });
  if (s.active_job?.action === 'refine_chat') setMessage('chat-status', '正在生成带字幕的精剪预览…');
  const finalize = document.getElementById("review-finalize"),
    approve = document.getElementById("review-approve");
  if (finalize) {
    finalize.disabled = !state.canFinalize;
    finalize.textContent = proposed ? "沿用原剪法生成成片" : s.final_valid ? "重新生成成片" : "生成成片";
    finalize.className = `btn ${!proposed && state.canFinalize && !s.final_valid ? "btn-primary" : "btn-secondary"}`;
  }
  if (approve) approve.disabled = !state.canOpenSubmission;
  const keep = document.getElementById("review-keep");
  if (keep) {
    keep.disabled = !state.canKeep;
    keep.textContent = s.human_reviewed ? "已保留" : "保留并继续";
    keep.setAttribute("aria-describedby", "context-save");
  }
  const rangeSave = document.getElementById("review-range-save");
  if (rangeSave) {
    rangeSave.disabled = !state.canSaveRange;
    rangeSave.className = `btn ${!rangeSave.disabled ? "btn-primary" : "btn-secondary"}`;
  }
  for (const id of ["review-start", "review-end", "review-in", "review-out"])
    document.getElementById(id).disabled = locked;
  const save = document.getElementById("review-save");
  if (save) {
    save.disabled = !state.canSave;
    save.textContent = state.saveLabel;
  }
  const transcribe = document.getElementById("review-transcribe");
  if (transcribe) {
    transcribe.disabled = !state.canTranscribe;
    transcribe.textContent = s.active_job?.action === "transcribe_subtitles"
      ? "正在识别字幕…" : "本地模型识别字幕";
    transcribe.className = `btn btn-sm ${!subtitleReady && !hasRows ? "btn-primary" : "btn-secondary"}`;
  }
  document.querySelectorAll(
    '#review-lines input, #review-lines textarea, #review-lines [data-delete-line], #review-style, #review-style-preset, #review-style-apply, #review-style-save, #review-style-default, #review-drop, #review-drop-open, #review-rejudge, #review-range, #review-add-line',
  ).forEach((element) => { element.disabled = locked; });
  const applyStyle = document.getElementById('review-style-apply');
  if (applyStyle) applyStyle.disabled = !state.canApplyStyle;
  if (approve) {
    approve.textContent = s.publish_approval ? "查看发布进度" : proposed && s.final_valid ? "用当前成片去投稿" : "去投稿";
    approve.className = `btn ${state.canSubmit ? "btn-primary" : "btn-secondary"}`;
  }
  if (save) save.className = `btn ${review.tab === "subtitles" && !locked ? "btn-primary" : "btn-secondary"}`;
  for (const button of [finalize, approve])
    if (button) button.setAttribute("aria-describedby", "review-save-hint");
}

function showReviewStatus(s, state) {
  const {locked, dirty, batchActive, subtitleReady, proposed, draftNames, saveLabel} = state;
  const badge = document.getElementById("review-draft-badge");
  if (badge) {
    badge.textContent = s.state === "dropped" ? "已废弃" : dirty ? `${draftNames}未保存` : subtitleReady ? "已保存" : "字幕待补充 / 确认";
    badge.className = `badge ${s.state === "dropped" ? "muted" : dirty || !subtitleReady ? "orange" : "muted"}`;
  }
  setMessage("review-save-hint", reviewSaveHint(s, state));
  setMessage("context-state", s.active_job ? `${actionLabels[s.active_job.action] || "后台任务"} · ${reviewJobStates[s.active_job.status] || s.active_job.status}`
    : !locked && !subtitleReady ? "等待补充 / 确认字幕" : reviewStates[s.state] || s.state);
  const sourceDuration = s.source_end - s.source_start;
  const length = s.chat_cuts?.length
    ? `源片段 ${timecode(sourceDuration, true)} · 成片 ${timecode(chatOutputTime(sourceDuration, s.chat_cuts), true, true)}`
    : timecode(sourceDuration, true);
  setMessage("context-version", `已保存范围 ${timecode(s.source_start)} – ${timecode(s.source_end)} · 版本 ${s.revision} · ${length}`);
  setMessage("context-save", s.state === "dropped" ? "当前片段已废弃"
    : s.publish_approval ? "已批准发布，当前成片受保护"
    : batchActive ? recordingAnalysisState().detail
    : s.active_job ? `${actionLabels[s.active_job.action] || "后台任务"}：${reviewJobStates[s.active_job.status] || s.active_job.status}。完成后可继续。`
    : review.savingSubtitles ? "正在保存字幕，请稍候…"
    : review.rangeUnsaved ? `新范围 ${document.getElementById("review-start").value} – ${document.getElementById("review-end").value} 尚未保存，请点击“保存当前范围”。`
    : review.unsaved ? `字幕${review.styleUnsaved ? "和样式" : ""}尚未保存，请点击“${saveLabel}”。`
    : review.styleUnsaved ? `字幕已保存，样式尚未保存，请点击“${saveLabel}”。`
    : !subtitleReady ? `${s.human_reviewed ? "已保留。" : ""}等待补充字幕：${review.tab === "subtitles" ? "识别或手动填写并保存" : "点击“检查字幕”，识别或手动填写并保存"}。当前没有后台任务。`
    : proposed ? "精剪预览已就绪。核对剪点后，点击「采用这版并生成成片」。"
    : !s.final_valid ? "字幕已保存，等待生成成片：点击“生成成片”。当前没有后台任务。"
    : "成片已生成，预览确认后可进入投稿页。当前没有后台任务。");
  if (!s.active_job) {
    const last = s.last_job;
    const error = last?.status === "failed" && last.revision === s.revision
      ? `${actionLabels[last.action] || "后台任务"}失败：${last.error || "请查看处理记录"}。可检查后重试。` : "";
    setMessage("context-job", error);
  }
}
