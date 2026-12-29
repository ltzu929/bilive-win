/* Real-data list/detail pages; the existing backend remains authoritative. */
const uploadLabels = {
  staged: "待发布确认",
  queued: "已批准，等待上传",
  uploading: "上传中",
  uploaded: "媒体已上传",
  publishing: "投稿中",
  unconfirmed: "投稿待核对",
  published: "已发布",
  failed: "失败 / 需核对",
  cancelled: "已取消",
};
const uploadTabs = [
  ["all", "当前任务"],
  ["failed", "失败 / 需核对"],
  ["processing", "执行中"],
  ["waiting", "待投稿确认"],
  ["published", "发布历史"],
  ["cancelled", "已取消"],
];
const uploadGroups = {
  all: [
    "staged",
    "queued",
    "uploading",
    "uploaded",
    "publishing",
    "unconfirmed",
    "failed",
  ],
  waiting: ["staged"],
  processing: ["queued", "uploading", "uploaded", "publishing"],
  published: ["published"],
  failed: ["unconfirmed", "failed"],
  cancelled: ["cancelled"],
};
const publicationView = { tab: "all", offset: 0, selected: null, items: [] };
const fileName = (value) =>
  String(value || "")
    .split(/[\\/]/)
    .pop();
const sourceTitle = (value) => fileName(value).replace(/\.mp4$/i, "");
const uploadTone = (r) =>
  r.stage === 'cancelled' ? 'muted' : r.stage === "published"
    ? "green"
    : ["staged", "failed", "unconfirmed"].includes(r.stage)
      ? "orange"
      : "blue";
const detailRow = (label, value) =>
  `<div class="detail-row"><span>${label}</span><strong>${htmlEscape(value ?? "—")}</strong></div>`;
const pager = (offset, total, prefix) =>
  `<div class="pagination"><span>共 ${total} 条</span><div class="pager-buttons"><button class="icon-button" id="${prefix}-prev" aria-label="上一页" ${offset === 0 ? "disabled" : ""}>${icon("chevron-left")}</button><span class="page-number">${Math.floor(offset / 20) + 1}</span><button class="icon-button" id="${prefix}-next" aria-label="下一页" ${offset + 20 >= total ? "disabled" : ""}>${icon("chevron-right")}</button></div></div>`;
