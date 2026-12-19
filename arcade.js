const arcade = (() => {
  const storageKey = "3hq-arcade-v1";
  const roster = new Map(characters.map(character => [character.id, character]));
  const rankColors = ["#58cfff", "#73f7a6", "#ce9eff", "#ffda70", "#ff96e8"];
  const weights = [42, 28, 17, 9, 4];
  const gachaRanks = weights.map((weight, index) => ({
    rank: index + 1, weight, count: characters.filter(character => character.rank === index + 1).length
  }));
  const gachaWeight = gachaRanks.reduce((total, {count, weight}) => total + count * weight, 0);
  const gachaPercent = new Intl.NumberFormat("ja-JP", {style: "percent", maximumFractionDigits: 2});
  const craneRetryLines = {
    miss: [
      "あっ、空振り！ 光る まるを、ぬいぐるみの 真下に あわせよう。",
      "そこは 空っぽだったね。左右と 前後、両方を 見て あわせよう。",
      "アームが となりに おりちゃった。まるの 位置を 見直してみよう。"
    ],
    "lift-slip": [
      "ういたのに、つるん！ つぎは 真ん中を ねらってみよう。",
      "あっ、持ち上げた ところで すべった！ 少し 位置を かえてみよう。",
      "つかめたと 思ったら、するっと ぬけた！ まるを 少し ずらしてみよう。"
    ],
    "grip-slip": [
      "まんなかを つかめたのに、アームが ゆるんじゃった！",
      "いい ねらいだったよ。持ち上がった ところで すべっちゃった！",
      "おしい！ しっかり つかんだと 思ったら、するっと ぬけたね。"
    ],
    "balance-slip": [
      "片側だけ ういて、ころん！ つぎは 体の 真ん中を ねらおう。",
      "ういた とたんに かたむいたね。重そうな ほうを ねらってみよう。",
      "つかんだ ときに バランスが くずれたね。動いた 場所で ねらい直そう。"
    ],
    blocked: [
      "アームが とちゅうで 止まったね。すきまの ある ほうから ねらおう。",
      "せまくて、奥まで つかめなかったね。少し 内側に よせてみよう。",
      "爪を 広げる ばしょが せまかったね。よこの すきまを 見てみよう。"
    ]
  };
  const lastCraneRetry = new Map();
  const craneLayouts = [
    [[12,9], [50,6], [88,12], [16,49], [50,44], [86,49], [39,88], [77,90]],
    [[13,7], [52,12], [89,7], [26,45], [75,49], [34,83], [64,91], [94,86]],
    [[10,12], [46,8], [84,11], [25,46], [63,42], [91,48], [44,89], [83,86]]
  ];
  const craneSpots = craneLayouts.flat();
  const craneTilts = [-24, -18, -12, -5, 5, 12, 18, 24];
  const actions = ["jump", "wink", "spin", "stamp", "finale"];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const byId = id => document.getElementById(id);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  let page = "home";
  let busy = false;
  let lastAction = -1;
  let practiceRun = 0;
  let practiceToys = null;
  let previousPracticeCast = new Set();
  let previousPracticeLayout;
  let craneAim = {x: 50, z: 50};
  let stickFrame = 0;
  let stickMove = null;
  const starterLimit = 5;
  const cabinetLimit = 6;
  const gachaQueueLimit = 30;
  const newStarter = () => ({drawn: 0, unlocked: false, queue: []});
  const starterTickets = save => starterLimit - save.starter.drawn;
  let state = readState({tickets: 0, craneTickets: 0, gachaQueue: [], starter: newStarter(), owned: [], copies: {}, watched: [], companion: null, pending: null, guest: 0, hardBest: 0, orderedHardBest: 0, firstGrabs: 0, practiceStreak: 0});
  let renderRevision = 0;

  function savedCount(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
  }

  function readPrize(prize) {
    if (!prize || !roster.has(prize.id) || ![prize.x, prize.z].every(value =>
      Number.isFinite(value) && value >= 0 && value <= 100)) return null;
    const misses = savedCount(prize.misses);
    return {id: prize.id, x: prize.x, z: prize.z, tilt: Number(prize.tilt) || 0, ...(misses ? {misses} : {})};
  }

  function readQueue(queue, limit) {
    return Array.isArray(queue) ? queue.map(readPrize).filter(Boolean).slice(0, limit) : [];
  }

  function unlockStarter(save) {
    // Quiz rewards count even when the quiz was finished before the last free draw.
    const hasPlayedForPrizes = save.tickets || save.craneTickets || save.craneArmed ||
      save.gachaQueue.length || save.pending || save.owned.length;
    if (save.starter.drawn === starterLimit && hasPlayedForPrizes) save.starter.unlocked = true;
  }

  function readState(fallback) {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      if (!saved || !Array.isArray(saved.owned)) return fallback;
      const owned = [...new Set(saved.owned.filter(id => roster.has(id)))];
      const copies = Object.fromEntries(owned.map(id => [id, Math.max(1, savedCount(saved.copies?.[id]))]));
      const pendingPrize = readPrize(saved.pending);
      const pending = pendingPrize && {...pendingPrize, misses: pendingPrize.misses || 0};
      const starter = saved.starter && Array.isArray(saved.starter.queue) ? {
        drawn: Math.min(starterLimit, savedCount(saved.starter.drawn)),
        unlocked: Boolean(saved.starter.unlocked),
        queue: readQueue(saved.starter.queue, starterLimit)
      } : newStarter();
      const record = {
        starter,
        tickets: Number.isSafeInteger(saved.tickets) && saved.tickets >= 0 ? saved.tickets : 1,
        craneTickets: savedCount(saved.craneTickets),
        ...(saved.craneArmed === true ? {craneArmed: true} : {}),
        gachaQueue: readQueue(saved.gachaQueue, gachaQueueLimit),
        owned,
        copies,
        watched: Array.isArray(saved.watched) ? [...new Set(saved.watched.filter(id => owned.includes(id)))] : [],
        companion: owned.includes(saved.companion) ? saved.companion : null,
        pending,
        guest: savedCount(saved.guest),
        hardBest: savedCount(saved.hardBest),
        orderedHardBest: savedCount(saved.orderedHardBest),
        firstGrabs: savedCount(saved.firstGrabs),
        practiceStreak: savedCount(saved.practiceStreak)
      };
      unlockStarter(record);
      return record;
    } catch {
      return fallback;
    }
  }

  function update(change) {
    state = readState(state);
    change(state);
    unlockStarter(state);
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // The game is still playable if browser storage is unavailable.
    }
    refreshHeader();
  }

  function refreshHeader() {
    byId("ticket-count").textContent = state.tickets;
    const free = starterTickets(state);
    byId("free-ticket-count").textContent = free;
    byId("free-ticket-wallet").hidden = !free;
    byId("crane-ticket-count").textContent = state.craneTickets;
    byId("crane-ticket-wallet").hidden = Boolean(free && !state.craneTickets);
    byId("owned-count").textContent = state.owned.length;
  }

  function setPage(next) {
    resetStick();
    page = next;
    renderRevision++;
    document.body.dataset.screen = next;
    const active = ["play", "gacha", "reveal", "crane", "crane-entry", "prize", "starter"].includes(next)
      ? "play"
      : ["collection", "character"].includes(next) ? "collection" : "home";
    document.querySelectorAll("[data-tab]").forEach(button => {
      if (button.dataset.tab === active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    refreshHeader();
  }

  function focusApp() {
    byId("app").focus({preventScroll: true});
    window.scrollTo({top: 0, behavior: "instant"});
  }

  function navigate(tab) {
    if (busy) return;
    if (page === "quiz" && !confirm("ここで やめて クイズを おわる？")) return;
    stopSpeech();
    state = readState(state);
    practiceToys = null;
    if (tab === "play") showPlay();
    else if (tab === "gacha") showGacha();
    else if (tab === "crane") openCrane();
    else if (tab === "collection") showCollection();
    else showTop();
    focusApp();
  }

  function art(character, className = "") {
    return `<img class="mascot-art ${className}" src="characters/${character.id}.webp" alt="" width="192" height="192" draggable="false">`;
  }

  function displayFigure(character, lit = true) {
    const lighting = lit ? ` style="--figure-image:url('characters/${character.id}.webp')"` : "";
    return `<span class="figure-stage">
      <span class="figure-pose${lit ? " figure-lit" : ""}"${lighting}>${art(character)}</span>
    </span>`;
  }

  function stars(character) {
    return `<span class="rarity" style="--rank-color:${rankColors[character.rank - 1]}" aria-label="ほし ${character.rank}">${"★".repeat(character.rank)}${"☆".repeat(5 - character.rank)}</span>`;
  }

  function homeIntro(total) {
    const companion = roster.get(state.companion);
    const free = starterTickets(state);
    return `<section class="home-hero">
      <div class="hero-copy">
        <h2>クイズで あそぼう！</h2>
        ${total ? `<div class="hero-ticket-bubble">
          <p>ガチャ券を あつめよう♪</p>
          <dl class="ticket-guide">
            <div><dt>さいごまで</dt><dd>1枚</dd></div>
            <div><dt>${ticketBonusGoal(total)}問 せいかい</dt><dd>2枚</dd></div>
            <div><dt>${ticketTopGoal(total)}問 せいかい</dt><dd>3枚</dd></div>
          </dl>
        </div>` : ""}
      </div>
      <div class="hero-mascot">
        ${companion ? `${displayFigure(companion)}
          <div class="hero-name"><span>あいぼう</span><strong>${companion.name}</strong></div>`
          : '<span class="figure-stage figure-stage-empty" aria-hidden="true"></span>'}
      </div>
    </section>
    ${free || !companion ? `<button class="secondary home-prize" onclick="arcade.navigate('${free || state.tickets ? "gacha" : "play"}')">${free ? "無料ガチャを ひく（のこり " + free + "回）" : !state.tickets ? "あそびばへ" : "ガチャで あいぼうを みつける"} <span aria-hidden="true">›</span></button>` : ""}`;
  }

  function companionLine(message, mood = "", fallback = null) {
    const companion = roster.get(state.companion) || fallback;
    if (!companion) return "";
    return `<aside class="companion-line ${mood}" style="--character-color:${companion.color}">
      ${art(companion)}<p><strong>${companion.name}</strong><span>${message}</span></p>
    </aside>`;
  }

  function machineWithBuddy(scene, message = "", coach = false) {
    const companion = roster.get(state.companion);
    if (!companion) return scene;
    return `<div class="machine-with-buddy">
      <div class="machine-scene">${scene}</div>
      <aside class="machine-buddy" style="--character-color:${companion.color}" aria-label="あいぼう ${companion.name}">
        <div class="machine-buddy-speech" role="status"><p id="machine-buddy-line" ${message ? "" : "hidden"}>${message}</p></div>
        <div class="machine-buddy-figure">${art(companion)}</div>
        <strong class="machine-buddy-name">${companion.name}</strong>
        ${coach ? '<button class="secondary buddy-help" type="button" aria-label="あいぼうに きく" onclick="arcade.coachCrane()">ヒント</button>' : ""}
      </aside>
    </div>`;
  }

  function speakMachineBuddy(message) {
    const bubble = byId("machine-buddy-line");
    if (!bubble) return false;
    bubble.textContent = message;
    bubble.hidden = false;
    return true;
  }

  function rewardCompanion(tickets, perfect) {
    return companionLine(
      `${perfect ? "まんてん！ " : ""}ガチャ券を ${tickets}枚 ゲットしたよ！`,
      "cheer ticket-reward",
      roster.get("mofumaru")
    );
  }

  function roundGuests(count) {
    state = readState(state);
    const guestPool = characters.filter(character => character.id !== state.companion);
    const guests = Array.from({length: count}, (_, index) => guestPool[(state.guest + index) % guestPool.length]);
    update(save => { save.guest = (save.guest + count) % guestPool.length; });
    lastAction = -1;
    return guests;
  }

  function speaker(character, hintMarkup) {
    return `<div class="speaker" style="--character-color:${character.color}">
      <div class="speaker-portrait">${art(character)}<span>${character.name}</span></div>
      ${hintMarkup}
    </div>`;
  }

  function react(guest) {
    const character = roster.get(state.companion) || guest;
    const available = actions.slice(0, state.companion ? character.rank : 1).map((_, index) => index);
    const candidates = available.length > 1 ? available.filter(index => index !== lastAction) : available;
    lastAction = candidates[Math.floor(Math.random() * candidates.length)];
    const layer = byId("reaction");
    if (layer) {
      layer.style.setProperty("--character-color", character.color);
      layer.innerHTML = effect(character, lastAction, true);
      const celebration = layer.firstElementChild;
      celebration.addEventListener("animationend", event => {
        if (event.target === celebration) celebration.remove();
      });
    }
  }

  function effect(character, index, inQuiz = false) {
    const action = actions[index];
    const finale = character.finale || "";
    const particleCount = action === "finale" ? (inQuiz ? 32 : 24) : action === "stamp" ? (inQuiz ? 20 : 10) : inQuiz ? 12 : 3;
    const particles = Array.from({length: particleCount}, (_, i) => {
      const angle = (i * 360 / particleCount) * Math.PI / 180;
      const distance = (inQuiz ? 93 : 74) + i % 4 * 13;
      return `<i style="--dx:${Math.round(Math.cos(angle) * distance)}px;--dy:${Math.round(Math.sin(angle) * distance)}px;--delay:${i % 8 * 35}ms;--spark:hsl(${i * 33} 100% 72%)">${i % 3 === 0 ? "✦" : "✧"}</i>`;
    }).join("");
    return `<div class="effect ${action} ${finale}" aria-hidden="true"><span class="pulse"></span>
      ${art(character)}<span class="particles">${particles}</span>
      ${action === "wink" ? '<span class="wink-spark">✦</span>' : ""}
      ${action === "stamp" ? '<strong class="neon-stamp">★ せいかい！</strong>' : ""}
      ${action === "finale" ? `<strong class="neon-stamp">${character.name} ★★★★★</strong>` : ""}
    </div>`;
  }

  const ticketBonusGoal = total => Math.min(6, total);
  const ticketTopGoal = total => Math.min(8, total);

  function finishQuiz(level, hard, score, correct, total) {
    const tickets = correct >= ticketTopGoal(total) ? 3 : correct >= ticketBonusGoal(total) ? 2 : 1;
    update(save => {
      if (level === 5 && hard) save.orderedHardBest = Math.max(save.orderedHardBest, score);
      save.tickets += tickets;
    });
    return tickets;
  }

  const starterFloor = save => save.starter.unlocked ? save.starter.queue : [];
  const visibleGachaCount = save => cabinetLimit - starterFloor(save).length;
  const ticketedFloor = save => [...starterFloor(save), ...save.gachaQueue.slice(0, visibleGachaCount(save))];

  function showPlay() {
    const freeDraws = starterTickets(state);
    const prizes = state.starter.queue.length + state.gachaQueue.length;
    const gachaStatus = freeDraws ? `無料 あと${freeDraws}回` : "クレーン券 1〜3枚つき";
    const craneStatus = state.pending || state.craneArmed ? "プレイの つづき"
      : state.starter.queue.length ? `無料ガチャの 景品 ${state.starter.queue.length}体`
      : prizes ? `クレーン券 ${state.craneTickets}枚` : "れんしゅう 無料";
    setPage("play");
    byId("app").innerHTML = `<section class="arcade-panel play-panel">
      <h2>あそびば</h2>
      <div class="play-choices">
        <button type="button" class="play-choice" onclick="arcade.navigate('gacha')">
          <span class="play-choice-art" aria-hidden="true"><img src="arcade-art/gacha.webp" alt="" width="540" height="540"></span>
          <strong>ガチャ</strong><small>${gachaStatus}</small>
        </button>
        <button type="button" class="play-choice" onclick="arcade.navigate('crane')">
          <span class="play-choice-art crane-choice-art" aria-hidden="true"><img src="arcade-art/crane.webp?v=5" alt="" width="540" height="567"><span></span></span>
          <strong>UFOキャッチャー</strong><small>${craneStatus}</small>
        </button>
      </div>
    </section>`;
  }

  function showGacha() {
    const freeDraws = starterTickets(state);
    const cabinetFull = state.gachaQueue.length >= gachaQueueLimit;
    setPage("gacha");
    const complete = state.owned.length === characters.length;
    byId("app").innerHTML = `<section class="arcade-panel play-panel">
      <h2>${freeDraws ? "はじめての 無料ガチャ" : "ガチャ"}</h2>
      ${machineWithBuddy(`<div class="gacha-machine" aria-hidden="true">
        <img src="arcade-art/gacha.webp" width="540" height="540" alt="">
        <span class="gacha-knob"></span><span class="capsule gacha-dispense"></span>
      </div>`)}
      <p>${freeDraws ? "でた キャラを クレーン台に ならべるよ。" : "キャラの 景品と、クレーン券が ランダムで 1〜3枚 出るよ。"}</p>
      ${!freeDraws && complete ? '<p>30体 コンプリート！</p>' : ""}
      ${freeDraws ? `<button class="go" onclick="arcade.drawPrize()">無料ガチャを まわす <small>のこり ${freeDraws}回</small></button>`
        : cabinetFull ? '<p>待っている 景品が いっぱいだよ。クレーンで ねらってみよう。</p><button class="go" onclick="arcade.navigate(\'crane\')">UFOキャッチャーへ</button>'
        : state.tickets ? '<button class="go" onclick="arcade.drawPrize()">ガチャを まわす <small>ガチャ券 1枚</small></button>'
        : '<p class="empty-note">クイズを さいごまで あそんで ガチャ券を もらおう。</p><button class="go" onclick="arcade.navigate(\'home\')">クイズへ</button>'}
      <details class="gacha-rates" open>
        <summary>レア度と 出現率</summary>
        <table>
          <thead><tr><th scope="col">レア度</th><th scope="col">キャラ数</th><th scope="col">ランク合計</th><th scope="col">1体あたり</th></tr></thead>
          <tbody>${[...gachaRanks].reverse().map(({rank, count, weight}) => `<tr>
            <th scope="row">${stars({rank})}</th><td>${count}体</td>
            <td>${gachaPercent.format(count * weight / gachaWeight)}</td><td>${gachaPercent.format(weight / gachaWeight)}</td>
          </tr>`).join("")}</tbody>
        </table>
        <p>1回ごとの 出現率。持っている キャラも 出るよ。</p>
      </details>
    </section>`;
  }

  async function drawPrize(replayCost) {
    const replaying = page === "reveal" && (replayCost === 0 || replayCost === 1);
    if (busy || (page !== "gacha" && !replaying)) return;
    if (replaying) {
      state = readState(state);
      showGacha();
      focusApp();
    }
    let prize = null;
    let starterDraw = 0;
    let craneReward = 0;
    update(save => {
      const free = starterTickets(save) > 0;
      if (replaying && replayCost !== Number(!free)) return;
      if (!free && (!save.tickets || save.gachaQueue.length >= gachaQueueLimit)) return;
      let roll = Math.random() * gachaWeight;
      prize = characters.find(character => (roll -= weights[character.rank - 1]) < 0) || characters.at(-1);
      const occupied = [...save.starter.queue, ...save.gachaQueue.slice(0, visibleGachaCount(save))];
      if (free && save.pending) occupied.push(save.pending);
      const placed = placeCabinetPrize(prize.id, occupied);
      if (free) {
        save.starter.queue.push(placed);
        starterDraw = ++save.starter.drawn;
      } else {
        save.tickets--;
        craneReward = 1 + Math.floor(Math.random() * 3);
        save.craneTickets += craneReward;
        save.gachaQueue.push(placed);
      }
    });
    if (!prize) return showGacha();
    busy = true;
    const button = byId("app").querySelector(".go");
    button.disabled = true;
    document.querySelector(".gacha-machine").classList.add("spinning");
    speakMachineBuddy("いいのが でますように！");
    const quick = reduced.matches;
    arcadeAudio.play("capsule");
    await wait(quick ? 90 : 740);
    // The result is already saved. A halo can get stronger or weaker without changing it.
    const hintRoll = Math.random();
    const [prismatic, bright] = prize.rank >= 4 ? [.86, .99] : prize.rank >= 2 ? [.065, .80] : [.025, .23];
    const hint = hintRoll < prismatic ? "prismatic" : hintRoll < bright ? "bright" : "soft";
    byId("app").innerHTML = `<section class="arcade-panel reveal-panel capsule-tease" data-hint="${hint}" data-phase="waiting">
      <h2>カプセルが でたよ！</h2>
      ${machineWithBuddy(`<div class="capsule-stage" aria-hidden="true"><span class="capsule closed-capsule"><i></i><i></i></span></div>
        <p id="capsule-status" role="status">なにが 入ってるかな…</p>`, "どの キャラかな？")}
    </section>`;
    focusApp();
    const tease = document.querySelector(".capsule-tease");
    const status = byId("capsule-status");
    await wait(quick ? 90 : 600);
    tease.classList.add("is-glowing");
    tease.dataset.phase = "glow";
    status.textContent = {
      soft: "カプセルの すきまが 光った…",
      bright: "青むらさきの 光が もれてきた…",
      prismatic: "いろんな 色の 光が かさなった…"
    }[hint];
    speakMachineBuddy("わっ、光った！");
    arcadeAudio.play("hint-" + hint);
    await wait(quick ? 100 : hint === "prismatic" ? 1250 : 880);
    tease.dataset.phase = "hush";
    status.textContent = "あれ？ 光が 消えた…";
    await wait(quick ? 90 : 580);
    tease.dataset.phase = "charge";
    status.textContent = "もうすぐ 開くよ…！";
    arcadeAudio.play("gacha-charge");
    await wait(quick ? 90 : 750);
    tease.dataset.phase = "open";
    status.textContent = "カプセル オープン！";
    arcadeAudio.play("gacha-open");
    await wait(quick ? 50 : 370);
    setPage("reveal");
    const jackpot = craneReward === 3;
    const freeAgain = starterTickets(state) > 0;
    const canDrawAgain = freeAgain || (state.tickets > 0 && state.gachaQueue.length < gachaQueueLimit);
    byId("app").innerHTML = `<section class="arcade-panel reveal-panel rank-${prize.rank}" style="--rank-color:${rankColors[prize.rank - 1]}">
      <h2>カプセル オープン！</h2>
      ${machineWithBuddy(`<div class="reveal-art"><span class="capsule opened" aria-hidden="true"></span>${art(prize)}</div>`, "いっしょに とりに いこう！")}
      ${stars(prize)}<h3>${prize.name}</h3>
      ${ownershipBadge(prize.id)}
      <p>${starterDraw ? `クレーン台に ならべたよ！ ${starterDraw} / ${starterLimit}` : "クレーン台に とうじょう！"}</p>
      ${starterDraw ? "" : jackpot ? `<div class="jackpot-slot" role="status"><div class="crane-pass bonus" hidden>
        <span class="jackpot-tickets" aria-hidden="true"><i></i><i></i><i></i></span>
        <strong>大当たり！</strong><span>クレーン券 <b>3枚</b></span>
      </div></div>` : `<p class="crane-pass">✦ クレーン券 <strong>${craneReward}枚</strong></p>`}
      ${starterDraw ? `<button class="go" onclick="arcade.openStarter()">クレーン台を みる <span aria-hidden="true">›</span></button>`
        : `<button class="go" ${jackpot ? "disabled" : ""} onclick="arcade.navigate('crane')">UFOキャッチャーへ <span aria-hidden="true">›</span></button>`}
      <button class="secondary" ${jackpot ? "disabled" : ""} onclick="${canDrawAgain ? `arcade.drawPrize(${freeAgain ? 0 : 1})` : "arcade.navigate('gacha')"}">もう一回 ガチャ${canDrawAgain ? ` <small>${freeAgain ? "無料" : "ガチャ券 1枚"}</small>` : ""}</button>
    </section>`;
    const notes = [440, 550, 660, 770, 990].slice(0, prize.rank);
    notes.forEach((note, index) => setTimeout(() => beep(note, .14), index * 85));
    focusApp();
    if (jackpot) {
      await wait(quick ? 80 : 760);
      document.querySelector(".jackpot-slot .bonus").hidden = false;
      speakMachineBuddy("やったー！ 3枚だよ！");
      byId("app").querySelectorAll(".reveal-panel button").forEach(control => { control.disabled = false; });
      arcadeAudio.play("gacha-jackpot");
    }
    arcadeAudio.voiceLine("capsule", "だれが でたかな？");
    busy = false;
  }

  function ownershipBadge(id) {
    const count = state.copies[id] || 0;
    return count
      ? `<span class="ownership-badge owned">✓ ゲットずみ · ${count}体</span>`
      : '<span class="ownership-badge">✦ はじめて</span>';
  }

  function cabinetPlacement(id, [x,z], tilt) {
    return {
      id,
      x: x + Math.floor(Math.random() * 9) - 4,
      z: z + Math.floor(Math.random() * 9) - 4,
      tilt: tilt + Math.floor(Math.random() * 7) - 3
    };
  }

  function placeCabinetPrize(id, occupied) {
    const spots = craneSpots.map(spot => ({
      spot,
      space: Math.min(Infinity, ...occupied.map(toy => Math.hypot(spot[0] - toy.x, spot[1] - toy.z)))
    }));
    const open = spots.filter(candidate => candidate.space >= 28);
    const choices = open.length ? open : [spots.reduce((best, candidate) =>
      candidate.space > best.space ? candidate : best)];
    const {spot} = choices[Math.floor(Math.random() * choices.length)];
    const tilt = craneTilts[Math.floor(Math.random() * craneTilts.length)];
    return cabinetPlacement(id, spot, tilt);
  }

  function cabinetToys(queue) {
    return queue.map((prize, slot) => {
      const character = roster.get(prize.id);
      return `<div class="prize-toy set-prize" data-slot="${slot}" data-character="${prize.id}" data-x="${prize.x}" data-z="${prize.z}"
        style="--toy-tilt:${prize.tilt || 0}deg">${art(character)}</div>`;
    }).join("");
  }

  function positionCabinetToys(queue) {
    document.querySelectorAll(".set-prize").forEach(toy => {
      const prize = queue[Number(toy.dataset.slot)];
      pointToy(toy, prize.x, prize.z);
    });
  }

  function craneMechanism() {
    return `<div class="crane-lift" id="crane-lift" aria-hidden="true">
        <span class="crane-anchor"></span>
        <span class="crane-cable"></span>
        <div class="crane-claw"><span class="claw-model"></span></div>
      </div>`;
  }

  function showStarter(animateArrival = false) {
    const starter = state.starter;
    if (!starter?.queue.length) return showPlay();
    const finished = starter.drawn === starterLimit;
    setPage("starter");
    byId("app").innerHTML = `<section class="arcade-panel play-panel">
      <h2>UFOキャッチャー</h2>
      <p class="starter-progress">無料ガチャの 景品 ${starter.queue.length}体${finished ? "" : ` / ${starterLimit}体`}</p>
      ${machineWithBuddy(`<div class="crane-cabinet starter-cabinet" aria-label="ぬいぐるみが 前後左右に ならんだ クレーン台">
        <div class="crane-glass">
          ${craneMechanism()}
          ${cabinetToys(starter.queue)}
        </div>
      </div>`, animateArrival ? "台に ならんだね！" : "")}
      ${starter.unlocked ? '<button class="go" onclick="arcade.navigate(\'crane\')">この 景品を ねらう</button>'
      : !finished ? '<p>アームは まだ おやすみ。のこりの 無料ガチャを まわそう。</p><button class="go" onclick="arcade.navigate(\'gacha\')">無料ガチャへ</button>'
      : '<p>🔒 クイズを さいごまで あそぶと、この 景品を ねらえるよ。</p><button class="go" onclick="arcade.navigate(\'home\')">クイズへ</button>'}
      ${practiceEntry}
    </section>`;
    positionCabinetToys(starter.queue);
    pointLift(byId("crane-lift"), 50, 20);
    if (animateArrival) {
      const latest = document.querySelector(".set-prize:last-child");
      latest.classList.add("starter-arrival");
      latest.addEventListener("animationend", () => arcadeAudio.play("land"), {once: true});
    }
  }

  function exchangeCraneTicket() {
    if (busy || page !== "crane" || practiceToys) return;
    update(save => {
      if (save.pending || save.craneArmed || save.craneTickets || !save.tickets || !ticketedFloor(save).length) return;
      save.tickets--;
      save.craneTickets++;
    });
    if (!ticketedFloor(state).length && !state.pending) return openCrane();
    showCrane("クレーン券 1枚で アームを おろせるよ。", true);
    byId("crane-stick").focus({preventScroll: true});
  }

  const practiceEntry = '<button class="secondary practice-entry" type="button" onclick="arcade.startPractice()">クレーンの れんしゅう <small>無料</small></button>';
  const leavePractice = '<button class="secondary practice-exit" type="button" onclick="arcade.navigate(\'play\')">あそびばに もどる</button>';

  function openCrane() {
    if (state.pending || ticketedFloor(state).length) return showCrane();
    if (state.starter.queue.length) return showStarter();
    setPage("crane-entry");
    byId("app").innerHTML = `<section class="arcade-panel play-panel">
      <h2>UFOキャッチャー</h2>
      <p>台に 景品が ないよ。ガチャで 景品を 出そう。</p>
      <button class="go" onclick="arcade.navigate('gacha')">ガチャへ</button>
      ${practiceEntry}
    </section>`;
  }

  function startTicketedCrane() {
    if (busy || page !== "crane") return;
    const dialog = byId("crane-ticket-confirm");
    if (!dialog || dialog.open) return;
    dialog.returnValue = "";
    dialog.showModal();
  }

  function startPractice(reset = true) {
    if (busy) return;
    state = readState(state);
    if (reset) practiceRun = 0;
    if (reset || !practiceToys?.length) {
      const layouts = craneLayouts.filter(layout => layout !== previousPracticeLayout);
      const spots = layouts[Math.floor(Math.random() * layouts.length)];
      const picks = shuf(characters.filter(character => !previousPracticeCast.has(character.id)));
      const tilts = shuf(craneTilts);
      practiceToys = spots.map((spot, index) => ({
        ...cabinetPlacement(picks[index].id, spot, tilts[index]),
        misses: 0
      }));
      previousPracticeCast = new Set(practiceToys.map(toy => toy.id));
      previousPracticeLayout = spots;
    }
    showCrane();
    focusApp();
  }

  function queuedCraneToys(save) {
    return save.pending ? starterFloor(save) : ticketedFloor(save);
  }

  const craneDistance = toy => Math.hypot(craneAim.x - toy.x, craneAim.z - toy.z);
  const craneAssist = toy => Math.min(13, (toy.misses || 0) * 3);
  const sameToy = (a, b) => a && b && a.id === b.id && a.x === b.x && a.z === b.z && a.tilt === b.tilt;

  function aimedToy() {
    const toys = practiceToys || [...(state.pending ? [state.pending] : []), ...queuedCraneToys(state)];
    return toys.reduce((nearest, toy) => {
      const distance = craneDistance(toy);
      return distance < nearest.distance ? {toy,distance} : nearest;
    }, {toy: null, distance: Infinity}).toy;
  }

  function showCrane(message = "", keepAim = false, retry = false) {
    const practicing = Boolean(practiceToys);
    const pending = state.pending;
    const queue = practiceToys || queuedCraneToys(state);
    if (!practicing && !pending && !queue.length) return openCrane();
    const ticketed = !practicing && !pending;
    const needsTicket = ticketed && !state.craneArmed;
    const waiting = state.gachaQueue.length - visibleGachaCount(state);
    setPage("crane");
    if (!keepAim) craneAim = {x: 50, z: 50};
    byId("app").innerHTML = `<section class="arcade-panel play-panel crane-panel">
      <h2>${practicing ? "クレーンの れんしゅう" : "UFOキャッチャー"}</h2>
      <div class="target-name" id="crane-target-name">${practicing ? 'れんしゅう用の ぬいぐるみ <span class="practice-badge">クレーン券 0枚</span>' : ""}</div>
      ${!practicing && starterFloor(state).length ? `<p class="starter-progress">無料ガチャの 景品 ${starterFloor(state).length}体</p>` : ""}
      ${machineWithBuddy(`<div class="crane-cabinet" id="cabinet" ${practicing ? "data-practice" : pending ? `data-prize="${pending.id}" data-target-x="${pending.x}" data-target-z="${pending.z}"` : "data-ticketed"} aria-hidden="true">
        <div class="crane-glass">
          <span class="crane-chute"></span>
          ${cabinetToys(queue)}
          ${craneMechanism()}
          ${!practicing && pending ? `<div id="prize-toy" class="prize-toy" style="--toy-tilt:${pending.tilt || 0}deg">${art(roster.get(pending.id))}</div>` : ""}
          <div id="aim-marker" class="aim-marker"></div>
        </div>
      </div>`, retry ? "おしかったね！" : needsTicket ? "" : "がんばれ〜！", true)}
      <div class="crane-controls">
        <button id="crane-stick" class="crane-stick" type="button" aria-label="クレーンの スティック" aria-describedby="crane-stick-help" ${needsTicket ? "disabled" : ""}>
          <span class="stick-base" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
          <span class="stick-shaft" aria-hidden="true"></span><span class="stick-knob" aria-hidden="true"></span>
        </button>
        <button id="crane-drop" class="crane-drop" type="button" aria-label="アームを おろす" aria-describedby="crane-stick-help" onclick="arcade.drop()" ${needsTicket ? "disabled" : ""}>
          <span class="drop-socket" aria-hidden="true"><span class="drop-cap"></span></span>
        </button>
      </div>
      ${ticketed && state.craneArmed ? '<p class="crane-active-play">プレイ中 · アーム あと1回</p>' : ""}
      ${needsTicket && state.craneTickets ? `<button id="crane-start" class="go" type="button" onclick="arcade.startTicketedCrane()">${retry ? 'もう一回 ねらう <small>クレーン券 1枚</small>' : 'クレーン券を 使う'}</button>
        <dialog id="crane-ticket-confirm" aria-labelledby="crane-ticket-heading">
          <form method="dialog">
            <h3 id="crane-ticket-heading">クレーン券を 1枚 使う？</h3>
            <p>つかむ ボタンは 1回 おせるよ。<br>使うと 残り ${state.craneTickets - 1}枚。</p>
            <div><button class="secondary" value="cancel" autofocus>やめる</button><button class="go" value="use">1枚 使う</button></div>
          </form>
        </dialog>` : ""}
      <p id="crane-stick-help" class="crane-stick-help">${needsTicket ? "クレーン券を 使うと アームを うごかせるよ。" : 'スティックで いどう。まるい ボタンで キャッチ！<span class="sr-only">矢印キーでも 移動できます。</span>'}${pending && !practicing ? '<br>前からの 挑戦は 追加0枚。' : ""}</p>
      <p id="crane-message" class="crane-message" aria-live="polite">${message || (needsTicket ? "" : "光る まるを ぬいぐるみの 下に あわせよう。")}</p>
      ${ticketed && waiting > 0 ? `<p>台の うしろで 景品 ${waiting}体が 待っているよ。</p>` : ""}
      ${needsTicket && !state.craneTickets ? `<p>クレーン券が なくなったよ。景品は そのまま 残るよ。</p>
        <button class="go" onclick="arcade.navigate('gacha')">ガチャで クレーン券を ゲット</button>
        ${state.tickets ? '<button class="secondary" onclick="arcade.exchangeCraneTicket()">ガチャ券1枚を クレーン券1枚に かえる</button>' : ""}` : ""}
      ${!state.companion && practicing ? '<button class="secondary buddy-help" type="button" onclick="arcade.coachCrane()">ねらいの ヒント</button>' : ""}
      ${practicing ? leavePractice : practiceEntry}
    </section>`;
    if (!practicing && pending) pointToy(byId("prize-toy"), pending.x, pending.z);
    positionCabinetToys(queue);
    positionChute(document.querySelector(".crane-chute"));
    aim();
    bindStick(byId("crane-stick"));
    const dialog = byId("crane-ticket-confirm");
    dialog?.addEventListener("close", () => {
      if (dialog.returnValue !== "use" || busy || page !== "crane" || !dialog.isConnected) return;
      update(save => {
        if (save.pending || save.craneArmed || !save.craneTickets || !ticketedFloor(save).length) return;
        save.craneTickets--;
        save.craneArmed = true;
      });
      showCrane(state.craneArmed ? "スタート！ ぬいぐるみを ねらってね。" : "", true);
      byId("crane-stick")?.focus({preventScroll: true});
    });
  }

  // Camera used to render the cabinet in crane.webp. The lens, aspect ratio
  // and downward pitch apply equally to the floor and to the hanging crane.
  const cranePitch = 23 * Math.PI / 180;
  const craneSin = Math.sin(cranePitch);
  const craneCos = Math.cos(cranePitch);
  const craneLens = 1.68;
  const craneImageHeight = 1.05;
  const craneLensShift = .155;
  const craneChute = {left: -1.70, right: -.90, near: .29, far: 1.03};
  const craneSpeed = 32;
  const liftedHeight = 2.94;
  const grabbedHeight = 1.12;
  const blockedHeight = 1.86;

  function projectCranePosition(across, distanceFromFront, height) {
    const forward = 5.65 + distanceFromFront;
    const down = 4.05 - height;
    const depth = forward * craneCos + down * craneSin;
    const up = forward * craneSin - down * craneCos;
    return {
      x: 50 + 100 * craneLens * across / depth,
      y: 50 - 100 * (craneLens * up / depth - craneLensShift) / craneImageHeight,
      depth
    };
  }

  function projectCrane(x, z, height) {
    return projectCranePosition((x - 50) * .034, 3.65 - z * .0335, height);
  }

  function positionChute(element) {
    const near = projectCranePosition(craneChute.left, craneChute.near, 0);
    const far = projectCranePosition(craneChute.right, craneChute.far, 0);
    Object.assign(element.style, {
      left: near.x + "%",
      top: far.y + "%",
      width: (far.x - near.x) + "%",
      height: (near.y - far.y) + "%"
    });
  }

  function point(element, x, z) {
    const floor = projectCrane(x, z, 0);
    element.style.setProperty("--x", floor.x + "%");
    element.style.setProperty("--y", floor.y + "%");
    element.style.setProperty("--scale", 8.18 / floor.depth);
  }

  function pointToy(toy, x, z) {
    point(toy, x, z);
    toy.style.zIndex = 2 + Math.round(z);
  }

  function pointLift(lift, x, z, {raisedHeight = liftedHeight, loweredHeight = grabbedHeight} = {}) {
    const mount = projectCrane(x, z, 3.77);
    const raised = projectCrane(x, z, raisedHeight);
    const lowered = projectCrane(x, z, loweredHeight);
    for (const [name, position] of [["mount",mount], ["raised",raised], ["lowered",lowered]]) {
      lift.style.setProperty(`--${name}-x`, position.x + "%");
      lift.style.setProperty(`--${name}-y`, position.y + "%");
    }
    lift.style.setProperty("--raised-zoom", 8.16 / raised.depth);
    lift.style.setProperty("--lowered-zoom", 8.16 / lowered.depth);
  }

  const clampCrane = value => Math.max(0, Math.min(100, value));

  function aim() {
    const {x, z} = craneAim;
    const marker = byId("aim-marker");
    const nearest = aimedToy();
    const distance = craneDistance(nearest);
    const assist = craneAssist(nearest);
    point(marker, x, z);
    pointLift(byId("crane-lift"), x, z);
    if (!practiceToys) showCraneTarget(distance <= 23 + assist ? nearest : state.pending || nearest);
  }

  function showCraneTarget(target) {
    const label = byId("crane-target-name");
    if (label.dataset.character === target.id) return;
    label.dataset.character = target.id;
    const character = roster.get(target.id);
    label.innerHTML = `${character.name} ${stars(character)} ${ownershipBadge(character.id)}`;
  }

  function moveCrane(dx, dz) {
    if (byId("crane-stick")?.disabled) return;
    craneAim = {x: clampCrane(craneAim.x + dx), z: clampCrane(craneAim.z + dz)};
    aim();
  }

  function resetStick() {
    cancelAnimationFrame(stickFrame);
    stickFrame = 0;
    stickMove = null;
    const stick = byId("crane-stick");
    if (stick) {
      stick.style.removeProperty("--stick-x");
      stick.style.removeProperty("--stick-y");
      stick.style.removeProperty("--stick-tilt");
    }
  }

  function bindStick(stick) {
    const directions = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
    let pointer = null;
    let origin;
    let lastTime = 0;
    function frame(time) {
      if (!stickMove || busy || page !== "crane" || !stick.isConnected) return resetStick();
      const dt = Math.min(.032, (time - lastTime) / 1000);
      lastTime = time;
      const tilt = Math.hypot(stickMove.x, stickMove.z);
      if (tilt > .15) moveCrane(stickMove.x / tilt * craneSpeed * dt, stickMove.z / tilt * craneSpeed * dt);
      stickFrame = requestAnimationFrame(frame);
    }
    function tilt(event) {
      const x = (event.clientX - origin.x) / origin.range;
      const z = (event.clientY - origin.y) / origin.range;
      const scale = Math.max(1, Math.hypot(x, z));
      stickMove = {x: x / scale, z: z / scale};
      const tipX = stickMove.x * 23;
      const tipY = stickMove.z * 18;
      stick.style.setProperty("--stick-x", `${tipX}px`);
      stick.style.setProperty("--stick-y", `${tipY}px`);
      stick.style.setProperty("--stick-tilt", `${-Math.atan2(tipX, 43 - tipY)}rad`);
    }
    stick.addEventListener("pointerdown", event => {
      if (busy || pointer !== null || event.button !== 0) return;
      pointer = event.pointerId;
      const bounds = stick.getBoundingClientRect();
      const grabbedKnob = event.target.closest(".stick-knob, .stick-shaft");
      origin = {
        x: grabbedKnob ? event.clientX : bounds.left + bounds.width / 2,
        y: grabbedKnob ? event.clientY : bounds.top + bounds.height / 2,
        range: bounds.width * .3
      };
      stick.setPointerCapture(pointer);
      tilt(event);
      lastTime = performance.now();
      stickFrame = requestAnimationFrame(frame);
    });
    stick.addEventListener("pointermove", event => {
      if (!busy && event.pointerId === pointer) tilt(event);
    });
    for (const signal of ["pointerup", "pointercancel", "lostpointercapture"]) {
      stick.addEventListener(signal, event => {
        if (event.pointerId !== pointer) return;
        pointer = null;
        resetStick();
      });
    }
    stick.addEventListener("keydown", event => {
      const direction = directions[event.key];
      if (!direction || busy) return;
      event.preventDefault();
      const step = event.shiftKey ? 1 : 4;
      moveCrane(direction[0] * step, direction[1] * step);
    });
  }

  function coachCrane() {
    if (busy || page !== "crane" || (!practiceToys && !state.companion)) return;
    const target = aimedToy();
    if (!target) return;
    const dx = target.x - craneAim.x;
    const dz = target.z - craneAim.z;
    const horizontal = dx > 0 ? "みぎ" : "ひだり";
    const depth = dz > 0 ? "てまえ" : "おく";
    const message = Math.hypot(dx, dz) <= 6
      ? "いい いちだよ！ ここで おろしてみよう。"
      : `もうすこし ${Math.abs(dx) >= Math.abs(dz) ? horizontal : depth}に うごかしてみよう。`;
    if (!speakMachineBuddy(message)) byId("crane-message").textContent = message;
  }

  function carryToy(toy, claw, glass) {
    const floor = glass.getBoundingClientRect();
    const grip = claw.getBoundingClientRect();
    const layout = getComputedStyle(toy);
    // Reparent the floor anchor, keeping the same layout width and transform.
    const left = floor.left + parseFloat(layout.left) - grip.left;
    const top = floor.top + parseFloat(layout.top) - grip.top;
    const width = layout.width;
    toy.classList.add("carried");
    toy.style.removeProperty("z-index");
    Object.assign(toy.style, {left: `${left}px`, top: `${top}px`, width});
    claw.append(toy);
  }

  function craneOutcome(aim, target, neighbors) {
    const distance = Math.hypot(aim.x - target.x, aim.z - target.z);
    const assist = craneAssist(target);
    const attempt = Math.min(target.misses || 0, 2);
    if (distance <= 9 + assist) return Math.random() < [.75, .90, .98][attempt] ? "catch" : "grip-slip";
    if (distance > 23 + assist) return "miss";
    const alongWall = aim.x < 10 || aim.x > 90 || aim.z < 8 || aim.z > 93;
    const nearAnotherToy = neighbors.some(toy => toy !== target && Math.hypot(aim.x - toy.x, aim.z - toy.z) < 17);
    if (alongWall || nearAnotherToy) return "blocked";
    if (distance <= 16 && Math.random() < [.45, .75, .95][attempt]) return "catch";
    if (distance > 16 + assist) return "lift-slip";
    return "balance-slip";
  }

  function registerCatch(save, target) {
    if (!save.owned.includes(target.id)) save.owned.push(target.id);
    save.copies[target.id] = (save.copies[target.id] || 0) + 1;
    if (!target.misses) save.firstGrabs++;
  }

  function removeTicketedPrize(save, slot) {
    const starterCount = starterFloor(save).length;
    const previouslyVisible = visibleGachaCount(save);
    if (slot < starterCount) save.starter.queue.splice(slot, 1);
    else save.gachaQueue.splice(slot - starterCount, 1);
    const newSlot = slot < starterCount ? previouslyVisible : previouslyVisible - 1;
    const arriving = save.gachaQueue[newSlot];
    if (arriving) {
      const occupied = [...starterFloor(save), ...save.gachaQueue.slice(0, newSlot)];
      Object.assign(arriving, placeCabinetPrize(arriving.id, occupied));
    }
  }

  async function dropToy(toy, glass, destination, duration) {
    const start = toy.getBoundingClientRect();
    toy.classList.remove("carried");
    toy.style.removeProperty("top");
    toy.style.removeProperty("left");
    toy.style.removeProperty("width");
    glass.append(toy);
    pointToy(toy, destination.x, destination.z);
    const end = toy.getBoundingClientRect();
    await toy.animate([
      {translate: `${start.left - end.left}px ${start.top - end.top}px`, rotate: "-10deg"},
      {translate: "0 0", rotate: "8deg", offset: .78},
      {translate: "0 -5px", rotate: "-3deg", offset: .89},
      {translate: "0 0", rotate: "0deg"}
    ], {duration, easing: "ease-in"}).finished;
    arcadeAudio.play("land");
  }

  async function drop() {
    if (busy || page !== "crane") return;
    state = readState(state);
    const practicing = Boolean(practiceToys);
    const pending = state.pending;
    const ticketed = !practicing && !pending;
    const cabinet = byId("cabinet");
    const rendered = cabinet.dataset;
    if (!practicing && (ticketed ? !("ticketed" in rendered) : pending.id !== rendered.prize ||
        pending.x !== Number(rendered.targetX) || pending.z !== Number(rendered.targetZ))) {
      openCrane();
      focusApp();
      return;
    }
    const queue = practiceToys || queuedCraneToys(state);
    const target = aimedToy();
    if (!target) return openCrane();
    const button = byId("crane-drop");
    const glass = cabinet.querySelector(".crane-glass");
    const lift = byId("crane-lift");
    const claw = lift.querySelector(".crane-claw");
    const chute = cabinet.querySelector(".crane-chute");
    const feedback = byId("crane-message");
    const slot = queue.indexOf(target);
    const toy = slot >= 0 ? glass.querySelector(`.set-prize[data-slot="${slot}"]`) : byId("prize-toy");
    if (!toy || (slot >= 0 && (toy.dataset.character !== target.id ||
        Number(toy.dataset.x) !== target.x || Number(toy.dataset.z) !== target.z))) {
      showCrane("景品の 位置が 変わったよ。もう一度 ねらってね。", true);
      return;
    }
    const start = craneAim;
    if (ticketed) {
      let spent = false;
      update(save => {
        const renderedToy = ticketedFloor(save)[slot];
        if (save.pending || !save.craneArmed || !sameToy(renderedToy, target) || renderedToy.misses !== target.misses) return;
        delete save.craneArmed;
        spent = true;
      });
      if (!spent) return showCrane("クレーン台を 見直したよ。", true);
    }
    const neighbors = pending && !practicing ? [pending, ...queue] : queue;
    const outcome = craneOutcome(start, target, neighbors);
    const caught = outcome === "catch";
    const slipping = outcome === "lift-slip" || outcome === "balance-slip" || outcome === "grip-slip";
    const lowerHeight = outcome === "blocked" ? blockedHeight : grabbedHeight;
    const raiseHeight = outcome === "lift-slip" ? 1.53 : slipping ? 2.27 : liftedHeight;
    const finish = {
      x: 50 + (craneChute.left + craneChute.right) / (2 * .034),
      z: (3.65 - (craneChute.near + craneChute.far) / 2) / .0335
    };
    const quick = reduced.matches;
    const verticalDuration = height => quick ? 90 : Math.round(1480 * height / (liftedHeight - grabbedHeight));
    const lowerTime = verticalDuration(liftedHeight - lowerHeight);
    const liftTime = verticalDuration(raiseHeight - lowerHeight);
    const gripTime = quick ? 70 : 390;
    const controls = [byId("crane-stick"), button, ...document.querySelectorAll("[data-tab], .buddy-help, .practice-entry, .practice-exit")];
    let destination = {x: target.x, z: target.z};
    let registered = false;
    stopSpeech();
    resetStick();
    busy = true;
    controls.forEach(control => { control.disabled = true; });
    cabinet.style.setProperty("--crane-motion", lowerTime + "ms");
    if (outcome === "blocked") pointLift(lift, start.x, start.z, {loweredHeight: lowerHeight});
    cabinet.dataset.phase = "lower";
    feedback.textContent = "アームが おりるよ…";
    speakMachineBuddy("つかめるかな…？");
    cabinet.classList.add("dropping");
    arcadeAudio.play("lower", lowerTime / 1000);
    try {
      await wait(lowerTime);
      cabinet.classList.add("grip");
      arcadeAudio.play("grip");
      if (caught || slipping) carryToy(toy, claw, glass);
      await wait(gripTime);
      cabinet.style.setProperty("--crane-motion", liftTime + "ms");
      if (slipping) pointLift(lift, start.x, start.z, {raisedHeight: raiseHeight});
      cabinet.classList.remove("dropping");
      cabinet.dataset.phase = "lift";
      feedback.textContent = "アームが あがるよ…";
      arcadeAudio.play("lift", liftTime / 1000);
      await wait(liftTime);
      if (caught) {
        const travelTime = quick ? 90 : Math.max(120, Math.hypot(finish.x - start.x, finish.z - start.z) / craneSpeed * 1000);
        cabinet.style.setProperty("--crane-motion", travelTime + "ms");
        cabinet.classList.add("to-chute");
        cabinet.dataset.phase = "travel";
        feedback.textContent = "取り出し口へ はこんでるよ…";
        pointLift(lift, finish.x, finish.z);
        arcadeAudio.play("travel", travelTime / 1000);
        await wait(travelTime);
      }

      if (caught) {
        cabinet.dataset.phase = "release-ready";
        feedback.textContent = "取り出し口に ついたよ…";
        await wait(quick ? 70 : 410);
      } else if (slipping) {
        cabinet.dataset.phase = "slipping";
        cabinet.classList.add("slipping");
        const offBalance = outcome === "balance-slip";
        const lean = (start.x < target.x ? 1 : -1) * (offBalance ? 16 : 5);
        feedback.textContent = offBalance ? "あっ、持ち上げたら かたむいた…！" : "少し ういたけど、アームが ゆるんだ…！";
        await toy.animate(
          [{rotate: "0deg"}, {rotate: lean + "deg"}],
          {duration: quick ? 60 : 380, easing: "ease-in-out", fill: "forwards"}
        ).finished;
        if (offBalance) {
          const dx = target.x - start.x;
          const dz = target.z - start.z;
          const roll = 7 / Math.hypot(dx, dz);
          destination = {
            x: Math.min(93, Math.max(8, target.x + dx * roll)),
            z: Math.min(93, Math.max(7, target.z + dz * roll))
          };
        }
      }
      cabinet.classList.remove("grip", "slipping");
      cabinet.dataset.phase = outcome;
      if (caught) {
        const item = toy.getBoundingClientRect();
        const dropDistance = Math.max(36, chute.getBoundingClientRect().bottom - item.bottom + item.height * .22);
        await toy.animate([
          {translate: "0 0", scale: 1, opacity: 1},
          {translate: `0 ${dropDistance * .63}px`, scale: .96, opacity: 1, offset: .64},
          {translate: `0 ${dropDistance}px`, scale: .81, opacity: 0}
        ], {duration: quick ? 70 : 340, easing: "ease-in", fill: "forwards"}).finished;
        arcadeAudio.play("land");
      } else if (slipping) {
        await dropToy(toy, glass, destination, quick ? 70 : 390);
      }

      if (practicing) {
        if (caught) {
          practiceToys.splice(slot, 1);
          if (target.misses === 0) practiceRun++;
          update(save => {
            save.practiceStreak = Math.max(save.practiceStreak, practiceRun);
          });
          registered = true;
        } else {
          practiceRun = 0;
          Object.assign(target, destination);
          target.misses++;
        }
      } else {
        update(save => {
          if (ticketed) {
            const savedTarget = ticketedFloor(save)[slot];
            if (!sameToy(savedTarget, target) || savedTarget.misses !== target.misses) return;
            if (caught) {
              registerCatch(save, savedTarget);
              removeTicketedPrize(save, slot);
              registered = true;
            } else if (outcome !== "miss") {
              Object.assign(savedTarget, destination);
              savedTarget.misses = (savedTarget.misses || 0) + 1;
            }
            return;
          }
          if (!sameToy(save.pending, pending) || save.pending.misses !== pending.misses ||
              (slot >= 0 && !sameToy(queuedCraneToys(save)[slot], target))) return;
          if (slot >= 0 && outcome !== "miss") {
            // Keep the original prize on the floor if the player grabs a different one.
            const {id, x, z, tilt} = save.pending;
            save.starter.queue[slot] = {id, x, z, tilt};
            save.pending = {...target, misses: 0};
          }
          if (caught) {
            registerCatch(save, save.pending);
            save.pending = null;
            registered = true;
          } else if (slot < 0 || outcome !== "miss") {
            Object.assign(save.pending, destination);
            save.pending.misses++;
          }
        });
      }
      if (caught && registered) {
        feedback.textContent = "入った！ ナイス キャッチ！";
        speakMachineBuddy("やったー！");
        cabinet.classList.add("crane-won");
        [523, 659, 784, 1047].forEach((note, index) => setTimeout(() => beep(note, .16), index * 90));
        await wait(quick ? 65 : 460);
      }
    } finally {
      busy = false;
      controls.forEach(control => { control.disabled = false; });
    }

    if (caught && registered) {
      if (practicing) {
        setPage("prize");
        const result = target.misses === 0 ? `いっぱつキャッチ ${practiceRun}れんぞく！` : "つかめたよ！";
        byId("app").innerHTML = `<section class="arcade-panel prize-panel"><h2>${result}</h2>
          ${machineWithBuddy(`<div class="prize-display" style="--character-color:${roster.get(target.id).color}">${art(roster.get(target.id))}</div>`, "ナイス キャッチ！")}
          <p>れんしゅうの ベスト　いっぱつキャッチ ${state.practiceStreak}れんぞく</p>
          <p>ずかんの キャラは 本番の クレーンで あつめよう。</p>
          <button class="go" onclick="arcade.startPractice(false)">${practiceToys.length ? "つづけて れんしゅう" : "ぬいぐるみを ならべなおす"}</button>
          ${leavePractice}</section>`;
      } else {
        showPrize(roster.get(target.id));
        arcadeAudio.voiceLine("catch", "つかまえた！");
      }
      focusApp();
    } else if (!caught && (practicing || state.pending || ticketedFloor(state).length)) {
      const lines = craneRetryLines[outcome];
      const choices = lines.map((_, index) => index).filter(index => index !== lastCraneRetry.get(outcome));
      const index = choices[Math.floor(Math.random() * choices.length)];
      lastCraneRetry.set(outcome, index);
      showCrane(lines[index], true, true);
      byId("cabinet").dataset.lastOutcome = outcome;
      if (outcome === "grip-slip") say(lines[index]);
      else arcadeAudio.voiceLine(`retry-${outcome}-${index + 1}`, lines[index]);
      (byId("crane-start") || byId("crane-stick")).focus({preventScroll: true});
    } else {
      showPlay();
    }
  }

  function showPrize(character) {
    setPage("prize");
    byId("app").innerHTML = `<section class="arcade-panel prize-panel">
      <h2>ゲット！</h2>
      ${machineWithBuddy(`<div class="prize-display" style="--character-color:${character.color}">${effect(character, character.rank - 1)}</div>`, "つかまえたね！")}
      ${stars(character)}<h3>${character.name}</h3>
      <p>${state.copies[character.id] > 1 ? `この キャラは ${state.copies[character.id]}体目！` : "ずかんに とうろくしたよ。"}</p>
      <button class="go" onclick="arcade.navigate('crane')">もう一回 クレーン</button>
      <button class="secondary" onclick="arcade.equip('${character.id}', true)">あいぼうに する</button>
      <button class="secondary" onclick="arcade.openCharacter('${character.id}')">ずかんで みる</button>
    </section>`;
  }

  function showCollection() {
    setPage("collection");
    byId("app").innerHTML = `<section class="arcade-panel collection-panel">
      <div class="collection-heading"><h2>キャラずかん</h2><span>${state.owned.length} / ${characters.length}</span></div>
      <div class="collection-grid">${characters.map((character, index) => {
        const owned = state.owned.includes(character.id);
        if (!owned) return `<div class="collection-card locked" aria-label="${index + 1} みはっけん">
          <span class="card-index">${String(index + 1).padStart(2, "0")}</span>${displayFigure(character, false)}<strong>？？？</strong>${stars(character)}
        </div>`;
        return `<button class="collection-card" style="--display-light:${rankColors[character.rank - 1]}" onclick="arcade.openCharacter('${character.id}')">
          <span class="card-index">${state.companion === character.id ? "あいぼう" : String(index + 1).padStart(2, "0")}</span>
          ${displayFigure(character)}<strong>${character.name}</strong>${stars(character)}
          <span class="collection-copies">${state.copies[character.id]}体</span>
        </button>`;
      }).join("")}</div>
      <details class="records" open>
        <summary>チャレンジきろく</summary>
        <ul>
          <li><span>ぜんキャラ コンプリート</span><b>${state.owned.length} / ${characters.length}</b></li>
          <li><span>★★★★★を あつめる</span><b>${state.owned.filter(id => roster.get(id).rank === 5).length} / 2</b></li>
          <li><span>あつめた キャラの 合計</span><b>${Object.values(state.copies).reduce((sum, count) => sum + count, 0)}体</b></li>
          <li><span>ずかんで えんしゅつを みる</span><b>${state.watched.length} / ${characters.length}</b></li>
        </ul>
      </details>
    </section>`;
  }

  function openCharacter(id) {
    if (!state.owned.includes(id)) return;
    const character = roster.get(id);
    const equipped = state.companion === id;
    setPage("character");
    byId("app").innerHTML = `<section class="arcade-panel character-panel">
      <button class="secondary back-link" onclick="arcade.navigate('collection')">‹ ずかんへ</button>
      <div class="character-display rank-${character.rank}" style="--character-color:${character.color};--display-light:${rankColors[character.rank - 1]}">${displayFigure(character)}</div>
      ${stars(character)}<h2>${character.name}</h2><p>ゲット ${state.copies[id]}体 · アクション ${character.rank}しゅるい</p>
      <button class="go" onclick="arcade.showActions('${id}')">えんしゅつを みる</button>
      <button class="secondary" ${equipped ? "disabled" : ""} onclick="arcade.equip('${id}')">${equipped ? "いまの あいぼう" : "あいぼうに する"}</button>
    </section>`;
    focusApp();
  }

  function equip(id, fromPrize = false) {
    update(save => { if (save.owned.includes(id)) save.companion = id; });
    if (state.companion !== id) return;
    if (fromPrize) {
      showTop();
      focusApp();
    } else {
      openCharacter(id);
    }
  }

  async function showActions(id) {
    if (!state.owned.includes(id)) return;
    const character = roster.get(id);
    const dialog = byId("showcase");
    const stage = byId("showcase-stage");
    const caption = byId("showcase-caption");
    const version = ++renderRevision;
    stage.style.setProperty("--character-color", character.color);
    dialog.showModal();
    for (let index = 0; index < character.rank && dialog.open && version === renderRevision; index++) {
      caption.textContent = `${character.name}　${index + 1} / ${character.rank}`;
      stage.innerHTML = effect(character, index);
      beep(440 + index * 110, .16);
      if (index === 0) arcadeAudio.voiceLine("show", "ショーの はじまり！");
      await wait(reduced.matches ? 650 : index === 4 ? 1900 : 890);
    }
    if (dialog.open && version === renderRevision) {
      update(save => {
        if (!save.watched.includes(id) && save.owned.includes(id)) save.watched.push(id);
      });
      caption.innerHTML = `${character.name}　${stars(character)}`;
      stage.innerHTML = art(character, "showcase-finish");
    }
  }

  byId("showcase").addEventListener("close", () => { renderRevision++; });
  window.addEventListener("storage", event => {
    if (event.key !== storageKey) return;
    state = readState(state);
    refreshHeader();
  });

  return {recordState: () => readState(state), canChangeRecord: () => !busy,
    setPage, navigate, homeIntro, roundGuests, speaker, react, finishQuiz, ticketBonusGoal, ticketTopGoal, rewardCompanion, coachCrane,
    drawPrize, startPractice, drop, exchangeCraneTicket, startTicketedCrane,
    openCharacter, equip, showActions,
    openStarter: () => { if (!busy && page === "reveal") { showStarter(true); focusApp(); } }};
})();
