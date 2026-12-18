const arcade = (() => {
  const storageKey = "3hq-arcade-v1";
  const roster = new Map(characters.map(character => [character.id, character]));
  const rankColors = ["#58cfff", "#73f7a6", "#ce9eff", "#ffda70", "#ff96e8"];
  const weights = [42, 28, 17, 9, 4];
  const actions = ["jump", "wink", "spin", "stamp", "finale"];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const byId = id => document.getElementById(id);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  let page = "home";
  let busy = false;
  let lastAction = -1;
  let practiceRun = 0;
  let practiceTarget = null;
  let state = readState({tickets: 1, owned: [], companion: null, pending: null, guest: 0, hardBest: 0, orderedHardBest: 0, firstGrabs: 0, practiceStreak: 0});
  let renderRevision = 0;

  function savedCount(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
  }

  function readState(fallback) {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      if (!saved || !Array.isArray(saved.owned)) return fallback;
      const owned = [...new Set(saved.owned.filter(id => roster.has(id)))];
      const pending = saved.pending && roster.has(saved.pending.id) && !owned.includes(saved.pending.id)
        && [saved.pending.x, saved.pending.z].every(value => Number.isFinite(value) && value >= 0 && value <= 100)
        ? {id: saved.pending.id, x: saved.pending.x, z: saved.pending.z, misses: savedCount(saved.pending.misses)}
        : null;
      return {
        tickets: Number.isSafeInteger(saved.tickets) && saved.tickets >= 0 ? saved.tickets : 1,
        owned,
        companion: owned.includes(saved.companion) ? saved.companion : null,
        pending,
        guest: savedCount(saved.guest),
        hardBest: savedCount(saved.hardBest),
        orderedHardBest: savedCount(saved.orderedHardBest),
        firstGrabs: savedCount(saved.firstGrabs),
        practiceStreak: savedCount(saved.practiceStreak)
      };
    } catch {
      return fallback;
    }
  }

  function update(change) {
    state = readState(state);
    change(state);
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // The game is still playable if browser storage is unavailable.
    }
    refreshHeader();
  }

  function refreshHeader() {
    byId("ticket-count").textContent = state.tickets;
    byId("owned-count").textContent = state.owned.length;
  }

  function setPage(next) {
    page = next;
    renderRevision++;
    document.body.dataset.screen = next;
    const active = ["gacha", "reveal", "crane", "prize"].includes(next)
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
    practiceTarget = null;
    if (tab === "play") showPlay();
    else if (tab === "collection") showCollection();
    else showTop();
    focusApp();
  }

  function art(character, className = "") {
    return `<img class="mascot-art ${className}" src="characters/${character.id}.webp" alt="" width="192" height="192" draggable="false">`;
  }

  function stars(character) {
    return `<span class="rarity" style="--rank-color:${rankColors[character.rank - 1]}" aria-label="ほし ${character.rank}">${"★".repeat(character.rank)}${"☆".repeat(5 - character.rank)}</span>`;
  }

  function homeIntro() {
    const companion = roster.get(state.companion);
    const feature = companion || roster.get("mofumaru");
    return `<section class="home-hero">
      <div class="hero-copy">
        <h2>クイズに挑戦！</h2>
        <p>3つの ヒントを ひらいて こたえよう。<br>さいごまで あそぶと チケット1まい！</p>
      </div>
      <div class="hero-mascot" style="--character-color:${feature.color}">${art(feature)}
        ${companion ? `<span>あいぼう：${companion.name}</span>` : ""}
      </div>
    </section>
    ${!companion ? `<button class="secondary home-prize" onclick="arcade.navigate('play')">${state.pending || !state.tickets ? "あそびばへ" : "ガチャで あいぼうを みつける"} <span aria-hidden="true">›</span></button>` : ""}`;
  }

  function roundGuests(count) {
    state = readState(state);
    const guestPool = characters.filter(character => character.id !== state.companion);
    const guests = Array.from({length: count}, (_, index) => guestPool[(state.guest + index) % guestPool.length]);
    update(save => { save.guest = (save.guest + count) % guestPool.length; });
    lastAction = -1;
    return guests;
  }

  function speaker(character, hint) {
    return `<div class="speaker" style="--character-color:${character.color}">
      <div class="speaker-portrait">${art(character)}<span>${character.name}</span></div>
      <div class="h speaking"><i>ヒント 1</i><span>${hint}</span></div>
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
      layer.innerHTML = effect(character, lastAction);
    }
  }

  function effect(character, index) {
    const action = actions[index];
    const finale = character.finale || "";
    const particleCount = action === "finale" ? 24 : action === "stamp" ? 10 : 3;
    const particles = Array.from({length: particleCount}, (_, i) => {
      const angle = (i * 360 / particleCount) * Math.PI / 180;
      const distance = 74 + i % 4 * 13;
      return `<i style="--dx:${Math.round(Math.cos(angle) * distance)}px;--dy:${Math.round(Math.sin(angle) * distance)}px;--delay:${i % 8 * 35}ms;--spark:hsl(${i * 33} 100% 72%)">${i % 3 === 0 ? "✦" : "✧"}</i>`;
    }).join("");
    return `<div class="effect ${action} ${finale}" aria-hidden="true"><span class="pulse"></span>
      ${art(character)}<span class="particles">${particles}</span>
      ${action === "wink" ? '<span class="wink-spark">✦</span>' : ""}
      ${action === "stamp" ? '<strong class="neon-stamp">★ せいかい！</strong>' : ""}
      ${action === "finale" ? `<strong class="neon-stamp">${character.name} ★★★★★</strong>` : ""}
    </div>`;
  }

  function finishQuiz(level, hard, score) {
    update(save => {
      if (level === 5 && hard) save.orderedHardBest = Math.max(save.orderedHardBest, score);
      save.tickets++;
    });
  }

  function showPlay() {
    if (state.pending) return showCrane();
    setPage("gacha");
    const complete = state.owned.length === characters.length;
    byId("app").innerHTML = `<section class="arcade-panel play-panel">
      <h2>ガチャ</h2>
      <div class="gacha-machine" aria-hidden="true">
        <img src="arcade-art/gacha.webp" width="540" height="540" alt="">
        <span class="gacha-knob"></span><span class="capsule gacha-dispense"></span>
      </div>
      <p>${complete ? "30体 コンプリート！" : "カプセルの キャラを クレーン台で ゲットしよう！"}</p>
      ${complete ? '<button class="go" onclick="arcade.startPractice()">クレーンの れんしゅう</button><button class="secondary" onclick="arcade.navigate(\'collection\')">ずかんを みる</button>'
        : state.tickets ? '<button class="go" onclick="arcade.drawPrize()">ガチャを まわす <small>チケット 1まい</small></button>'
          : '<p class="empty-note">クイズを さいごまで あそんで チケットを もらおう。</p><button class="go" onclick="arcade.navigate(\'home\')">クイズへ</button>'}
    </section>`;
  }

  async function drawPrize() {
    if (busy || page !== "gacha") return;
    let prize = null;
    update(save => {
      const available = characters.filter(character => !save.owned.includes(character.id));
      if (save.pending || !save.tickets || !available.length) return;
      let roll = Math.random() * available.reduce((total, character) => total + weights[character.rank - 1], 0);
      prize = available.find(character => (roll -= weights[character.rank - 1]) < 0) || available.at(-1);
      save.tickets--;
      save.pending = newTarget(prize.id);
    });
    if (!prize) return showPlay();
    busy = true;
    const button = byId("app").querySelector(".go");
    button.disabled = true;
    document.querySelector(".gacha-machine").classList.add("spinning");
    arcadeAudio.play("capsule");
    await wait(reduced.matches ? 90 : 740);
    busy = false;
    setPage("reveal");
    byId("app").innerHTML = `<section class="arcade-panel reveal-panel rank-${prize.rank}" style="--rank-color:${rankColors[prize.rank - 1]}">
      <h2>カプセル オープン！</h2>
      <div class="reveal-art"><span class="capsule opened" aria-hidden="true"></span>${art(prize)}</div>
      ${stars(prize)}<h3>${prize.name}</h3>
      <p>クレーン台に とうじょう！</p>
      <button class="go" onclick="arcade.openCrane()">UFOキャッチャーへ <span aria-hidden="true">›</span></button>
    </section>`;
    const notes = [440, 550, 660, 770, 990].slice(0, prize.rank);
    notes.forEach((note, index) => setTimeout(() => beep(note, .14), index * 85));
    arcadeAudio.voiceLine("capsule", "だれが でたかな？");
    focusApp();
  }

  function newTarget(id) {
    return {id, x: 24 + Math.floor(Math.random() * 53), z: 20 + Math.floor(Math.random() * 61), misses: 0};
  }

  function startPractice(reset = true) {
    state = readState(state);
    if (busy || state.owned.length !== characters.length) return;
    if (reset) practiceRun = 0;
    practiceTarget = newTarget(characters[Math.floor(Math.random() * characters.length)].id);
    showCrane();
    focusApp();
  }

  function showCrane(message = "") {
    const target = practiceTarget || state.pending;
    if (!target) return showPlay();
    const prize = roster.get(target.id);
    setPage("crane");
    byId("app").innerHTML = `<section class="arcade-panel play-panel">
      <h2>UFOキャッチャー</h2>
      <div class="target-name">${practiceTarget ? "れんしゅう　" : ""}${prize.name} ${stars(prize)}</div>
      <div class="crane-cabinet" id="cabinet" data-prize="${target.id}" aria-hidden="true">
        <div class="crane-glass">
          <span class="crane-chute"></span>
          <div class="crane-gantry" id="crane-gantry"></div>
          <div id="prize-toy" class="prize-toy" style="--character-color:${prize.color}">${art(prize)}</div>
          <div id="aim-marker" class="aim-marker"></div>
          <div id="crane-lift" class="crane-lift">
            <span class="crane-head">★</span><span class="crane-cable"></span>
            <div class="crane-claw"><i></i><i></i></div>
          </div>
        </div>
      </div>
      <div class="crane-controls">
        <label><span>ひだり</span><input id="axis-x" type="range" min="0" max="100" value="50" aria-label="左右" oninput="arcade.aim()"><span>みぎ</span></label>
        <label><span>おく</span><input id="axis-z" type="range" min="0" max="100" value="50" aria-label="手前・奥" oninput="arcade.aim()"><span>てまえ</span></label>
      </div>
      <p id="crane-message" class="crane-message" aria-live="polite">${message || "光る まるを ぬいぐるみの 下に あわせよう。"}</p>
      <button id="crane-drop" class="go" onclick="arcade.drop()">アームを おろす</button>
    </section>`;
    point(byId("prize-toy"), target.x, target.z);
    aim();
  }

  function point(element, x, z) {
    const scale = .73 + z * .0027;
    element.style.setProperty("--x", (50 + (x - 50) * (.55 + z * .0024)) + "%");
    element.style.setProperty("--y", (58 + z * .34) + "%");
    element.style.setProperty("--depth", (11 + z * .17) + "%");
    element.style.setProperty("--scale", scale);
    element.style.setProperty("--span", (55 + z * .24) + "%");
  }

  function aim() {
    const x = byId("axis-x").valueAsNumber;
    const z = byId("axis-z").valueAsNumber;
    point(byId("aim-marker"), x, z);
    point(byId("crane-lift"), x, z);
    point(byId("crane-gantry"), 50, z);
  }

  function carryToy(toy, claw) {
    const item = toy.getBoundingClientRect();
    const grip = claw.getBoundingClientRect();
    toy.classList.add("carried");
    Object.assign(toy.style, {
      left: `${item.left - grip.left}px`,
      top: `${item.top - grip.top}px`,
      width: `${item.width}px`
    });
    claw.append(toy);
  }

  async function drop() {
    if (busy || page !== "crane") return;
    state = readState(state);
    const target = practiceTarget || state.pending;
    if (!target || target.id !== byId("cabinet").dataset.prize) {
      showPlay();
      focusApp();
      return;
    }
    const practicing = Boolean(practiceTarget);
    const xInput = byId("axis-x");
    const zInput = byId("axis-z");
    const button = byId("crane-drop");
    const cabinet = byId("cabinet");
    const lift = byId("crane-lift");
    const gantry = byId("crane-gantry");
    const claw = lift.querySelector(".crane-claw");
    const chute = cabinet.querySelector(".crane-chute");
    const feedback = byId("crane-message");
    const toy = byId("prize-toy");
    const radius = Math.min(25, 11 + (target.misses || 0) * 3);
    const caught = Math.hypot(xInput.valueAsNumber - target.x, zInput.valueAsNumber - target.z) <= radius;
    const step = reduced.matches ? 90 : 430;
    busy = true;
    [xInput, zInput, button, ...document.querySelectorAll("[data-tab]")].forEach(control => { control.disabled = true; });
    feedback.textContent = "アームが おりるよ…";
    cabinet.classList.add("dropping");
    arcadeAudio.play("lower");
    try {
      await wait(step);
      cabinet.classList.add("grip");
      arcadeAudio.play("grip");
      if (caught) carryToy(toy, claw);
      await wait(reduced.matches ? 70 : 150);
      cabinet.classList.remove("dropping");
      arcadeAudio.play("lift");
      await wait(step);
      if (caught) {
        cabinet.classList.add("to-chute");
        point(lift, 10, 90);
        point(gantry, 50, 90);
        arcadeAudio.play("travel");
        await wait(step);
        cabinet.classList.remove("grip");
        const toyBox = toy.getBoundingClientRect();
        const dropDistance = Math.max(36, chute.getBoundingClientRect().bottom - toyBox.bottom);
        await toy.animate([
          {translate: "0 0", opacity: 1},
          {translate: `0 ${dropDistance}px`, opacity: 0}
        ], {duration: reduced.matches ? 70 : 270, easing: "cubic-bezier(.6,.02,.9,.5)", fill: "forwards"}).finished;
        arcadeAudio.play("land");
        update(save => {
          if (practicing) {
            if (target.misses === 0) practiceRun++;
            save.practiceStreak = Math.max(save.practiceStreak, practiceRun);
          } else if (save.pending?.id === target.id) {
            if (!save.owned.includes(target.id)) {
              save.owned.push(target.id);
              if (save.pending.misses === 0) save.firstGrabs++;
            }
            save.pending = null;
          }
        });
      } else if (practicing) {
        practiceRun = 0;
        target.misses++;
      } else {
        update(save => {
          if (save.pending?.id === target.id) save.pending.misses++;
        });
      }
    } finally {
      busy = false;
      [xInput, zInput, button, ...document.querySelectorAll("[data-tab]")].forEach(control => { control.disabled = false; });
    }
    if (caught && state.owned.includes(target.id)) {
      [523, 659, 784, 1047].forEach((note, index) => setTimeout(() => beep(note, .16), index * 90));
      if (practicing) {
        setPage("prize");
        const result = target.misses === 0 ? `いっぱつゲット ${practiceRun}れんぞく！` : "つかめたよ！";
        byId("app").innerHTML = `<section class="arcade-panel prize-panel"><h2>${result}</h2>
          <div class="prize-display" style="--character-color:${roster.get(target.id).color}">${art(roster.get(target.id))}</div>
          <button class="go" onclick="arcade.startPractice(false)">つぎの ぬいぐるみ</button>
          <button class="secondary" onclick="arcade.navigate('collection')">ずかんへ</button></section>`;
      } else {
        showPrize(roster.get(target.id));
        arcadeAudio.voiceLine("catch", "つかまえた！");
      }
      focusApp();
    } else if (practicing || state.pending?.id === target.id) {
      cabinet.classList.remove("grip");
      feedback.textContent = "おしい！ バーを うごかして もういちど。";
      arcadeAudio.voiceLine("retry", "おしい！ もういちど！");
      button.focus({preventScroll: true});
    } else {
      showPlay();
    }
  }

  function showPrize(character) {
    setPage("prize");
    byId("app").innerHTML = `<section class="arcade-panel prize-panel">
      <h2>ゲット！</h2>
      <div class="prize-display" style="--character-color:${character.color}">${effect(character, character.rank - 1)}</div>
      ${stars(character)}<h3>${character.name}</h3>
      <p>ずかんに とうろくしたよ。</p>
      <button class="go" onclick="arcade.equip('${character.id}', true)">あいぼうに する</button>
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
          <span class="card-index">${String(index + 1).padStart(2, "0")}</span>${art(character)}<strong>？？？</strong>${stars(character)}
        </div>`;
        return `<button class="collection-card" onclick="arcade.openCharacter('${character.id}')">
          <span class="card-index">${state.companion === character.id ? "あいぼう" : String(index + 1).padStart(2, "0")}</span>
          ${art(character)}<strong>${character.name}</strong>${stars(character)}
        </button>`;
      }).join("")}</div>
      <details class="records" open>
        <summary>チャレンジきろく</summary>
        <ul>
          <li><span>5・6ねん・むずかしいで まんてん</span><b>${state.orderedHardBest} / ${MX(10)}てん</b></li>
          <li><span>クレーンの いっぱつゲット</span><b>${state.firstGrabs}かい</b></li>
          <li><span>★★★★★を あつめる</span><b>${state.owned.filter(id => roster.get(id).rank === 5).length} / 2</b></li>
          <li><span>ぜんキャラ コンプリート</span><b>${state.owned.length} / ${characters.length}</b></li>
          ${state.owned.length === characters.length ? `<li><span>れんしゅうで いっぱつゲット</span><b>${state.practiceStreak}れんぞく</b></li>` : ""}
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
      <div class="character-display" style="--character-color:${character.color}">${art(character)}</div>
      ${stars(character)}<h2>${character.name}</h2><p>アクション ${character.rank}しゅるい</p>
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

  return {setPage, navigate, homeIntro, roundGuests, speaker, react, finishQuiz,
    drawPrize, startPractice, openCrane: () => { showCrane(); focusApp(); }, aim, drop,
    openCharacter, equip, showActions};
})();