function bindPager(prefix, view, total, draw) {
  document.getElementById(`${prefix}-prev`).onclick = () => {
    view.offset = Math.max(0, view.offset - 20);
    draw();
  };
  document.getElementById(`${prefix}-next`).onclick = () => {
    if (view.offset + 20 < total) view.offset += 20;
    draw();
  };
}
async function renderPublish() {
  clearTimeout(reviewTimer);
  const current = beginPage("publish");
  const filter=pageParams().get("tab");
  if(filter && Object.hasOwn(uploadGroups,filter) && filter!==publicationView.tab) {
    publicationView.tab=filter;publicationView.offset=0;
  }
  document.getElementById("main").innerHTML =
    pageHead("发布管理", "批准后自动执行 · 异常优先处理") +
    emptyState("正在读取完整队列…");
  try {
    let lists = await Promise.all(
      uploadGroups[publicationView.tab].map((stage) =>
        readAllPages(`/api/uploads?stage=${stage}`, current),
      ),
    );
    if (!current()) return;
    const segmentId = pageParams().get('segment_id');
    if (segmentId && !lists.flat().some(row => row.segment_id === segmentId)) {
      const stages = [...new Set(Object.values(uploadGroups).flat())];
      const otherLists = await Promise.all(stages.filter(stage => !uploadGroups[publicationView.tab].includes(stage)).map(stage => readAllPages(`/api/uploads?stage=${stage}`, current)));
      if (!current()) return;
      const selected = otherLists.flat().find(row => row.segment_id === segmentId);
      if (selected) {
        publicationView.tab = selected.stage === 'published' ? 'published' : selected.stage === 'cancelled' ? 'cancelled' : 'all';
        lists = [...lists, ...otherLists].map(items => items.filter(row => uploadGroups[publicationView.tab].includes(row.stage)));
      }
    }
    const priority = r => uploadGroups.failed.includes(r.stage) ? 0 : r.stage === "staged" ? 2 : 1;
    publicationView.items = lists
      .flat()
      .sort((a, b) => priority(a) - priority(b) || Number(b.id) - Number(a.id));
    if (segmentId) {
      const selected = publicationView.items.find(row => row.segment_id === segmentId);
      if (selected) {
        publicationView.selected = selected.id;
        publicationView.offset = Math.floor(publicationView.items.indexOf(selected) / 20) * 20;
      }
    }
    publicationView.offset = Math.min(
      publicationView.offset,
      Math.max(0, Math.ceil(publicationView.items.length / 20) - 1) * 20,
    );
    if (!publicationView.items.some((r) => r.id === publicationView.selected))
      publicationView.selected = publicationView.items.find(r => uploadGroups.failed.includes(r.stage))?.id ?? null;
    drawPublish();
  } catch (e) {
    if (current()) pageError("发布管理", e, renderPublish);
  }
}
function drawPublish() {
  const view = publicationView,
    rows = view.items.slice(view.offset, view.offset + 20),
    row = view.items.find((r) => r.id === view.selected);
  savePageScroll("publish");
  const progress = r => r.stage==="unconfirmed" ? "已暂停，请核对创作中心" :
    r.stage==="failed" ? (r.remote_filename ? "媒体已上传，投稿需核对" : "上传失败") :
    r.stage==="staged" ? "等待人工确认" : r.stage==="published" ? (r.bvid||"投稿完成") :
    r.stage==="cancelled" ? "本地任务已停止" : r.remote_filename ? "视频已上传" : "等待上传完成";
  const renderRow = r => {
    const selected = row===r;
    const reviewLink=r.stage==="staged" && r.segment_id ? pageLink("review",{segment_id:r.segment_id,from:"publish"}) : "";
    const title=htmlEscape(r.title||fileName(r.video_path));
    const thumbnail=r.segment_id&&r.cover_path
      ? `<img src="${apiURL("/api/segments/"+encodeURIComponent(r.segment_id)+"/cover")}" loading="lazy" alt="">` : "";
    return `<tr data-publish-row="${r.id}" class="${selected?"selected":""}" aria-expanded="${selected}">
      <td><div class="video-cell"><div class="thumb" ${!thumbnail && r.segment_id ? `data-media-url="${apiURL("/api/media/final/"+encodeURIComponent(r.segment_id))}"` : ""}>
        ${mediaPlaceholder("暂无预览")}${thumbnail}</div><div><h3>${title}</h3><p>${beijingTime(r.created_at)}</p></div></div></td>
      <td>${statusBadge(uploadLabels[r.stage]||r.stage,uploadTone(r))}</td><td>${htmlEscape(progress(r))}</td>
      <td><div class="queue-action">${reviewLink?`<a class="text-button" href="${reviewLink}">去审核</a>`:""}
      <button class="icon-button" aria-label="${selected?"收起":"查看"}任务详情">${icon("chevron-right")}</button></div></td></tr>
      ${selected?`<tr><td colspan="4"><section class="detail-panel queue-detail">${publishDetail(r)}</section></td></tr>`:""}`;
  };
  byId("main").innerHTML = pageHead("发布管理","",`<button class="btn" id="publish-refresh">${icon("refresh")}刷新</button>`)
    + tabsHTML(uploadTabs,view.tab,"data-publish-tab")+
    `<div class="master-scroll"><table class="list publish-table">
      <thead><tr><th>作品</th><th>状态</th><th>最新进度</th><th>操作</th></tr></thead>
      <tbody>${rows.map(renderRow).join("")||'<tr><td colspan="4">当前筛选没有记录。</td></tr>'}</tbody></table></div>
      ${pager(view.offset,view.items.length,"publish")}`;
  byId("publish-refresh").onclick=renderPublish;
  document.querySelectorAll("[data-publish-tab]").forEach(b=>b.onclick=()=>{
    view.tab=b.dataset.publishTab;
    view.selected=null;
    view.offset=0;
    historyReplaceTab("publish",view.tab);
    renderPublish();
  });
  document.querySelectorAll("[data-publish-row]").forEach(tr=>tr.onclick=e=>{
    if(e.target.closest("a"))return;
    const id=Number(tr.dataset.publishRow);
    view.selected=view.selected===id?null:id;
    drawPublish();
    if(view.selected)document.querySelector(".queue-detail")?.scrollIntoView({block:"nearest"});
  });
  bindPager("publish",view,view.items.length,()=>{view.selected=null;drawPublish();document.querySelector(".master-scroll").scrollTop=0;});
  restorePageScroll("publish");
  if(row && document.querySelector(".queue-detail"))bindPublishDetail(row);
  loadVideoThumbnails();
}
function publishDetail(r) {
  const link = r.source_task_id
    ? pageLink("library", {
        source_task_id: r.source_task_id,
        ...(r.segment_id ? { segment_id: r.segment_id } : {}),
      })
    : null;
  const editLink = r.stage === 'staged' && !r.remote_filename && r.segment_id
    ? `<a class="btn btn-primary btn-block" href="${pageLink('submission', {segment_id: r.segment_id})}">${icon('file-text')}编辑投稿</a>` : '';
  return `${r.stage==="failed" && r.remote_filename?'<p class="text-orange">投稿结果尚未确认，请先核对稿件，避免重复投稿。</p>':""}
    <section class="detail-section"><h3>${icon("player-play")}来源录制</h3>${link ? `<a href="${link}">查看录制源文件</a>` : '<p class="muted">暂无来源关联</p>'}</section>
    <section class="detail-section"><h3>${icon("file-text")}投稿结果</h3>${r.stage === "published" && r.bvid ? `<a class="text-green" target="_blank" rel="noopener" href="https://www.bilibili.com/video/${encodeURIComponent(r.bvid)}">${htmlEscape(r.bvid)} · 查看结果</a>` : `<p class="text-orange">${r.stage === "failed" ? "投稿失败 / 结果需核对" : "尚未确认"}</p>`}${r.last_error ? notice(htmlEscape(uploadErrorText(r)), "warning") : ""}<p class="muted">已尝试 ${Number(r.attempts) || 0} 次${r.next_attempt_at ? ` · 下次尝试 ${beijingTime(r.next_attempt_at)}` : r.stage === "failed" ? " · 自动重试已停止" : ""}</p></section>
    <section class="detail-section"><h3>${icon("cloud-upload")}媒体上传</h3><p class="${r.remote_filename ? "text-green" : "muted"}">${r.remote_filename ? "已完成，上传结果已保留" : "尚未完成"}</p></section>
    <details class="publish-metadata"><summary>投稿资料 · 标题 / 简介 / TAG</summary><p><strong>${htmlEscape(r.title)}</strong></p><p class="publish-description">${htmlEscape(r.description || "暂无简介")}</p><p>${htmlEscape(uploadTags(r).join(" · ") || "暂无 TAG")}</p>${r.dynamic ? `<p>粉丝动态：${htmlEscape(r.dynamic)}</p>` : ""}</details>
    <p class="hint">${icon("info-circle")}${r.remote_filename && r.stage !== "published" ? "请先到 B 站创作中心核对是否已生成稿件，避免重复投稿。视频无需重新上传。" : "成片须经人工允许发布后才进入上传流程。"}</p><div class="detail-actions">${editLink}${r.remote_filename && r.stage !== "published" ? '<a class="btn btn-primary btn-block" href="https://member.bilibili.com/platform/upload-manager/article" target="_blank" rel="noopener">核对 B 站投稿结果</a>' : ""}<button id="upload-retry" class="btn btn-muted btn-block" ${r.stage === "failed" && !r.remote_filename ? "" : "disabled"}>${icon("refresh")}${r.remote_filename ? "核对投稿结果后处理" : "重试上传"}</button>${link ? `<a class="btn btn-outline btn-block" href="${link}">${icon("arrow-left")}返回片段</a>` : ""}</div><p id="publish-message" role="status"></p>`;
}
function uploadTags(row) {
  try { const tags = Array.isArray(row.tags) ? row.tags : JSON.parse(row.tags || "[]"); return Array.isArray(tags) ? tags : []; } catch { return []; }
}
function uploadErrorText(row) {
  if (row.last_error === "submission returned no valid success") return "B 站未确认投稿成功。旧记录没有保存具体错误码和说明，无法还原拒绝原因；后续失败会显示 B 站返回的具体信息。";
  if (row.last_error === "submission success has no bvid") return "B 站返回成功但缺少 BV 号，请先核对创作中心投稿记录。";
  if (row.last_error === "authentication unavailable") return "B 站登录状态不可用，已暂停处理，请检查设置中的登录状态。";
  return row.last_error;
}
function bindSubmissionCheck(r, section) {
  section.insertAdjacentHTML('beforebegin', `<section class="detail-section">
    <h3>核对投稿结果</h3>
    <p>未收到明确结果，已停止自动重试。请在
    <a href="https://member.bilibili.com/platform/upload-manager/article" target="_blank" rel="noopener">创作中心</a>
    核对标题和视频。若仍在处理或无法确定，请稍后再查。</p>
    <label>已找到稿件的 BV 号 <input id="checked-bvid" placeholder="BV…" maxlength="12" autocomplete="off"></label>
    <div class="detail-actions">
      <button type="button" id="checked-published" class="btn btn-primary">确认已投稿</button>
      <button type="button" id="checked-repost" class="btn btn-secondary">已核实未投稿，重新提交</button>
    </div><p id="checked-result" role="status"></p></section>`);
  const input = byId('checked-bvid'), found = byId('checked-published'), repost = byId('checked-repost');
  async function resolve(foundPost) {
    const bvid = input.value.trim();
    if (foundPost && !/^BV[0-9A-Za-z]{10}$/.test(bvid))
      return setMessage('checked-result', '请输入创作中心显示的完整 BV 号。');
    if (!foundPost && bvid) return setMessage('checked-result', '已填写 BV 号，请先核对，不要重复提交。');
    if (!confirm(foundPost ? `将《${r.title}》标记为已投稿（${bvid}），不会再次提交。确认吗？`
      : `仅在确认创作中心没有《${r.title}》时继续。将复用已上传的视频再次投稿，是否继续？`)) return;
    found.disabled = repost.disabled = true;
    try {
      await reviewAPI('/api/uploads/confirm-submission', {
        video_path: r.video_path, updated_at: r.updated_at,
        outcome: foundPost ? 'published' : 'not_found', bvid: bvid || null,
      });
      if (!section.isConnected) return;
      const tab = foundPost ? 'published' : 'all';
      historyReplaceTab('publish', tab);
      publicationView.tab = tab;
      await renderPublish();
    } catch (error) {
      if (!section.isConnected) return;
      setMessage('checked-result', error.message);
      found.disabled = repost.disabled = false;
    }
  }
  found.onclick = () => resolve(true);
  repost.onclick = () => resolve(false);
}
function bindPublishDetail(r) {
  if (!r) return;
  const firstSection = document.querySelector('.detail-panel .detail-section');
  if (firstSection && r.season) {
    let season;
    try { season = JSON.parse(r.season); } catch {}
    if (season) {
      firstSection.insertAdjacentHTML('afterend', `<section class="detail-section"><h3>加入合集</h3><p>${htmlEscape(season.title)} / ${htmlEscape(season.section_title)}</p><p>${r.season_status === 'joined' ? '已确认加入合集' : r.stage === 'published' ? '投稿已成功，合集关联尚未完成' : '投稿成功后加入合集'}</p>${r.season_error ? `<p class="hint">${htmlEscape(r.season_error)}</p>` : ''}${r.stage === 'published' && r.season_status !== 'joined' ? '<button id="upload-season-retry" class="btn btn-secondary" type="button">重试加入合集</button>' : ''}</section>`);
      const retry = document.getElementById('upload-season-retry');
      if (retry) retry.onclick = async () => {
        retry.disabled = true;
        try {
          const result = await reviewAPI('/api/uploads/retry-season', {video_path: r.video_path});
          if (pageKey() !== 'publish') return;
          await renderPublish();
          setMessage('publish-message', result.season_status === 'joined' ? '已确认加入合集。' : `投稿已成功，加入合集未完成：${result.season_error}`);
        } catch (error) { if (retry.isConnected) { setMessage('publish-message', error.message); retry.disabled = false; } }
      };
    }
  }
  const cancellable = ['staged', 'queued', 'uploaded', 'failed'].includes(r.stage);
  if (firstSection && r.stage === 'unconfirmed') {
    bindSubmissionCheck(r, firstSection);
    document.getElementById('upload-retry')?.remove();
    return;
  }
  if (firstSection && r.stage !== 'published') {
    const controls = r.stage === 'cancelled'
      ? '<p class="hint">已取消后续上传和发布，成片与已有上传结果仍保留。取消不会撤回 B 站稿件。</p>'
      : `<button id="upload-cancel" class="btn btn-secondary btn-block" ${cancellable ? '' : 'disabled'}>取消上传 / 发布</button>${cancellable ? '' : '<p class="hint">正在上传或投稿，请等待当前操作结束后再取消。</p>'}`;
    firstSection.insertAdjacentHTML('beforebegin', `<section class="detail-section">${controls}</section>`);
  }
  const cancel = document.getElementById('upload-cancel');
  if (cancel) cancel.onclick = async () => {
    if (!confirm('取消此任务的后续上传和发布？本地成片与已有上传结果会保留；此操作不会撤回 B 站稿件。')) return;
    cancel.disabled = true;
    try {
      await reviewAPI('/api/uploads/cancel', {video_path: r.video_path, stage: r.stage});
      if (pageKey() !== 'publish') return;
      publicationView.tab = 'cancelled';
      publicationView.offset = 0;
      await renderPublish();
      setMessage('publish-message', '已取消后续上传和发布。本地成片、已有上传结果和操作记录均已保留。');
    } catch (e) {
      if (cancel.isConnected) {
        setMessage('publish-message', `取消未完成：${e.message}`);
        cancel.disabled = false;
      }
    }
  };
  const b = document.getElementById("upload-retry");
  b.onclick = async () => {
    b.disabled = true;
    try {
      const out = await reviewAPI("/api/uploads/retry", {
        video_path: r.video_path,
        stage: r.stage,
        remote_filename: r.remote_filename,
      });
      if (pageKey() === "publish" && publicationView.selected === r.id)
        setMessage("publish-message", `重试已排队：${out.job_id}`);
    } catch (e) {
      if (b.isConnected) {
        setMessage("publish-message", `重试未排入：${e.message}`);
        b.disabled = false;
      }
    }
  };
}

