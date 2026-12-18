/* The screening page reuses the posting form's validation, draft and approval path. */
function screeningDrafts(s) {
  const key = `${submissionSourceId(s)}:${s.segment_id}`;
  const drafts = [];
  try {
    if (
      localStorage.getItem(`bilive:subtitle:${key}`) ||
      localStorage.getItem(`bilive:style:${key}`) ||
      rangeDrafts.has(s.segment_id)
    )
      drafts.push("片段");
    if (localStorage.getItem(submissionDraftKey(s))) drafts.push("投稿");
  } catch {}
  return drafts;
}
async function renderScreening() {
  const current = beginPage("review"),
    main = byId("main");
  const from = ["clips", "publish"].includes(pageParams().get("from")) ? pageParams().get("from") : "home";
  const back = pageLink(from, from === "clips" ? { tab: clipView.tab } : {});
  const id = pageParams().get("segment_id");
  main.innerHTML = `<a class="quiet" href="${back}">← 返回</a>${emptyState("正在读取待审成片…")}`;
  try {
    const queue = await stagedClips(current);
    if (!current()) return;
    const items = queue.ready;
    const index = id ? items.findIndex((s) => s.segment_id === id) : 0;
    const s = items[index];
    if (!s) {
      main.innerHTML = emptyState("这条切片已不在待审队列中。") + `<a class="btn" href="${back}">返回列表</a>`;
      return;
    }
    const link = (i) => (items[i] ? pageLink("review", { segment_id: items[i].segment_id, from }) : back);
    const view = (submissionView = {
      segment: s,
      current,
      busy: false,
      dirty: false,
      draftRevision: s.revision,
      afterApproval: link(index + 1),
    });
    drawSubmission(view);
    const form = byId("submission-form");
    const edit = pageLink("submission", { segment_id: s.segment_id, from: "review", origin: from });
    const meta = recordingMeta(s);
    rememberRoom(meta.room, meta.upName);
    const angle = s.editorial_angle || s.editorial_suggestion?.angle || s.note;
    const evidence = s.editorial_suggestion?.evidence || s.quality_reason;
    const video = main.querySelector(".submission-preview video");
    const submit = byId("submission-submit"),
      message = byId("submission-feedback");
    const drafts = screeningDrafts(s);
    const needsEdit = view.dirty || !form.checkValidity() || view.draftRevision !== s.revision || drafts.length;
    main.querySelector(".submission-shell").hidden = true;
    main.insertAdjacentHTML(
      "beforeend",
      `
    <header class="screen-top"><div class="action-row"><a class="brand" href="#/home">${studioMark}Bilive</a><a href="${back}">${icon(
      "arrow-left",
    )}返回${from === "home" ? "首页" : from === "publish" ? "发布管理" : "切片库"}</a></div>
      <h2>连续审核 <small>${index + 1} / ${items.length}</small></h2>
      <div class="action-row"><button id="screen-prev" ${
        !index ? "disabled" : ""
      }>‹　上一条</button><button id="screen-next" ${
        index === items.length - 1 ? "disabled" : ""
      }>下一条　›</button></div></header>
    <div class="screen-content">
      <section class="screen-film">
        <div class="creator">${avatar(meta.room, meta.upName)}${htmlEscape(meta.upName)} · ${shortDate(meta)}
          <a href="${editorLink(s)}">查看原录播 ↗</a></div>
        <h2>${studioMark}${s.editorial_angle ? "看点" : angle ? "AI 看点" : "片段信息"}</h2>
        <p class="angle">${htmlEscape(angle || "暂无看点说明，可回看原录播核对内容。")}</p>
        <div class="action-row"><a href="${editorLink(s)}">${icon("scissors")}调整片段</a><a href="${editorLink(
          s,
          "subtitles",
        )}">${icon("subtitles")}修改字幕</a>
        <a href="${editorLink(s, "final")}">${icon("video")}成片与精剪</a><button data-dialog="basis">${icon(
          "list-details",
        )}查看分析依据</button></div>
      </section>
      <aside class="screen-info"><div class="section-heading"><h2>投稿资料</h2><a href="${edit}">${icon(
        "edit",
      )}编辑</a></div>
        <a class="cover-link" href="${edit}&cover=1">${
          s.cover_path ? artwork(s) : mediaPlaceholder("暂无封面")
        }<span>${icon("photo")}更换封面</span></a>
        ${!s.selected_cover && s.cover_path ? "<small>当前使用默认封面</small>" : ""}
        <h3>标题</h3><strong>${htmlEscape(s.title || "待填写")}</strong>
        <h3>简介</h3><p>${htmlEscape(s.description || "未填写")}</p>
        <h3>标签</h3><div class="submission-tag-preview">${
          (s.tags || []).map((t) => `<span>${htmlEscape(t)}</span>`).join("") || "未填写"
        }</div>
        ${detailRow("分区编号", s.tid)}${s.topic ? detailRow("话题", s.topic.name) : ""}${
          s.season ? detailRow("合集", submissionSeasonLabel(s.season)) : ""
        }
        ${s.dynamic ? detailRow("动态", s.dynamic) : ""}
      </aside>
    </div>
    <footer class="screen-footer"><button data-dialog="discard" id="discard-open">${icon(
      "trash",
    )}舍弃切片</button><div id="screen-note"></div>
      <a class="btn" href="${link(index + 1)}">稍后处理</a>
      ${
        needsEdit
          ? `<a class="btn btn-primary" href="${drafts.includes("片段") ? editorLink(s) : edit}">${
              drafts.length ? "检查草稿" : "完善资料"
            }</a>`
          : ""
      }</footer>
    ${dialogHTML(
      "basis",
      "分析依据",
      `<p>${htmlEscape(evidence || "暂无已保存的音画依据")}</p><a class="btn" href="${editorLink(
        s,
      )}">查看片段与分析记录</a>`,
    )}
    ${dialogHTML(
      "discard",
      "舍弃这条切片？",
      `<p>将撤回暂存的成片，源录播仍会保留。</p>
      <label class="field">取舍类型<select id="skip-kind">${editorialKindOptions("content")}</select></label>
      <label class="field">原因（选填）<input id="skip-reason" maxlength="1000"></label>
      <label class="editorial-check"><input type="checkbox" id="skip-uncertain">拿不准，不作为明确好坏样本</label>
      <p id="skip-error" role="alert"></p><div class="dialog-actions"><button class="btn" data-close-dialog>取消</button><button class="btn btn-primary" id="discard-confirm">确认舍弃</button></div>`,
    )}`,
    );
    main.querySelector(".screen-film").prepend(video);
    byId("screen-note").append(message);
    message.textContent = drafts.length ? "存在未保存的草稿，当前显示项目中已保存的版本。" : "";
    if (!needsEdit) {
      submit.setAttribute("form", "submission-form");
      submit.textContent = "确认投稿 →";
      main.querySelector(".screen-footer").append(submit);
    }
    bindDialogs();
    byId("screen-prev").onclick = () => (location.hash = link(index - 1));
    byId("screen-next").onclick = () => (location.hash = link(index + 1));
    byId("discard-confirm").onclick = async (e) => {
      if (submissionLocked(view)) return;
      e.currentTarget.disabled = true;
      try {
        await reviewAPI(`/api/segments/${encodeURIComponent(s.segment_id)}/drop`, {
          expected_revision: s.revision,
          reason: byId("skip-reason").value.trim(),
          kind: byId("skip-kind").value,
          uncertain: byId("skip-uncertain").checked,
        });
        clearEditorialDraft(s);
        if (current()) location.hash = link(index + 1);
      } catch (error) {
        if (current()) {
          setMessage("skip-error", error.message);
          byId("discard-confirm").disabled = false;
        }
      }
    };
    video.onended = video.onpause = () => {
      if (!current() || !video.played.length || view.busy) return;
      const ranges = Array.from({ length: video.played.length }, (_, i) => [
        video.played.start(i),
        video.played.end(i),
      ]).filter(([a, b]) => b > a);
      if (ranges.length)
        reviewAPI(`/api/segments/${encodeURIComponent(s.segment_id)}/preview`, {
          expected_revision: s.revision,
          ranges,
        }).catch(() => {
          if (current()) message.textContent = "未能保存预览进度。";
        });
    };
  } catch (e) {
    if (current()) pageError("连续审核", e, renderScreening);
  }
}
