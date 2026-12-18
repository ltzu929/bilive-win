const PAGES = {
  home: renderHome,
  clips: renderClips,
  review: renderScreening,
  library: renderLibrary,
  blind: renderBlind,
  live: renderNativeRooms,
  publish: renderPublish,
  submission: renderSubmission,
  streamer: renderStreamerProfiles,
  recycle: renderSourceRecycle,
  settings: renderRuntimeSettings,
};
function bindTabInteractions(root) {
  root.querySelectorAll('[role="tablist"]').forEach((list) => {
    if (list.dataset.keyboardBound) return;
    list.dataset.keyboardBound = "true";
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    const update = () =>
      tabs.forEach((tab) => {
        tab.tabIndex = tab.getAttribute("aria-selected") === "true" ? 0 : -1;
      });
    update();
    list.addEventListener("click", update);
    list.addEventListener("keydown", (event) => {
      const index = tabs.indexOf(event.target);
      if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
          ? tabs.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      tabs[next].click();
      tabs[next].focus();
    });
  });
}
function enhancePage(root) {
  bindTabInteractions(root);
  root.querySelectorAll("tr[data-publish-row], tr[data-lifecycle-row]").forEach((row) => {
    if (row.dataset.keyboardBound) return;
    row.dataset.keyboardBound = "true";
    row.tabIndex = 0;
    row.setAttribute("aria-selected", String(row.classList.contains("selected")));
    row.addEventListener("keydown", (event) => {
      if (event.target !== row || !["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      row.click();
      root.querySelector("tr.selected")?.focus({ preventScroll: true });
    });
  });
}
const pageObserver = new MutationObserver(() => {
  const main = document.getElementById("main");
  if (main) enhancePage(main);
});
pageObserver.observe(document.getElementById("main"), { childList: true, subtree: true });
function route() {
  clearTimeout(reviewTimer);
  clearTimeout(analysisTimer);
  clearTimeout(roomTimer);
  clearTimeout(submissionTimer);
  if (!location.hash) {
    location.replace(location.search.includes("source_task_id=") ? "#/library" : "#/home");
    return;
  }
  const page = Object.hasOwn(PAGES, pageKey()) ? pageKey() : "home";
  if (
    page !== "settings" &&
    document.getElementById("main").classList.contains("page-settings") &&
    settingsDirtyCount()
  ) {
    if (settingsView.saving || !confirm("设置有未保存修改。放弃修改并离开？")) {
      location.hash = "#/settings";
      return;
    }
    settingsView.subtitleDraft = settingsView.automationDraft = null;
    settingsView.configDraft = {};
  }
  if (page !== pageKey()) {
    location.hash = "#/home";
    return;
  }
  document.querySelectorAll(".nav-item").forEach((a) => {
    const selected = a.dataset.page === (page === "submission" ? "publish" : page);
    a.classList.toggle("active", selected);
    if (selected) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  const main = document.getElementById("main");
  if (main.querySelector("#gallery")) clipView.scrollTop = main.scrollTop;
  if (main.querySelector("#source-list")) sourceBrowser.scrollTop = main.scrollTop;
  if (main.querySelector("#review-source")) {
    captureRangeDraft();
    capturePlayback();
    captureRecordingPickerScroll();
  }
  if (submissionView?.coverUrl) URL.revokeObjectURL(submissionView.coverUrl);
  submissionView = null;
  document.querySelector(".app").classList.toggle("screening", page === "review");
  document.title = (document.querySelector(".nav-item.active")?.title || "连续审核") + " · Bilive";
  main.className = `main page-${page}`;
  main.scrollTop = 0;
  PAGES[page]();
}
function setSidebarCollapsed(collapsed) {
  document.querySelector(".app").classList.toggle("sidebar-collapsed", collapsed);
  const button = document.getElementById("sidebar-toggle");
  button.setAttribute("aria-expanded", String(!collapsed));
  button.setAttribute("aria-controls", "nav");
  button.title = button.ariaLabel = collapsed ? "展开侧边栏" : "收起侧边栏";
  try {
    localStorage.setItem("bilive:sidebar-collapsed", String(collapsed));
  } catch {}
}
let sidebarCollapsed = false;
try {
  sidebarCollapsed = localStorage.getItem("bilive:sidebar-collapsed") === "true";
} catch {}
setSidebarCollapsed(sidebarCollapsed);
document.getElementById("sidebar-toggle").onclick = () =>
  setSidebarCollapsed(!document.querySelector(".app").classList.contains("sidebar-collapsed"));
window.addEventListener("hashchange", route);
window.addEventListener("beforeunload", (event) => {
  if (settingsDirtyCount()) {
    event.preventDefault();
    event.returnValue = "";
  }
});
document.addEventListener("keydown", (e) => {
  if (
    pageKey() !== "review" ||
    document.querySelector("dialog[open]") ||
    e.target.closest("video,input,textarea,button,select") ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey
  )
    return;
  if (e.key === "ArrowRight") byId("screen-next")?.click();
  if (e.key === "ArrowLeft") byId("screen-prev")?.click();
});
document.querySelector(".skip-link").onclick = (e) => {
  e.preventDefault();
  byId("main").focus();
};
showRecent();
route();
if (location.hash && !["live", "home", "clips", "streamer"].includes(pageKey())) roomDirectory();
updateServiceIndicator();