const liveRooms = { tab:"all", message:"", page: 1, size: 20, selected: null, items: [], busy: false };
let roomTimer;
const roomId = (r) => r.room_info?.room_id;
const roomName = (r) =>
  r.user_info?.name || r.user_info?.uname || `房间 ${roomId(r)}`;
const recordedTime = (value) =>
  timecode(Number.isFinite(value) ? Math.floor(value) : value);
const recordingLabels = {
  stopped: "已停止",
  waiting: "等待开播",
  recording: "录制中",
  remuxing: "转封装中",
  injecting: "处理元数据",
};
async function renderNativeRooms({ background = false } = {}) {
  clearTimeout(roomTimer);
  clearTimeout(reviewTimer);
  if (
    background &&
    (liveRooms.busy || document.querySelector("dialog[open], #room-options:popover-open"))
  ) {
    scheduleRoomRefresh();
    return;
  }
  const current = beginPage("live");
  if(!background && !document.querySelector(".live-layout")) {
    liveRooms.link=null;
    liveRooms.tab="all";
    liveRooms.message="";
    if(pageParams().has("room"))liveRooms.page=1;
  }
  if (!background && !document.querySelector('.live-layout')) {
    document.getElementById("main").innerHTML =
      pageHead("直播间", "实时监控直播状态与录制任务") +
      emptyState("正在读取录制器房间…");
  }
  try {
    const data = await reviewAPI(
      `/api/rooms?page=${liveRooms.page}&size=${liveRooms.size}`,
    );
    if (!current()) return;
    const changed =
      JSON.stringify(liveRooms.items) !== JSON.stringify(data.items);
    liveRooms.items = data.items;
    if(!background || changed)indexRooms(data.items);
    const link = pageParams().get("room");
    if (link !== liveRooms.link) {
      liveRooms.link = link;
      if (link && data.items.some((r) => String(roomId(r)) === link))
        liveRooms.selected = Number(link);
    }
    if (!data.items.some((r) => roomId(r) === liveRooms.selected))
      liveRooms.selected = roomId(data.items[0] || {});
    if (!background || changed) {
      if(background)liveRooms.message="";
      drawNativeRooms();
    }
    else pageScroll.delete("live"); // Unchanged DOM already has the latest scroll position.
    document
      .querySelector("[data-live-clock]")
      ?.replaceChildren(beijingTime(Date.now() / 1000));
    updateServiceIndicator();
    scheduleRoomRefresh();
  } catch (e) {
    if (current()) {
      if (background) {
        setMessage("room-message", `读取失败：${e.message}，稍后重试。`);
        scheduleRoomRefresh();
      } else pageError("直播间", e, renderNativeRooms);
    }
  }
}
function scheduleRoomRefresh() {
  clearTimeout(roomTimer);
  const epoch = pageEpoch;
  roomTimer = setTimeout(() => {
    if (pageKey() === "live" && pageEpoch === epoch)
      renderNativeRooms({ background: true });
  }, 5000);
}
function roomCoverHTML(r) {
  const cover = r.room_info?.cover;
  if (!cover) return mediaPlaceholder("暂无直播封面");
  const source = apiURL(`/api/rooms/${roomId(r)}/cover?v=${encodeURIComponent(cover)}`);
  return `${mediaPlaceholder("封面加载中")}<img class="live-room-cover" src="${htmlEscape(source)}" alt="${htmlEscape(roomName(r))}的直播封面" loading="lazy">`;
}
function bindRoomCovers() {
  document.querySelectorAll(".live-room-cover").forEach((img) => {
    if (img.dataset.coverBound) {
      if (img.classList.contains('loaded')) img.previousElementSibling?.remove();
      return;
    }
    img.dataset.coverBound = 'true';
    const show = () => {
      img.previousElementSibling?.remove();
      img.classList.add("loaded");
    };
    const fail = () => {
      img.previousElementSibling?.querySelector("span")?.replaceChildren("封面暂不可用");
      img.remove();
    };
    img.addEventListener("load", show, { once: true });
    img.addEventListener("error", fail, { once: true });
    if (img.complete) img.naturalWidth ? show() : fail();
  });
}
function roomState(r) {
  const s=r.task_status||{};
  if(s.running_status==="recording") return ["录制中",recordedTime(s.rec_elapsed),"orange"];
  const live=r.room_info?.live_status;
  const mode = !s.monitor_enabled ? (s.recorder_enabled ? "监测已关":"监测与录制已关") : s.recorder_enabled ? "等待开播" : "仅监测";
  return [live===1?"直播中":live==null?"状态未知":"未开播",
    ["remuxing","injecting"].includes(s.running_status)?recordingLabels[s.running_status]:mode,live===1?"green":"muted"];
}

