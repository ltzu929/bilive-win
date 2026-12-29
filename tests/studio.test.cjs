const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function studio() {
  const context = vm.createContext({
    atob,
    btoa,
    TextDecoder,
    TextEncoder,
    URLSearchParams,
    location: { pathname: "/workbench/", hash: "#/home" },
    document: { addEventListener() {} },
  });
  for (const file of ["ui", "workbench", "recording-analysis", "review-actions", "pages", "submission", "studio", "screening"]) {
    vm.runInContext(fs.readFileSync("frontend/" + file + ".js", "utf8"), context);
  }
  return context;
}
const ready = {
  source_relpath: "123 - 小明/blive_123_2026-12-16-200000.mp4",
  segment_id: "segment",
  revision: 2,
  state: "awaiting_publish",
  final_valid: true,
  final_path: "new.mp4",
  publish_approval: false,
};

test("clip cards use one bounded list, preserve staged detail and omit missing recordings", async () => {
  const ctx = studio();
  const map = new Map([["segment", ready]]);
  const urls = [];
  ctx.reviewAPI = async path => {
    urls.push(path);
    return urls.length === 1
      ? { items: [{...ready, title:"stale"}, {...ready, segment_id:"new"}], skipped:1, next_offset:200 }
      : { items: [{...ready, segment_id:"lost", source_relpath:"old.mp4"}], skipped:0, next_offset:null };
  };
  const source = Buffer.from(ready.source_relpath).toString("base64url");
  const skipped = await ctx.loadClipSummaries(map, new Set(map.keys()), new Set([source]), () => true);
  assert.equal(skipped, 1);
  assert.equal(map.get("segment"), ready);
  assert.deepEqual([...map.keys()], ["segment","new"]);
  assert.deepEqual(urls, ["/api/clips?limit=200&offset=0","/api/clips?limit=200&offset=200"]);
});

test("unknown submission requires attention and is not offered for another approval", () => {
  const ctx = studio();
  const clip = {...ready, state:"unconfirmed", publish_approval:true};
  assert.equal(ctx.reviewable(clip), false);
  assert.equal(ctx.clipGroup(clip), "edit");
  assert.ok(vm.runInContext('uploadGroups.all.includes("unconfirmed") && uploadGroups.failed.includes("unconfirmed")',ctx));
});

test("live polling preserves evidence and drafts and fetches full detail only at completion", async () => {
  const ctx = studio();
  ctx.location.hash = "#/library";
  ctx.document.getElementById = () => null;
  const calls = [], delays = [];
  ctx.setTimeout = (_, delay) => delays.push(delay);
  const review = vm.runInContext("review", ctx);
  const original = {candidates:[{start:42}], file_count:12};
  Object.assign(review, {task:{task_id:"abc"}, rangeUnsaved:true, evidence:original,
    analysisJob:{job_id:"job", status:"processing"}});
  let done = false;
  ctx.reviewAPI = async url => {
    calls.push(url);
    if (url.includes("analysis-progress")) return {analysis_job:done ? null : review.analysisJob,
      evidence:{total:1, status:done ? "done" : "processing"}};
    if (url.endsWith("segments")) return {analysis_job:{status:"done"},items:[ready]};
    return {status:"done",candidates:[]};
  };
  ctx.renderManualWorkbench = () => assert.fail("must not overwrite the editor");
  await ctx.watchRecordingAnalysis("abc",0);
  assert.deepEqual(calls, ["/api/recordings/abc/analysis-progress?offset=0&job_id=job"]);
  assert.equal(review.evidence, original);
  done = true;
  await ctx.watchRecordingAnalysis("abc",0);
  assert.equal(calls.length,4);
  assert.equal(review.analysisJob.status,"done");
  assert.equal(review.rangeUnsaved,true);
  assert.deepEqual(delays,[2000]);
  assert.equal(ctx.recordingPollDelay(null,{status:"batch_waiting",batch_stage:"submitted"}),30000);
  await ctx.watchRecordingAnalysis("abc",1);
  assert.equal(calls.length,4);
});

test("home only offers valid, idle staged finals and skips stale or missing items", async () => {
  const ctx = studio();
  const rows = [
    ready,
    { ...ready, active_job: { action: "finalize" } },
    { ...ready, final_valid: false },
    { ...ready, publish_approval: true },
    { ...ready, state: "dropped" },
    null,
  ];
  ctx.readAllPages = async () => rows.map((s, i) => ({ segment_id: String(i) }));
  ctx.reviewAPI = async (path) => rows[Number(path.split("/").pop())];
  const result = await ctx.stagedClips(() => true);
  assert.equal(result.ready.length, 1);
  assert.equal(result.ready[0], ready);
  assert.equal(result.other, 5);
});

test("publication status follows only the matching render and works after source cleanup", () => {
  const ctx = studio();
  const source_task_id = Buffer.from(ready.source_relpath).toString("base64url");
  const entry = { source_task_id, segment_id: ready.segment_id, stage: "published", video_path: "old.mp4" };
  const clips = new Map([["segment", { ...ready, state: "queued", publish_approval: true }]]);
  ctx.mergePublicationStates(clips, [entry]);
  assert.equal(clips.get("segment").state, "queued");
  ctx.mergePublicationStates(clips, [{ ...entry, video_path: ready.final_path }]);
  assert.equal(ctx.clipGroup(clips.get("segment")), "published");
  clips.clear();
  ctx.mergePublicationStates(clips, [entry]);
  assert.equal(clips.get("segment").source_relpath, ready.source_relpath);
  assert.equal(ctx.clipGroup(clips.get("segment")), "published");
});

test("recording controls remain separate from monitoring and reflect the current room", () => {
  const ctx = studio();
  for (const [monitor_enabled, recorder_enabled, running_status, action, word] of [
    [true, true, "recording", "disable", "关闭录制"],
    [true, true, "waiting", "disable", "关闭自动录制"],
    [false, false, "stopped", "start", "开启监测并录制"],
    [true, false, "waiting", "enable", "开启录制"],
  ]) {
    const html = ctx.liveDetail({
      task_status: { monitor_enabled, recorder_enabled, running_status },
      room_info: { room_id: 123 },
    });
    assert.ok(html.includes(`id="room-primary" class="btn" data-room-action="${action}"><i></i>${word}`));
    assert.equal(html.includes('data-room-action="cut"'), running_status === "recording");
    assert.equal(html.includes('data-room-action="monitor_stop"'), monitor_enabled);
  }
});

test("local edits are detected before quick approval", () => {
  const ctx = studio();
  const data = new Map();
  ctx.localStorage = { getItem: (key) => data.get(key) };
  assert.equal(ctx.screeningDrafts(ready).length, 0);
  const id = Buffer.from(ready.source_relpath).toString("base64url");
  data.set(`bilive:subtitle:${id}:segment`, "{}");
  data.set(`bilive:metadata:${id}:segment`, "{}");
  assert.deepEqual([...ctx.screeningDrafts(ready)], ["片段", "投稿"]);
});
