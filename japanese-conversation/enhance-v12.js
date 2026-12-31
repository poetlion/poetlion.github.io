/* 賴恩的日本會話 v1.2.10 enhancement layer (2026-12-31 player-copy fix: plain-language notification wording).
   The original game ships as a bundled index.html (Space source removed),
   so v1.1+v1.2 features live here and hook the game's DOM / localStorage
   without modifying the bundle. Data: enhance-data.js (extract-missions.mjs).
   Features: quick start, shadow recording, hint levels, cheat sheet,
   PNG icons (via generate_icons.py), Japan-trip route + passport stamps,
   wrong-answer NPC reaction + rescue phrases, speech-rate toggle.
   v1.2.5 (2026-12-31 三大師檢討，行大運同意): hint-level forecast on mission
   cards + dialogue top bar + Lv3 advance notice at mission end; result order
   NPC farewell -> passport stamp animation/sound (~1s) -> cheat sheet;
   title-screen one-click quick start (entry budget <=4 clicks / <=3s wait).
   v1.2.9 (2026-12-31 pause/exit + resume): dock pause button + menu
   (continue / save & home / abandon with confirm), auto-save mission+step
   on every answer, title "continue last" fast-forwards through answered
   steps (incl. fetch pickups) behind a mask, speech muted while replaying.
   Review: japanese-series/dev-journal/reviews/2026-12-31-pause-exit.md */