function drawNativeRooms() {
  const view=liveRooms, main=byId("main");
  const rooms=view.items.filter(r=>view.tab==="all"||(view.tab==="live"?r.room_info?.live_status===1:r.room_info?.live_status===0));
  const row=rooms.find(r=>roomId(r)===view.selected)||rooms[0];
  view.selected=row && roomId(row);
  const covers=[...main.querySelectorAll(".live-room-cover.loaded")];
  const focused=main.contains(document.activeElement)?document.activeElement:null;
  const scroll=main.querySelector(".master-scroll")?.scrollTop;
  const detailScroll=main.querySelector(".detail-panel")?.scrollTop;
  main.innerHTML=pageHead("直播间",
    `${view.items.length} 个直播间，${view.items.filter(r=>r.task_status?.running_status==="recording").length} 个正在录制`,
    `<button id="rooms-refresh" class="icon-button" aria-label="刷新">${icon("refresh")}</button><button class="btn btn-primary" data-dialog="room-dialog">${icon("plus")}添加直播间</button>`)+
    `<div class="master-detail live-layout"><section class="master-column">
      ${tabsHTML([["all","全部"],["live","直播中"],["offline","未开播"]],view.tab,"data-live-tab")}
      <div class="master-scroll">${rooms.map(r=>{
        const [status,desc,tone]=roomState(r);
        return `<button class="room-row" data-room="${roomId(r)}" aria-pressed="${r===row}">
          <span class="room-avatar">${roomCoverHTML(r)}</span><span><strong>${htmlEscape(roomName(r))}</strong><small>房间 ${roomId(r)}</small></span>
          <span class="room-state"><span class="badge ${tone}">${status}</span><small>${desc}</small></span></button>`;
      }).join("")||emptyState("没有符合条件的直播间")}</div>
      <div class="pagination" ${view.page===1 && view.items.length<view.size?"hidden":""}><button class="btn" id="rooms-prev" ${view.page===1?"disabled":""}>上一页</button>第 ${view.page} 页<button class="btn" id="rooms-next" ${view.items.length<view.size?"disabled":""}>下一页</button></div>
      <p class="hint bottom-hint">${icon("info-circle")}关闭页面后，录制会继续。</p></section>
      <aside class="detail-panel">${row?liveDetail(row):emptyState("请选择直播间")}<p id="room-message" role="status">${htmlEscape(view.message)}</p></aside></div>`+
    dialogHTML("room-dialog","添加直播间",`<form id="add-room"><label class="field">B 站房间号<input id="room-add-id" type="number" min="1" step="1" required placeholder="输入房间号"></label><p id="room-dialog-message" role="status"></p>
      <div class="dialog-actions"><button type="button" class="btn" data-close-dialog>取消</button><button class="btn btn-primary" id="room-add">添加直播间</button></div></form>`)+
    dialogHTML("room-confirm","",'<p id="room-impact"></p><div class="dialog-actions"><button class="btn" data-close-dialog autofocus>取消</button><button class="btn btn-primary" id="room-apply"></button></div>');
  main.querySelector(".master-scroll").scrollTop=scroll||0;
  main.querySelector(".detail-panel").scrollTop=detailScroll||0;
  main.querySelectorAll(".live-room-cover").forEach(img=>{
    const i=covers.findIndex(prev=>prev.src===img.src);
    if(i>=0)img.replaceWith(covers.splice(i,1)[0]);
  });
  bindRoomCovers();
  bindDialogs();
  main.querySelectorAll("[data-live-tab]").forEach(b=>b.onclick=()=>{
    view.tab=b.dataset.liveTab;
    drawNativeRooms();
    main.querySelector(".tab.active").focus();
  });
  main.querySelectorAll("[data-room]").forEach(b=>b.onclick=()=>{
    view.selected=Number(b.dataset.room);
    view.message="";
    rememberRoom(view.selected,roomNames.get(b.dataset.room));
    drawNativeRooms();
  });
  if(focused?.dataset.room)main.querySelector(`[data-room="${focused.dataset.room}"]`)?.focus({preventScroll:true});
  else if(focused?.id)byId(focused.id)?.focus({preventScroll:true});
  byId("rooms-refresh").onclick=()=>renderNativeRooms();
  byId("rooms-prev").onclick=()=>{view.page--;renderNativeRooms()};
  byId("rooms-next").onclick=()=>{view.page++;renderNativeRooms()};
  byId("add-room").onsubmit=e=>{
    e.preventDefault();
    controlRoom(Number(byId("room-add-id").value),"add");
  };
  if(!row)return;
  const more=byId("room-more");
  more.setAttribute("popovertarget","room-options");
  main.querySelectorAll("[data-room-action]").forEach(b=>b.onclick=()=>{
    byId("room-options").hidePopover();
    const action=b.dataset.roomAction;
    const impact={
      disable:`${row.task_status.running_status==="recording"?"当前录制将结束。":""}之后开播也不会自动录制，直到你重新开启。监测设置保持不变。`,
      remove:"将移除这个房间的录制配置，历史录播文件会保留。",
      monitor_stop:"停止监测会断开弹幕连接。录制设置保持不变。",
    }[action];
    if(!impact)return controlRoom(roomId(row),action);
    const dialog=byId("room-confirm");
    dialog.querySelector("h2").textContent=`${roomName(row)} · ${b.textContent.trim()}？`;
    setMessage("room-impact",impact);
    setMessage("room-apply",b.textContent.trim());
    byId("room-apply").onclick=()=>{dialog.close();controlRoom(roomId(row),action)};
    dialog.showModal();
  });
}
async function controlRoom(id,action){
  if(liveRooms.busy)return;
  const target=action==="add"?"room-dialog-message":"room-message";
  if(!Number.isSafeInteger(id)||id<1)return setMessage(target,"请输入有效的房间号");
  liveRooms.busy=true;
  const current=beginPage("live");
  clearTimeout(roomTimer);
  const controls=document.querySelectorAll(".page-live button:not([data-close-dialog])");
  controls.forEach(b=>{if(!b.disabled){b.disabled=true;b.dataset.pending="true"}});
  setMessage(target,"正在提交…");
  try {
    await reviewAPI(`/api/rooms/${id}/${action}`,{});
    if(!current())return;
    liveRooms.message="操作已提交，状态以录制器返回结果为准。";
    if(action==="add"){liveRooms.selected=id;liveRooms.tab="all"}
    await renderNativeRooms();
  }catch(e){
    if(current())setMessage(byId("room-dialog")?.open?target:"room-message",`操作失败：${e.message}`);
  }finally{
    liveRooms.busy=false;
    controls.forEach(b=>{if(b.dataset.pending){b.disabled=false;delete b.dataset.pending}});
    if(pageKey()==="live")scheduleRoomRefresh();
  }
}
function liveDetail(r) {
  const s=r.task_status||{}, id=roomId(r);
  const recording=s.running_status==="recording";
  const primary=!s.monitor_enabled&&!s.recorder_enabled?["start","开启监测并录制"]:
    s.recorder_enabled?["disable",recording?"关闭录制":"关闭自动录制"]:["enable","开启录制"];
  const options=[
    ...(!s.monitor_enabled||!s.recorder_enabled?[["start","开启监测并录制"]]:[]),
    s.monitor_enabled?["monitor_stop","停止监测"]:["monitor_start","启动监测"],
    s.recorder_enabled?["disable","关闭录制"]:["enable","仅开启录制"],
    ...(recording?[["cut","分割当前录制"]]:[]),["remove","移除房间配置"],
  ].filter(([key])=>key!==primary[0]);
  return `<div class="detail-preview">${roomCoverHTML(r)}${r.room_info?.live_status===1?'<span class="live-overlay">直播中</span>':""}</div>
    <div class="room-heading"><h2>${htmlEscape(roomName(r))}</h2>
      <button id="room-primary" class="btn" data-room-action="${primary[0]}"><i></i>${primary[1]}</button>
      <button class="icon-button" id="room-more" aria-label="更多操作" aria-controls="room-options">${icon("dots")}</button>
      <div popover id="room-options">${options.map(([key,label])=>`<button data-room-action="${key}">${label}</button>`).join("")}</div></div>
    <p class="muted">${htmlEscape(r.room_info?.title||"暂无直播标题")}</p>
    <div class="detail-summary">${detailRow("已录时长",recordedTime(s.rec_elapsed))}${detailRow("已写入",bytesLabel(s.rec_total))}${detailRow("已收弹幕",Number.isFinite(s.danmu_total)?s.danmu_total.toLocaleString()+" 条":"—")}</div>
    <div class="room-links"><a href="${pageLink("library",{room:id})}">${icon("device-tv")}查看录播</a>
    <a href="${pageLink("streamer",{room:id})}">${icon("user")}主播档案</a></div>`;
}

