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
  const linkButton = $("copy-record-link");
  const linkOutRow = $("record-link-out-row");
  const linkOut = $("record-link-out");
  const copyMessage = $("record-copy-message");
  const pasteMessage = $("record-paste-message");
  const recordFile = $("record-file");
  const fileFormat = "three-hint-quiz-save";
  const importButton = $("import-record");
  const confirmPanel = $("settings-confirm");
  const confirmButton = $("confirm-settings-action");
  const message = $("settings-message");
  let pendingAction = null;
  let displayedCode = "";
  let dialogVersion = 0;
  let importVersion = 0;
  let copyVersion = 0;
  let clipboardWriteDenied = false;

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
    return quizRecordCode.checksum(bytes).toString(16).padStart(8, "0");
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
    ) && Number.isFinite(prize.tilt) && Math.abs(prize.tilt) <= 90 && (!("misses" in prize) || count(prize.misses));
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
        (game.pending !== null && !(validPrize(game.pending) && count(game.pending.misses))) ||
        ("craneTickets" in game && !count(game.craneTickets)) ||
        ("craneArmed" in game && game.craneArmed !== true) ||
        ("gachaQueue" in game && (!Array.isArray(game.gachaQueue) || game.gachaQueue.length > 30 || !game.gachaQueue.every(validPrize)))) return false;
    const starter = game.starter;
    return object(starter) && count(starter.drawn) && starter.drawn <= 5 &&
      typeof starter.unlocked === "boolean" && (!starter.unlocked || starter.drawn === 5) &&
      Array.isArray(starter.queue) && starter.queue.length <= starter.drawn && starter.queue.every(validPrize);
  }

  async function writeCode(record) {
    try {
      return quizRecordCode.encode(record);
    } catch {
      // Older score layouts can still be saved in the full format.
    }
    const raw = new TextEncoder().encode(JSON.stringify(record));
    if (raw.length > maxBytes) throw new Error("Record is too large");
    const compressed = typeof CompressionStream === "function";
    const bytes = compressed ? await transfer(raw, "pack") : raw;
    return `THQ1-${compressed ? "Z" : "R"}-${base64(bytes)}.${checksum(bytes)}`;
  }

  async function readCode(text) {
    if (text.length > maxBytes * 2) throw new Error("Record is too large");
    let code = text.trim();
    if (/^https?:\/\//i.test(code)) {
      const fragment = new URL(code).hash;
      code = decodeURIComponent(fragment.startsWith("#r=") ? fragment.slice(3) : "");
    }
    if (/^Q2/i.test(code.normalize("NFKC"))) {
      const record = quizRecordCode.decode(code);
      if (!validate(record)) throw new Error("Invalid game record");
      return record;
    }
    const parts = /^THQ1-([ZR])-([A-Za-z0-9_-]+)\.([0-9a-f]{8})$/.exec(code.replace(/\s/g, ""));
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

  async function openSettings(incoming = "") {
    const version = ++dialogVersion;
    setPending(null, "");
    codeIn.value = incoming;
    codeOut.value = "";
    linkOutRow.hidden = true;
    copyMessage.textContent = pasteMessage.textContent = "";
    displayedCode = "";
    copyButton.disabled = linkButton.disabled = true;
    dialog.showModal();
    if (incoming) prepareImport(() => readCode(incoming), "ひきつぎリンクを よめなかったよ。");
    try {
      const code = await writeCode(snapshot());
      if (dialog.open && version === dialogVersion) {
        codeOut.value = displayedCode = code;
        copyButton.disabled = linkButton.disabled = false;
      }
    } catch {
      if (!incoming && dialog.open && version === dialogVersion) message.textContent = "きろくコードを 作れなかったよ。ファイルで 保存してね。";
    }
  }

  $("open-settings").onclick = () => openSettings();
  $("close-settings").onclick = () => dialog.close();
  dialog.addEventListener("close", () => {
    dialogVersion++;
    setPending(null, "");
  });

  function currentCode() {
    try { displayedCode = quizRecordCode.encode(snapshot()); } catch {}
    return displayedCode;
  }

  function selectText(field) {
    field.focus({preventScroll: true});
    field.select();
    field.setSelectionRange(0, field.value.length);
  }

  async function copyText(field, button, success) {
    const version = dialogVersion;
    const attempt = ++copyVersion;
    const text = field.value;
    linkOutRow.hidden = true;
    copyMessage.textContent = "";
    if (navigator.clipboard?.writeText && !clipboardWriteDenied) {
      try {
        await navigator.clipboard.writeText(text);
        if (dialog.open && version === dialogVersion && attempt === copyVersion) copyMessage.textContent = success;
        return;
      } catch {
        clipboardWriteDenied = true;
      }
    }
    if (!dialog.open || version !== dialogVersion || attempt !== copyVersion) return;
    linkOutRow.hidden = field !== linkOut;
    selectText(field);
    // A repeated click can run this fallback before the browser's click permission expires.
    let copied = false;
    try { copied = document.execCommand("copy"); } catch {}
    if (copied) {
      button.focus({preventScroll: true});
      linkOutRow.hidden = true;
    }
    copyMessage.textContent = copied ? success : "文字を 長押しして「コピー」。パソコンでは Ctrl+C または ⌘+C。";
  }

  copyButton.onclick = () => {
    codeOut.value = currentCode();
    copyText(codeOut, copyButton, "きろくコードを コピーしたよ。");
  };
  linkButton.onclick = () => {
    const code = currentCode();
    codeOut.value = code;
    const url = new URL("./", location.href);
    url.hash = "r=" + encodeURIComponent(code);
    linkOut.value = url.href;
    copyText(linkOut, linkButton, "ひきつぎリンクを コピーしたよ。つぎの 端末で ひらいてね。");
  };

  codeIn.addEventListener("input", () => {
    importVersion++;
    pasteMessage.textContent = "";
    setPending(null, "");
  });

  $("paste-record").onclick = async () => {
    const version = dialogVersion;
    const attempt = ++importVersion;
    pasteMessage.textContent = "";
    setPending(null, "");
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) throw new Error("No copied text");
      if (!dialog.open || version !== dialogVersion || attempt !== importVersion) return;
      codeIn.value = text;
      pasteMessage.textContent = "はりつけたよ。「よみこむ」を おしてね。";
    } catch {
      if (!dialog.open || version !== dialogVersion || attempt !== importVersion) return;
      codeIn.focus();
      pasteMessage.textContent = "入力らんを 長押しして「貼り付け」。パソコンでは Ctrl+V または ⌘+V。";
    }
  };

  async function prepareImport(read, errorText) {
    const version = dialogVersion;
    const attempt = ++importVersion;
    setPending(null, "");
    try {
      const record = await read();
      if (dialog.open && version === dialogVersion && attempt === importVersion) {
        setPending({type: "load", record}, `ガチャ券 ${record.game.tickets}枚、クレーン券 ${record.game.craneTickets || 0}枚、ずかん ${record.game.owned.length}しゅるい。いまの きろくと 入れかえる？`);
      }
    } catch {
      if (dialog.open && version === dialogVersion && attempt === importVersion) setPending(null, errorText);
    }
  }

  importButton.onclick = () => prepareImport(() => readCode(codeIn.value), "きろくコードを よめなかったよ。コードを たしかめてね。");
  $("export-record-file").onclick = () => {
    const data = JSON.stringify({format: fileFormat, version: 1, record: snapshot()});
    const url = URL.createObjectURL(new Blob([data], {type: "application/json"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = "three-hint-quiz-save.json";
    dialog.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    message.textContent = "きろくファイルを ダウンロードしたよ。";
  };
  $("choose-record-file").onclick = () => recordFile.click();
  recordFile.onchange = () => {
    const file = recordFile.files?.[0];
    recordFile.value = "";
    if (!file) return;
    prepareImport(async () => {
      if (file.size > maxBytes * 2) throw new Error("Record file is too large");
      const saved = JSON.parse(await file.text());
      if (saved?.format !== fileFormat || saved.version !== 1 || !validate(saved.record)) throw new Error("Invalid record file");
      return saved.record;
    }, "この きろくファイルは よめなかったよ。");
  };

  $("reset-game").onclick = () => {
    importVersion++;
    setPending({type: "reset"}, "ガチャ券、クレーン券、図鑑、ベストスコアを 消して さいしょから はじめる？");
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
      if (location.hash.startsWith("#r=")) history.replaceState(null, "", location.pathname + location.search);
      window.location.reload();
    } catch {
      setPending(null, "この 端末に きろくを 保存できなかったよ。");
    }
  };
  function openRecordLink() {
    if (!location.hash.startsWith("#r=")) return;
    try {
      const incoming = decodeURIComponent(location.hash.slice(3));
      if (!dialog.open) openSettings(incoming);
      else {
        codeIn.value = incoming;
        prepareImport(() => readCode(incoming), "ひきつぎリンクを よめなかったよ。");
      }
    } catch {}
  }
  window.addEventListener("hashchange", openRecordLink);
  openRecordLink();
})();
