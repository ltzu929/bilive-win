// 在点选之前，服务端只返回已随机排序的匿名内容。
async function renderBlind() {
  const current = beginPage("blind"), main = document.getElementById("main");
  const title = "看点盲测";
  main.innerHTML = pageHead(title, "正在读取样本…");
  try {
    const {items, session} = await reviewAPI("/api/blind");
    if (!current()) return;
    const ready = items.filter(x => x.count > 1);
    const pending = ready.filter(x => !x.voted);
    const selected = ready.find(x => x.id === pageParams().get("id")) || pending[0] || ready[0];
    const head = pageHead(title, "已评 " + (ready.length - pending.length) + " / " + ready.length,
      '<button id="blind-refresh" class="btn btn-secondary">' + icon("refresh") + '刷新</button>');
    const skipped = items.length - ready.length;
    main.innerHTML = head + (skipped ? notice(skipped + " 条样本未取得两份有效结果，已跳过。", "warning") : "") +
      '<div id="blind-body"></div>';
    document.getElementById("blind-refresh").onclick = renderBlind;
    const body = document.getElementById("blind-body");
    if (!selected) {
      body.innerHTML = emptyState(session ?
        "等待新录播的夜间分析结果。请在主播档案中开启夜间批量，结果回填后刷新本页。" :
        "暂无样本。普通启动不会增加盲测调用，可在盲测模式下采集新样本。") +
        '<div class="blind-links"><a href="#/live">查看直播间</a><a href="#/streamer">主播档案</a><a href="#/library">查看录播进度</a></div>';
      return;
    }
    const endpoint = "/api/blind/" + selected.id;
    const data = await reviewAPI(endpoint);
    if (!current()) return;
    const next = pending.find(x => x.id !== selected.id);
    const label = i => "方案 " + (i + 1);
    const summary = d => d.vote.choice === -2 ? "都不对" : d.vote.choice === -1 ? "同样准确" : label(d.vote.choice);
    const choices = d => d.options.map((o, i) => `
      <article class="blind-card ${d.vote?.choice === i ? "winner" : ""}">
        <div class="blind-top"><strong>${label(i)}</strong>
          ${o.span ? `<button class="text-button" data-play="${i}">试听 ${timecode(o.span[0], true)} – ${timecode(o.span[1], true)}</button>` : ""}
        </div>
        <h3>${htmlEscape(o.title)}</h3><p>${htmlEscape(o.angle)}</p>
        <p class="muted">${htmlEscape(o.evidence)}</p>
        ${d.vote ? statusBadge(d.versions[i].name, "blue") +
          (d.versions[i].tokens ? " · " + Number(d.versions[i].tokens).toLocaleString() + " tokens" : "")
          : `<button class="btn btn-secondary" data-pick="${i}">选择${label(i)}</button>`}
      </article>`).join("");
    body.innerHTML = `<section class="blind-bar">
      <label>样本 <select id="blind-select">${ready.map(x =>
        `<option value="${x.id}" ${x.id === selected.id ? "selected" : ""}>${x.voted ? "已评" : "待评"} · ${htmlEscape(x.source)} · ${timecode(x.start)}</option>`).join("")}</select></label>
      <span class="muted">源片起点 ${timecode(data.start)} · 候选时长 ${timecode(data.end-data.start, true)}</span></section>
      <div class="blind-layout"><section class="blind-player">
        ${data.offset == null ? emptyState("媒体已移走，无法回看") : `<video controls playsinline preload="metadata" src="${apiURL(endpoint + "/media")}"></video>`}
        <div class="action-row"><button class="btn btn-secondary" id="blind-replay">从爆点前 20 秒播放</button>
          <button class="btn btn-secondary" id="blind-full">从候选开头播放</button></div>
        <p class="hint">先独立判断看点，再比较各方案。试听时间以候选开头为零点。</p>
      </section><section id="blind-options"></section></div>`;
    document.getElementById("blind-select").onchange = e => location.hash = pageLink("blind", {id:e.target.value});
    const video = body.querySelector("video");
    const duration = data.end - data.start;
    let stop = duration;
    function play(start, end = duration) {
      if (!video) return;
      stop = end;
      video.currentTime = data.offset + Math.max(0, start);
      video.play().catch(() => setMessage("blind-error", "播放失败，请检查录播文件。"));
    }
    if (video) {
      video.ontimeupdate = () => { if (video.currentTime >= data.offset + stop) video.pause(); };
      video.onloadedmetadata = () => { video.currentTime = data.offset + Math.max(0, data.focus-20); };
      video.onseeked = () => { if (video.currentTime > data.offset + stop + .3) stop = duration; };
    }
    document.getElementById("blind-replay").onclick = () => play(data.focus-20);
    document.getElementById("blind-full").onclick = () => play(0);
    const panel = document.getElementById("blind-options");
    function show(d) {
      panel.innerHTML = `<div class="blind-grid">${choices(d)}</div>
        ${d.vote ? `<p class="blind-verdict">已选 · ${summary(d)}　${htmlEscape(d.vote.note)}</p>
          <p class="hint">${htmlEscape(d.model)} · 用量按各次请求统计，文本复核需另计原版输入。</p>
          ${next ? `<a class="btn btn-primary" href="${pageLink("blind", {id:next.id})}">下一条待评样本</a>` : "本轮已评完"}` :
        `<label class="field">实际看点或错误原因（可选）<textarea rows="3" maxlength="1500" id="blind-note"></textarea></label>
        <div class="action-row"><button class="btn btn-secondary" data-pick="-1">同样准确</button>
        <button class="btn btn-secondary" data-pick="-2">都不对</button></div>
        <p class="hint">选择后立即保存并揭晓版本。评价不会修改切片或投稿。</p>`}
        <p id="blind-error" role="status"></p>`;
      panel.querySelectorAll("[data-play]").forEach(b => b.onclick = () => play(...d.options[b.dataset.play].span));
      panel.querySelectorAll("[data-pick]").forEach(b => b.onclick = async () => {
        panel.querySelectorAll("[data-pick]").forEach(x => x.disabled = true);
        try {
          const result = await reviewAPI(endpoint + "/vote", {
            choice: Number(b.dataset.pick), note: document.getElementById("blind-note").value
          });
          if (current()) {
            show(result);
            const option = document.getElementById("blind-select").selectedOptions[0];
            option.textContent = option.textContent.replace("待评", "已评");
            main.querySelector(".page-title .sub").textContent = "已评 " + (ready.length - pending.length + 1) + " / " + ready.length;
          }
        } catch (e) {
          if (!current()) return;
          setMessage("blind-error", e.message);
          panel.querySelectorAll("[data-pick]").forEach(x => x.disabled = false);
        }
      });
    }
    if (data.vote) show(data);
    else {
      panel.innerHTML = '<button class="btn btn-primary" id="blind-show">看完了，比较匿名方案</button><p id="blind-error" role="status"></p>';
      document.getElementById("blind-show").onclick = () => show(data);
    }
  } catch(e) { if (current()) pageError(title, e, renderBlind); }
}