const recycleView = { tab: "expired", offset: 0, selected: null, items: [] };
const trashLabels = {
  pending: "已排队 · 等待处理",
  processing: "正在回收",
  done: "回收完成",
  failed: "部分失败",
  blocked: "回收受阻",
};
const reviewLabels = {
  unprocessed: "未复核",
  review_complete: "已复核",
  trash_pending: "复核记录已保存 / 回收已排队",
};
async function renderSourceRecycle() {
  clearTimeout(reviewTimer);
  const current = beginPage("recycle");
  document.getElementById("main").innerHTML =
    pageHead("回收站") + '<p id="retention-progress" class="muted" role="status">正在核对到期时间与回收记录…</p>';
  try {
    const items = await readAllPages("/api/lifecycle", current,(count,total)=>{
      setMessage("retention-progress",`正在核对 ${count} / ${total} 条录播记录…`);
    });
    if (!current()) return;
    recycleView.items = items;
    drawRecycle();
  } catch (e) {
    if (current()) pageError("回收站", e, renderSourceRecycle);
  }
}
function drawRecycle() {
  const view = recycleView,
    now = Date.now() / 1000;
  const items = view.items.filter((r) =>
    view.tab === 'retained' ? r.manual_keep : view.tab === 'all' ? r.trash_status !== 'done' : view.tab === "history"
      ? !!r.trash_status
      : r.trash_status !== "done" &&
        (view.tab === "expired"
          ? r.deadline != null && now >= r.deadline
          : r.retention_started_at != null &&
            now >= r.deadline - 86400 && !r.manual_keep &&
            now < r.deadline),
  );
  view.offset = Math.min(
    view.offset,
    Math.max(0, Math.ceil(items.length / 20) - 1) * 20,
  );
  const rows=items.slice(view.offset,view.offset+20);
  const row=rows.find(r=>r.task_id===view.selected);
  const renderRow=r=>{
    const meta=recordingMeta(r),selected=r===row;
    return `<tr data-lifecycle-row="${htmlEscape(r.task_id)}" class="${selected?"selected":""}" aria-expanded="${selected}">
      <td><div class="creator" title="${htmlEscape(meta.name)}">${avatar(meta.room,meta.upName)}<div><strong>${htmlEscape(meta.upName)}</strong>
        <small>${htmlEscape(meta.date?meta.date+" "+meta.time:meta.name)}</small></div></div></td>
      <td>${r.deadline==null?"未设置":beijingTime(r.deadline)}</td>
      <td>${htmlEscape(r.review_result?"已复核":reviewLabels[r.review_state]||r.review_state)}</td>
      <td>${htmlEscape(trashLabels[r.trash_status]||"未排队")}</td>
      <td><div class="queue-action">${r.trash_status!=="done"?`<button class="btn btn-sm" data-retain>${r.manual_keep?"取消保留":"保留录播"}</button>`:""}
      <button class="icon-button" aria-label="查看回收详情">${icon("chevron-right")}</button></div></td></tr>
      ${selected?`<tr><td colspan="5"><section class="recycle-detail">${recycleDetail(r,now)}</section></td></tr>`:""}`;
  };
  savePageScroll("recycle");
  byId("main").innerHTML = pageHead("回收站","回收源录播和中间文件，保留成片与投稿资料。",
    `<button id="recycle-refresh" class="icon-button" aria-label="刷新">${icon("refresh")}</button><a href="#/settings?tab=paths">${icon("settings")} 清理设置</a>`)
    + tabsHTML([["upcoming","即将到期"],["expired","已到期"],["retained","手动保留"],["history","回收记录"],["all","全部源录播"]],view.tab,"data-recycle-tab")+
    `<p id="retain-error" role="status"></p><div class="master-scroll recycle-layout"><table class="list"><thead><tr><th>录播场次</th><th>到期时间（北京时间）</th><th>审核状态</th><th>回收状态</th><th>操作</th></tr></thead>
    <tbody>${rows.map(renderRow).join("")||'<tr><td colspan="5">当前筛选没有记录。</td></tr>'}</tbody></table>
    <div class="retention-note"><h2>回收范围</h2><p>源视频、弹幕和候选中间文件会移入系统回收站。活跃任务与手动保留的录播会跳过自动清理。</p>
    <p>最终成片、投稿资料与独立审核记录会保留。</p></div></div>${pager(view.offset,items.length,"recycle")}`;
  restorePageScroll("recycle");
  byId("recycle-refresh").onclick=renderSourceRecycle;
  document.querySelectorAll("[data-recycle-tab]").forEach(b=>b.onclick=()=>{
    view.tab=b.dataset.recycleTab;
    view.offset=0;
    view.selected=null;
    drawRecycle();
    document.querySelector(".recycle-layout").scrollTop=0;
  });
  document.querySelectorAll("[data-lifecycle-row]").forEach((tr,i)=>tr.onclick=async e=>{
    const r=rows[i];
    const retain=e.target.closest("[data-retain]");
    if(!retain){
      view.selected=r===row?null:r.task_id;
      drawRecycle();
      if(view.selected)document.querySelector(".recycle-detail")?.scrollIntoView({block:"nearest"});
      return;
    }
    retain.disabled=true;
    try{
      const data=await reviewAPI(`/api/recordings/${r.task_id}/retain`,{keep:!r.manual_keep});
      Object.assign(r,data.record);
      if(pageKey()==="recycle")drawRecycle();
    }catch(error){
      if(retain.isConnected){setMessage("retain-error",`保留设置失败：${error.message}`);retain.disabled=false;}
    }
  });
  bindPager("recycle",view,items.length,()=>{view.selected=null;drawRecycle();document.querySelector(".recycle-layout").scrollTop=0});
  const b=byId("recycle-retry");
  if (b)
    b.onclick = async () => {
      b.disabled = true;
      try {
        const out = await reviewAPI(
          `/api/recordings/${row.task_id}/recycle`,
          {},
        );
        if (b.isConnected)
          setMessage(
            "recycle-message",
            out.queued ? `回收已排队：${out.job_id}` : out.reason,
          );
      } catch (e) {
        if (b.isConnected) {
          setMessage("recycle-message", `回收未排入：${e.message}`);
          b.disabled = false;
        }
      }
    };
}
function recycleDetail(r, now) {
  const item = (name, desc, ico = "file-text") =>
    `<div class="file-item">${icon(ico)}<div><strong>${name}</strong><p>${desc}</p></div></div>`;
  return `<h2>${htmlEscape(sourceTitle(r.source_relpath))}</h2><p class="muted">到期时间：${beijingTime(r.deadline)}</p>${r.deadline != null && now >= r.deadline ? notice("已到期；自动清理开启且未手动保留时，后台检查保护条件后回收。", "warning") : notice("源录播尚未到期，回收仍需满足整场审核规则。")}<section class="detail-section"><h3>回收状态</h3>${notice(`${htmlEscape(trashLabels[r.trash_status] || "尚未排队")}<p class="muted">${htmlEscape(r.trash_error || "后台按规则执行源包检查与移动。")}</p>`, ["failed", "blocked"].includes(r.trash_status) ? "warning" : "info")}<p class="muted">审核：${htmlEscape(r.review_result ? "已复核" : reviewLabels[r.review_state] || r.review_state)}</p></section><section class="detail-section"><h3>回收范围</h3><p>将回收的内容（源录播相关）</p><div class="file-group">${item("源视频 MP4 / FLV", "该场次原始录制视频及关联文件")}${item("弹幕 XML", "对应弹幕文件")}${item("关联候选与任务文件", "关联候选、原始裁剪和任务中间文件")}</div><p>保留的内容（不回收）</p><div class="file-group">${item("最终成片及投稿资料", "成片历史、独立字幕与投稿所需资料", "folder")}${item("独立审核记录", "该场次的审核结果与历史记录", "folder")}</div></section><details><summary>冻结清单及逐项结果</summary><pre>${htmlEscape(JSON.stringify({ files: r.frozen_manifest, results: r.trash_results }, null, 2))}</pre></details><p class="hint">${icon("info-circle")}移入回收站不代表磁盘空间已释放。</p><button id="recycle-retry" class="btn btn-secondary" ${["done", "processing", "pending"].includes(r.trash_status) ? "disabled" : ""}>重新排回收</button><p id="recycle-message" role="status"></p>`;
}

const settingsView = {
  tab: "services",
  services: null,
  config: null,
  waiting: null,
  subtitleDraft: null,
  automationDraft: null,
  configDraft: {},
  saving: false,
  advancedSection: "analysis",
};
const settingsTabs = [
  ["processing", "自动化"],
  ["subtitles", "字幕"],
  ["publish", "发布"],
  ["paths", "存储与清理"],
  ["services", "系统"],
  ["advanced", "高级"],
];
async function renderRuntimeSettings() {
  clearTimeout(reviewTimer);
  const requestedTab = pageParams().get('tab');
  if (settingsTabs.some(([key]) => key === requestedTab)) settingsView.tab = requestedTab;
  const current = beginPage("settings");
  document.getElementById("main").innerHTML =
    pageHead("设置与服务状态") + emptyState("正在探测本机服务…");
  try {
    const [services, config, waiting] = await Promise.all([
      reviewAPI("/api/services"),
      reviewAPI("/api/config/summary"),
      reviewAPI("/api/uploads?stage=staged&limit=1").catch(() => null),
    ]);
    if (!current()) return;
    Object.assign(settingsView, { services, config, waiting });
    drawSettings();
    updateServiceIndicator();
  } catch (e) {
    if (current()) pageError("设置与服务状态", e, renderRuntimeSettings);
  }
}
const definitionRows = (rows) =>
  `<dl class="definition-list">${rows.map(([label, value]) => `<dt>${htmlEscape(label)}</dt><dd>${htmlEscape(value ?? "—")}</dd>`).join("")}</dl>`;
