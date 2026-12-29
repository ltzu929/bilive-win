const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// Load in page order so missing script tags and global name collisions fail here.
const ctx = vm.createContext({document: {addEventListener() {}}});
const html = fs.readFileSync("frontend/index.html", "utf8");
for (const [, file] of html.matchAll(/<script src="assets\/([^?"]+\.js)/g)) {
  if (file === "app.js") break;
  vm.runInContext(fs.readFileSync("frontend/" + file, "utf8"), ctx, {filename: file});
}

function state(view = {}, segment = {}, hasRows = true) {
  return ctx.reviewActionState({
    tab: "subtitles", ...view,
    segment: {revision: 3, subtitles_revision: 3, subtitles: [{}], final_valid: true, ...segment},
  }, hasRows);
}

test("review page loads its layout, analysis controls and streamer editor", () => {
  for (const name of ["reviewMarkup", "bindRecordingActions", "watchRecordingAnalysis",
                       "renderStreamerProfiles", "drawManualWorkbench", "updateReviewActions"])
    assert.equal(typeof ctx[name], "function", name);
});

test("subtitle, style and range drafts retain their independent save order", () => {
  for (const unsaved of [false, true]) for (const styleUnsaved of [false, true])
    for (const rangeUnsaved of [false, true]) {
      const s = state({unsaved, styleUnsaved, rangeUnsaved});
      const draft = unsaved || styleUnsaved;
      assert.equal(s.canSave, draft);
      assert.equal(s.canSaveRange, rangeUnsaved && !draft);
      assert.equal(s.next, draft ? "save" : "final");
      assert.equal(s.canSubmit, !draft && !rangeUnsaved);
      assert.equal(s.canFinalize, !draft && !rangeUnsaved);
    }
  assert.equal(state({unsaved:true}, {}, false).canSave, false);
  assert.equal(state({}, {subtitles_revision:2}, false).next, "transcribe");
  assert.equal(state({}, {subtitles:[]}).canFinalize, false);
});

test("locks block changes, but an approved clip still links to its progress", () => {
  for (const s of [
    state({savingSubtitles:true}), state({evidence:{status:"batch_waiting"}}),
    state({}, {state:"dropped"}), state({}, {active_job:{action:"finalize"}}),
    state({}, {publish_approval:true}),
  ]) {
    assert.ok(s.locked);
    for (const key of ["canSubmit","canFinalize","canTranscribe","canChat","canKeep","canFeedback"])
      assert.equal(s[key], false, key);
  }
  assert.equal(state({}, {publish_approval:true}).canOpenSubmission, true);
  assert.equal(state({evidence:{status:"batch_waiting"}, analysisProgress:{status:"done"}}).locked, false);
});

test("a preview keeps the current final available without adopting any cuts", () => {
  const clip = {chat_draft:{cuts:[{start:1,end:2,enabled:true}]}};
  assert.ok(state({}, clip).proposed);
  assert.ok(state({}, clip).canSubmit);
  assert.equal(state({chatSubmitting:true}, clip).canChat, false);
  assert.equal(state({lifecycle:{review_state:"trash_pending"}}, clip).canChat, false);
  assert.equal(state({}, {...clip, chat_cuts:[[1,2]]}).proposed, false);
});
