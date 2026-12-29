/* Browse actual media. Only the staged queue can supply a final review session. */
const byId = (id) => document.getElementById(id);
const coverURL = (s) => apiURL(`/api/segments/${encodeURIComponent(s.segment_id)}/cover?revision=${s.revision}`);
const screeningLink = (s) =>
  pageLink("review", { segment_id: s.segment_id, from: pageKey() === "clips" ? "clips" : "home" });
const editorLink = (s, mode = "content") =>
  pageLink("library", {
    source_task_id: submissionSourceId(s),
    segment_id: s.segment_id,
    mode,
  });
const roomImages = new Map();
const studioMark = '<img class="mark" src="assets/icons/bilive.svg" alt="">';
const shortDate = (meta) =>
  meta.date ? `${Number(meta.date.slice(5, 7))} 月 ${Number(meta.date.slice(8))} 日` : "日期未知";
function avatar(room, name) {
  const url = roomImages.get(String(room));
  return `<span class="avatar" aria-hidden="true">${htmlEscape(Array.from(name || "播")[0])}${
    url ? `<img src="${htmlEscape(url)}" alt="">` : ""
  }</span>`;
}
document.addEventListener(
  "error",
  (event) => {
    if (event.target.matches?.(".avatar img,.artwork img,.thumb img:not(.icon)")) event.target.remove();
  },
  true,
);