(function () {
  "use strict";
  var VERSION = "v1.2.10";
  var MISSIONS = window.__PJ_MISSIONS__ || [];
  var byId = {}, byTitleZh = {};
  MISSIONS.forEach(function (m) { byId[m.id] = m; byTitleZh[m.titleZh] = m; });
  var LEVELS = {
    airport: { name: "機場", mapLabel: "機場" },
    shibuya: { name: "澀谷站", mapLabel: "澀谷站" },
    hotel: { name: "旅店", mapLabel: "旅店" },
    konbini: { name: "便利商店", mapLabel: "便利商店" },
    fastfood: { name: "速食店", mapLabel: "速食店" },
    machi: { name: "行人與公車", mapLabel: "行人公車" }
  };
  var ROUTE = ["airport", "shibuya", "hotel", "konbini", "fastfood", "machi"];
  var KEY = "poetlion-japanese-conversation-v12";
  var state = { rate: "normal", hint: {}, cheats: {}, stamps: {}, noHint: {}, hintUsed: {}, currentMissionId: null, run: null, processed: [], resume: null };
  try { var saved = JSON.parse(localStorage.getItem(KEY) || "null"); if (saved) Object.assign(state, saved); } catch (e) {}
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }
  function progress() {
    try { return JSON.parse(localStorage.getItem("poetlion-japanese-conversation-progress-v1") || "[]"); } catch (e) { return []; }
  }
  function progOf(id) { return progress().find(function (r) { return r.scenarioId === id; }) || null; }
  function completed(id) { var p = progOf(id); return !!(p && p.bestScore > 0); }
  function plays(id) { var p = progOf(id); return p ? (p.plays || 0) : 0; }

  /* ---------- speech (rate toggle applies to game + our lines) ---------- */
  function rateValue() { return state.rate === "slow" ? 0.62 : 0.9; }
  if ("speechSynthesis" in window && !window.__pjSpeakWrapped) {
    window.__pjSpeakWrapped = true;
    var origSpeak = window.speechSynthesis.speak.bind(window.speechSynthesis);
    window.speechSynthesis.speak = function (utt) {
      if (window.__pjMuteReplay) return; // v1.2.9 resume fast-forward is silent
      try { utt.rate = rateValue(); } catch (e) {}
      window.__pjLastRate = utt.rate; window.__pjLastSpoken = utt.text;
      return origSpeak(utt);
    };
  }
  function speak(jp, kana) {
    if (!("speechSynthesis" in window)) { toast("這個瀏覽器沒辦法發音，先自己大聲唸一次"); return; }
    window.speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(kana || jp);
    u.lang = "ja-JP"; u.rate = rateValue();
    try {
      var v = window.speechSynthesis.getVoices().find(function (x) { return (x.lang || "").toLowerCase().indexOf("ja") === 0; });
      if (v) u.voice = v;
    } catch (e) {}
    window.speechSynthesis.speak(u);
  }

  /* ---------- small helpers ---------- */
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(cls, text, fn) { var b = el("button", cls, text); b.type = "button"; b.addEventListener("click", fn); return b; }
  function buttons() { return Array.prototype.slice.call(document.querySelectorAll("button")); }
  function findBtn(pred) { return buttons().find(pred); }
  function aria(b) { return (b && b.getAttribute("aria-label")) || ""; }
  function startButton() { return findBtn(function (b) { return b.innerText.indexOf("START") >= 0 || b.innerText.indexOf("つづきから") >= 0; }); }
  function toast(msg) {
    var old = document.querySelector(".pj12-toast"); if (old) old.remove();
    var t = el("div", "pj12-toast", msg); document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3200);
  }
  function waitFor(fn, timeout) {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      (function poll() {
        var v = null; try { v = fn(); } catch (e) {}
        if (v) return resolve(v);
        if (Date.now() - t0 > (timeout || 9000)) return resolve(null);
        setTimeout(poll, 50); // v1.2.5 entry budget: polling must not add wait
      })();
    });
  }

  /* ---------- mission / route logic ---------- */
  function stationMissions(level) { return MISSIONS.filter(function (m) { return m.level === level; }); }
  function stationDone(level) {
    if (state.stamps[level]) return true;
    return stationMissions(level).some(function (m) { return completed(m.id); });
  }
  function nextStationMission(level) {
    var list = stationMissions(level);
    return list.find(function (m) { return !completed(m.id); }) || list[0];
  }
  function recommendedMission() {
    for (var i = 0; i < ROUTE.length; i++) if (!stationDone(ROUTE[i])) return nextStationMission(ROUTE[i]);
    return MISSIONS.find(function (m) { return !completed(m.id); }) || MISSIONS[0];
  }
  function currentMission() {
    if (state.currentMissionId && byId[state.currentMissionId]) return byId[state.currentMissionId];
    return recommendedMission();
  }
  function hintLevel(mission) {
    var h = state.hint[mission.id];
    if (h && h.level) return h.level;
    return Math.min(3, plays(mission.id) + 1);
  }
  function setHint(mission, level, manual) {
    state.hint[mission.id] = { level: level, manual: !!manual };
    if (state.run && state.run.missionId === mission.id) state.run.level = level;
    save(); scan();
  }
  /* v1.2.5 hint forecast: one fixed wording everywhere (mission cards, route
     panel, dialogue top bar, title quick start) so a fading hint never looks
     like a bug. Descriptions match what applyHints actually does. */
  var HINT_DESC = { 1: "中文可查", 2: "藏中文", 3: "只聽聲音" };
  function hintLabel(level) { return "提示 Lv" + level + "（" + HINT_DESC[level] + "）"; }
  function missionHintLabel(mission) { return hintLabel(hintLevel(mission)); }

  async function navigateToMission(mission) {
    if (!mission) return;
    if (!replaying && state.resume) state.resume = null; // manual entry restarts
    state.currentMissionId = mission.id; save();
    closeOverlay();
    var start = startButton();
    if (start) { start.click(); await waitFor(function () { return findBtn(function (b) { return aria(b).indexOf("進入任務：") === 0; }); }); }
    var exit = findBtn(function (b) { return aria(b).indexOf("出口：離開這一關") === 0; });
    var inDialogue = findBtn(function (b) { return aria(b).indexOf("選項 ") === 0; });
    if (exit && !inDialogue && !findBtn(function (b) { return aria(b).indexOf("進入任務：") === 0; })) {
      exit.click();
      await waitFor(function () { return findBtn(function (b) { return aria(b).indexOf("進入任務：") === 0; }); });
    }
    // v1.2.5: map walking is visual only (mission cards switch instantly and
    // stay clickable while the character walks), so skip the building click
    // entirely when the target card is already listed.
    var alreadyListed = findBtn(function (b) { return aria(b).indexOf("進入任務：" + mission.titleZh) === 0; });
    var levelBtn = findBtn(function (b) { return aria(b).indexOf("前往" + LEVELS[mission.level].mapLabel) === 0; });
    if (levelBtn && !alreadyListed) levelBtn.click();
    var missionBtn = await waitFor(function () {
      return findBtn(function (b) { return aria(b).indexOf("進入任務：" + mission.titleZh) === 0; });
    }, 12000);
    if (!missionBtn) { toast("找不到任務「" + mission.titleZh + "」，請從地圖進入"); return; }
    missionBtn.click();
    var startLabel = await waitFor(function () {
      return findBtn(function (b) { return b.innerText.indexOf(mission.startLabel) >= 0; });
    });
    if (startLabel) startLabel.click();
    await waitFor(function () { return findBtn(function (b) { return aria(b).indexOf("選項 ") === 0; }); });
    scan();
  }

  /* ---------- overlays ---------- */
  function closeOverlay() { var o = document.querySelector(".pj12-overlay"); if (o) o.remove(); }
  function openPanel(title, sub) {
    closeOverlay();
    var overlay = el("div", "pj12-overlay");
    var panel = el("div", "pj12-panel");
    panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", title);
    panel.appendChild(el("h2", null, title));
    if (sub) panel.appendChild(el("p", "pj12-sub", sub));
    overlay.appendChild(panel);
    overlay.addEventListener("click", function (e) { if (e.target === overlay) closeOverlay(); });
    document.body.appendChild(overlay);
    return panel;
  }
  function sentenceRow(s) {
    var row = el("div", "pj12-sentence");
    var sp = btn("pj12-speak", "🔊", function () { speak(s.jp, s.kana); });
    sp.setAttribute("aria-label", "發音：" + s.jp);
    var mid = el("div"); mid.style.flex = "1";
    mid.appendChild(el("div", "pj12-jp", s.jp));
    mid.appendChild(el("div", "pj12-zh2", s.zh));
    row.appendChild(sp); row.appendChild(mid);
    return row;
  }
  function openCheats() {
    var panel = openPanel("我的小抄", "任務完成時存下的關鍵句，點 🔊 聽發音，出國前打開複習。");
    var ids = Object.keys(state.cheats);
    if (!ids.length) panel.appendChild(el("p", "pj12-sub", "還沒有小抄。完成一個任務後，在完成畫面按「存入我的小抄」。"));
    ids.forEach(function (id) {
      var c = state.cheats[id];
      panel.appendChild(el("h3", null, c.titleZh + "（" + (LEVELS[c.level] ? LEVELS[c.level].name : c.level) + "）"));
      c.sentences.forEach(function (s) { panel.appendChild(sentenceRow(s)); });
    });
    var actions = el("div", "pj12-actions");
    actions.appendChild(btn("pj12-btn pj12-btn-gold", "關閉", closeOverlay));
    panel.appendChild(actions);
  }
  function openRoute() {
    var doneCount = ROUTE.filter(stationDone).length;
    var panel = openPanel("一趟日本行", "機場 → 澀谷站 → 旅店 → 便利商店 → 速食店 → 行人與公車。完成每站一個任務就蓋護照章（已蓋 " + doneCount + " / 6）。");
    ROUTE.forEach(function (level, idx) {
      var done = stationDone(level);
      var mission = nextStationMission(level);
      var row = el("div", "pj12-station");
      row.appendChild(el("div", "pj12-stamp" + (done ? " done" : ""), done ? "済" : "未"));
      var mid = el("div"); mid.style.flex = "1";
      mid.appendChild(el("div", "pj12-st-name", (idx + 1) + ". " + LEVELS[level].name + (done ? "・已蓋章" : "")));
      mid.appendChild(el("div", "pj12-st-mission", (done && completed(mission.id) ? "本站任務已完成" : "推薦任務：" + mission.titleZh) + "・" + missionHintLabel(mission)));
      row.appendChild(mid);
      row.appendChild(btn("pj12-btn", "進入任務", function () { navigateToMission(mission); }));
      panel.appendChild(row);
    });
    var actions = el("div", "pj12-actions");
    var next = ROUTE.find(function (l) { return !stationDone(l); });
    if (next) actions.appendChild(btn("pj12-btn pj12-btn-gold", "前往下一站：" + LEVELS[next].name, function () { navigateToMission(nextStationMission(next)); }));
    else actions.appendChild(btn("pj12-btn pj12-btn-gold", "六站全蓋章，旅途愉快！", closeOverlay));
    actions.appendChild(btn("pj12-btn", "關閉", closeOverlay));
    panel.appendChild(actions);
  }

  /* ---------- shadow recording ---------- */
  function openShadow(sentence) {
    var panel = openPanel("跟讀練習", "先聽範例，再錄自己的聲音回放對照。錄音只留在這台裝置，不會上傳。");
    panel.appendChild(sentenceRow(sentence));
    var status = el("div", "pj12-status", "準備好了就按「開始錄音」。");
    status.setAttribute("aria-live", "polite");
    var recorder = null, chunks = [], audioUrl = null, stream = null;
    var recordBtn, playBtn;
    function setStatus(msg, recording) { status.textContent = msg; status.className = "pj12-status" + (recording ? " pj12-recording" : ""); }
    function stopTracks() { if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; } }
    recordBtn = btn("pj12-btn pj12-btn-green", "● 開始錄音", async function () {
      if (recorder && recorder.state === "recording") { recorder.stop(); return; }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
        setStatus("這個瀏覽器沒辦法錄音。沒關係，先大聲跟讀一次，再按「聽範例」對照。");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (e) {
        setStatus("麥克風還沒打開。請在瀏覽器設定允許麥克風，或先大聲跟讀、聽範例對照，不會卡關。");
        return;
      }
      chunks = [];
      try { recorder = new MediaRecorder(stream); } catch (e) {
        stopTracks(); setStatus("這個瀏覽器沒辦法錄音。先大聲跟讀一次，再聽範例對照。"); return;
      }
      recorder.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      recorder.onstop = function () {
        stopTracks();
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        audioUrl = URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
        playBtn.disabled = false;
        recordBtn.textContent = "● 再錄一次";
        setStatus("錄好了！按「回放我的錄音」聽聽看，再跟範例比一比。");
      };
      recorder.start();
      recordBtn.textContent = "■ 停止錄音";
      setStatus("錄音中…大聲唸出來吧！唸完按「停止錄音」。", true);
    });
    playBtn = btn("pj12-btn", "▶ 回放我的錄音", function () {
      if (audioUrl) { var a = new Audio(audioUrl); a.play().catch(function () { setStatus("回放失敗，請再錄一次。"); }); }
    });
    playBtn.disabled = true;
    var actions = el("div", "pj12-actions");
    actions.appendChild(btn("pj12-btn", "🔊 聽範例", function () { speak(sentence.jp, sentence.kana); }));
    actions.appendChild(recordBtn);
    actions.appendChild(playBtn);
    panel.appendChild(status);
    panel.appendChild(actions);
    var actions2 = el("div", "pj12-actions");
    actions2.appendChild(btn("pj12-btn pj12-btn-gold", "完成，繼續任務", function () {
      if (recorder && recorder.state === "recording") recorder.stop();
      stopTracks(); closeOverlay();
    }));
    panel.appendChild(actions2);
  }


  /* ---------- v1.2.9 pause / exit / resume ----------
     The bundle keeps mission state internally, so resume = re-enter the
     mission and fast-forward the answered steps (wrong picks replayed too,
     so the score matches) behind a mask with speech muted. Progress is
     auto-saved on every answer: state.resume = {missionId, nextStep,
     total, score, wrongs:{stepIndex:[jp], "f"+afterStep:[jp]}, savedAt}. */
  var replaying = false;
  function resumeInfo() {
    var r = state.resume;
    if (!r || !byId[r.missionId]) return null;
    var m = byId[r.missionId];
    return { mission: m, nextStep: Math.min(r.nextStep || 0, m.sentences.length),
             total: m.sentences.length, score: r.score || 0 };
  }
  function resumeLabel() {
    var info = resumeInfo();
    if (!info) return "";
    return info.mission.titleZh + "・第 " + Math.min(info.nextStep + 1, info.total) +
      "/" + info.total + " 步";
  }
  function headerProgress() {
    var m = document.body.innerText.match(/第\s*(\d+)\s*\/\s*(\d+)\s*題・得分\s*(\d+)/);
    if (m) return { step: Number(m[1]), total: Number(m[2]), score: Number(m[3]) };
    return null;
  }
  function trackResume(mission, isResult) {
    if (replaying || !mission) return;
    if (isResult) {
      if (state.resume && state.resume.missionId === mission.id) {
        state.resume = null; save();
      }
      return;
    }
    var hp = headerProgress();
    var nextStep = null, score = null;
    if (hp) {
      var box = dialogueBox();
      var correctVisible = !!(box && box.textContent.indexOf("正解！") >= 0);
      nextStep = correctVisible ? hp.step : hp.step - 1;
      score = hp.score;
    } else if (document.body.innerText.indexOf("取貨中・") >= 0) {
      // pickup phase: header names the item; next step is after that fetch
      var head = document.body.innerText.slice(0, 300);
      var f = (mission.fetches || []).find(function (x) { return head.indexOf(x.itemZh) >= 0; });
      if (f) nextStep = f.afterStep + 1;
      var sm = head.match(/得分\s*(\d+)/);
      if (sm) score = Number(sm[1]);
    }
    if (nextStep == null) return;
    nextStep = Math.max(0, Math.min(nextStep, mission.sentences.length));
    var prev = (state.resume && state.resume.missionId === mission.id) ? state.resume : null;
    var next = { missionId: mission.id, nextStep: nextStep,
      total: mission.sentences.length, score: score == null ? (prev ? prev.score : 0) : score,
      wrongs: prev ? (prev.wrongs || {}) : {}, savedAt: Date.now() };
    if (!prev || prev.nextStep !== next.nextStep || prev.score !== next.score) {
      state.resume = next; save();
    }
  }
  function recordWrong(jp) {
    if (replaying) return;
    var mission = currentMission();
    if (!mission) return;
    var key = null, correctJp = null;
    if (document.body.innerText.indexOf("取貨中・") >= 0 ||
        document.body.innerText.indexOf("はどれですか") >= 0) {
      var head = document.body.innerText.slice(0, 300);
      var f = (mission.fetches || []).find(function (x) { return head.indexOf(x.itemZh) >= 0; });
      if (f) { key = "f" + f.afterStep; correctJp = f.itemJp; }
    } else {
      var hp = headerProgress();
      if (hp && mission.sentences[hp.step - 1]) {
        key = String(hp.step - 1);
        correctJp = mission.sentences[hp.step - 1].jp;
      }
    }
    if (key == null || jp === correctJp) return;
    if (!state.resume || state.resume.missionId !== mission.id)
      state.resume = { missionId: mission.id, nextStep: 0,
        total: mission.sentences.length, score: 0, wrongs: {}, savedAt: Date.now() };
    state.resume.wrongs = state.resume.wrongs || {};
    var list = state.resume.wrongs[key] || (state.resume.wrongs[key] = []);
    if (list.indexOf(jp) < 0) { list.push(jp); save(); }
  }
  function openPauseMenu() {
    var mission = currentMission();
    var info = resumeInfo();
    var where = info && info.mission.id === mission.id
      ? resumeLabel()
      : mission.titleZh;
    var panel = openPanel("⏸ 暫停中",
      where + "。這一任務已自動存檔，離開也不會扣分；" +
      "回來按「▶ 繼續上次」就回到這一步。");
    panel.parentElement.style.zIndex = "10000";
    var actions = el("div", "pj12-actions pj12-pause-actions");
    actions.appendChild(btn("pj12-btn pj12-btn-green", "▶ 繼續玩", closeOverlay));
    actions.appendChild(btn("pj12-btn", "💾 存檔回首頁（下次從這裡繼續）", function () {
      trackResume(mission, false); save();
      location.reload();
    }));
    actions.appendChild(btn("pj12-btn pj12-btn-danger", "放棄本局", function () {
      var p2 = openPanel("放棄這一局？",
        "只會放棄「" + mission.titleZh + "」打到目前這一步的進度，下次要從任務開頭打。" +
        "已拿的星星、護照章、我的小抄與單字圖鑑都不受影響。");
      p2.parentElement.style.zIndex = "10000";
      var a2 = el("div", "pj12-actions pj12-pause-actions");
      a2.appendChild(btn("pj12-btn pj12-btn-green", "不放棄，繼續玩", closeOverlay));
      a2.appendChild(btn("pj12-btn pj12-btn-danger", "確定放棄本局", function () {
        state.resume = null; save();
        location.reload();
      }));
      p2.appendChild(a2);
    }));
    panel.appendChild(actions);
  }
  function replayMask(text) {
    var mask = document.getElementById("pj12-replay-mask");
    if (!mask) {
      mask = el("div", "pj12-replay-mask"); mask.id = "pj12-replay-mask";
      mask.setAttribute("role", "status");
      var card = el("div", "pj12-replay-card");
      card.appendChild(el("div", "pj12-replay-title", "⏸ 回到上次進度中…"));
      var sub = el("div", "pj12-replay-sub"); sub.id = "pj12-replay-sub";
      card.appendChild(sub);
      mask.appendChild(card);
      document.body.appendChild(mask);
    }
    document.getElementById("pj12-replay-sub").textContent = text;
    return mask;
  }
  function clickChoice(jp) {
    var b = buttons().find(function (x) {
      return aria(x).indexOf("選項 ") === 0 && aria(x).endsWith(jp) && !x.disabled;
    });
    if (b) b.click();
    return !!b;
  }
  function waitChoiceEnabled(timeout) {
    return waitFor(function () {
      return buttons().some(function (b) {
        return aria(b).indexOf("選項 ") === 0 && !b.disabled;
      }) || null;
    }, timeout || 30000);
  }
  async function resumeMission() {
    var info = resumeInfo();
    if (!info || replaying) return;
    var mission = info.mission, target = info.nextStep;
    var wrongs = (state.resume && state.resume.wrongs) || {};
    replaying = true;
    window.__pjMuteReplay = true;
    replayMask(mission.titleZh + "・回到第 " + Math.min(target + 1, info.total) +
      "/" + info.total + " 步，請稍等");
    try {
      var start = document.getElementById("pj-start");
      if (start) { start.click(); await sleepMs(400); }
      await navigateToMission(mission);
      for (var i = 0; i < target; i++) {
        replayMask(mission.titleZh + "・快轉第 " + (i + 1) + "/" + info.total + " 步…");
        await waitChoiceEnabled();
        var stepWrongs = wrongs[String(i)] || [];
        for (var w = 0; w < stepWrongs.length; w++) {
          if (clickChoice(stepWrongs[w])) await sleepMs(350);
        }
        if (!clickChoice(mission.sentences[i].jp))
          throw new Error("choice not found step " + i);
        await waitFor(function () {
          return document.body.innerText.indexOf("正解！") >= 0 || null;
        }, 15000);
        await sleepMs(300);
        var fetch = (mission.fetches || []).find(function (f) { return f.afterStep === i; });
        if (fetch && i < info.total) {
          var goFetch = await waitFor(function () {
            return findBtn(function (b) { return b.innerText.indexOf("取りに行く") >= 0; });
          }, 15000);
          if (goFetch) {
            goFetch.click();
            await waitFor(function () {
              return document.body.innerText.indexOf("はどれですか") >= 0 || null;
            }, 45000);
            await sleepMs(300);
            var fetchWrongs = wrongs["f" + i] || [];
            for (var fw = 0; fw < fetchWrongs.length; fw++) {
              if (clickChoice(fetchWrongs[fw])) await sleepMs(350);
            }
            if (!clickChoice(fetch.itemJp))
              throw new Error("fetch item not found " + fetch.itemJp);
            await waitFor(function () {
              return document.body.innerText.indexOf("取れた！") >= 0 || null;
            }, 15000);
            await sleepMs(300);
            var back = await waitFor(function () {
              return findBtn(function (b) {
                return b.innerText.indexOf("へ戻る") >= 0 ||
                  (mission.returnLabel && b.innerText.indexOf(mission.returnLabel) >= 0);
              });
            }, 15000);
            if (back) back.click();
            if (i + 1 < info.total) await waitChoiceEnabled(45000);
            continue;
          }
        }
        var nextBtn = await waitFor(function () {
          return findBtn(function (b) {
            return b.innerText.indexOf("つぎへ") >= 0 ||
              b.innerText.indexOf("結果を見る") >= 0;
          });
        }, 15000);
        if (nextBtn) nextBtn.click();
        await sleepMs(300);
      }
      if (target >= info.total) {
        await waitFor(function () {
          return document.body.innerText.indexOf("任務完成") >= 0 || null;
        }, 30000);
        state.resume = null; save();
      } else {
        await waitChoiceEnabled(45000);
      }
      var mask = document.getElementById("pj12-replay-mask");
      if (mask) mask.remove();
      toast("已回到上次進度：" + resumeLabel());
    } catch (e) {
      var m2 = replayMask("回到進度時卡住了，請從地圖重新進入「" + mission.titleZh + "」。");
      var card = m2.querySelector(".pj12-replay-card");
      if (card && !card.querySelector("button"))
        card.appendChild(btn("pj12-btn", "知道了", function () { m2.remove(); }));
    }
    replaying = false;
    window.__pjMuteReplay = false;
    scan();
  }
  function sleepMs(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* ---------- title screen: continue / restart (v1.2.3) ---------- */
  function saveSummary() {
    var prog = progress();
    var stars = prog.reduce(function (sum, r) {
      var ratio = r.totalScore > 0 ? r.bestScore / r.totalScore : 0;
      return sum + (ratio >= 0.9 ? 3 : ratio >= 0.65 ? 2 : ratio >= 0.4 ? 1 : 0);
    }, 0);
    var done = prog.filter(function (r) { return r.bestScore > 0; }).length;
    var stamps = ROUTE.filter(stationDone).length;
    var xp = 0, vocab = 0;
    try {
      var sv = JSON.parse(localStorage.getItem("poetlion-japanese-conversation-save-v1") || "null");
      if (sv) { xp = sv.xp || 0; vocab = (sv.vocabCollected || []).length; }
    } catch (e) {}
    var cheats = Object.keys(state.cheats || {}).length;
    var has = done > 0 || stamps > 0 || xp > 0 || vocab > 0 || cheats > 0 ||
      Object.keys(state.noHint || {}).length > 0;
    return { has: has, stars: stars, done: done, stamps: stamps, xp: xp, vocab: vocab, cheats: cheats };
  }
  function resetProgress() {
    // Clear progress only; keep game settings, speech rate and push token.
    var settings = null;
    try {
      var sv = JSON.parse(localStorage.getItem("poetlion-japanese-conversation-save-v1") || "null");
      if (sv && sv.settings) settings = sv.settings;
    } catch (e) {}
    var rate = state.rate;
    try {
      localStorage.removeItem("poetlion-japanese-conversation-progress-v1");
      localStorage.removeItem(KEY);
      localStorage.setItem("poetlion-japanese-conversation-save-v1", JSON.stringify({
        version: 1,
        settings: settings || { showKana: true, showZh: false, voiceOn: true, sfxOn: true, bgmOn: true },
        xp: 0, bestStreak: 0, vocabCollected: [], lastLevel: "konbini"
      }));
      if (rate && rate !== "normal")
        localStorage.setItem(KEY, JSON.stringify({ rate: rate, hint: {}, cheats: {}, stamps: {}, noHint: {}, hintUsed: {}, currentMissionId: null, run: null, processed: [], resume: null }));
    } catch (e) {}
  }
  function openResetConfirm(sum) {
    var panel = openPanel("重新開始？",
      "會清除：星星 " + sum.stars + " 顆、完成任務 " + sum.done + " 個、護照章 " + sum.stamps + "/6、" +
      "我的小抄 " + sum.cheats + " 份、單字圖鑑 " + sum.vocab + " 個、經驗值、挑戰進度與打到一半的任務。" +
      "會保留：發音／BGM 等設定、店員語速、通知設定。清除後無法復原。");
    panel.parentElement.style.zIndex = "10000";
    var actions = el("div", "pj12-actions");
    actions.appendChild(btn("pj12-btn", "取消", closeOverlay));
    var danger = btn("pj12-btn pj12-btn-danger", "確定清除，重新開始", function () {
      resetProgress();
      location.reload();
    });
    actions.appendChild(danger);
    panel.appendChild(actions);
  }
  function injectTitleScreen() {
    var screen = document.getElementById("pj-title-screen");
    var start = document.getElementById("pj-start");
    if (!screen || !start || document.getElementById("pj-title-summary")) return;
    var sum = saveSummary();
    var summary = el("div", "pj-summary"); summary.id = "pj-title-summary";
    var resume = resumeInfo();
    if (resume) {
      var cont = btn("pj-continue", "▶ 繼續上次：" + resumeLabel(), function () {
        resumeMission();
      });
      cont.id = "pj-title-continue";
      start.insertAdjacentElement("beforebegin", cont);
    }
    // v1.2.5 entry budget: one click from the title straight to the first
    // question (recommended mission, hint level forecast on the button).
    // 接續進度 still goes to the map for players who want to choose.
    function addTitleQuick(anchor) {
      var mission = recommendedMission();
      var quick = btn("pj-title-quick",
        "⚡ 直接開始：" + mission.titleZh + "・" + missionHintLabel(mission),
        function () {
          var m = recommendedMission();
          var s = document.getElementById("pj-start");
          if (s) s.click(); // enter map first (user gesture: BGM may play)
          navigateToMission(m);
        });
      quick.id = "pj-title-quick";
      anchor.insertAdjacentElement("afterend", quick);
      return quick;
    }
    if (!sum.has) {
      start.textContent = resume ? "▶ 接續進度" : "▶ 開始";
      summary.textContent = resume
        ? "上次打到一半：" + resumeLabel() + "，按上面繼續"
        : "第一次玩：走地圖、開口說，出國前先練一次";
      start.insertAdjacentElement("afterend", summary);
      if (!resume) addTitleQuick(summary);
      return;
    }
    start.textContent = "▶ 接續進度";
    summary.textContent = (resume ? "上次打到一半：" + resumeLabel() + "・" : "") +
      "護照章 " + sum.stamps + "/6・星星 " + sum.stars +
      "・完成任務 " + sum.done + "/" + MISSIONS.length + (sum.cheats ? "・小抄 " + sum.cheats + " 份" : "");
    start.insertAdjacentElement("afterend", summary);
    // 有打到一半的任務時，繼續上次最優先，直接開始先藏起來免得覆蓋
    var quick = resume ? summary : addTitleQuick(summary);
    var reset = btn("pj-reset", "重新開始", function () { openResetConfirm(saveSummary()); });
    reset.id = "pj-title-reset";
    quick.insertAdjacentElement("afterend", reset);
  }

  /* ---------- screen injections ---------- */
  function injectTitle(startBtn) {
    var mission = recommendedMission();
    var box = document.getElementById("pj12-title");
    if (!box) {
      box = el("div", "pj12-title"); box.id = "pj12-title";
      var quick = btn("pj12-btn pj12-btn-gold", "", function () { navigateToMission(recommendedMission()); });
      quick.id = "pj12-quick";
      var row = el("div", "pj12-row");
      row.appendChild(btn("pj12-btn", "🧭 一趟日本行", openRoute));
      row.appendChild(btn("pj12-btn", "📒 我的小抄", openCheats));
      box.appendChild(quick); box.appendChild(row);
      startBtn.parentElement.parentElement.appendChild(box);
    }
    document.getElementById("pj12-quick").textContent = "⚡ 直接開始：" + mission.titleZh + "（" + LEVELS[mission.level].name + "）・" + missionHintLabel(mission);
  }
  function injectMap(missionBtns) {
    if (!document.getElementById("pj12-mapbar")) {
      var grid = missionBtns[0].parentElement;
      var panel = grid.parentElement;
      var bar = el("div", "pj12-mapbar"); bar.id = "pj12-mapbar";
      var routeBtn = btn("pj12-btn", "", openRoute); routeBtn.id = "pj12-map-route";
      bar.appendChild(routeBtn);
      bar.appendChild(btn("pj12-btn", "📒 我的小抄", openCheats));
      var mapQuick = btn("pj12-btn pj12-btn-gold", "⚡ 直接開始", function () {
        if (resumeInfo()) resumeMission();
        else navigateToMission(recommendedMission());
      });
      mapQuick.id = "pj12-map-quick";
      bar.appendChild(mapQuick);
      panel.insertAdjacentElement("beforebegin", bar);
    }
    var doneCount = ROUTE.filter(stationDone).length;
    document.getElementById("pj12-map-route").textContent = "🧭 日本行 " + doneCount + "/6";
    var mq = document.getElementById("pj12-map-quick");
    if (mq) mq.textContent = resumeInfo() ? "▶ 繼續上次" : "⚡ 直接開始";
    missionBtns.forEach(function (b) {
      var m = byTitleZh[aria(b).replace("進入任務：", "").split("，")[0]];
      if (!m) return;
      if (state.noHint[m.id] && !b.querySelector(".pj12-badge")) {
        b.appendChild(el("span", "pj12-badge", "無提示★"));
      }
      // v1.2.5: every mission card forecasts its hint level before entry.
      var hb = b.querySelector(".pj12-hintbadge");
      if (!hb) { hb = el("span", "pj12-hintbadge"); b.appendChild(hb); }
      var label = missionHintLabel(m);
      if (hb.textContent !== label) hb.textContent = label;
    });
  }
  function dialogueBox() { return document.querySelector(".dialogue-box"); }
  function injectDock(mission) {
    var box = dialogueBox();
    if (!box) return;
    var dock = document.getElementById("pj12-dock");
    if (!dock) {
      dock = el("div"); dock.id = "pj12-dock";
      // v1.2.5: fixed forecast line on top of the dock — the current level in
      // words, always visible, so hidden Chinese reads as a challenge the
      // player was told about, not a glitch. Controls stay on the row below.
      var top = el("div", "pj12-dock-top");
      var label = el("span", "pj12-hint-label"); label.id = "pj12-hint-label";
      label.setAttribute("aria-live", "polite");
      top.appendChild(label);
      var pauseBtn = btn("pj12-pausebtn", "⏸ 暫停", function () { openPauseMenu(); });
      pauseBtn.id = "pj12-pause";
      pauseBtn.setAttribute("aria-label", "暫停，存檔或離開");
      top.appendChild(pauseBtn);
      var row = el("div", "pj12-dock-row");
      var hintSeg = el("div", "pj12-seg"); hintSeg.appendChild(el("span", null, "提示"));
      [1, 2, 3].forEach(function (lv) {
        var b = btn("", "Lv" + lv, function () { setHint(currentMission(), lv, true); toast(hintLabel(lv) + (lv === 3 ? "，完成拿無提示★" : "")); });
        b.dataset.hint = lv; hintSeg.appendChild(b);
      });
      var rateSeg = el("div", "pj12-seg"); rateSeg.appendChild(el("span", null, "語速"));
      [["normal", "正常"], ["slow", "慢速"]].forEach(function (pair) {
        var b = btn("", pair[1], function () { state.rate = pair[0]; save(); scan(); toast(pair[0] === "slow" ? "店員語速：慢速" : "店員語速：正常"); });
        b.dataset.rate = pair[0]; rateSeg.appendChild(b);
      });
      row.appendChild(hintSeg); row.appendChild(rateSeg);
      dock.appendChild(top); dock.appendChild(row);
    }
    // v1.2.3: dock lives at the top inside the dialogue box (was position:fixed
    // over the scene/header). React may recreate the box, so re-home if needed.
    if (dock.parentElement !== box) box.insertBefore(dock, box.firstChild);
    dock.style.display = "flex";
    var lv = hintLevel(mission);
    var labelEl = document.getElementById("pj12-hint-label");
    if (labelEl && labelEl.textContent !== hintLabel(lv)) labelEl.textContent = hintLabel(lv);
    dock.querySelectorAll("[data-hint]").forEach(function (b) { b.setAttribute("aria-pressed", String(Number(b.dataset.hint) === lv)); });
    dock.querySelectorAll("[data-rate]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.rate === state.rate)); });
  }
  /* v1.2.10 Lv1 中文可查（大師A案，行大運：可查但不是遊戲必要環節）:
     choice/clerk Chinese hidden by default, optional button reveals for
     this step only; never gates progress, no penalty. Correct/wrong
     answer auto-reveals for learning closure. */
  var zhRevealKey = null;
  function zhStepKey(mission) {
    var hp = headerProgress();
    return mission.id + ":" + (hp ? hp.step : "?");
  }
  function applyHints(mission, choiceBtns) {
    var lv = hintLevel(mission);
    var box0 = dialogueBox();
    var answered = !!(box0 && (box0.textContent.indexOf("正解！") >= 0 || box0.textContent.indexOf("あれ？") >= 0));
    var showZh = lv === 1 && (answered || zhRevealKey === zhStepKey(mission));
    if (!state.run || state.run.missionId !== mission.id) {
      state.run = { missionId: mission.id, level: lv, startedPlays: plays(mission.id) }; save();
    }
    choiceBtns.forEach(function (b) {
      var jp = aria(b).replace(/^選項 [ABC]：/, "");
      var data = mission.choices.find(function (c) { return c.jp === jp; });
      var spans = b.querySelectorAll("span span, span");
      var textSpans = Array.prototype.slice.call(b.querySelectorAll("span")).filter(function (s) {
        return s.children.length === 0 && (s.textContent === jp || (data && s.textContent === data.kana));
      });
      textSpans.forEach(function (s) { s.classList.toggle("pj12-mask", lv === 3); });
      var zhLine = b.querySelector(".pj12-zh");
      if (showZh && data) {
        if (!zhLine) { zhLine = el("span", "pj12-zh"); b.querySelector("span.min-w-0") ? b.querySelector("span.min-w-0").appendChild(zhLine) : b.appendChild(zhLine); }
        zhLine.textContent = data.zh; zhLine.style.display = "";
      } else if (zhLine) zhLine.style.display = "none";
      var chip = b.querySelector(".pj12-listen");
      if (data) {
        b.style.position = "relative";
        if (!chip) {
          chip = el("span", "pj12-listen", "🔊");
          chip.setAttribute("role", "button"); chip.setAttribute("aria-label", "聽這個選項的發音");
          chip.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); speak(data.jp, data.kana); }, true);
          b.appendChild(chip);
        }
      } else if (chip) chip.remove();
    });
    // clerk line: level1 add Chinese, level3 mask text (listen only)
    var box = dialogueBox();
    if (box) {
      var clerk = mission.sentences.find(function (s) {
        return Array.prototype.some.call(box.querySelectorAll("*"), function (e) { return e.children.length === 0 && e.textContent.trim() === s.clerkJp; });
      });
      if (clerk) {
        Array.prototype.forEach.call(box.querySelectorAll("*"), function (e) {
          if (e.children.length === 0 && (e.textContent.trim() === clerk.clerkJp || e.textContent.trim() === clerk.clerkKana)) {
            e.classList.toggle("pj12-mask", lv === 3);
            if (showZh && e.textContent.trim() === clerk.clerkKana && !box.querySelector(".pj12-clerkzh")) {
              var z = el("div", "pj12-zh pj12-clerkzh", clerk.clerkZh);
              e.insertAdjacentElement("afterend", z);
            }
          }
        });
        if (!showZh) { var old = box.querySelector(".pj12-clerkzh"); if (old) old.remove(); }
      }
    }
    // optional Chinese lookup button (Lv1 only, not a required step)
    var dock = document.getElementById("pj12-dock");
    if (dock) {
      var zb = document.getElementById("pj12-zhbtn");
      if (lv === 1 && !answered) {
        if (!zb) {
          zb = btn("pj12-zhbtn", "", function () {
            var m = currentMission();
            if (zhRevealKey === zhStepKey(m)) { zhRevealKey = null; }
            else {
              zhRevealKey = zhStepKey(m);
              state.hintUsed = state.hintUsed || {};
              state.hintUsed[zhRevealKey] = true; save();
            }
            scan();
          });
          zb.id = "pj12-zhbtn";
          dock.appendChild(zb);
        }
        var revealed = zhRevealKey === zhStepKey(mission);
        zb.textContent = revealed ? "🙈 藏起中文" : "👀 看中文提示（可選）";
        zb.style.display = "";
      } else if (zb) zb.style.display = "none";
    }
  }
  function boxChildOf(node) {
    var box = dialogueBox(); var e = node;
    while (e && e.parentElement && e.parentElement !== box) e = e.parentElement;
    return e;
  }
  function injectWrong(mission) {
    var box = dialogueBox(); if (!box) return;
    var expl = Array.prototype.slice.call(box.querySelectorAll("*")).filter(function (e) {
      return e.textContent.indexOf("あれ？") >= 0 && e.textContent.indexOf("再選一次") >= 0;
    }).sort(function (a, b) { return a.textContent.length - b.textContent.length; })[0];
    if (!expl) return;
    if (document.getElementById("pj12-wrong")) return;
    var card = el("div", "pj12-card"); card.id = "pj12-wrong";
    card.appendChild(el("h3", null, "😕 " + mission.speaker + "歪著頭：「えっ？」求救句："));
    card.appendChild(sentenceRow({ jp: "もう一度お願いします。", kana: "もういちどおねがいします。", zh: "請再說一次。" }));
    card.appendChild(sentenceRow({ jp: "ゆっくり話してください。", kana: "ゆっくりはなしてください。", zh: "請慢慢說。" }));
    boxChildOf(expl).insertAdjacentElement("afterend", card);
    document.body.classList.add("pj-wrong");
    // v1.2.3: no scrollIntoView — card is sized to fit one screen with choices.
  }
  function injectShadow(mission) {
    var box = dialogueBox(); if (!box) return;
    if (box.textContent.indexOf("正解！") < 0) return;
    var correctBtn = buttons().find(function (b) { return aria(b).indexOf("選項 ") === 0 && b.innerText.indexOf("○") >= 0; });
    if (!correctBtn) return;
    var jp = aria(correctBtn).replace(/^選項 [ABC]：/, "");
    var data = mission.sentences.find(function (s) { return s.jp === jp; }) || mission.choices.find(function (c) { return c.jp === jp; });
    if (!data) return;
    var existing = document.getElementById("pj12-shadow");
    if (existing && existing.dataset.jp === jp) return;
    if (existing) existing.remove();
    var expl = Array.prototype.slice.call(box.querySelectorAll("*")).filter(function (e) {
      return e.textContent.indexOf("正解！") >= 0;
    }).sort(function (a, b) { return a.textContent.length - b.textContent.length; })[0];
    var bar = el("div", "pj12-shadowbar"); bar.id = "pj12-shadow"; bar.dataset.jp = jp;
    bar.appendChild(el("div", "pj12-shadow-jp", "🎤 跟讀這句：" + jp));
    bar.appendChild(btn("pj12-btn pj12-btn-green", "開始跟讀", function () { openShadow(data); }));
    if (expl) boxChildOf(expl).insertAdjacentElement("afterend", bar); else box.appendChild(bar);
  }
  /* v1.2.5 result order (feel first, then learn):
     1) NPC farewell line, 2) passport stamp animation + sound (~1s),
     3) three-sentence cheat sheet. Tapping the card skips ahead; the game's
     own replay/next/exit buttons stay usable the whole time.
     Farewells are per-scene (the last clerk line in the data is the final
     question prompt, not a goodbye). TTS always gets kana, never kanji. */
  function farewellFor(mission) {
    if (mission.id === "hotel-checkout")
      return { jp: "ありがとうございました。またお越しください。", kana: "ありがとうございました。またおこしください。", zh: "謝謝您，歡迎再來。" };
    if (mission.level === "konbini" || mission.level === "fastfood")
      return { jp: "ありがとうございました。またお越しください。", kana: "ありがとうございました。またおこしください。", zh: "謝謝光臨，歡迎再來。" };
    if (mission.level === "hotel")
      return { jp: "ありがとうございました。ごゆっくりどうぞ。", kana: "ありがとうございました。ごゆっくりどうぞ。", zh: "謝謝您，請慢慢休息。" };
    if (mission.level === "airport")
      return { jp: "ありがとうございました。よい旅を！", kana: "ありがとうございました。よいたびを！", zh: "謝謝您，祝旅途愉快！" };
    if (mission.level === "shibuya")
      return { jp: "ありがとうございました。気をつけて行ってくださいね。", kana: "ありがとうございました。きをつけていってくださいね。", zh: "謝謝您，路上小心喔。" };
    return { jp: "気をつけて行ってくださいね。", kana: "きをつけていってくださいね。", zh: "路上小心喔。" };
  }
  function sfxOn() {
    try {
      var sv = JSON.parse(localStorage.getItem("poetlion-japanese-conversation-save-v1") || "null");
      if (sv && sv.settings && sv.settings.sfxOn === false) return false;
    } catch (e) {}
    return true;
  }
  function stampSound() {
    if (!sfxOn()) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      var ctx = stampSound.ctx || (stampSound.ctx = new AC());
      if (ctx.state === "suspended") ctx.resume();
      var t = ctx.currentTime;
      // soft stamp thump: quick pitch drop, then a small chime
      var osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(190, t);
      osc.frequency.exponentialRampToValueAtTime(72, t + 0.16);
      gain.gain.setValueAtTime(0.5, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(t); osc.stop(t + 0.24);
      var chime = ctx.createOscillator(), cg = ctx.createGain();
      chime.type = "triangle"; chime.frequency.setValueAtTime(1046, t + 0.14);
      cg.gain.setValueAtTime(0.0001, t + 0.14);
      cg.gain.exponentialRampToValueAtTime(0.16, t + 0.18);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      chime.connect(cg); cg.connect(ctx.destination);
      chime.start(t + 0.14); chime.stop(t + 0.6);
      window.__pjLastStampSound = Date.now();
    } catch (e) { /* sound is a garnish, never block the result */ }
  }
  function injectResult(mission) {
    var replayBtn = findBtn(function (b) { return b.innerText.indexOf("再玩一次") >= 0; });
    if (!replayBtn) return;
    // process completion once per (mission, plays)
    var key = mission.id + ":" + plays(mission.id);
    var justStamped = false, justNoHint = false;
    var runLevel = (state.run && state.run.missionId === mission.id) ? state.run.level : hintLevel(mission);
    if (state.processed.indexOf(key) < 0 && plays(mission.id) > 0) {
      state.processed.push(key);
      if (!state.stamps[mission.level]) { state.stamps[mission.level] = true; justStamped = true; }
      if (state.run && state.run.missionId === mission.id && state.run.level === 3 && !state.noHint[mission.id]) {
        state.noHint[mission.id] = true; justNoHint = true;
      }
      state.hint[mission.id] = { level: Math.min(3, plays(mission.id) + 1), manual: false };
      save();
    }
    if (document.getElementById("pj12-result")) return;
    var nextLevel = hintLevel(mission);
    var card = el("div", "pj12-card pj12-result"); card.id = "pj12-result";
    card.style.margin = "10px 12px";
    card.dataset.stage = "farewell";
    card.dataset.t0 = String(Date.now());
    // --- stage 1: NPC farewell ---
    var fare = farewellFor(mission);
    var fareRow = el("div", "pj12-farewell");
    var fareSp = btn("pj12-speak", "🔊", function () { speak(fare.jp, fare.kana); });
    fareSp.setAttribute("aria-label", "發音：" + fare.jp);
    var fareMid = el("div"); fareMid.style.flex = "1";
    fareMid.appendChild(el("div", "pj12-fare-who", mission.speaker + " 道別"));
    fareMid.appendChild(el("div", "pj12-jp", fare.jp));
    fareMid.appendChild(el("div", "pj12-zh2", fare.zh));
    fareRow.appendChild(fareSp); fareRow.appendChild(fareMid);
    card.appendChild(fareRow);
    // --- stage 2: passport stamp (revealed after the farewell lands) ---
    var stampCount = ROUTE.filter(stationDone).length;
    var stampRow = el("div", "pj12-stamprow pj12-stage-hidden");
    var stamp = el("div", "pj12-bigstamp", "済");
    stamp.setAttribute("aria-hidden", "true");
    var stampMid = el("div"); stampMid.style.flex = "1";
    stampMid.appendChild(el("div", "pj12-stamp-title",
      (justStamped ? "🧭 新護照章！" : "🧭 護照章：") + LEVELS[mission.level].name + "（" + stampCount + "/6）"));
    stampMid.appendChild(el("div", "pj12-stamp-sub",
      stampCount >= 6 ? "六站全蓋章，這趟日本行走完了！" :
      justStamped ? "這一站完成了，下一站見。" : "這一站的章已經蓋好了。"));
    stampRow.appendChild(stamp); stampRow.appendChild(stampMid);
    card.appendChild(stampRow);
    // --- stage 3: cheat sheet + forecast ---
    var cheat = el("div", "pj12-cheat pj12-stage-hidden");
    cheat.appendChild(el("h3", null, "📒 本關三句小抄"));
    var notes = [];
    if (state.noHint[mission.id]) notes.push("★ 無提示完成獎勵星星已保存");
    if (justNoHint) notes.push("新獎勵入帳！");
    if (notes.length) cheat.appendChild(el("p", null, notes.join("・")));
    if (nextLevel > runLevel) {
      cheat.appendChild(el("p", "pj12-forecast", nextLevel === 3
        ? "預告：下次再玩這個任務，挑戰" + hintLabel(3) + "，完成拿無提示★。中文會先藏起來，這是挑戰，不是壞掉喔。"
        : "預告：下次再玩這個任務，" + hintLabel(nextLevel) + "，中文會先藏起來，這是挑戰，不是壞掉喔。"));
    }
    var three = mission.sentences.slice(0, 3);
    three.forEach(function (s) { cheat.appendChild(sentenceRow(s)); });
    var actions = el("div", "pj12-actions");
    var already = !!state.cheats[mission.id];
    var saveBtn = btn("pj12-btn pj12-btn-gold", already ? "✓ 已在我的小抄" : "存入我的小抄", function () {
      state.cheats[mission.id] = { titleZh: mission.titleZh, level: mission.level, sentences: three, savedAt: Date.now() };
      save(); saveBtn.textContent = "✓ 已在我的小抄"; toast("已存入我的小抄");
    });
    actions.appendChild(saveBtn);
    actions.appendChild(btn("pj12-btn", "🧭 看日本行路線", openRoute));
    cheat.appendChild(actions);
    card.appendChild(cheat);
    var skipHint = el("div", "pj12-skip", "點這張卡可直接看小抄");
    card.appendChild(skipHint);
    var container = replayBtn.parentElement;
    if (container && container.querySelectorAll("button").length >= 2) container.insertAdjacentElement("beforebegin", card);
    else replayBtn.insertAdjacentElement("beforebegin", card);
    // staging timers; reduced motion gets the same order without the wait
    var reduced = false;
    try { reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
    var timers = [];
    function revealStamp() {
      if (card.dataset.stage !== "farewell") return;
      card.dataset.stage = "stamp";
      card.dataset.tStamp = String(Date.now());
      stampRow.classList.remove("pj12-stage-hidden");
      stamp.classList.add("pj12-stamp-in");
      stampSound();
    }
    function revealCheat() {
      if (card.dataset.stage === "cheat") return;
      if (card.dataset.stage === "farewell") revealStamp();
      timers.forEach(clearTimeout); timers = [];
      card.dataset.stage = "cheat";
      card.dataset.tCheat = String(Date.now());
      card.classList.add("pj12-result-compact"); // farewell+stamp shrink, cheat takes the stage
      cheat.classList.remove("pj12-stage-hidden");
      cheat.classList.add("pj12-cheat-in");
      skipHint.remove();
    }
    card.addEventListener("click", function (e) {
      if (card.dataset.stage !== "cheat" && !e.target.closest("button")) revealCheat();
    });
    timers.push(setTimeout(revealStamp, reduced ? 60 : 550));
    timers.push(setTimeout(revealCheat, reduced ? 160 : 1550));
  }

  /* ---------- main scan ---------- */
  var scanning = false;
  function scan() {
    if (scanning) return; scanning = true;
    try {
      // version text inside the bundle
      document.querySelectorAll("span,div,p").forEach(function (e) {
        if (e.children.length === 0 && e.textContent.indexOf("v1.0.0-pwa") >= 0)
          e.textContent = e.textContent.replace("v1.0.0-pwa", VERSION);
      });
      injectTitleScreen();
      var startBtn = startButton();
      var missionBtns = buttons().filter(function (b) { return aria(b).indexOf("進入任務：") === 0; });
      var choiceBtns = buttons().filter(function (b) { return aria(b).indexOf("選項 ") === 0; });
      var isResult = document.body.innerText.indexOf("任務完成・得分") >= 0;
      var mission = currentMission();
      // v1.2.3: the title quick-start box was appended outside React's tree and
      // survived as an orphan flex item at the bottom of every screen (map and
      // dialogue included), stealing ~98px. Remove it once START is gone; the
      // map bar provides the same three entries. Same for a stale map bar.
      if (startBtn) injectTitle(startBtn);
      else { var staleTitle = document.getElementById("pj12-title"); if (staleTitle) staleTitle.remove(); }
      if (missionBtns.length) injectMap(missionBtns);
      else { var staleMap = document.getElementById("pj12-mapbar"); if (staleMap) staleMap.remove(); }
      var inDialogue = choiceBtns.length > 0 || !!findBtn(function (b) { return aria(b) === "再聽一次正解發音"; });
      document.body.classList.toggle("pj-in-dialogue", inDialogue || isResult);
      document.body.classList.toggle("pj-wrong", !!document.getElementById("pj12-wrong"));
      var _box = dialogueBox();
      document.body.classList.toggle("pj-correct", !!(_box && _box.textContent.indexOf("正解！") >= 0));
      var dock = document.getElementById("pj12-dock");
      if (inDialogue && !isResult) {
        injectDock(mission);
        applyHints(mission, choiceBtns);
        injectWrong(mission);
        injectShadow(mission);
        trackResume(mission, false);
      } else if (dock) dock.style.display = "none";
      if (isResult) {
        var m2 = MISSIONS.find(function (m) { return document.body.innerText.indexOf(m.titleZh + "・得分") >= 0; }) || mission;
        state.currentMissionId = m2.id;
        trackResume(m2, true);
        injectResult(m2);
      }
    } catch (e) { /* enhancement must never break the game */ }
    scanning = false;
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest("button") : null;
    if (!b) return;
    if (aria(b).indexOf("進入任務：") === 0) {
      var m = byTitleZh[aria(b).replace("進入任務：", "").split("，")[0]];
      if (m) {
        state.currentMissionId = m.id; state.run = null;
        if (!replaying) state.resume = null; // manual entry restarts the mission
        save();
      }
    } else if (aria(b).indexOf("選項 ") === 0 && !b.disabled) {
      recordWrong(aria(b).replace(/^選項 [ABC]：/, ""));
    }
  }, true);
  var timer = null;
  function scheduleScan() {
    if (timer) return; // throttle, not debounce: typewriter mutations must not starve scan
    timer = setTimeout(function () { timer = null; scan(); }, 150);
  }
  new MutationObserver(scheduleScan)
    .observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  setInterval(scan, 900);
  window.__pjV12 = {
    version: VERSION, missions: MISSIONS,
    state: function () { return JSON.parse(JSON.stringify(state)); },
    speak: speak, navigateToMission: navigateToMission,
    openRoute: openRoute, openCheats: openCheats, openShadow: openShadow,
    recommended: function () { return recommendedMission().id; },
    hintLevel: function () { return hintLevel(currentMission()); },
    hintLabel: hintLabel, farewellFor: farewellFor,
    saveSummary: saveSummary, resetProgress: resetProgress,
    resume: function () { return state.resume ? JSON.parse(JSON.stringify(state.resume)) : null; },
    resumeMission: resumeMission, openPauseMenu: openPauseMenu,
    isReplaying: function () { return replaying; }
  };
  scan();
})();