const configNames = {
  auto_start: "自动启动",
  model: "模型",
  base_url: "服务地址",
  fps: "视频采样帧率",
  timeout: "请求超时（秒）",
  request_concurrency: "请求并发",
  encode_concurrency: "编码并发",
  quality: "质量",
  completeness: "完整度",
  confidence: "置信度",
  asr_model: "语音转写模型",
  asr_device: "转写设备",
  asr_compute_type: "转写计算类型",
  asr_batch: "转写批大小",
  asr_cpu_threads: "CPU 线程",
  asr_vad: "VAD",
  padding: "字幕窗口补边（秒）",
  snap_tolerance: "句边界容差（秒）",
  snap_enabled: "句边界吸附",
  light_correct: "轻量字幕校正",
  font_family: "字体",
  font_size: "字号",
  margin_v: "垂直边距",
  alignment: "对齐",
  outline: "描边宽度",
  primary_colour: "文字颜色",
  outline_colour: "描边颜色",
  ratio: "突增倍数",
  window: "窗口（秒）",
  context: "候选上下文（秒）",
  merge_gap: "合并间隔（秒）",
  top_n: "候选上限",
  lag: "弹幕偏移（秒）",
  idle_timeout: "空闲退出（秒）",
  idle_check_interval: "空闲检查间隔（秒）",
  videos_dir: "媒体目录",
  log_dir: "日志目录",
  db_path: "上传库路径",
  cookie_file: "凭据文件路径",
  config_path: "配置路径",
  title_template: "默认标题模板",
  description: "默认简介",
  tags: "默认标签",
  tid: "默认投稿分区",
  enabled: "自动清理",
  unprocessed_days: "未处理录播与未发布成片保留天数",
  published_hours: "发布成功后录播与切片保留小时数",
  min_source_size_mb: "跳过分析的最小源大小（MiB）",
  max_base64_bytes: "模型视频编码大小上限（字节）",
  media_resolution: "模型画面分辨率",
  pre_judge_asr: "判断前先转写语音",
  asr_prompt_max_chars: "模型转写上下文字符上限",
  whisper_engine: "转写引擎",
  whisper_vad_min_silence_ms: "VAD 最短静音（毫秒）",
  whisper_vad_speech_pad_ms: "VAD 语音补边（毫秒）",
  unload_audio_model_after_analysis: "分析后释放转写模型",
  upload_line: "上传线路",
  poll_interval: "上传检查间隔（秒）",
  max_attempts: "上传最大尝试次数",
  retry_base: "重试基础间隔（秒）",
  auth_retry: "登录检查间隔（秒）",
  delete_after_success: "发布成功立即删除成片（跳过保留期）",
};
function editableConfigSection(title, section, excluded = []) {
  const editor = settingsView.config.editor;
  if (!editor) return configSection(title, settingsView.config.settings[section]);
  const values = {...editor.values[section], ...settingsView.configDraft[section]};
  const fields = Object.entries(editor.schema[section] || {}).filter(([key]) => !excluded.includes(key) && !(section === "subtitle" && key === "asr_batch"));
  return `<section class="card card-pad"><h2>${title}</h2>${fields.map(([key, spec]) => {
    const value = values[key], attrs = `data-config-section="${section}" data-config-key="${key}"`;
    let input;
    if (typeof spec.default === "boolean") input = `<input type="checkbox" ${attrs} ${value ? "checked" : ""}>`;
    else if (spec.choices) input = `<select ${attrs}>${spec.choices.map(v => `<option ${v === value ? "selected" : ""}>${htmlEscape(v)}</option>`).join("")}</select>`;
    else input = `<input ${attrs} type="${spec.bounds ? "number" : "text"}" ${spec.bounds ? `min="${spec.bounds[0]}" max="${spec.bounds[1]}" step="any"` : ""} value="${htmlEscape(Array.isArray(value) ? value.join("，") : value ?? "")}">`;
    return `<label class="field">${htmlEscape(configNames[key] || key)}${input}<small class="hint">${spec.effect === "restart" ? "保存后重启相关服务生效" : "保存后用于新片段或下次清理检查"}</small></label>`;
  }).join("")}<button class="btn btn-secondary btn-sm" data-config-reset="${section}">恢复本分区默认值</button></section>`;
}
function bindEditableSettings() {
  const editor = settingsView.config.editor;
  if (!editor) return;
  document.querySelectorAll('[data-config-section]').forEach(input => input.oninput = () => {
    const section = input.dataset.configSection, key = input.dataset.configKey;
    const spec = editor.schema[section][key];
    let value = typeof spec.default === 'boolean' ? input.checked : spec.bounds ? Number(input.value) : input.value;
    if (section === 'publication' && key === 'tid' && !input.value) value = null;
    if (Array.isArray(spec.default)) value = input.value.split(/[,，]/).map(t => t.trim()).filter(Boolean);
    const draft = settingsView.configDraft[section] ||= {};
    if (JSON.stringify(value) === JSON.stringify(editor.values[section][key])) delete draft[key];
    else draft[key] = value;
    updateSettingsSaveBar();
  });
  document.querySelectorAll('[data-config-reset]').forEach(button => button.onclick = () => {
    const section = button.dataset.configReset;
    settingsView.configDraft[section] = Object.fromEntries(Object.entries(editor.schema[section])
      .filter(([key]) => !(section === 'analysis' && key === 'auto_start'))
      .filter(([key, spec]) => JSON.stringify(spec.default) !== JSON.stringify(editor.values[section][key]))
      .map(([key, spec]) => [key, spec.default]));
    drawSettings();
  });
}
function configSection(title, data) {
  return `<section class="card card-pad"><h2>${title}<span class="readonly">只读</span></h2>${definitionRows(Object.entries(data || {}).map(([key, value]) => [configNames[key] || key, typeof value === "object" ? JSON.stringify(value) : String(value)]))}</section>`;
}
function subtitleStyleFromSettings(edit) {
  return {font_name: edit?.font_family || "Noto Sans SC", font_size: edit?.font_size ?? 20,
    margin_v: edit?.margin_v ?? 60, alignment: edit?.alignment ?? 2, outline: edit?.outline ?? 1,
    primary_colour: edit?.primary_colour || "&H00FFFFFF", outline_colour: edit?.outline_colour || "&H00000000",
    bold: edit?.bold ?? false, spacing: edit?.spacing ?? 0, shadow: edit?.shadow ?? 0,
    shadow_outline: edit?.shadow_outline ?? 0, shadow_colour: edit?.shadow_colour || "&H64000000"};
}
function assColorHex(value) {
  const match = /^&H([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value || "");
  return match ? `#${match[4]}${match[3]}${match[2]}` : "#ffffff";
}
function colorHexAss(hex, alpha = "00") {
  return `&H${alpha}${hex.slice(5,7)}${hex.slice(3,5)}${hex.slice(1,3)}`.toUpperCase();
}
function subtitleStyleSettingsHTML(edit) {
  const style = settingsView.subtitleDraft || subtitleStyleFromSettings(edit);
  return `<section class="card card-pad subtitle-settings"><div class="section-heading"><h2>字幕外观</h2><button class="btn btn-secondary btn-sm" id="subtitle-preset">使用清晰预设</button></div><p class="muted">按 1920 × 1080 画面设置。清晰预设：字号 48、底部距离 110、描边 2。</p><div class="subtitle-settings-layout"><form id="subtitle-settings-form"><div class="subtitle-settings-fields">${subtitlePresetSelectHTML("subtitle-style-preset", style)}<label class="field">字体<input id="subtitle-font" required maxlength="100" list="subtitle-font-list" value="${htmlEscape(style.font_name)}"><datalist id="subtitle-font-list"><option value="Douyin Sans"><option value="Noto Sans SC"><option value="Microsoft YaHei"><option value="SimHei"></datalist></label><label class="field">字号（像素）<input id="subtitle-font-size" type="number" min="8" max="120" step="1" required value="${style.font_size}"></label><label class="field">上下边距（像素）<input id="subtitle-margin" type="number" min="0" max="1080" step="1" required value="${style.margin_v}"></label><label class="field">位置<select id="subtitle-alignment">${[[1,"左下"],[2,"底部居中"],[3,"右下"],[4,"左侧居中"],[5,"画面居中"],[6,"右侧居中"],[7,"左上"],[8,"顶部居中"],[9,"右上"]].map(([value,label]) => `<option value="${value}" ${value === style.alignment ? "selected" : ""}>${label}</option>`).join("")}</select></label><label class="field">描边宽度（像素）<input id="subtitle-outline" type="number" min="0" max="10" step="0.5" required value="${style.outline}"></label><label class="field">文字颜色<input id="subtitle-color" type="color" value="${assColorHex(style.primary_colour)}"></label><label class="field">描边颜色<input id="subtitle-outline-color" type="color" value="${assColorHex(style.outline_colour)}"></label><label class="field">字重<select id="subtitle-bold"><option value="false" ${!style.bold ? 'selected' : ''}>常规</option><option value="true" ${style.bold ? 'selected' : ''}>粗体</option></select></label><label class="field">字距（像素）<input id="subtitle-spacing" type="number" min="0" max="30" step="0.01" value="${style.spacing ?? 0}"></label><label class="field">阴影距离（像素）<input id="subtitle-shadow" type="number" min="0" max="30" step="0.1" value="${style.shadow ?? 0}"></label><label class="field">阴影扩展（像素）<input id="subtitle-shadow-outline" type="number" min="0" max="30" step="0.5" value="${style.shadow_outline ?? 0}"></label><label class="field">阴影颜色<input id="subtitle-shadow-color" type="color" value="${assColorHex(style.shadow_colour || '&H64000000')}"></label></div><div class="action-row"><button class="btn btn-primary" id="subtitle-settings-save" type="submit">保存字幕设置</button><button class="btn btn-secondary" id="subtitle-settings-reset" type="button">恢复已保存设置</button></div><p id="subtitle-settings-message" role="status" class="muted">${settingsView.subtitleDraft ? "有未保存的字幕设置" : "当前已保存设置"}</p></form><div class="subtitle-preview-panel"><canvas id="subtitle-style-preview" width="1920" height="1080" aria-label="字幕外观预览"></canvas><p class="hint">缩放预览 · PR 样式近似转换，实际效果以生成的成片为准</p><p class="hint">底部字幕适当上移，可以避免播放控制条遮挡。</p></div></div><p class="subtitle-settings-scope">保存后用于新建片段和新分析片段，主播档案中的单独样式优先。已有片段可在录播库应用默认样式，再重新生成成片。</p></section>`;
}
function bindSubtitleSettings() {
  const form = document.getElementById("subtitle-settings-form");
  if (!form) return;
  const original = subtitleStyleFromSettings(settingsView.config.settings.edit);
  function readStyle() {
    const prior = settingsView.subtitleDraft || original;
    return {font_name: document.getElementById("subtitle-font").value,
      font_size: Number(document.getElementById("subtitle-font-size").value),
      margin_v: Number(document.getElementById("subtitle-margin").value),
      alignment: Number(document.getElementById("subtitle-alignment").value),
      outline: Number(document.getElementById("subtitle-outline").value),
      primary_colour: colorHexAss(document.getElementById("subtitle-color").value, prior.primary_colour.slice(2,4)),
      outline_colour: colorHexAss(document.getElementById("subtitle-outline-color").value, prior.outline_colour.slice(2,4)),
      bold: document.getElementById("subtitle-bold").value === 'true',
      spacing: Number(document.getElementById("subtitle-spacing").value),
      shadow: Number(document.getElementById("subtitle-shadow").value),
      shadow_outline: Number(document.getElementById("subtitle-shadow-outline").value),
      shadow_colour: colorHexAss(document.getElementById("subtitle-shadow-color").value, (prior.shadow_colour || '&H64000000').slice(2,4))};
  }
  function preview(style) {
    const canvas = document.getElementById("subtitle-style-preview"), ctx = canvas.getContext("2d");
    const background = ctx.createLinearGradient(0,0,1920,1080);
    background.addColorStop(0,"#546f8b"); background.addColorStop(1,"#c5d7e5");
    ctx.fillStyle = background; ctx.fillRect(0,0,1920,1080);
    ctx.fillStyle = "rgba(255,255,255,.15)"; ctx.fillRect(200,160,700,600); ctx.fillRect(1020,260,700,380);
    ctx.fillStyle = "rgba(255,255,255,.65)"; ctx.font = "36px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("视频画面",960,480);
    const column = (style.alignment-1)%3, row = Math.floor((style.alignment-1)/3);
    ctx.textAlign = ["left","center","right"][column];
    ctx.textBaseline = row === 0 ? "bottom" : row === 2 ? "top" : "middle";
    ctx.font = `${style.bold ? "bold " : ""}${Math.max(8,Math.min(120,style.font_size))}px ${JSON.stringify(style.font_name)}, sans-serif`;
    ctx.lineJoin = "round"; ctx.lineWidth = Math.max(0,Math.min(10,style.outline))*2;
    ctx.strokeStyle = assColorHex(style.outline_colour); ctx.fillStyle = assColorHex(style.primary_colour);
    ctx.globalAlpha = 1-parseInt(style.primary_colour.slice(2,4),16)/255;
    const x = [20,960,1900][column], y = row === 0 ? 1080-style.margin_v : row === 2 ? style.margin_v : 540;
    const text = "雪狐的C盘现在还剩下216";
    ctx.letterSpacing = `${style.spacing || 0}px`;
    if (style.shadow || style.shadow_outline) {
      ctx.save();
      ctx.globalAlpha = 1 - parseInt((style.shadow_colour || '&H64000000').slice(2,4),16)/255;
      ctx.fillStyle = ctx.strokeStyle = assColorHex(style.shadow_colour || '&H64000000');
      ctx.lineWidth = (style.shadow_outline || style.outline || 0) * 2;
      const offset = (style.shadow || 0) / Math.sqrt(2);
      if (ctx.lineWidth) ctx.strokeText(text,x+offset,y+offset);
      ctx.fillText(text,x+offset,y+offset); ctx.restore();
    }
    if (style.outline > 0) ctx.strokeText(text,x,y); ctx.fillText(text,x,y); ctx.globalAlpha = 1;
  }
  form.oninput = event => {
    if (event.target.id === "subtitle-style-preset") return;
    const style = readStyle();
    document.getElementById("subtitle-style-preset").value = subtitlePresetId(style);
    settingsView.subtitleDraft = JSON.stringify(style) === JSON.stringify(original) ? null : style; preview(style);
    updateSettingsSaveBar();
    setMessage("subtitle-settings-message", "字幕设置未保存");
  };
  document.getElementById('subtitle-style-preset').onchange = event => {
    if (!event.target.value) return;
    settingsView.subtitleDraft = applySubtitlePreset(readStyle(), event.target.value);
    drawSettings();
  };
  document.getElementById("subtitle-preset").onclick = () => {
    settingsView.subtitleDraft = {...readStyle(), font_size:48, margin_v:110, alignment:2, outline:2, primary_colour:"&H00FFFFFF", outline_colour:"&H00000000", bold:false, spacing:0, shadow:0, shadow_outline:0, shadow_colour:"&H64000000"};
    drawSettings();
  };
  document.getElementById("subtitle-settings-reset").onclick = () => { settingsView.subtitleDraft = null; drawSettings(); };
  form.onsubmit = event => { event.preventDefault(); saveSettingsChanges(); };
  preview(settingsView.subtitleDraft || original);
}
function settingsDirtyCount() {
  const original = subtitleStyleFromSettings(settingsView.config?.settings?.edit);
  const style = settingsView.subtitleDraft;
  return (style ? Object.keys(original).filter(key => original[key] !== style[key]).length : 0) +
    (settingsView.automationDraft == null ? 0 : 1) + Object.values(settingsView.configDraft).reduce((count, fields) => count + Object.keys(fields).length, 0);
}
function updateSettingsSaveBar() {
  const count = settingsDirtyCount(), bar = document.getElementById("settings-save-bar");
  if (!bar) return;
  bar.hidden = count === 0;
  setMessage("settings-dirty-count", `${count} 项未保存修改 · 参数生效方式见各设置项`);
  document.getElementById("settings-save-all").disabled = settingsView.saving;
  document.querySelectorAll("#subtitle-settings-save, #analysis-automation-save, #subtitle-settings-reset").forEach(button => button.hidden = true);
}
async function saveSettingsChanges() {
  if (settingsView.saving || !settingsDirtyCount()) return;
  const view = settingsView;
  view.saving = true;
  const style = view.subtitleDraft, automation = view.automationDraft;
  document.querySelectorAll('.settings-layout input, .settings-layout select, .settings-layout button, #settings-discard').forEach(control => control.disabled = true);
  updateSettingsSaveBar();
  try {
    const changes = Object.fromEntries(Object.entries(view.configDraft).filter(([, fields]) => Object.keys(fields).length));
    if (automation != null) changes.analysis = {...changes.analysis, auto_start: automation};
    const result = await reviewAPI('/api/config/settings', {changes, ...(style ? {style} : {})});
    Object.entries(result.values).forEach(([section, fields]) => view.config.settings[section] = {...view.config.settings[section], ...fields});
    if (view.config.editor) view.config.editor.values = result.values;
    view.subtitleDraft = view.automationDraft = null;
    view.configDraft = {};
    if (pageKey() === "settings") {
      drawSettings();
      setMessage("runtime-message", `更改已保存。${result.restart_required.length ? "高级或路径参数重启相关服务后生效。" : "用于新片段和下次清理检查。"}${result.environment_overrides.length ? "部分参数被环境变量覆盖：" + result.environment_overrides.join('、') : ""}`);
    }
  } catch (error) {
    if (pageKey() === "settings") {
      drawSettings();
      setMessage("runtime-message", `保存失败：${error.message}。修改草稿保留。`);
    }
  } finally {
    view.saving = false;
    updateSettingsSaveBar();
  }
}
function advancedSettingsHTML() {
  const groups = {
    analysis: [["mimo", "AI 分析模型"], ["burst", "候选召回"], ["quality", "质量门"], ["analysis", "分析参数"]],
    subtitles: [["subtitle", "转写与对齐"], ["multi_modal", "转写性能"]],
    runtime: [["worker", "处理任务"], ["video", "源录播"], ["upload", "上传性能"]],
  };
  if (!groups[settingsView.advancedSection]) settingsView.advancedSection = "analysis";
  const sections = groups[settingsView.advancedSection];
  return `<nav class="settings-section-nav" aria-label="高级参数分组">${[["analysis", "AI 与候选"], ["subtitles", "字幕与转写"], ["runtime", "任务与媒体"]].map(([key, label]) => `<button class="btn btn-secondary btn-sm" data-advanced-section="${key}" aria-pressed="${key === settingsView.advancedSection}">${label}</button>`).join("")}</nav><div class="config-grid">${sections.map(([key, title]) => editableConfigSection(title, key, key === "analysis" ? ["auto_start"] : [])).join("")}</div>`;
}
function drawSettings() {
  const view = settingsView,
    c = view.config,
    s = c.settings || {},
    services = view.services;
  let body;
  if (view.tab === "services")
    body = `<div class="settings-top"><section class="card card-pad"><h2>本机服务</h2><p>${[services.recorder?.state, services.workbench?.state].every(state => ["ok", "running", "idle"].includes(state)) ? "录制服务与工作台正常" : "部分服务不可用，请展开检查"} · ${services.worker?.busy ? "后台有任务正在处理" : "处理服务按需启动"}</p><div class="service-list">${[
      ["recorder", "录制服务", "video", "录制任务与浏览器独立运行"],
      ["workbench", "工作台", "device-desktop", "界面服务"],
      ["worker", "处理 Worker", "settings", "有任务时按需启动"],
      ["uploader", "上传消费者", "cloud-upload", "只消费已人工允许发布的成片"],
    ]
      .map(([key, label, ico, desc]) => {
        const v = services[key] || {},
          healthy = ["ok", "running", "idle"].includes(v.state),
          names = {
            ok: "正常",
            running: "运行中",
            idle: "空闲",
            offline: "未运行",
            paused: "已暂停",
            unavailable: "不可用",
            starting: "启动中",
            stopping: "正在停止",
            unknown: "未知",
          };
        const stopped = ["offline", "paused"].includes(v.state);
        return `<div class="svc-row"><div class="svc-ico">${icon(ico)}</div><div class="txt"><div class="name">${label}<span class="service-state ${healthy ? "text-green" : "muted"}"><i></i>${names[v.state] || htmlEscape(v.state || "未知")}</span></div><p class="desc">${desc}</p></div>${key === "worker" ? `<button id="runtime-primary" class="btn ${stopped ? "btn-primary" : "btn-secondary"}" data-runtime-path="${stopped ? "/api/worker/wake" : "/api/worker/stop"}" ${!["offline", "paused", "ok", "running", "idle"].includes(v.state) ? "disabled" : ""}>${stopped ? "启动处理服务" : "停止处理服务"}</button>` : ""}</div>`;
      })
      .join(
        "",
      )}<details class="secondary-controls"><summary>其他服务控制 / 依赖诊断</summary><div class="action-row"><button class="btn btn-secondary" data-runtime-path="/api/uploader/start">启动上传消费者</button><button class="btn btn-secondary" data-runtime-path="/api/uploader/stop">停止上传消费者</button></div><p class="muted">停止会等待当前操作完成，剩余任务留在队列。</p><h3>ASR 本地依赖</h3><p>设备可见和模型缓存不等于推理成功。</p><pre>${htmlEscape(JSON.stringify({ asr: c.asr, diagnostics: c.diagnostics }, null, 2))}</pre></details></div></section><section class="card card-pad task-overview"><h2>任务概况</h2><div class="overview-row">${icon("file-text")}<span>待处理任务</span><strong class="big-num">—</strong></div><p class="muted">${services.worker?.busy ? "当前有持久任务" : "当前未检测到持久任务"} · 总数未提供</p><div class="overview-row">${icon("clock")}<span>等待发布确认</span><strong class="big-num">${view.waiting?.total ?? "—"}</strong></div><hr><p class="hint">${icon("info-circle")}网页关闭不影响后台任务，本机服务将继续在后台独立运行。</p></section></div>`;
  else if (view.tab === "processing")
    body =
      `<section class="card card-pad"><h2>录播切片方式</h2><form id="analysis-automation-form"><label><input id="analysis-auto-start" type="checkbox" ${(view.automationDraft ?? s.analysis?.auto_start) === true ? "checked" : ""}> 每天 00:00 自动 AI 切片</label><p class="muted">默认关闭。手动分析可随时开始。</p><p class="hint">开启并保存后，新录播将在北京时间 00:00 集中按实时方式分析，错过则等下一个零点。主播档案中单独开启的批量分析优先。发布仍需人工确认。</p><div class="action-row"><button id="analysis-automation-save" class="btn btn-primary" type="submit">保存切片设置</button><span id="analysis-automation-message" role="status">${s.analysis?.auto_start === true ? "当前已开启自动切片" : "当前已关闭自动切片"}</span></div><p class="hint">关闭会取消尚未开始的自动分析；已经开始的分析完成当前任务。保存立即生效，已有录播不会补发。</p></form></section>`;
  else if (view.tab === "paths")
    body = editableConfigSection("存储路径", "paths") + editableConfigSection("自动清理规则", "retention") +
      notice("自动清理仅回收源录播与中间素材，成片与审核记录保留。活跃任务和手动保留的录播受保护。移入 Windows 回收站后仍需清空回收站才能释放空间。") +
      '<a class="btn btn-secondary" href="#/recycle">查看到期与回收记录</a>';
  else if (view.tab === "publish")
    body = `<section class="card card-pad"><h2>投稿账号</h2><p>${c.diagnostics.cookie_configured ? "凭据已配置 · 登录有效性尚未检查" : "尚未配置投稿凭据"}</p><p class="muted">成片阶段确认标题、简介与标签，批准后进入发布管理。</p></section>` +
      editableConfigSection("全局发布默认值", "publication") +
      '<p class="hint">标题模板支持 {title}、{streamer}、{room}、{date}。空分区继承上传默认分区。单条成片修改不会覆盖默认值。</p><a class="btn btn-secondary" href="#/streamer">编辑主播发布默认值</a>';
  else if (view.tab === "advanced")
    body = notice("高级参数按用途分组。修改草稿会在切换分组时保留，仍需点击底部“保存更改”。") +
      `<div class="settings-advanced-body">${advancedSettingsHTML()}</div>`;
  else
    body = subtitleStyleSettingsHTML(s.edit) + notice("保存立即用于新片段。已有片段需应用默认样式并重新生成成片；已批准成片受保护。");
  document.getElementById("main").innerHTML =
    pageHead(
      "设置",
      "",
      `<button class="icon-button" id="runtime-refresh" aria-label="刷新">${icon("refresh")}</button>`,
    ) +
    '<div class="settings-layout">' + tabsHTML(settingsTabs, view.tab, "data-settings-tab") +
    `<div class="settings-body">${body}<p id="runtime-message" role="status"></p><footer class="page-foot">本机部署 · 后台独立运行</footer></div></div><div id="settings-save-bar" class="settings-save-bar" hidden><span id="settings-dirty-count" role="status"></span><button id="settings-discard" class="btn btn-secondary">放弃修改</button><button id="settings-save-all" class="btn btn-primary">保存更改</button></div>`;
  restorePageScroll("settings");
  bindSubtitleSettings();
  bindEditableSettings();
  const analysisForm = document.getElementById("analysis-automation-form");
  if (analysisForm) {
    document.getElementById("analysis-auto-start").onchange = event => {
      view.automationDraft = event.target.checked === view.config.settings.analysis.auto_start ? null : event.target.checked;
      updateSettingsSaveBar();
    };
    analysisForm.onsubmit = event => { event.preventDefault(); saveSettingsChanges(); };
  }
  document.getElementById("settings-discard").onclick = () => { view.subtitleDraft = view.automationDraft = null; view.configDraft = {}; drawSettings(); };
  document.getElementById("settings-save-all").onclick = saveSettingsChanges;
  updateSettingsSaveBar();
  document.getElementById("runtime-refresh").onclick = renderRuntimeSettings;
  document.querySelectorAll("[data-advanced-section]").forEach(button => button.onclick = () => {
    view.advancedSection = button.dataset.advancedSection;
    drawSettings();
  });
  document.querySelectorAll("[data-settings-tab],[data-settings-jump]").forEach(
    (b) =>
      (b.onclick = () => {
        view.tab = b.dataset.settingsTab || b.dataset.settingsJump;
        historyReplaceTab("settings",view.tab);
        drawSettings();
      }),
  );
  document.querySelectorAll("[data-runtime-path]").forEach(
    (b) =>
      (b.onclick = async () => {
        b.disabled = true;
        try {
          await reviewAPI(b.dataset.runtimePath, {});
          if (pageKey() === "settings") {
            await renderRuntimeSettings();
            setMessage("runtime-message", "操作已提交，服务状态已重新探测。");
          }
        } catch (e) {
          if (b.isConnected) {
            setMessage("runtime-message", `操作未完成：${e.message}`);
            b.disabled = false;
          }
        }
      }),
  );
}
