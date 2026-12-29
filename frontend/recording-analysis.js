let analysisTimer;
function candidateReturnedEmpty(c) {
  return c.state === "empty" || (c.state === "review" &&
    c.reason === "empty judgment requires manual review" &&
    c.judgments?.length === 0 && c.timings?.judgment?.status === "done");
}
function candidateEmptyReason(c) {
  return c.state === "empty" ? (c.reason && c.reason !== "MiMo returned empty clips" ? c.reason : "AI 未选出达标片段，未提供具体理由")
    : "旧记录未保存具体理由";
}
function recordingAnalysisState(job = review.analysisJob, evidence = review.analysisProgress || review.evidence, segments = review.analysisSegments || review.segments, worker = review.analysisWorker) {
  const e = evidence || {}, total = e.total || 0;
  // Recount a complete page to support older API summaries without the empty outcome.
  const summary = !e.progress_only && e.candidates?.length === total ? {
    completed: e.candidates.filter(c => !["processing", "batch_waiting"].includes(c.state)).length,
    dropped: e.candidates.filter(c => c.state === "drop").length,
    empty: e.candidates.filter(candidateReturnedEmpty).length,
    failed: e.candidates.filter(c => c.state === "failed" || c.judgments?.some(j => j.judge_status === "judge_failed")).length,
    needs_review: e.candidates.filter(c => c.state === "review" && !candidateReturnedEmpty(c)).length,
  } : e.summary || {};
  const status = job?.status || e.status;
  const count = segments.filter(s => s.state !== "dropped").length;
  const stageFailures = (e.segments || []).filter(s => s.error || Object.values(s.timings || {}).some(t => t.status === "failed")).length;
  const elapsed = status === "processing" && job?.progress?.started_at
    ? Math.max(0, Date.now() / 1000 - job.progress.started_at) : job?.progress?.elapsed_seconds;
  const timing = Number.isFinite(elapsed) ? ` · 已用 ${timecode(Math.floor(elapsed))}` : "";
  if (review.analysisSubmitting) return {title: "正在提交 AI 分析…", detail: "正在为本场录播创建分析任务。", tone: "busy", empty: "分析请求正在提交，请稍候。"};
  if (e.status === "batch_waiting") {
    const stages = {
      queued: ["夜间批量分析已排队", "等待北京时间 00:00 开始准备候选，完成后即提交 MiMo。"],
      preparing: ["正在准备批量分析", "正在准备本场候选视频和分析请求。"],
      ready: ["等待提交 MiMo 批量分析", "本场候选已准备好。"],
      downloaded: ["等待零点生成片段", "云端结果已保存，将在北京时间 00:00 处理字幕和成片。"],
      submitted: ["等待 MiMo 批量结果", "云端已收到本场任务。下次启动工作台后可继续接收结果。"],
      collecting: ["正在导入批量结果", "本场的云端结果已返回，正在生成候选与片段。"],
    };
    const [title, detail] = stages[e.batch_stage] || ["夜间批量分析进行中", "等待本场批量分析结果。"];
    const waiting = ["queued", "downloaded"].includes(e.batch_stage);
    const message = waiting && worker?.state === "paused"
      ? "处理服务已暂停。请在零点前到设置中启动处理服务，否则本场将顺延。"
      : e.batch_message || detail;
    return {title, detail: message, tone: "busy", empty: "批量分析尚未结束。", batchActive: true,
      replaceQueued: e.batch_stage === "queued"};
  }
  if (job?.automatic && status === "pending" && !job.progress?.reason) {
    return {title: "等待零点自动分析", detail: worker?.state === "paused"
      ? "处理服务已暂停。请在零点前到设置中启动处理服务，否则本场将顺延。"
      : "北京时间 00:00 开始处理，也可以手动提前分析本场。",
      tone: "busy", empty: "本场已排队。", replaceQueued: true};
  }
  if (e.status === "batch_failed" && !["pending", "processing"].includes(job?.status)) {
    return {title: "夜间批量分析失败", detail: e.batch_message || e.error || "可查看分析证据，或选择实时分析本场。",
      tone: "error", empty: "本场批量分析失败，可查看失败原因。", buttonText: "改用实时分析"};
  }
  if (["pending", "processing"].includes(status)) {
    if (["paused", "offline"].includes(worker?.state)) return {
      title: worker.state === "paused" ? "AI 分析已暂停" : "AI 分析中断：后台未运行",
      detail: "当前没有后台处理服务执行本场分析。任务和已生成文件已保留；点击“恢复分析”启动后台并继续处理。",
      tone: "warning", empty: "分析尚未完成，点击“恢复分析”继续处理。", resume: true,
    };
    if (worker?.state === "stopping") return {title: "AI 分析正在停止", detail: "后台正在结束当前操作，剩余任务将保留。停止后可点击“恢复分析”。", tone: "warning", empty: "处理服务正在停止，分析尚未完成。"};
    if (worker?.state === "unavailable") return {title: "分析服务不可用", detail: `无法确认后台处理状态：${worker.detail || "请检查设置中的处理服务"}。任务仍保留。`, tone: "error", empty: "后台状态无法确认，分析尚未完成。"};
    if (status === "pending" && job?.progress?.reason) return {title: "AI 分析暂时无法开始", detail: `环境检查未通过：${job.progress.reason}。请检查设置中的模型与显卡环境，修复后后台会重新检查。`, tone: "warning", empty: "任务因环境问题等待处理，尚未生成分析结果。"};
  }
  if (status === "pending") return {title: "AI 分析已排队", detail: `等待后台处理服务开始分析${job?.progress?.reason ? "：" + job.progress.reason : "。准备分析环境或处理其他任务可能需要等待。"}`, tone: "busy", empty: "分析任务已提交，尚未开始处理；这里还不是分析结果。"};
  const stages = {candidate_cut: "裁剪候选视频", auxiliary_asr: "识别参考字幕 / 等待识别", judgment: "准备 AI 视频 / 等待判断"};
  const currentStages = (e.candidates || []).map((c, i) => {
    const active = Object.entries(c.timings || {}).find(([, t]) => t.status === "processing");
    const label = active ? stages[active[0]] || active[0]
      : c.state === "failed" ? "处理失败"
      : c.state === "batch_waiting" ? "等待批量结果"
      : c.state !== "processing" ? "已处理"
      : c.timings?.judgment?.status === "done" ? "判断已结束，等待汇总"
      : Object.values(c.timings || {}).some(t => t.status === "failed") ? "准备失败，等待汇总"
      : "等待处理";
    return `候选 ${(e.offset || 0) + i + 1}：${label}`;
  }).join("；");
  if (status === "processing") return {title: `AI 正在分析${timing}`, detail: total
    ? `已召回 ${total} 个候选区间${Number.isInteger(summary.completed) ? `，已处理 ${summary.completed} / ${total} 个` : ""}。${currentStages || "正在进行视频准备、AI 判断或字幕成片"}。完成后会自动更新。`
    : "正在读取录播、召回候选或准备分析。完成后会自动更新。", tone: "busy", empty: "AI 分析尚未结束，暂未生成待审核片段，请等待结果。"};
  if (job?.result?.cancelled || e.skipped) return {title: job?.result?.cancelled ? "AI 分析已取消" : "本场分析已跳过", detail: e.skip_reason === "below min_source_size_mb" ? "源文件小于配置的分析门槛，未进行 AI 判断。可手动补选片段。" : "本场未完成 AI 分析，可重新提交或手动补选片段。", tone: "muted", empty: "尚无待审核片段，可重新分析或手动补选。"};
  if (status === "failed") return {title: "AI 分析失败", detail: `${job?.result?.error || e.error || "处理未能完成，请查看分析证据。"} 可重试或手动补选片段。`, tone: "error", empty: "分析失败，不能据此判断本场没有值得切的片段。"};
  if (status === "done") {
    const emptyDetail = summary.empty ? `；${summary.empty} 个候选 AI 返回空结果，未选出达标片段` : "";
    if (summary.empty && !summary.failed && !summary.needs_review && !stageFailures && summary.empty + (summary.dropped || 0) === total) return {
      title: "分析完成，AI 未选出达标片段",
      detail: `已分析 ${total} 个召回区间，${summary.empty} 个返回空结果${summary.dropped ? `，${summary.dropped} 个明确建议不保留` : ""}${timing}。${(e.candidates || []).some(c => candidateReturnedEmpty(c) && c.state !== "empty") ? "旧记录未保存具体理由。" : ""}可展开分析证据查看各候选结果，也可手动补选。`,
      tone: "muted", empty: "AI 返回空结果，未选出达标片段，因此没有生成片段。可查看分析证据或手动补选。",
    };
    if (summary.failed || summary.needs_review || stageFailures) return {title: "AI 分析结束，仍需人工检查", detail: `当前 ${count} 个待审核片段；${summary.failed || 0} 个候选处理失败，${summary.needs_review || 0} 个候选需人工检查${emptyDetail}${stageFailures ? `，${stageFailures} 个片段在字幕 / 成片阶段失败` : ""}${timing}。查看分析证据或手动补选。`, tone: "warning", empty: "部分候选或片段未能完成处理，不能据此判断本场没有值得切的片段。"};
    if (!total) return {title: "分析完成，未召回候选区间", detail: `弹幕召回没有找到候选区间${timing}。可手动补选片段；这不代表 AI 看完了整场并判定无可保留内容。`, tone: "muted", empty: "本次未召回候选区间，可手动补选源区间创建片段。"};
    if (summary.dropped === total) return {title: "分析完成，AI 未建议保留片段", detail: `已检查 ${total} 个召回区间，AI 均建议不保留${timing}。仍可查看分析证据并手动补选。`, tone: "muted", empty: "本次召回的候选均被 AI 建议不保留，可人工检查或补选。"};
    return {title: `AI 分析完成 · ${count} 个片段可审核`, detail: `已处理 ${total} 个召回区间${emptyDetail}${timing}。请选择片段检查内容、字幕和成片。`, tone: "success", empty: "分析已结束，当前没有可审核片段。可查看分析证据或手动补选。"};
  }
  return {title: "本场尚未进行 AI 分析", detail: "点击“AI 分析本场录播”开始，也可手动补选源区间创建片段。", tone: "muted", empty: "尚未分析。可点击“AI 分析本场录播”，或手动补选片段。"};
}
function updateRecordingAnalysis(message = "") {
  const state = recordingAnalysisState();
  const banner = document.getElementById("recording-analysis");
  if (!banner) return;
  banner.className = `recording-analysis analysis-${state.tone}`;
  banner.setAttribute("aria-busy", String(state.tone === "busy"));
  setMessage("analysis-title", state.title);
  setMessage("analysis-detail", message || state.detail);
  setMessage("recording-manager-state", state.title);
  const resume = document.getElementById("analysis-resume");
  if (resume) { resume.hidden = !state.resume; resume.disabled = !!(review.analysisSubmitting || review.lifecycle?.review_result); }
  setMessage("candidate-empty", state.empty);

  for (const id of ["review-cancel", "review-skip", "review-create", "review-finish"]) {
    const control = document.getElementById(id);
    if (control) control.disabled = !!(state.batchActive || review.lifecycle?.review_result);
  }
  for (const id of ["review-analyze", "review-analyze-now"]) {
    const button = document.getElementById(id);
    if (!button) continue;
    const active = state.batchActive || (!state.resume && ["pending", "processing"].includes(review.analysisJob?.status));
    button.disabled = !!(review.analysisSubmitting || review.lifecycle?.review_result || (active && !state.replaceQueued));
    button.textContent = state.replaceQueued ? "改用实时分析" : state.batchActive ? state.title : state.buttonText || (review.analysisSubmitting ? "正在提交…" : state.resume ? "恢复分析" : review.analysisJob?.status === "pending" ? "AI 分析已排队" : review.analysisJob?.status === "processing" ? "AI 正在分析…" : review.analysisJob?.status === "failed" ? "重试 AI 分析" : "AI 分析本场录播");
  }
}
function recordingPollDelay(job, evidence) {
  if (job?.automatic && job.status === "pending") return 30000;
  if (evidence?.status === "batch_waiting") {
    return ["queued", "ready", "submitted", "downloaded"].includes(evidence.batch_stage) ? 30000 : 5000;
  }
  return ["pending", "processing"].includes(job?.status) ? 2000 : 0;
}
function analysisInputSnapshot() {
  return ["review-start", "review-end", "review-title", "review-note"].map(id => document.getElementById(id)?.value || "").join("\n");
}
async function watchRecordingAnalysis(taskId, epoch) {
  const current = () => pageKey() === "library" && pageEpoch === epoch && review.task?.task_id === taskId;
  if (!current()) return;
  try {
    const params = new URLSearchParams({offset: review.evidenceOffset});
    if (review.analysisJob?.job_id) params.set("job_id", review.analysisJob.job_id);
    const progress = await reviewAPI(`/api/recordings/${taskId}/analysis-progress?${params}`);
    if (!current()) return;
    const delay = recordingPollDelay(progress.analysis_job, progress.evidence);
    if (delay) {
      review.analysisJob = progress.analysis_job;
      review.analysisWorker = progress.worker;
      // Keep the full evidence (seek points, files, judgments) attached to the open editor.
      review.analysisProgress = progress.evidence;
      updateRecordingAnalysis();
      analysisTimer = setTimeout(() => watchRecordingAnalysis(taskId, epoch), delay);
      return;
    }
    const editing = review.unsaved || review.styleUnsaved || review.rangeUnsaved || review.savingSubtitles ||
      analysisInputSnapshot() !== review.analysisInputs || document.querySelector("dialog[open]");
    if (!editing && !review.segment?.active_job) {
      review.analysisPlaybackTask = taskId;
      await renderManualWorkbench();
      return;
    }
    // Fetch final detail once without replacing the user's draft or player.
    const [data, evidence] = await Promise.all([
      reviewAPI(`/api/recordings/${taskId}/segments`),
      reviewAPI(`/api/recordings/${taskId}/evidence?limit=20&offset=${review.evidenceOffset}`),
    ]);
    if (!current()) return;
    review.analysisJob = data.analysis_job;
    review.analysisWorker = data.worker;
    review.analysisSegments = data.items;
    review.analysisProgress = null;
    review.evidence = evidence;
    const next = recordingPollDelay(data.analysis_job, evidence);
    updateRecordingAnalysis(!next && evidence.status !== "batch_failed" ? "分析已结束。当前播放和编辑已保留；保存草稿后点击“刷新场次”查看最新片段。" : "");
    if (next) analysisTimer = setTimeout(() => watchRecordingAnalysis(taskId, epoch), next);
  } catch (e) {
    if (!current()) return;
    updateRecordingAnalysis(`状态暂时无法更新：${e.message}。已提交任务仍保留，正在重新查询。`);
    analysisTimer = setTimeout(() => watchRecordingAnalysis(taskId, epoch), 4000);
  }
}

