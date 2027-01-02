/* 賴恩的日本會話 v1.2.15 enhancement layer (2027-01-02 中午大師檢討坂口第1條＋櫻井試玩，本地待整合：結算註明題數＋取物、發音邀請只留模式標籤一處、標題第一次玩強調直接開始並把開始改名走地圖選任務).
   v1.2.14: 結算模式三段句移出小抄框、出口只留底部一顆.
   v1.2.13: 模式標記改三段、背面尾巴毛球放大離腿.
   v1.2.12: 三模式完成標記、控制列收一列、續玩遮罩步驟進度、背面剪影、音量階梯＋TTS ducking.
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
  var VERSION = "v1.2.15";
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
  var state = { rate: "normal", hint: {}, cheats: {}, stamps: {}, noHint: {}, hintUsed: {}, modeDone: {}, currentMissionId: null, run: null, processed: [], resume: null };
  try { var saved = JSON.parse(localStorage.getItem(KEY) || "null"); if (saved) Object.assign(state, saved); } catch (e) {}
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }
  function progress() {
    try { return JSON.parse(localStorage.getItem("poetlion-japanese-conversation-progress-v1") || "[]"); } catch (e) { return []; }
  }
  function progOf(id) { return progress().find(function (r) { return r.scenarioId === id; }) || null; }
  function completed(id) { var p = progOf(id); return !!(p && p.bestScore > 0); }
  function plays(id) { var p = progOf(id); return p ? (p.plays || 0) : 0; }

  /* ---------- v1.2.12 音量階梯（近藤浩治角度定版，三款共用）----------
     點擊 < 答對 < 蓋章 < 入隊/畢業；TTS 播放時所有音效同步 ducking，
     永遠不蓋日語發音。本體 bundle 的 master/sfx/bgm bus gain 以
     createGain 追蹤（bus 值 >0.3，單音 gain <=0.22 不誤傷），發音時
     壓到 15%、結束還原；enhance 自己的蓋章聲同比例縮放。 */
  var AUDIO_LADDER = { click: 0.03, correct: 0.07, stamp: 0.12, join: 0.16 };
  var DUCK_FACTOR = 0.15;
  var ttsDucked = false, duckTimer = null;
  var trackedGains = [];
  if (window.AudioContext && !window.__pjGainTracked) {
    window.__pjGainTracked = true;
    var origCreateGain = window.AudioContext.prototype.createGain;
    window.AudioContext.prototype.createGain = function () {
      var node = origCreateGain.call(this);
      // 只追蹤每個 ctx 前 3 個 gain：本體依序建 master/sfx/bgm bus，
      // 之後的單音 gain 有自己的 automation，不可被 ducking 誤傷。
      var idx = trackedGains.filter(function (g) { return g.ctx === this; }.bind(this)).length;
      if (idx < 3) trackedGains.push({ ctx: this, node: node, base: null });
      return node;
    };
  }
  function setDuck(on) {
    if (ttsDucked === on) { if (on) applyDuck(); return; }
    ttsDucked = on;
    applyDuck();
  }
  function applyDuck() {
    trackedGains = trackedGains.filter(function (g) { return g.ctx && g.ctx.state !== "closed"; });
    trackedGains.forEach(function (g) {
      try {
        if (ttsDucked) {
          if (g.base == null && g.node.gain.value > 0.3) g.base = g.node.gain.value;
          if (g.base != null)
            g.node.gain.setTargetAtTime(g.base * DUCK_FACTOR, g.ctx.currentTime, 0.05);
        } else if (g.base != null) {
          g.node.gain.setTargetAtTime(g.base, g.ctx.currentTime, 0.08);
          g.base = null;
        }
      } catch (e) {}
    });
  }
  var duckToken = 0;
  function duckForUtterance(utt) {
    var token = ++duckToken;
    setDuck(true);
    if (duckTimer) clearTimeout(duckTimer);
    // token 防護：cancel() 觸發的上一句 onerror 不可解除這一句的 ducking
    var done = function () {
      if (token !== duckToken) return;
      if (duckTimer) clearTimeout(duckTimer);
      // 解除延遲 250ms 平滑：TTS 快速啟停/立即 error 時音量不閃爍
      duckTimer = setTimeout(function () {
        if (token === duckToken) setDuck(false);
      }, 250);
    };
    var prevEnd = utt.onend, prevErr = utt.onerror;
    utt.onend = function (e) { done(); if (prevEnd) prevEnd.call(utt, e); };
    utt.onerror = function (e) { done(); if (prevErr) prevErr.call(utt, e); };
    // 保底還原：headless/異常時 onend 可能不來，依字數估時解除 ducking
    duckTimer = setTimeout(done, Math.max(1500, (utt.text || "").length * 420));
  }

  /* ---------- speech (rate toggle applies to game + our lines) ---------- */
  function rateValue() { return state.rate === "slow" ? 0.62 : 0.9; }
  if ("speechSynthesis" in window && !window.__pjSpeakWrapped) {
    window.__pjSpeakWrapped = true;
    var origSpeak = window.speechSynthesis.speak.bind(window.speechSynthesis);
    window.speechSynthesis.speak = function (utt) {
      if (window.__pjMuteReplay) return; // v1.2.9 resume fast-forward is silent
      try { utt.rate = rateValue(); } catch (e) {}
      window.__pjLastRate = utt.rate; window.__pjLastSpoken = utt.text;
      duckForUtterance(utt); // v1.2.12 發音時音效全 ducking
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
  /* v1.2.11 modes (行大運定案 + 大師評量): 日語/中文/發音 are modes, not
     Lv1-3 difficulty steps. 1=日語 normal question (default on every entry),
     2=中文 with Chinese shown, 3=發音 listen-only challenge. Mode choice is
     session-only: entering a mission always starts in 日語; 中文 is support
     the player picks, 發音 is the optional challenge (發音★ on completion).
     Old saved hint levels are ignored for the default (no auto-progression),
     so returning players also start on the normal question. */
  var modeByMission = {};
  function hintLevel(mission) { return modeByMission[mission.id] || 1; }
  function setHint(mission, level, manual) {
    modeByMission[mission.id] = level;
    state.hint[mission.id] = { level: level, manual: !!manual };
    if (level === 2) { state.hintUsed = state.hintUsed || {}; state.hintUsed[mission.id + ":zh-mode"] = true; }
    if (state.run && state.run.missionId === mission.id) {
      state.run.level = level;
      state.run.modesUsed = state.run.modesUsed || [1];
      if (state.run.modesUsed.indexOf(level) < 0) state.run.modesUsed.push(level);
    }
    save(); scan();
  }
  var HINT_DESC = { 1: "日語", 2: "中文", 3: "發音" };
  var HINT_LABEL = { 1: "日語模式（正常題）", 2: "中文模式（帶中文）", 3: "發音模式（只聽聲音）" };
  function hintLabel(level) { return HINT_LABEL[level] || HINT_LABEL[1]; }
  function missionHintLabel(mission) { return hintLabel(hintLevel(mission)); }
  /* v1.2.13 模式標記三段（午場清單 4，吉蓋克斯角度）：查一個詞跟全程
     看中文不再同標。定義（中文使用比例＝答對前在中文模式停留過的題數
     ÷ 任務總題數；答對後顯示中文的學習閉環不計，答錯後查中文計入該題）：
       比例 0        -> 日語完成
       0 < 比例 <= 1/2 -> 日語完成（查過中文）：主要靠日語，給肯定句、
                          不建議進階，查中文是健康的輔助用法
       比例 > 1/2    -> 中文完成：全程/多數中文，任務卡溫柔建議試日語
     分數照算、不扣分。沒用中文且以發音模式收尾維持「發音完成 ★」。
     舊存檔遷移：v1.2.12 的 modeDone/cheats 只有 level（1 日語/2 中文/
     3 發音），讀取時映射成三段標籤（舊中文標記保留為中文完成，不遺失）；
     舊 run 無逐題紀錄時，用過中文且以中文收尾算中文完成、用過但回到
     日語/發音收尾算查過中文。 */
  function tierFromLevel(level) {
    return level === 2 ? "zh" : level === 3 ? "audio" : "ja";
  }
  function tierLabel(tier) {
    if (tier === "zh") return "中文完成";
    if (tier === "ja-zh") return "日語完成（查過中文）";
    if (tier === "audio") return "發音完成 ★";
    return "日語完成";
  }
  function recordTier(rec) {
    if (!rec) return null;
    if (rec.tier) return rec.tier;
    // v1.2.12 舊存檔遷移：modeDone.level 與 cheats.mode 是數字模式；
    // cheats.level 是站別字串（如 airport），不可誤判成模式。
    if (typeof rec.mode === "number") return tierFromLevel(rec.mode);
    if (typeof rec.level === "number") return tierFromLevel(rec.level);
    return null;
  }
  function completionInfo(mission) {
    var total = mission.sentences.length || 1;
    var run = (state.run && state.run.missionId === mission.id) ? state.run : null;
    var zhSteps = (run && run.zhSteps) || {};
    var zhCount = Object.keys(zhSteps).filter(function (k) {
      return zhSteps[k] && Number(k) >= 0 && Number(k) < total;
    }).length;
    var lv = run ? run.level : hintLevel(mission);
    var tier;
    if (zhCount > 0) tier = zhCount * 2 > total ? "zh" : "ja-zh";
    else if (run && (run.legacyZh || (!run.zhSteps && (run.modesUsed || []).indexOf(2) >= 0)))
      tier = lv === 2 ? "zh" : "ja-zh"; // 舊 run 無逐題紀錄的遷移判讀
    else tier = lv === 3 ? "audio" : "ja";
    return { tier: tier, zhCount: zhCount, total: total,
             level: tier === "zh" ? 2 : tier === "audio" ? 3 : 1 };
  }
  function completionMode(mission) { return completionInfo(mission).level; }
  function lastModeDone(mission) {
    var r = (state.modeDone || {})[mission.id];
    return r && r.level ? r.level : null;
  }
  function modeDoneCardLabel(mission) {
    var tier = recordTier((state.modeDone || {})[mission.id]);
    if (tier === "zh") return "上次用中文完成・今天試試日語模式";
    if (tier === "ja-zh") return "上次用日語完成（查過中文）";
    if (tier === "audio") return "上次用發音完成 ★";
    if (tier === "ja") return "上次用日語完成";
    return missionHintLabel(mission);
  }
  function modeDoneResultText(info) {
    if (typeof info === "number") info = { tier: tierFromLevel(info), zhCount: 0, total: 0 };
    var count = info.zhCount > 0 && info.total
      ? "（中文用了 " + info.zhCount + "/" + info.total + " 題）" : "";
    if (info.tier === "zh")
      return "本任務：中文完成" + count + "，分數照算，不扣分。下次可以試試日語模式，先自己聽懂看看，卡住再查中文就好。";
    if (info.tier === "ja-zh")
      return "本任務：日語完成（查過中文）" + count + "。先自己想、卡住查一下再答完，這樣學得最扎實。";
    if (info.tier === "audio")
      return "本任務：發音完成 ★ 只聽聲音就答對了！";
    return "本任務：日語完成。想挑戰的話，下次點「發音」只聽聲音作答。";
  }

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
      panel.appendChild(el("h3", null, c.titleZh + "（" + (LEVELS[c.level] ? LEVELS[c.level].name : c.level) + "）" +
        (recordTier(c) ? "・" + tierLabel(recordTier(c)) : "")));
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
      mid.appendChild(el("div", "pj12-st-mission", (done && completed(mission.id) ? "本站任務已完成" : "推薦任務：" + mission.titleZh) + "・" + modeDoneCardLabel(mission)));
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
  function replayMask(text, step, total) {
    var mask = document.getElementById("pj12-replay-mask");
    if (!mask) {
      mask = el("div", "pj12-replay-mask"); mask.id = "pj12-replay-mask";
      mask.setAttribute("role", "status");
      var card = el("div", "pj12-replay-card");
      card.appendChild(el("div", "pj12-replay-title", "⏸ 回到上次進度中…"));
      var stepEl = el("div", "pj12-replay-step"); stepEl.id = "pj12-replay-step";
      card.appendChild(stepEl);
      var bar = el("div", "pj12-replay-bar");
      var fill = el("div", "pj12-replay-fill"); fill.id = "pj12-replay-fill";
      bar.appendChild(fill); card.appendChild(bar);
      var sub = el("div", "pj12-replay-sub"); sub.id = "pj12-replay-sub";
      card.appendChild(sub);
      mask.appendChild(card);
      document.body.appendChild(mask);
    }
    document.getElementById("pj12-replay-sub").textContent = text;
    // v1.2.12 步驟進度 X/Y + 進度條（坂口博信角度：等待要被理解）
    var stepEl2 = document.getElementById("pj12-replay-step");
    var fill2 = document.getElementById("pj12-replay-fill");
    if (step != null && total) {
      var x = Math.max(0, Math.min(step, total));
      stepEl2.textContent = "第 " + x + " / " + total + " 步";
      stepEl2.style.display = "";
      fill2.style.width = Math.round(x / total * 100) + "%";
      mask.dataset.step = String(x); mask.dataset.total = String(total);
    } else if (stepEl2) stepEl2.style.display = "none";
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
      "/" + info.total + " 步，請稍等", 0, info.total);
    try {
      var start = document.getElementById("pj-start");
      if (start) { start.click(); await sleepMs(400); }
      await navigateToMission(mission);
      for (var i = 0; i < target; i++) {
        replayMask(mission.titleZh + "・快轉第 " + (i + 1) + "/" + info.total + " 步…", i + 1, info.total);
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
        localStorage.setItem(KEY, JSON.stringify({ rate: rate, hint: {}, cheats: {}, stamps: {}, noHint: {}, hintUsed: {}, modeDone: {}, currentMissionId: null, run: null, processed: [], resume: null }));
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
      // v1.2.15（櫻井試玩）：第一次玩大顆紅「開始」其實走地圖、比黃色
      // 「直接開始」醒目，新手會先點慢的那顆。改名講清去向，並把直接
      // 開始放大強調（pj-first），第一次玩一眼先點快的。
      start.textContent = resume ? "▶ 接續進度" : "🗺️ 走地圖選任務";
      summary.textContent = resume
        ? "上次打到一半：" + resumeLabel() + "，按上面繼續"
        : "第一次玩：點「直接開始」馬上開口說，出國前先練一次";
      start.insertAdjacentElement("afterend", summary);
      if (!resume) {
        screen.classList.add("pj-first");
        addTitleQuick(summary);
      }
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
        b.appendChild(el("span", "pj12-badge", "發音★"));
      }
      // v1.2.5: every mission card forecasts its hint level before entry.
      var hb = b.querySelector(".pj12-hintbadge");
      if (!hb) { hb = el("span", "pj12-hintbadge"); b.appendChild(hb); }
      var label = modeDoneCardLabel(m);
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
      // v1.2.12 控制列收一列（堀井雄二角度）：模式＋語速小字同列、
      // 暫停 88x44 無黃框（與記憶篇一致的白底墨框），場景還給主題。
      // 模式名稱由選中按鈕本身表達；aria-live 小字保留給輔助科技。
      var label = el("span", "pj12-hint-label pj12-sr"); label.id = "pj12-hint-label";
      label.setAttribute("aria-live", "polite");
      dock.appendChild(label);
      var hintSeg = el("div", "pj12-seg pj12-seg-mode");
      hintSeg.setAttribute("aria-label", "模式");
      [1, 2, 3].forEach(function (lv) {
        var b = btn("", HINT_DESC[lv], function () { setHint(currentMission(), lv, true); toast(hintLabel(lv) + (lv === 3 ? "，完成拿發音★" : lv === 2 ? "，中文都顯示出來了" : "，先自己聽懂看看")); });
        b.dataset.hint = lv; hintSeg.appendChild(b);
      });
      dock.appendChild(hintSeg);
      var rateSeg = el("div", "pj12-seg pj12-seg-rate");
      rateSeg.appendChild(el("span", "pj12-seg-cap", "語速"));
      var rateBtn = btn("pj12-ratebtn", "", function () {
        state.rate = state.rate === "slow" ? "normal" : "slow";
        save(); scan();
        toast(state.rate === "slow" ? "店員語速：慢速" : "店員語速：正常");
      });
      rateBtn.id = "pj12-rate";
      rateBtn.setAttribute("aria-label", "店員語速，點一下切換正常或慢速");
      rateSeg.appendChild(rateBtn);
      dock.appendChild(rateSeg);
      var pauseBtn = btn("pj12-pausebtn", "⏸ 暫停", function () { openPauseMenu(); });
      pauseBtn.id = "pj12-pause";
      pauseBtn.setAttribute("aria-label", "暫停，存檔或離開");
      dock.appendChild(pauseBtn);
    }
    // v1.2.3: dock lives at the top inside the dialogue box (was position:fixed
    // over the scene/header). React may recreate the box, so re-home if needed.
    if (dock.parentElement !== box) box.insertBefore(dock, box.firstChild);
    dock.style.display = "flex";
    var lv = hintLevel(mission);
    var labelEl = document.getElementById("pj12-hint-label");
    if (labelEl && labelEl.textContent !== hintLabel(lv)) labelEl.textContent = hintLabel(lv);
    dock.querySelectorAll("[data-hint]").forEach(function (b) { b.setAttribute("aria-pressed", String(Number(b.dataset.hint) === lv)); });
    var rateEl = document.getElementById("pj12-rate");
    if (rateEl) {
      var rateText = state.rate === "slow" ? "慢速" : "正常";
      if (rateEl.textContent !== rateText) rateEl.textContent = rateText;
      rateEl.setAttribute("aria-pressed", String(state.rate === "slow"));
      rateEl.dataset.rate = state.rate;
    }
  }
  /* v1.2.11 modes: 日語 (default, Chinese hidden) / 中文 (Chinese shown) /
     發音 (text masked, listen only). After answering, Chinese shows in every
     mode for learning closure. 中文 is support, never a required step. */
  /* v1.2.12 假名依詞組斷行（堀井雄二角度）：Intl.Segmenter 日語分詞，
     每詞 nowrap + 詞間 wbr，不再把「おねがいします」切在詞中；
     無 Segmenter 的瀏覽器退回助詞邊界切分。長詞（>10 字）允許斷行免溢出。 */
  function kanaSegments(text) {
    try {
      if (window.Intl && Intl.Segmenter) {
        var seg = new Intl.Segmenter("ja", { granularity: "word" });
        var parts = Array.from(seg.segment(text), function (x) { return x.segment; })
          .filter(function (x) { return x.length; });
        // Segmenter 會把假名外來語切成單字（ぱ/す/ぽ…），合併回詞組：
        // 累積到助詞/標點才給斷行點，詞組不切詞（おねがいします 一組）。
        var particles = ["は", "が", "を", "に", "へ", "と", "も", "の", "で", "から", "まで"];
        var chunks = [], acc = "";
        parts.forEach(function (w) {
          acc += w;
          if (particles.indexOf(w) >= 0 || /^[、。！？]$/.test(w) || acc.length >= 14) {
            chunks.push(acc); acc = "";
          }
        });
        if (acc) chunks.push(acc);
        return chunks;
      }
    } catch (e) {}
    return text.match(/[^、。！？]*[、。！？]?/g).filter(Boolean).reduce(function (acc, chunk) {
      var parts = chunk.match(/.*?(?:は|が|を|に|へ|と|も|の|で|から|まで|です|ます|ください|お願いします|おねがいします)|.+$/g) || [chunk];
      return acc.concat(parts.filter(Boolean));
    }, []);
  }
  function segmentKanaEl(elm) {
    var text = elm.textContent.trim();
    if (!text || elm.dataset.pjKanaSeg === text) return;
    elm.dataset.pjKanaSeg = text;
    elm.textContent = "";
    kanaSegments(text).forEach(function (word, i) {
      if (i) elm.appendChild(document.createElement("wbr"));
      var sp = el("span", word.length > 10 ? "pj12-kana-long" : "pj12-kana-seg", word);
      elm.appendChild(sp);
    });
  }
  var zhRevealKey = null;
  function zhStepKey(mission) {
    var hp = headerProgress();
    return mission.id + ":" + (hp ? hp.step : "?");
  }
  function applyHints(mission, choiceBtns) {
    var lv = hintLevel(mission);
    var box0 = dialogueBox();
    var answered = !!(box0 && (box0.textContent.indexOf("正解！") >= 0 || box0.textContent.indexOf("あれ？") >= 0));
    var showZh = lv === 2 || answered;
    if (!state.run || state.run.missionId !== mission.id) {
      state.run = { missionId: mission.id, level: lv, modesUsed: [lv], zhSteps: {}, audioSteps: {}, startedPlays: plays(mission.id) }; save();
    }
    // v1.2.13 逐題記錄中文/發音使用：答對前（答錯後查也算）停留過的題；
    // 答對後中文閉環顯示不計。舊 run 無 zhSteps 時先記 legacyZh 再初始化。
    if (!state.run.zhSteps) {
      state.run.legacyZh = (state.run.modesUsed || []).indexOf(2) >= 0;
      state.run.zhSteps = {}; state.run.audioSteps = {};
    }
    var hpNow = headerProgress();
    var correctNow = !!(box0 && box0.textContent.indexOf("正解！") >= 0);
    if (!replaying && hpNow && !correctNow && hpNow.step >= 1 && hpNow.step <= mission.sentences.length) {
      var stepKey = String(hpNow.step - 1);
      if (lv === 2 && !state.run.zhSteps[stepKey]) { state.run.zhSteps[stepKey] = true; save(); }
      if (lv === 3 && !state.run.audioSteps[stepKey]) { state.run.audioSteps[stepKey] = true; save(); }
    }
    choiceBtns.forEach(function (b) {
      var jp = aria(b).replace(/^選項 [ABC]：/, "");
      var data = mission.choices.find(function (c) { return c.jp === jp; });
      var spans = b.querySelectorAll("span span, span");
      var textSpans = Array.prototype.slice.call(b.querySelectorAll("span")).filter(function (s) {
        return s.children.length === 0 && (s.textContent === jp || (data && s.textContent === data.kana));
      });
      textSpans.forEach(function (s) {
        s.classList.toggle("pj12-mask", lv === 3);
        if (data && s.textContent.trim() === data.kana) segmentKanaEl(s);
      });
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
        return Array.prototype.some.call(box.querySelectorAll("*"), function (e) {
          return (e.children.length === 0 || e.dataset.pjKanaSeg) &&
            (e.textContent.trim() === s.clerkJp || e.textContent.trim() === s.clerkKana);
        });
      });
      if (clerk) {
        Array.prototype.forEach.call(box.querySelectorAll("*"), function (e) {
          if ((e.children.length === 0 || e.dataset.pjKanaSeg) && (e.textContent.trim() === clerk.clerkJp || e.textContent.trim() === clerk.clerkKana)) {
            if (e.textContent.trim() === clerk.clerkKana) segmentKanaEl(e);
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
    var zb = document.getElementById("pj12-zhbtn"); if (zb) zb.remove();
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
      var duckScale = ttsDucked ? DUCK_FACTOR : 1; // 發音中蓋章聲同步 ducking
      gain.gain.setValueAtTime(AUDIO_LADDER.stamp * duckScale, t); // v1.2.12 階梯：蓋章 0.12（原 0.5 嚇人）
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(t); osc.stop(t + 0.24);
      var chime = ctx.createOscillator(), cg = ctx.createGain();
      chime.type = "triangle"; chime.frequency.setValueAtTime(1046, t + 0.14);
      cg.gain.setValueAtTime(0.0001, t + 0.14);
      cg.gain.exponentialRampToValueAtTime(AUDIO_LADDER.correct * duckScale, t + 0.18); // 和聲在答對階，不蓋過蓋章主音
      cg.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      chime.connect(cg); cg.connect(ctx.destination);
      chime.start(t + 0.14); chime.stop(t + 0.6);
      window.__pjLastStampSound = Date.now();
      window.__pjLastStampGain = AUDIO_LADDER.stamp * duckScale;
    } catch (e) { /* sound is a garnish, never block the result */ }
  }
  function injectResult(mission) {
    var replayBtn = findBtn(function (b) { return b.innerText.indexOf("再玩一次") >= 0; });
    if (!replayBtn) return;
    // process completion once per (mission, plays)
    var key = mission.id + ":" + plays(mission.id);
    var justStamped = false, justNoHint = false;
    var runLevel = (state.run && state.run.missionId === mission.id) ? state.run.level : hintLevel(mission);
    var doneInfo = completionInfo(mission); // v1.2.13 三段標記（不影響分數）
    var doneMode = doneInfo.level;
    if (state.processed.indexOf(key) < 0 && plays(mission.id) > 0) {
      state.processed.push(key);
      if (!state.stamps[mission.level]) { state.stamps[mission.level] = true; justStamped = true; }
      if (state.run && state.run.missionId === mission.id && state.run.level === 3 && !state.noHint[mission.id]) {
        state.noHint[mission.id] = true; justNoHint = true;
      }
      state.modeDone = state.modeDone || {};
      state.modeDone[mission.id] = { level: doneMode, tier: doneInfo.tier,
        zhCount: doneInfo.zhCount, total: doneInfo.total, at: Date.now() };
      if (state.cheats[mission.id]) { // 已存小抄同步最新標記，不必重按
        state.cheats[mission.id].mode = doneMode;
        state.cheats[mission.id].tier = doneInfo.tier;
        state.cheats[mission.id].zhCount = doneInfo.zhCount;
        state.cheats[mission.id].total = doneInfo.total;
      }
      delete modeByMission[mission.id]; // next entry defaults to 日語模式 again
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
    // v1.2.14（坂口博信角度）：模式三段句移出小抄框，改放結算標題
    // （得分／經驗值）下一行當標籤，肯定句保留；小抄框只剩三句本體
    // （加存入／路線按鈕）。節奏：先被肯定、再學三句、最後離開。
    var modeLine = el("p", "pj12-modeline", modeDoneResultText(doneInfo));
    modeLine.id = "pj12-modeline";
    // v1.2.15（坂口博信角度）：結算「8 連續・800/800」要講清怎麼來的——
    // 題目步數＋取物步數都算進連續與得分（每步 100 分）。題數照任務
    // 實際資料（5 或 6 題＋2 個取物），不寫死。
    var qCount = mission.sentences.length;
    var fetchCount = (mission.fetches || []).length;
    var scoreNote = el("p", "pj12-scorenote",
      "連續與得分：" + qCount + " 題＋" + fetchCount +
      " 個取物都算（共 " + (qCount + fetchCount) + " 步）");
    scoreNote.id = "pj12-scorenote";
    var notes = [];
    if (state.noHint[mission.id]) notes.push("★ 發音模式完成獎勵星星已保存");
    if (justNoHint) notes.push("新獎勵入帳！");
    if (notes.length) cheat.appendChild(el("p", null, notes.join("・")));
    if (runLevel < 3 && doneInfo.tier === "ja" && !state.noHint[mission.id]) {
      // v1.2.15（坂口博信角度）：「點發音只聽聲音」邀請只留模式標籤那句，
      // 小抄框不再講第二遍，只留模式預告與中文入口。
      cheat.appendChild(el("p", "pj12-forecast",
        "下次進來一樣是日語模式；需要中文時點「中文」就好。"));
    }
    var three = mission.sentences.slice(0, 3);
    three.forEach(function (s) { cheat.appendChild(sentenceRow(s)); });
    var actions = el("div", "pj12-actions");
    var already = !!state.cheats[mission.id];
    var saveBtn = btn("pj12-btn pj12-btn-gold", already ? "✓ 已在我的小抄" : "存入我的小抄", function () {
      state.cheats[mission.id] = { titleZh: mission.titleZh, level: mission.level, mode: doneMode, tier: doneInfo.tier, zhCount: doneInfo.zhCount, total: doneInfo.total, sentences: three, savedAt: Date.now() };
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
    card.insertAdjacentElement("beforebegin", modeLine);
    modeLine.insertAdjacentElement("afterend", scoreNote);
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
      // v1.2.14：結算畫面出口只留底部「EXIT マップへ 回地圖」一顆，
      // 右上「EXIT 出口」由 CSS 在 body.pj-result 時隱藏；離開結算自動恢復，
      // 探索／對話中的右上出口不受影響。
      document.body.classList.toggle("pj-result", isResult);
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
        if (!replaying) { state.resume = null; delete modeByMission[m.id]; } // manual entry: restart + 日語模式 default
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
    audioLadder: AUDIO_LADDER, duckFactor: DUCK_FACTOR,
    isDucked: function () { return ttsDucked; },
    trackedGainCount: function () { return trackedGains.length; },
    duckInfo: function () {
      return trackedGains.filter(function (g) { return g.base != null; })
        .map(function (g) { return { base: g.base, value: g.node.gain.value }; });
    },
    modeDoneCardLabel: modeDoneCardLabel, completionMode: completionMode,
    completionInfo: completionInfo, tierLabel: tierLabel, modeDoneResultText: modeDoneResultText,
    kanaSegments: kanaSegments,
    isReplaying: function () { return replaying; }
  };
  scan();
})();