function recentRooms() {
  try {
    const rooms = JSON.parse(localStorage.getItem("bilive:recent"));
    if (Array.isArray(rooms)) return rooms.filter((r) => r && /^\d+$/.test(r.id) && typeof r.name === "string");
  } catch {}
  return [];
}
function showRecent() {
  const list = recentRooms();
  const rooms = list.length
    ? list
    : [...roomImages.keys()].slice(0, 3).map((id) => ({ id, name: roomNames.get(id) }));
  byId("recent").innerHTML = rooms.length
    ? `<h3>${list.length ? "最近访问" : "我的主播"}</h3>` +
      rooms
        .map(
          (r) =>
            `<a href="${pageLink("streamer", { room: r.id })}">${avatar(r.id, r.name)}${htmlEscape(r.name)}</a>`,
        )
        .join("")
    : "";
}
const roomNames = new Map();
function indexRooms(rooms) {
  for (const r of rooms) {
    const id = String(roomId(r));
    roomNames.set(id, roomName(r));
    if (r.room_info?.cover)
      roomImages.set(id, apiURL(`/api/rooms/${id}/cover?v=${encodeURIComponent(r.room_info.cover)}`));
  }
  showRecent();
}
function rememberRoom(id, name) {
  if (!id || !name) return;
  const rooms = [{ id: String(id), name }, ...recentRooms().filter((r) => r.id !== String(id))].slice(0, 3);
  try {
    localStorage.setItem("bilive:recent", JSON.stringify(rooms));
  } catch {}
  showRecent();
}
function artwork(s) {
  const meta = recordingMeta(s);
  const url = s.cover_path ? coverURL(s) : roomImages.get(meta.room);
  const source =
    !s.cover_path && Number.isFinite(s.source_start)
      ? `data-media-url="${apiURL("/api/media/source/" + submissionSourceId(s))}" data-at="${s.source_start}"`
      : "";
  return `<div class="artwork" ${source}>${icon("video")}${
    url ? `<img src="${htmlEscape(url)}" alt="" loading="lazy">` : ""
  }</div>`;
}
function clipCard(s, label = "", url = screeningLink(s)) {
  const m = recordingMeta(s);
  const duration = chatOutputTime(s.source_end - s.source_start, s.chat_cuts || []);
  return `<a class="clip-card" href="${url}">
    <div class="poster">${artwork(s)}${
      label ? statusBadge(label, s.state === "published" ? "green" : "orange") : ""
    }
      ${Number.isFinite(duration) ? `<span class="duration">${timecode(duration, true)}</span>` : ""}</div>
    <strong title="${htmlEscape(s.title)}">${htmlEscape(s.title || "未命名切片")}</strong>
    <div class="creator">${avatar(m.room, m.upName)}${htmlEscape(m.upName)}<span>·　${shortDate(
      m,
    )}</span></div></a>`;
}
async function mapStudioItems(items, current, get) {
  const results = [];
  let index = 0;
  async function read() {
    while (current() && index < items.length) {
      const i = index++;
      results[i] = await get(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, read));
  return results;
}
function reviewable(s) {
  return s.final_valid && !s.publish_approval && !s.active_job && s.state === "awaiting_publish";
}
async function stagedClips(current) {
  const staged = await readAllPages("/api/uploads?stage=staged", current);
  if (!current()) return;
  const ids = [
    ...new Set(
      staged
        .slice()
        .reverse()
        .map((r) => r.segment_id)
        .filter(Boolean),
    ),
  ];
  const segments = await mapStudioItems(ids, current, (id) =>
    reviewAPI(`/api/segments/${encodeURIComponent(id)}`).catch(() => null),
  );
  const ready = segments.filter((s) => s && reviewable(s));
  return { ready, other: staged.length - ready.length, segments: segments.filter(Boolean) };
}
const roomDirectory = () =>
  reviewAPI("/api/rooms?page=1&size=100")
    .then((data) => {
      indexRooms(data.items);
      return data.items;
    })
    .catch(() => null);

async function renderHome() {
  const current = beginPage("home"),
    main = byId("main");
  main.innerHTML = `<section id="inbox"><p class="muted" role="status">正在核对待审成片…</p></section>
    <section class="activity"><h2>最近动态</h2><div id="events"></div></section>`;
  const activity = Promise.all([
    roomDirectory(),
    reviewAPI("/api/uploads?stage=failed&limit=1").catch(() => null),
    reviewAPI("/api/uploads?stage=unconfirmed&limit=1").catch(() => null),
    readAllPages("/api/uploads?stage=published", current).catch(() => null),
    readAllPages("/api/recordings", current).catch(() => null),
  ]);
  activity.then(([rooms, failed, unconfirmed, published, recordings]) => {
    if (!current()) return;
    const events = [];
    const add = (url, ico, text, when) =>
      events.push(
        `<a href="${url}">${icon(ico)}<span>${htmlEscape(text)}</span><small>${htmlEscape(when)}</small></a>`,
      );
    if (!rooms) add("#/live", "alert-circle", "暂时无法读取直播间状态", "查看直播间");
    const attention = (failed?.total || 0) + (unconfirmed?.total || 0);
    if (attention)
      add("#/publish?tab=failed", "alert-circle", `${attention} 条投稿任务需要核对`, "查看任务");
    for (const r of rooms || []) {
      if (r.task_status?.running_status === "recording")
        add(
          pageLink("live", { room: roomId(r) }),
          "broadcast",
          `${roomName(r)} 正在录制`,
          recordedTime(r.task_status.rec_elapsed),
        );
    }
    for (const r of sortedRecordings((recordings || []).map(recordingMeta), "newest").slice(0, 2))
      add(
        pageLink("library", { source_task_id: r.task_id }),
        "device-tv",
        `${r.upName} 的录播已入库　${bytesLabel(r.size)}`,
        `${shortDate(r)} ${r.time.slice(0, 5)}`,
      );
    const latest = published?.at(-1);
    if (latest) add("#/publish?tab=published", "cloud-upload", `已发布　${latest.title}`, "发布历史");
    byId("events").innerHTML = events.slice(0, 5).join("") || '<p class="muted">暂无动态</p>';
  });
  try {
    const { ready, other } = (await stagedClips(current)) || {};
    if (!current()) return;
    const missing = ready.filter((s) => !s.cover_path);
    byId("inbox").innerHTML = `<div class="section-heading"><h1>待你审核 <small>${ready.length}</small></h1>
      <div class="action-row">${ready.length > 3 ? '<a href="#/clips?tab=ready" class="quiet">查看全部</a>' : ""}
      ${
        ready.length
          ? `<a class="btn btn-primary" href="${screeningLink(ready[0])}">${icon("player-play")}开始连续审核</a>`
          : ""
      }</div></div>
      ${
        ready.length
          ? `<div class="gallery">${ready
              .slice(0, 3)
              .map((s) => clipCard(s))
              .join("")}</div>`
          : '<div class="empty-state"><p>可以到切片库检查候选片段和生成进度。</p><a class="btn" href="#/clips">打开切片库</a></div>'
      }
      ${
        missing.length
          ? `<a class="attention" href="${pageLink("submission", { segment_id: missing[0].segment_id })}">${icon(
              "photo",
            )}${missing.length} 条切片缺少封面<span>去补充 →</span></a>`
          : ""
      }
      ${
        other
          ? `<a class="attention" href="#/publish?tab=waiting">${icon(
              "info-circle",
            )}另有 ${other} 条暂存任务未进入审核列表<span>查看任务 →</span></a>`
          : ""
      }`;
  } catch (error) {
    if (current()) pageError("首页", error, renderHome);
  }
}

const clipView = { query: "", room: "", order: "newest", tab: "all", offset: 0 };
const clipTabs = [
  ["all", "全部"],
  ["ready", "待审核"],
  ["edit", "待完善"],
  ["busy", "处理中"],
  ["published", "已发布"],
  ["dropped", "已舍弃"],
];
function clipGroup(s) {
  if (s.state === "dropped") return "dropped";
  if (s.state === "published") return "published";
  if (["failed", "cancelled", "unconfirmed"].includes(s.state)) return "edit";
  if (s.active_job || s.publish_approval || ["queued", "uploading", "uploaded", "publishing"].includes(s.state))
    return "busy";
  return reviewable(s) ? "ready" : "edit";
}
async function loadClipSummaries(clips, stagedIds, sourceIds, current) {
  let offset = 0, skipped = 0;
  do {
    const page = await reviewAPI(`/api/clips?limit=200&offset=${offset}`);
    if (!current()) return;
    for (const s of page.items) {
      if (!stagedIds.has(s.segment_id) && sourceIds.has(submissionSourceId(s)))
        clips.set(s.segment_id, s);
    }
    skipped += page.skipped;
    offset = page.next_offset;
  } while (offset != null);
  return skipped;
}
async function renderClips() {
  const current = beginPage("clips"),
    main = byId("main"),
    view = clipView;
  const tab = pageParams().get("tab") || "all";
  if (tab !== view.tab) {
    view.tab = clipTabs.some(([k]) => k === tab) ? tab : "all";
    view.offset = 0;
    view.scrollTop = 0;
  }
  main.innerHTML = pageHead("切片库", "正在整理本机片段…");
  try {
    const [queue, history, sources] = await Promise.all([
      stagedClips(current),
      readAllPages("/api/uploads", current),
      readAllPages("/api/recordings", current),
      roomDirectory(),
    ]);
    if (!current()) return;
    const clips = new Map(queue.segments.map((s) => [s.segment_id, s]));
    // Show history immediately while the remaining candidate lists are fetched.
    const stagedIds = new Set(clips.keys());
    mergePublicationStates(clips, history);
    const historyIds = new Set(history.map((r) => r.segment_id));
    main.innerHTML =
      pageHead(
        "切片库",
        "",
        `<label class="search">${icon(
          "search",
        )}<input type="search" id="clip-query" aria-label="搜索标题或主播" placeholder="搜索标题或主播" value="${htmlEscape(
          view.query,
        )}"></label>
      <select aria-label="主播" id="clip-room"><option value="">全部主播</option></select>
      <select aria-label="排序" id="clip-order"><option value="newest">最新优先</option><option value="oldest">最早优先</option></select>`,
      ) +
      tabsHTML(clipTabs, view.tab, "data-clips-tab") +
      '<p id="clip-load" class="muted" role="status"></p><div id="gallery"></div>';
    const sourceIds = new Set(sources.map((s) => s.task_id));
    let restoreOffset = view.scrollTop ?? null;
    let loading = true;
    function draw() {
      const q = view.query.trim().toLowerCase();
      const all = [...clips.values()].map(recordingMeta);
      const rooms = new Map(all.map((s) => [s.upKey, s.upName]));
      byId("clip-room").innerHTML =
        '<option value="">全部主播</option>' +
        [...rooms].map(([id, name]) => `<option value="${htmlEscape(id)}">${htmlEscape(name)}</option>`).join("");
      byId("clip-room").value = view.room;
      const rows = sortedRecordings(
        all.filter(
          (s) =>
            (view.tab === "all" || clipGroup(s) === view.tab) &&
            (!view.room || view.room === s.upKey) &&
            `${s.title} ${s.upName} ${s.room}`.toLowerCase().includes(q),
        ),
        view.order,
      );
      if (!loading) view.offset = Math.min(view.offset, Math.max(0, Math.floor((rows.length - 1) / 20) * 20));
      byId("gallery").innerHTML = `<div class="gallery">${rows
        .slice(view.offset, view.offset + 20)
        .map((s) => {
          const group = clipGroup(s);
          const url =
            group === "ready"
              ? screeningLink(s)
              : historyIds.has(s.segment_id) &&
                (s.publish_approval || s.state === "cancelled" || !sourceIds.has(submissionSourceId(s)))
              ? pageLink("publish", { segment_id: s.segment_id })
              : editorLink(s);
          return clipCard(
            s,
            group === "ready"
              ? "待审核"
              : group === "dropped"
              ? "已舍弃"
              : uploadLabels[s.state] || reviewStates[s.state] || "待完善",
            url,
          );
        })
        .join("")}</div>${
        rows.length ? pager(view.offset, rows.length, "clips") : loading ? "" : emptyState("没有符合条件的切片")
      }`;
      if (!loading) loadVideoThumbnails();
      if (restoreOffset !== null && !byId("clip-load").textContent) {
        main.scrollTop = restoreOffset;
        restoreOffset = null;
      }
      if (rows.length)
        bindPager("clips", view, rows.length, () => {
          draw();
          main.scrollTop = 0;
        });
    }
    main.querySelectorAll("[data-clips-tab]").forEach(
      (b) =>
        (b.onclick = () => {
          restoreOffset = null;
          view.tab = b.dataset.clipsTab;
          view.offset = 0;
          historyReplaceTab("clips", view.tab);
          main.querySelectorAll("[data-clips-tab]").forEach((t) => {
            t.classList.toggle("active", t === b);
            t.setAttribute("aria-selected", String(t === b));
          });
          draw();
        }),
    );
    for (const [id, key] of [
      ["clip-query", "query"],
      ["clip-room", "room"],
      ["clip-order", "order"],
    ]) {
      byId(id).value = view[key];
      byId(id).oninput = (e) => {
        restoreOffset = null;
        view[key] = e.target.value;
        view.offset = 0;
        draw();
      };
    }
    setMessage("clip-load", "正在读取其他场次…");
    draw();
    const failed = await loadClipSummaries(clips, stagedIds, sourceIds, current);
    if (!current()) return;
    loading = false;
    mergePublicationStates(clips, history);
    if (view.room && ![...clips.values()].some((s) => recordingMeta(s).upKey === view.room)) view.room = "";
    setMessage("clip-load", failed ? `有 ${failed} 条片段记录读取失败，请刷新重试` : "");
    draw();
  } catch (e) {
    if (current()) pageError("切片库", e, renderClips);
  }
}
// A segment may still say "queued" after the uploader has finished.
// Only the queue entry for this exact render is authoritative.
function mergePublicationStates(clips, history) {
  for (const r of history) {
    if (!r.segment_id || !r.source_task_id) continue;
    const s = clips.get(r.segment_id);
    if (s) {
      if (s.state !== "dropped" && s.final_path && s.final_path === r.video_path) s.state = r.stage;
      continue;
    }
    if (r.stage !== "cancelled")
      clips.set(r.segment_id, {
        ...r,
        state: r.stage,
        source_relpath: decodeTaskPath(r.source_task_id),
        publish_approval: true,
      });
  }
}
function historyReplaceTab(page, tab) {
  history.replaceState(null, "", pageLink(page, { tab }));
}
function decodeTaskPath(id) {
  const raw = atob(id.replaceAll("-", "+").replaceAll("_", "/"));
  return new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
}

const sourceBrowser = { selected: "", room: null };
async function renderLibrary() {
  if (pageParams().has("source_task_id") || pageParams().has("segment_id")) return renderManualWorkbench();
  const main = byId("main"),
    current = beginPage("library"),
    view = recordingPicker;
  main.innerHTML = pageHead("录播库", "正在读取场次…");
  const index = reviewAPI("/api/eagle/source-recordings").catch(() => []);
  try {
    const items = await readAllPages("/api/recordings", current);
    if (!current()) return;
    const rows = items.map(recordingMeta);
    const room = pageParams().get("room") || "";
    if (sourceBrowser.room !== room) {
      Object.assign(view, { up: room, offset: 0, query: "", from: "", to: "" });
      sourceBrowser.room = room;
      sourceBrowser.scrollTop = 0;
    }
    const ups = new Map(rows.map((r) => [r.upKey, r.upName]));
    if (!ups.has(view.up) && view.up) ups.set(view.up, `房间 ${view.up}`);
    main.innerHTML =
      pageHead(
        "录播库",
        "",
        `<label class="search">${icon(
          "search",
        )}<input type="search" id="search-source" aria-label="搜索场次" placeholder="搜索主播、房间号或文件名"></label>`,
      ) +
      `<div class="source-tools"><select id="source-up" aria-label="主播"><option value="">全部主播</option>${[
        ...ups,
      ]
        .map(([id, name]) => `<option value="${htmlEscape(id)}">${htmlEscape(name)}</option>`)
        .join("")}</select>
      <input id="source-from" type="date" aria-label="起始日期">至<input id="source-to" type="date" aria-label="结束日期">
      <button id="clear-source" class="text-button">清除筛选</button>
      <select id="source-group" aria-label="分类"><option value="date">按日期</option><option value="up">按主播</option><option value="none">不分组</option></select>
      <select id="source-sort" aria-label="排序"><option value="newest">最新优先</option><option value="oldest">最早优先</option><option value="up-asc">主播正序</option><option value="up-desc">主播倒序</option></select></div><div id="source-list"></div>`;
    const summaries = new Map();
    function summary(r) {
      const info = summaries.get(r.task_id);
      if (!info) return "—";
      if (info.segment_count) return `${info.segment_count} 个片段`;
      return (
        {
          done: "未生成片段",
          unprocessed: "尚未分析",
          batch_waiting: "等待批量结果",
          failed: "分析失败",
          processing: "分析中",
        }[info.status] || "查看场次"
      );
    }
    function draw() {
      const q = view.query.trim().toLowerCase();
      const matches = rows.filter(
        (r) =>
          (!view.up || r.upKey === view.up) &&
          (!view.from || (r.date && r.date >= view.from)) &&
          (!view.to || (r.date && r.date <= view.to)) &&
          `${r.upName} ${r.source_relpath}`.toLowerCase().includes(q),
      );
      const sorted = sortedRecordings(matches);
      if (view.group === "up")
        sorted.sort((a, b) => (view.sort === "up-desc" ? -1 : 1) * a.upName.localeCompare(b.upName, "zh-CN"));
      if (view.group === "date" && view.sort.startsWith("up"))
        sorted.sort((a, b) => b.date.localeCompare(a.date));
      view.offset = Math.min(view.offset, Math.max(0, Math.floor((sorted.length - 1) / 20) * 20));
      let prev;
      byId("source-list").innerHTML =
        sorted
          .slice(view.offset, view.offset + 20)
          .map((r) => {
            const group = view.group === "up" ? r.upName : view.group === "date" ? r.date || "日期未知" : "";
            const heading = group && group !== prev ? `<h2>${htmlEscape(group)}</h2>` : "";
            prev = group;
            const selected = sourceBrowser.selected === r.task_id;
            const url = pageLink("library", { source_task_id: r.task_id, mode: "content" });
            return `${heading}<article class="session"><button class="source-line" data-source="${
              r.task_id
            }" aria-expanded="${selected}">
          <span class="creator">${avatar(r.room, r.upName)}<span><strong>${htmlEscape(
            r.upName,
          )}</strong><small>房间 ${htmlEscape(r.room || "未知")}</small></span></span>
          <span>${view.group === "date" ? "" : r.date} ${
            r.time ? r.time.slice(0, 5) + " 开始" : "时间未知"
          }</span>
          <span>${bytesLabel(r.size)}</span><span class="source-count">${summary(r)}</span>${icon(
            "chevron-right",
          )}</button>
          ${
            selected
              ? `<div class="source-body"><video controls preload="metadata" src="${apiURL(
                  "/api/media/source/" + r.task_id,
                )}"></video><div>
            <h3>本场录播</h3><p class="muted">${htmlEscape(r.name)}</p>
            <div class="action-row"><a class="btn btn-primary" href="${url}">查看切片与分析</a><a class="btn" href="${url}&manual=1">手动补选</a>
            ${
              r.room ? `<a class="text-button" href="${pageLink("streamer", { room: r.room })}">主播档案</a>` : ""
            }</div>
            </div></div>`
              : ""
          }</article>`;
          })
          .join("") +
        (sorted.length
          ? pager(view.offset, sorted.length, "sources")
          : emptyState(view.from > view.to && view.to ? "开始日期不能晚于结束日期" : "没有找到相符的场次"));
      if (sorted.length)
        bindPager("sources", view, sorted.length, () => {
          draw();
          main.scrollTop = 0;
        });
      main.querySelectorAll("[data-source]").forEach(
        (b) =>
          (b.onclick = () => {
            const id = b.dataset.source;
            sourceBrowser.selected = sourceBrowser.selected === id ? "" : id;
            draw();
            const active = main.querySelector(`[data-source="${id}"]`);
            active.focus({ preventScroll: true });
            active.parentElement.scrollIntoView({ block: "nearest" });
          }),
      );
    }
    const controls = [
      ["search-source", "query"],
      ["source-up", "up"],
      ["source-from", "from"],
      ["source-to", "to"],
      ["source-group", "group"],
      ["source-sort", "sort"],
    ];
    for (const [id, key] of controls) {
      byId(id).value = view[key];
      byId(id).oninput = (e) => {
        view[key] = e.target.value;
        view.offset = 0;
        draw();
      };
    }
    byId("clear-source").onclick = () => {
      for (const [id, key] of controls.slice(0, 4)) byId(id).value = view[key] = "";
      view.offset = 0;
      draw();
    };
    draw();
    main.scrollTop = sourceBrowser.scrollTop || 0;
    const data = await index;
    if (!current()) return;
    const map = new Map(rows.map((r) => [r.task_id, r]));
    for (const info of data) summaries.set(info.source_task_id, info);
    main
      .querySelectorAll("[data-source]")
      .forEach((b) => (b.querySelector(".source-count").textContent = summary(map.get(b.dataset.source))));
  } catch (e) {
    if (current()) pageError("录播库", e, renderLibrary);
  }
}