function bindRecordingActions({task, s, subtitleKey, styleKey, mutateReview, stillHere}) {
  document.getElementById("recording-evidence").ontoggle = (e) => {
    review.evidenceOpen = e.target.open;
  };
  document.getElementById("evidence-prev").onclick = () => {
    review.evidenceOffset = Math.max(0, review.evidenceOffset - 20);
    renderManualWorkbench();
  };
  document.getElementById("evidence-next").onclick = () => {
    review.evidenceOffset += 20;
    renderManualWorkbench();
  };
  const evidenceSeek = document.getElementById('review-evidence-seek');
  if (evidenceSeek) evidenceSeek.onclick = () => {
    const segment = review.segment;
    const video = document.getElementById('review-' + review.media);
    const at = segment.editorial_suggestion.start;
    if (video) video.currentTime = review.media === 'source' ? at : chatOutputTime(at - segment.source_start,
      review.media === 'chat' ? draftCuts(segment.chat_draft) : segment.chat_cuts);
  };
  document.querySelectorAll("[data-candidate-seek]").forEach(
    (button) =>
      (button.onclick = () => {
        const candidate =
          review.evidence.candidates[Number(button.dataset.candidateSeek)];
        if (
          typeof candidate.start === "number" &&
          Number.isFinite(candidate.start)
        )
          document.getElementById("review-source").currentTime =
            candidate.start;
      }),
  );
  const recycleCurrent = async () => {
    try {
      const out = await mutateReview(
        `/api/recordings/${task.task_id}/recycle`,
        {},
      );
      document.getElementById("source-review-message").textContent = out.queued
        ? `回收已排队：${out.job_id}`
        : out.reason;
    } catch (e) {
      if (!stillHere()) return;
      document.getElementById("source-review-message").textContent =
        `回收未排入：${e.message}`;
    }
  };
  document.getElementById("source-drag").ondragstart = (e) =>
    e.dataTransfer.setData("text/plain", `bilive-source:${task.task_id}`);
  const recycleZone = document.getElementById("source-recycle-zone");
  recycleZone.onclick = recycleCurrent;
  recycleZone.ondragover = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };
  recycleZone.ondrop = (e) => {
    e.preventDefault();
    if (
      e.dataTransfer.getData("text/plain") === `bilive-source:${task.task_id}`
    )
      recycleCurrent();
  };
  document.getElementById("review-finish").onclick = async () => {
    const e = document.getElementById("source-review-message");
    try {
      if (s && (review.unsaved || localStorage.getItem(subtitleKey)))
        throw new Error("请先保存当前字幕草稿");
      if (s && (review.styleUnsaved || localStorage.getItem(styleKey)))
        throw new Error("请先保存当前样式草稿");
      const out = await mutateReview(
        `/api/recordings/${task.task_id}/finish-review`,
        { no_content: document.getElementById("review-no-content").checked },
      );
      e.textContent = `审核已保存 · ${out.recycle_queued ? "回收已排队" : out.reason === 'retained_or_waiting_deadline' ? "按保留标记和清理期限处理，暂不自动回收" : "回收入队失败，可在回收页重试"}${out.detail ? " · " + out.detail : ""}`;
      document.getElementById("review-finish").disabled = true;
    } catch (err) {
      if (!stillHere()) return;
      const reasons = {
        'no-content conflicts with retained segments': '本场仍有保留的片段，不能确认“本场无可保留内容”。请取消勾选；如果确实不保留任何内容，请先废弃所有片段。',
        'all retained segments need a current approved final': '还有保留的片段未完成审核。请逐个检查，生成当前版本的成片并允许发布，或废弃不保留的片段。',
        'explicit no-content confirmation required': '本场没有片段。请确认确实没有可保留的内容后，勾选“确认本场无可保留内容”。',
        'unresolved candidates require explicit no-content confirmation': '还有未处理的候选。请先检查候选并补选需要保留的片段；确认没有可保留内容后，再勾选“确认本场无可保留内容”。',
        'source analysis is still active': '本场 AI 分析尚未结束，请等待分析完成后再审核。',
        'source has an active task': '本场还有排队中或正在执行的任务，请等待任务结束后再审核。',
      };
      e.textContent = `终审未完成：${reasons[err.message] || err.message}`;
    }
  };
  for (const id of ["review-analyze", "review-analyze-now", "analysis-resume"]) {
    const analyze = document.getElementById(id);
    analyze.onclick = async () => {
      const state = recordingAnalysisState();
      if (state.batchActive && !state.replaceQueued) return;
      const resuming = state.resume;
      review.analysisSubmitting = true;
      updateRecordingAnalysis();
      try {
        if (resuming) {
          const result = await mutateReview("/api/worker/wake", {});
          if (["paused", "unavailable", "stopping"].includes(result.state)) throw new Error(result.detail || "后台尚未启动，请稍后重试");
        } else {
          await mutateReview("/api/actions", {action: "start_analysis", target: task.task_id,
            payload: state.replaceQueued ? {replace_queued: true} : {}});
        }
        review.analysisSubmitting = false;
        await renderManualWorkbench();
      } catch (e) {
        review.analysisSubmitting = false;
        if (!stillHere()) return;
        updateRecordingAnalysis(`分析未能提交：${e.message}。请重试。`);
      }
    };
  }
  for (const [id, action] of [
    ["review-cancel", "cancel"],
    ["review-skip", "skip"],
  ]) {
    document.getElementById(id).onclick = async () => {
      try {
        await mutateReview(
          `/api/recordings/${task.task_id}/task/${action}`,
          {},
        );
        await renderManualWorkbench();
        document.getElementById("source-review-message").textContent =
          action === "skip"
            ? "已跳过分析，仍需整场人工审核。"
            : "等待分析已取消，源媒体保留。";
      } catch (e) {
        if (!stillHere()) return;
        document.getElementById("source-review-message").textContent =
          `操作未完成：${e.message}`;
      }
    };
  }
}
