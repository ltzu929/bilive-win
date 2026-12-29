const streamerView = { section:"defaults", room: "", offset: 0, recordings: [], tab: "recommendations", recommendationPage: 0 };
function profileInsightsHTML(data, experience) {
  const pageCount = Math.max(1, data.recommendations.length);
  streamerView.recommendationPage = Math.min(streamerView.recommendationPage, pageCount - 1);
  const recommendation = data.recommendations[streamerView.recommendationPage];
  const recommendationHTML = recommendation ? `<article class="profile-recommendation"><p>${htmlEscape(recommendation.changes?.approved_guidance || "无建议内容")}</p><p class="muted">${htmlEscape({pending: "待应用", applied: "已应用", superseded: "已被新建议替代"}[recommendation.status] || recommendation.status)} · ${recommendation.sample_size} 条样本</p><details><summary>查看片段与人工依据</summary><pre>${htmlEscape(JSON.stringify(recommendation.basis, null, 2))}</pre></details><button class="btn btn-secondary" data-apply="${htmlEscape(recommendation.recommendation_id)}" ${recommendation.status !== "pending" ? "disabled" : ""}>人工应用建议</button></article>` : "<p>暂无建议。</p>";
  const historyHTML = experience.items.map(e => `<article class="profile-experience"><p><strong>${htmlEscape(e.experience_type)}</strong></p><p>${htmlEscape(e.note || "未填写理由")}</p><p class="muted">${htmlEscape(e.source_rel_path)}</p><details><summary>查看源区间与内容证据</summary><pre>${htmlEscape(JSON.stringify(e, null, 2))}</pre></details></article>`).join("") || "<p>暂无已保存的人工审核历史。</p>";
  return `<aside class="profile-insights"><div class="card"><h2>建议与历史</h2><p>${htmlEscape(data.evidence.message)}</p><p class="hint">有效 ${data.evidence.sample_size} · 保留 ${data.evidence.positive_count} · 内容废弃 ${data.evidence.negative_count} · 纠正 ${data.evidence.correction_count || 0} · 发布取舍 ${data.evidence.publication_preference_count || 0}</p><button id="profile-generate" class="btn btn-secondary">收集人工取舍并生成建议</button>${tabsHTML([["recommendations", `建议 ${data.recommendations.length}`], ["history", `历史 ${experience.total}`]], streamerView.tab, "data-profile-tab")}<div class="profile-tab-content">${streamerView.tab === "history" ? historyHTML : recommendationHTML}</div>${streamerView.tab === "history" ? `<div class="action-row"><button id="experience-prev" class="btn btn-secondary btn-sm" ${streamerView.offset === 0 ? "disabled" : ""}>上一页</button><span class="muted">第 ${Math.floor(streamerView.offset / 5) + 1} / ${Math.max(1, Math.ceil(experience.total / 5))} 页</span><button id="experience-next" class="btn btn-secondary btn-sm" ${streamerView.offset + 5 >= experience.total ? "disabled" : ""}>下一页</button></div>` : `<div class="action-row"><button id="recommendation-prev" class="btn btn-secondary btn-sm" ${streamerView.recommendationPage === 0 ? "disabled" : ""}>上一条</button><span class="muted">${streamerView.recommendationPage + 1} / ${pageCount}</span><button id="recommendation-next" class="btn btn-secondary btn-sm" ${streamerView.recommendationPage + 1 >= pageCount ? "disabled" : ""}>下一条</button></div>`}</div></aside>`;
}
async function renderStreamerProfiles() {
  clearTimeout(reviewTimer);
  const current = beginPage("streamer");
  if (pageParams().get("room") && pageParams().get("room") !== streamerView.room) {
    streamerView.offset = 0;
    streamerView.recommendationPage = 0;
  }
  if (pageParams().get("room")) streamerView.room = pageParams().get("room");
  const main = document.getElementById("main");
  main.innerHTML = pageHead("主播档案", "发布默认值与最近录播") + emptyState("正在读取主播…");
  const [rooms, recordings, savedProfiles] = await Promise.all([
    reviewAPI("/api/rooms?page=1&size=100").catch(() => ({items: []})),
    readAllPages("/api/recordings", current).catch(() => []),
    reviewAPI("/api/streamers").catch(() => ({items: []})),
  ]);
  if (!current()) return;
  streamerView.recordings = sortedRecordings((recordings || []).map(recordingMeta), "newest");
  const profiles = new Map(streamerView.recordings.filter(r => r.room).map(r => [r.room, r.upName]));
  rooms.items.forEach(r => profiles.set(String(roomId(r)), roomName(r)));
  indexRooms(rooms.items);
  for (const p of savedProfiles.items) profiles.set(p.room_id,p.display_name || profiles.get(p.room_id) || `房间 ${p.room_id}`);
  if (!streamerView.room) streamerView.room = profiles.keys().next().value || "";
  const selected=streamerView.room;
  if(selected && !profiles.has(selected))profiles.set(selected,`房间 ${selected}`);
  main.innerHTML=pageHead("主播档案","",`<div class="profile-select">
    <select id="profile-select" aria-label="选择主播">${[...profiles].map(([id,name])=>`<option value="${htmlEscape(id)}" ${String(id)===selected?"selected":""}>${htmlEscape(name)}</option>`).join("")}</select>
    <button class="btn" data-dialog="find-room">按房间号查找</button></div>`)+
    `<div id="profile-content" class="profile-layout">${emptyState(selected?"正在读取档案…":"输入房间号读取主播档案")}</div>`+
    dialogHTML("find-room","查找主播",'<form id="find-profile"><label class="field">房间号<input id="profile-room" type="number" min="1" required></label><div class="dialog-actions"><button class="btn btn-primary">读取档案</button></div></form>');
  bindDialogs();
  byId("profile-select").onchange=e=>location.hash=pageLink("streamer",{room:e.target.value});
  byId("find-profile").onsubmit=e=>{
    e.preventDefault();
    byId("find-room").close();
    location.hash=pageLink("streamer",{room:byId("profile-room").value});
  };
  if (streamerView.room) await loadStreamerProfile();
}
async function loadStreamerProfile() {
  const room = streamerView.room,
    content = document.getElementById("profile-content");
  try {
    if (!/^\d+$/.test(room) || Number(room) <= 0)
      throw new Error("请输入有效的数字房间号");
    const [data, experience] = await Promise.all([
      reviewAPI(`/api/streamers/${room}/profile`),
      reviewAPI(
        `/api/streamers/${room}/experiences?offset=${streamerView.offset}&limit=5`,
      ),
    ]);
    if (pageKey() !== "streamer" || room !== streamerView.room) return;
    if (!content.isConnected) return;
    const p = data.profile;
    const displayName=p.display_name||roomNames.get(room)||`房间 ${room}`;
    rememberRoom(room,displayName);
    const recent = streamerView.recordings.filter(r => r.room === room).slice(0, 5);
    content.innerHTML = `<p id="profile-message" role="status"></p><section class="recent-recordings"><h2>${htmlEscape(p.display_name || `房间 ${room}`)} · 最近录播</h2>${recent.map(r => `<a href="${pageLink("library", {source_task_id: r.task_id})}">${htmlEscape(r.date ? `${r.date} ${r.time}` : r.name)} · 打开工作台</a>`).join("") || '<p class="muted">暂无本地录播</p>'}</section><div class="split review-split"><form id="profile-form" class="card" style="padding:16px"><h2>主播信息与发布默认值</h2><p>用于新片段；单条成片修改不覆盖本档案。</p>
      ${[
        ["display_name", "显示名"],
        ["aliases", "别名（逗号分隔）"],
        ["default_tags", "默认标签（逗号分隔）"],
        ["default_title_template", "默认标题模板（空值继承全局）"],
        ["default_tid", "默认投稿分区（空值继承全局）"],
      ]
        .map(
          ([key, label]) =>
            `<p><label>${label}<input style="width:100%" data-profile="${key}" value="${htmlEscape(Array.isArray(p[key]) ? p[key].join(",") : p[key])}"></label></p>`,
        )
        .join("")}
      <p><label><input type="checkbox" id="profile-nightly-batch" aria-describedby="profile-batch-help" ${p.nightly_batch_enabled ? "checked" : ""}> 每天 00:00 批量分析此主播录播</label></p>
      <p id="profile-batch-help" class="hint">保存后对新录播生效。北京时间 00:00 集中处理已就绪的录播，每场准备好后即提交 MiMo，按批量推理价格计费。错过零点顺延至下一个零点。</p>
      <p><label for="profile-default-season">默认加入合集</label><select id="profile-default-season" style="width:100%"><option value="">不自动加入合集</option>${p.default_season ? `<option value="${htmlEscape(JSON.stringify(p.default_season))}" selected>${htmlEscape(p.default_season.title || `合集 ${p.default_season.id}`)} / ${htmlEscape(p.default_season.section_title || `小节 ${p.default_season.section_id}`)}</option>` : ''}</select></p>
      <button id="profile-season-load" type="button" class="btn btn-secondary btn-sm">读取我的合集</button><p id="profile-season-message" role="status" class="hint">用于该主播新建的手动切片和自动切片；单条切片可修改或清空。已有片段保留原选择，投稿前再次验证合集。</p>
      <div class="subtitle-preset-picker">${subtitlePresetSelectHTML('profile-subtitle-preset', p.default_subtitle_style, {inherit: true})}<p class="hint">保存档案后，该主播以后的手动切片和自动切片默认使用所选样式。已有片段保留原样式；单条切片仍可单独修改。</p><div id="profile-subtitle-preview">${subtitlePresetSampleHTML()}</div></div>
      <p><label for="profile-subtitle-hotwords">字幕专名（每行一个）</label><textarea id="profile-subtitle-hotwords" style="width:100%;min-height:120px" data-profile="subtitle_hotwords" aria-describedby="subtitle-hotwords-help" placeholder="常见联动主播名&#10;角色名&#10;游戏名">${htmlEscape((p.subtitle_hotwords || []).join("\n"))}</textarea></p>
      <p id="subtitle-hotwords-help" class="hint">填写正确名称，用于字幕识别后的专名校对；自动包含上方的主播显示名和别名。只填写名称，校对时结合原音频和上下文判断。修改后用于下一次识别，已有字幕需重新识别或手工修改。</p>
      ${[
        ["default_description", "默认简介"],
        ["approved_guidance", "已批准的人工指导"],
      ]
        .map(
          ([key, label]) =>
            `<p><label>${label}<textarea style="width:100%;min-height:65px" data-profile="${key}">${htmlEscape(p[key])}</textarea></label></p>`,
        )
        .join("")}
      ${[
        ["default_slice_options", "密度参数 JSON"],
        ["default_subtitle_style", "字幕样式 JSON"],
      ]
        .map(
          ([key, label]) =>
            `<p><label>${label}<textarea style="width:100%;min-height:100px" data-profile="${key}">${htmlEscape(JSON.stringify(p[key], null, 2))}</textarea></label></p>`,
        )
        .join("")}
      <p>密度键：burst_ratio、burst_window、burst_context、burst_merge_gap、burst_top_n。字幕键：font_name、font_size、margin_v、alignment、outline、primary_colour、outline_colour。空对象使用全局默认值。</p><button class="btn btn-primary" type="submit">保存档案</button></form>
      ${profileInsightsHTML(data, experience)}</div>`;
    const profileForm = document.getElementById("profile-form");
    const tabs=[["defaults","常用设置"],["subtitles","字幕与专名"],["insights","AI 经验"],["recent","发布与录播"]];
    content.insertAdjacentHTML("afterbegin",`<div class="profile-title">${avatar(room,displayName)}
      <div><h2>${htmlEscape(displayName)}</h2><span class="muted">房间 ${htmlEscape(room)}</span></div>
      <div class="action-row"><a href="${pageLink("library",{room})}">查看录播 ↗</a><a href="${pageLink("live",{room})}">查看直播间 ↗</a></div></div>
      ${tabsHTML(tabs,streamerView.section,"data-profile-section")}`);
    const batch=byId("profile-nightly-batch").closest("p");
    batch.className="batch-choice";
    profileForm.prepend(batch,byId("profile-batch-help"));
    byId("profile-batch-help").insertAdjacentHTML("afterend",`<section class="profile-summary">
      <div class="section-heading"><h2>发布默认值</h2><button class="text-button" type="button" id="profile-edit">${icon("edit")}编辑档案</button></div>
      ${detailRow("默认分区",p.default_tid || "使用全局设置")}
      ${detailRow("默认标签",(p.default_tags||[]).join("　") || "未设置")}
      ${detailRow("默认合集",p.default_season?submissionSeasonLabel(p.default_season):"不自动加入合集")}
      ${detailRow("标题模板",p.default_title_template || "使用全局设置")}
      <p class="hint">${icon("info-circle")}修改仅对新切片生效，已有作品保持原样。</p>
    </section>`);
    byId("profile-edit").onclick=()=>{
      profileForm.classList.add("editing");
      profileForm.querySelector("[data-profile]").focus({preventScroll:true});
    };
    const save=profileForm.querySelector("button[type=submit]");
    const bar=document.createElement("div");
    bar.className="profile-save";
    bar.hidden=true;
    profileForm.append(bar);
    bar.append(save);
    profileForm.addEventListener("input",()=>bar.hidden=false);
    profileForm.addEventListener("change",()=>bar.hidden=false);
    const subfields=[profileForm.querySelector(".subtitle-preset-picker"),byId("profile-subtitle-hotwords").closest("p"),byId("subtitle-hotwords-help")];
    subfields.forEach(node=>node.classList.add("profile-subfield"));
    function setSection(key) {
      streamerView.section=key;
      content.dataset.section=key;
      content.querySelectorAll("[data-profile-section]").forEach(button=>{
        const selected=button.dataset.profileSection===key;
        button.classList.toggle("active",selected);
        button.setAttribute("aria-selected",String(selected));
      });
    }
    setSection(streamerView.section);
    content.querySelectorAll("[data-profile-section]").forEach(b=>b.onclick=()=>setSection(b.dataset.profileSection));
    profileForm.addEventListener("invalid",()=>{profileForm.classList.add("editing");setSection("defaults");},true);
    const styleSelect = document.getElementById('profile-subtitle-preset');
    const styleJSON = profileForm.querySelector('[data-profile="default_subtitle_style"]');
    const stylePreview = document.getElementById('profile-subtitle-preview');
    let profileStyle = p.default_subtitle_style || {};
    const syncProfileStyle = () => {
      const preset = subtitlePresetId(profileStyle);
      styleSelect.value = Object.keys(profileStyle).length ? preset : 'inherit';
      stylePreview.hidden = !preset;
      if (preset) updateSubtitlePresetSample(stylePreview, profileStyle);
    };
    const readProfileStyle = () => {
      try {
        const style = JSON.parse(styleJSON.value);
        if (!style || typeof style !== 'object' || Array.isArray(style)) throw new Error();
        profileStyle = style;
        styleJSON.setCustomValidity('');
        return true;
      } catch {
        styleJSON.setCustomValidity('字幕样式需填写 JSON 对象；使用 {} 跟随全局默认。');
        return false;
      }
    };
    styleSelect.onchange = () => {
      const selected = styleSelect.value;
      if (selected !== 'inherit' && !readProfileStyle()) {
        styleJSON.closest('details').open = true;
        styleJSON.reportValidity();
        syncProfileStyle();
        return;
      }
      profileStyle = selected === 'inherit' ? {} : applySubtitlePreset(profileStyle, selected);
      styleJSON.value = JSON.stringify(profileStyle, null, 2);
      styleJSON.setCustomValidity('');
      syncProfileStyle();
    };
    styleJSON.oninput = () => { if (readProfileStyle()) syncProfileStyle(); };
    syncProfileStyle();
    document.getElementById('profile-season-load').onclick = async (event) => {
      const button = event.currentTarget;
      const select = document.getElementById('profile-default-season');
      const message = document.getElementById('profile-season-message');
      const selected = select.value ? JSON.parse(select.value) : null;
      button.disabled = true;
      message.textContent = '正在读取当前账号的合集…';
      try {
        const data = await reviewAPI('/api/publication/seasons');
        if (!select.isConnected) return;
        const items = [...data.items];
        const current = selected && items.find(item => item.id === selected.id && item.section_id === selected.section_id);
        if (selected && !current) items.unshift(selected);
        select.innerHTML = '<option value="">不自动加入合集</option>' + items.map(item => `<option value="${htmlEscape(JSON.stringify(item))}">${htmlEscape(item.title || `合集 ${item.id}`)} / ${htmlEscape(item.section_title || `小节 ${item.section_id}`)}</option>`).join('');
        select.value = selected ? JSON.stringify(current || selected) : '';
        message.textContent = selected && !current
          ? '原选择已不在可用列表中，请重新选择或清空后保存。'
          : `已读取 ${data.items.length} 个可选小节。选择后点击“保存档案”。`;
      } catch (error) {
        if (message.isConnected) message.textContent = `读取失败：${error.message}`;
      } finally { button.disabled = false; }
    };
    const publications = data.recent_published || [];
    profileForm.parentElement.insertAdjacentHTML('beforebegin', `<section class="recent-recordings"><h2>最近发布</h2>${publications.map(item => `<a href="https://www.bilibili.com/video/${encodeURIComponent(item.bvid)}" target="_blank" rel="noopener">${htmlEscape(item.title)} · ${beijingTime(item.published_at || Date.parse(item.updated_at)/1000)}</a>`).join('') || '<p class="muted">暂无成功发布记录</p>'}</section>`);
    const advanced = document.createElement("details");
    advanced.innerHTML = '<summary>高级覆盖与人工指导</summary>';
    for (const key of ["approved_guidance", "default_slice_options", "default_subtitle_style"]) {
      advanced.append(profileForm.querySelector(`[data-profile="${key}"]`).closest("p"));
    }
    const parameterHelp = [...profileForm.querySelectorAll("p")].find(p => p.textContent.startsWith("密度键："));
    if (parameterHelp) advanced.append(parameterHelp);
    profileForm.insertBefore(advanced, bar);
    const action = async (callback) => {
      try {
        await callback();
        if(!content.isConnected || room!==streamerView.room)return;
        await loadStreamerProfile();
        if(!content.isConnected || !byId("profile-message"))return;
        document.getElementById("profile-message").textContent = "已保存。";
      } catch (e) {
        if(content.isConnected)setMessage("profile-message",`操作失败：${e.message}`);
      }
    };
    document.getElementById("profile-form").onsubmit = (e) => {
      e.preventDefault();
      action(async () => {
        const payload = {};
        document.querySelectorAll("[data-profile]").forEach((el) => {
          const key = el.dataset.profile,
            value = el.value;
          payload[key] = key === "subtitle_hotwords"
            ? value.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
            : ["aliases", "default_tags"].includes(key)
            ? value
                .split(/[,，]/)
                .map((s) => s.trim())
                .filter(Boolean)
            : key.endsWith("options") || key.endsWith("style")
              ? JSON.parse(value)
              : key === 'default_tid' ? (value ? Number(value) : null) : value;
        });
        const season = document.getElementById('profile-default-season').value;
        if (season !== (p.default_season ? JSON.stringify(p.default_season) : ''))
          payload.default_season = season ? JSON.parse(season) : null;
        const nightlyBatch = document.getElementById('profile-nightly-batch').checked;
        if (nightlyBatch !== !!p.nightly_batch_enabled) payload.nightly_batch_enabled = nightlyBatch;
        await reviewAPI(`/api/streamers/${room}/profile`, payload);
      });
    };
    const redrawInsights = () => {
      const previous = document.querySelector(".profile-insights");
      const host = document.createElement("div");
      host.innerHTML = profileInsightsHTML(data, experience);
      previous.replaceWith(host.firstElementChild);
      bindProfileInsights();
    };
    const refreshHistory = async () => {
      const next = await reviewAPI(`/api/streamers/${room}/experiences?offset=${streamerView.offset}&limit=5`);
      if (pageKey() !== "streamer" || room !== streamerView.room) return;
      Object.assign(experience, next);
      redrawInsights();
    };
    const bindProfileInsights = () => {
      const insights = document.querySelector(".profile-insights");
      if (!insights) return;
      insights.querySelectorAll("[data-profile-tab]").forEach(button => button.onclick = () => {
        streamerView.tab = button.dataset.profileTab;
        redrawInsights();
      });
      insights.querySelector("#profile-generate").onclick = () =>
        action(() => reviewAPI(`/api/streamers/${room}/recommendations/generate`, {}));
      insights.querySelectorAll("[data-apply]").forEach(button => button.onclick = () =>
        action(() => reviewAPI(`/api/streamers/${room}/recommendations/${button.dataset.apply}/apply`, {})));
      insights.querySelector("#experience-prev")?.addEventListener("click", () => {
        streamerView.offset = Math.max(0, streamerView.offset - 5);
        refreshHistory();
      });
      insights.querySelector("#experience-next")?.addEventListener("click", () => {
        streamerView.offset += 5;
        refreshHistory();
      });
      insights.querySelector("#recommendation-prev")?.addEventListener("click", () => {
        streamerView.recommendationPage--;
        redrawInsights();
      });
      insights.querySelector("#recommendation-next")?.addEventListener("click", () => {
        streamerView.recommendationPage++;
        redrawInsights();
      });
    };
    bindProfileInsights();
  } catch (e) {
    if (!content.isConnected) return;
    content.innerHTML = `<p role="alert">档案不可用：${htmlEscape(e.message)}</p>`;
  }
}
