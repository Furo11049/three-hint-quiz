(() => {
  const gameKey = "3hq-arcade-v1";
  const settingsKey = "3hq-settings-v1";
  const historyKey = "3hqseen";
  const oldScoresKey = "3hq2";
  const maxBytes = 65536;
  const cast = new Set(characters.map(character => character.id));
  const dialog = $("game-settings");
  const codeOut = $("record-code-out");
  const codeIn = $("record-code-in");
  const copyButton = $("copy-record");
  const importButton = $("import-record");
  const confirmPanel = $("settings-confirm");
  const confirmButton = $("confirm-settings-action");
  const message = $("settings-message");
  let pendingAction = null;
  let dialogVersion = 0;
  let importVersion = 0;

  function readJSON(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  }

  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const count = value => Number.isSafeInteger(value) && value >= 0;
  const volume = value => Number.isFinite(value) && value >= 0 && value <= 1;
  const audioSettings = () => ({sound: snd, voice: vo, soundVolume, voiceVolume, music, musicVolume});
  const validAudio = value => object(value) && typeof value.sound === "boolean" &&
    typeof value.voice === "boolean" && volume(value.soundVolume) && volume(value.voiceVolume) &&
    (!("music" in value || "musicVolume" in value) || (typeof value.music === "boolean" && volume(value.musicVolume)));

  function applyAudio(settings, save = false) {
    snd = settings.sound;
    vo = settings.voice;
    soundVolume = settings.soundVolume;
    voiceVolume = settings.voiceVolume;
    music = settings.music ?? false;
    musicVolume = settings.musicVolume ?? .25;
    if (ac) soundOutput(ac);
    arcadeAudio.applyVoiceVolume();
    arcadeAudio.syncMusic();
    if (!vo || voiceVolume === 0) stopSpeech();
    refreshHintAudio();
    for (const [button, input, amount, on, gain, name] of [
      [$("sn"), $("sound-volume"), $("sound-amount"), snd, soundVolume, "おと"],
      [$("vo"), $("voice-volume"), $("voice-amount"), vo, voiceVolume, "ボイス"],
      [$("music-toggle"), $("music-volume"), $("music-amount"), music, musicVolume, "BGM"]
    ]) {
      button.textContent = name + (on ? " あり" : " なし");
      button.setAttribute("aria-pressed", String(on));
      input.value = Math.round(gain * 100);
      amount.value = input.value + "%";
    }
    if (save) {
      try {
        localStorage.setItem(settingsKey, JSON.stringify(audioSettings()));
      } catch {
        message.textContent = "この 端末に 音の せっていを 保存できなかったよ。";
      }
    }
  }

  const savedAudio = readJSON(settingsKey, null);
  applyAudio(validAudio(savedAudio) ? savedAudio : audioSettings());

  $("sn").onclick = () => {
    applyAudio({...audioSettings(), sound: !snd}, true);
    beep(660, .12);
  };
  $("vo").onclick = () => {
    applyAudio({...audioSettings(), voice: !vo}, true);
    if (vo) arcadeAudio.voiceLine("hello", "いっしょに あそぼう！");
  };
  $("sound-volume").oninput = event => applyAudio({...audioSettings(), soundVolume: event.target.valueAsNumber / 100}, true);
  $("sound-volume").onchange = () => beep(660, .12);
  $("voice-volume").oninput = event => applyAudio({...audioSettings(), voiceVolume: event.target.valueAsNumber / 100}, true);
  $("voice-volume").onchange = () => arcadeAudio.voiceLine("hello", "いっしょに あそぼう！");
  $("music-toggle").onclick = () => applyAudio({...audioSettings(), music: !music}, true);
  $("music-volume").oninput = event => applyAudio({...audioSettings(), musicVolume: event.target.valueAsNumber / 100}, true);

  function checksum(bytes) {
    let hash = 0x811c9dc5;
    for (const value of bytes) hash = Math.imul(hash ^ value, 0x01000193);
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function base64(bytes) {
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  async function transfer(bytes, mode) {
    const stream = new Blob([bytes]).stream().pipeThrough(
      mode === "pack" ? new CompressionStream("gzip") : new DecompressionStream("gzip")
    );
    const reader = stream.getReader();
    const chunks = [];
    let bytesRead = 0;
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      bytesRead += value.length;
      if (bytesRead > maxBytes) {
        await reader.cancel();
        throw new Error("Record is too large");
      }
      chunks.push(value);
    }
    const output = new Uint8Array(bytesRead);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.length;
    }
    return output;
  }

  function snapshot() {
    return {
      game: arcade.recordState(),
      scores: B,
      pastScores: readJSON(oldScoresKey, {}),
      seen,
      audio: audioSettings()
    };
  }

  function validScores(scores) {
    return object(scores) && Object.entries(scores).length <= 378 &&
      Object.entries(scores).every(([key, value]) => /^[135]\|[0-5]{1,6}\|[01]$/.test(key) && count(value) && value <= 38);
  }

  function validPrize(prize) {
    return object(prize) && cast.has(prize.id) && [prize.x, prize.z].every(
      value => Number.isFinite(value) && value >= 0 && value <= 100
    ) && Number.isFinite(prize.tilt) && Math.abs(prize.tilt) <= 90;
  }

  function validate(record) {
    if (!object(record) || !object(record.game) || !validAudio(record.audio) ||
        !validScores(record.scores) || !validScores(record.pastScores) ||
        !Array.isArray(record.seen) || record.seen.length > quizQuestions.length * 3 ||
        !record.seen.every(id => typeof id === "string" && id.length <= 120)) return false;
    const game = record.game;
    if (![game.tickets, game.guest, game.hardBest, game.orderedHardBest, game.firstGrabs, game.practiceStreak].every(count) ||
        !Array.isArray(game.owned) || game.owned.some(id => !cast.has(id)) || new Set(game.owned).size !== game.owned.length ||
        (game.companion !== null && !game.owned.includes(game.companion)) ||
        !object(game.copies) || Object.keys(game.copies).length !== game.owned.length ||
        !game.owned.every(id => count(game.copies[id]) && game.copies[id] > 0) ||
        !Array.isArray(game.watched) || new Set(game.watched).size !== game.watched.length ||
        game.watched.some(id => !game.owned.includes(id)) ||
        (game.pending !== null && !(validPrize(game.pending) && count(game.pending.misses)))) return false;
    const starter = game.starter;
    return object(starter) && count(starter.drawn) && starter.drawn <= 5 &&
      typeof starter.unlocked === "boolean" && (!starter.unlocked || starter.drawn === 5) &&
      Array.isArray(starter.queue) && starter.queue.length <= starter.drawn && starter.queue.every(validPrize);
  }

  async function writeCode() {
    const raw = new TextEncoder().encode(JSON.stringify(snapshot()));
    if (raw.length > maxBytes) throw new Error("Record is too large");
    const compressed = typeof CompressionStream === "function";
    const bytes = compressed ? await transfer(raw, "pack") : raw;
    return `THQ1-${compressed ? "Z" : "R"}-${base64(bytes)}.${checksum(bytes)}`;
  }

  async function readCode(text) {
    if (text.length > maxBytes * 2) throw new Error("Record is too large");
    const parts = /^THQ1-([ZR])-([A-Za-z0-9_-]+)\.([0-9a-f]{8})$/.exec(text.trim());
    if (!parts) throw new Error("Unknown record code");
    let bytes = Uint8Array.from(atob(parts[2].replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));
    if (bytes.length > maxBytes || checksum(bytes) !== parts[3]) throw new Error("Invalid record checksum");
    if (parts[1] === "Z") bytes = await transfer(bytes, "unpack");
    const record = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes));
    if (!validate(record)) throw new Error("Invalid game record");
    return record;
  }

  function replaceStorage(entries) {
    const prior = entries.map(([key]) => [key, localStorage.getItem(key)]);
    const write = ([key, value]) => value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value);
    try {
      for (const entry of prior) localStorage.removeItem(entry[0]);
      for (const entry of entries) write(entry);
    } catch (error) {
      for (const entry of entries) localStorage.removeItem(entry[0]);
      for (const entry of prior) write(entry);
      throw error;
    }
  }

  function setPending(action, text) {
    pendingAction = action;
    confirmPanel.hidden = !action;
    message.textContent = text;
    if (action) {
      confirmButton.textContent = action.type === "reset" ? "初期化する" : "この きろくに かえる";
      confirmButton.focus();
    }
  }

  $("open-settings").onclick = async () => {
    const version = ++dialogVersion;
    setPending(null, "");
    codeIn.value = "";
    codeOut.value = "";
    copyButton.disabled = true;
    dialog.showModal();
    try {
      const code = await writeCode();
      if (dialog.open && version === dialogVersion) {
        codeOut.value = code;
        copyButton.disabled = false;
      }
    } catch {
      if (dialog.open && version === dialogVersion) message.textContent = "きろくコードを 作れなかったよ。";
    }
  };
  $("close-settings").onclick = () => dialog.close();
  dialog.addEventListener("close", () => {
    dialogVersion++;
    setPending(null, "");
  });
  copyButton.onclick = async () => {
    try {
      await navigator.clipboard.writeText(codeOut.value);
      message.textContent = "きろくコードを コピーしたよ。";
    } catch {
      codeOut.focus();
      codeOut.select();
      message.textContent = document.execCommand("copy") ? "きろくコードを コピーしたよ。" : "選んだ コードを コピーしてね。";
    }
  };

  codeIn.addEventListener("input", () => {
    importVersion++;
    setPending(null, "");
  });
  importButton.onclick = async () => {
    const version = dialogVersion;
    const code = codeIn.value;
    const attempt = ++importVersion;
    try {
      const record = await readCode(code);
      if (dialog.open && version === dialogVersion && attempt === importVersion && code === codeIn.value) {
        setPending({type: "load", record}, `チケット ${record.game.tickets}枚、ずかん ${record.game.owned.length}しゅるい。いまの きろくと 入れかえる？`);
      }
    } catch {
      if (dialog.open && version === dialogVersion && attempt === importVersion) setPending(null, "きろくコードを よめなかったよ。コードを たしかめてね。");
    }
  };

  $("reset-game").onclick = () => {
    importVersion++;
    setPending({type: "reset"}, "チケット、図鑑、ベストスコアを 消して さいしょから はじめる？");
  };
  $("cancel-settings-action").onclick = () => {
    importVersion++;
    setPending(null, "やめたよ。");
  };
  confirmButton.onclick = () => {
    if (!pendingAction) return;
    if (!arcade.canChangeRecord()) {
      message.textContent = "ガチャや クレーンの うごきが おわってから ためしてね。";
      return;
    }
    try {
      if (pendingAction.type === "reset") {
        replaceStorage([gameKey, RECORDS_KEY, oldScoresKey, historyKey].map(key => [key, null]));
      } else {
        const {record} = pendingAction;
        replaceStorage([
          [gameKey, record.game], [RECORDS_KEY, record.scores], [oldScoresKey, record.pastScores],
          [historyKey, record.seen], [settingsKey, record.audio]
        ].map(([key, value]) => [key, JSON.stringify(value)]));
      }
      window.location.reload();
    } catch {
      setPending(null, "この 端末に きろくを 保存できなかったよ。");
    }
  };
})();
