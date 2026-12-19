const quizRecordCode = (() => {
  // Q2 identifiers are fixed so that rearranging the collection cannot change a saved code.
  const roster = [
    "acornmole", "lamplotter", "clouddormouse", "lemonchick", "mintfrog",
    "berryrabbit", "sodapenguin", "cinnamonhamster", "lilacoctopus", "milkkitten",
    "buttonbadger", "jellyjelly", "flowerpuff", "tealcroc", "peachfox",
    "rainduck", "autumnpanda", "candysnail", "kettlecapy", "bubbleaxolotl",
    "starbookbat", "marshmallowowl", "quartzdino", "macaronbear", "cometjerboa",
    "snowermine", "honeybear", "sugaralpaca", "mofumaru", "moonmanta"
  ];
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const counters = ["guest", "hardBest", "orderedHardBest", "firstGrabs", "practiceStreak"];
  const defaults = {sound: true, voice: true, music: false, soundVolume: 1, voiceVolume: 1, musicVolume: .25};
  const maxCodeLength = 4200;

  function checksum(bytes) {
    let hash = 0x811c9dc5;
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
    return hash >>> 0;
  }

  function toBase32(bytes) {
    let code = "";
    let buffer = 0;
    let bits = 0;
    for (const byte of bytes) {
      buffer = (buffer << 8) | byte;
      bits += 8;
      while (bits >= 5) {
        bits -= 5;
        code += alphabet[(buffer >> bits) & 31];
      }
    }
    if (bits) code += alphabet[(buffer << (5 - bits)) & 31];
    return code;
  }

  function fromBase32(code) {
    const bytes = [];
    let buffer = 0;
    let bits = 0;
    for (const character of code) {
      const digit = alphabet.indexOf(character);
      if (digit < 0) throw new Error("Invalid letter in record code");
      buffer = (buffer << 5) | digit;
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buffer >> bits) & 255);
      }
    }
    if (bits >= 5 || buffer & ((1 << bits) - 1)) throw new Error("Invalid end of record code");
    return bytes;
  }

  function toyIndex(id) {
    const index = roster.indexOf(id);
    if (index === -1) throw new Error("Unknown character");
    return index;
  }

  const maskFor = ids => ids.reduce((mask, id) => mask | (1 << toyIndex(id)), 0);
  function idsFor(mask) {
    if (mask >= 2 ** roster.length) throw new Error("Unknown character in record");
    return roster.filter((_, index) => mask & (1 << index));
  }

  function scoreIndex(key) {
    const [level, genres, difficulty] = key.split("|");
    const digits = [...new Set(genres)].sort().join("");
    if (digits !== genres) throw new Error("Legacy score configuration");
    const mask = [...genres].reduce((bits, genre) => bits | (1 << Number(genre)), 0);
    return ((Number(level) - 1) * 32 + mask) * 2 + Number(difficulty);
  }

  function encode(record) {
    const bytes = [];
    const {game, scores, pastScores} = record;
    const audio = {...defaults, ...record.audio};
    const changedAudio = Object.keys(defaults).some(key => audio[key] !== defaults[key]);
    const parts = [game.owned.length, game.watched.length, game.starter.queue.length, game.pending,
      Object.keys(scores).length, Object.keys(pastScores).length, counters.some(key => game[key]), changedAudio];
    const flags = parts.reduce((mask, part, index) => mask | (part ? 1 << index : 0), 0);

    function uint(number) {
      if (!Number.isSafeInteger(number) || number < 0) throw new Error("Invalid record number");
      while (number >= 128) {
        bytes.push(number % 128 + 128);
        number = Math.floor(number / 128);
      }
      bytes.push(number);
    }

    function number(value, offset, scale = 1) {
      const whole = Math.round(value * scale + offset);
      if ((whole - offset) / scale === value && whole >= 0 && whole < 255) {
        bytes.push(whole);
        return;
      }
      const data = new DataView(new ArrayBuffer(8));
      data.setFloat64(0, value, true);
      bytes.push(255, ...new Uint8Array(data.buffer));
    }

    function prize(toy) {
      bytes.push(toyIndex(toy.id));
      number(toy.x, 0);
      number(toy.z, 0);
      number(toy.tilt, 90);
    }

    function scoreBlock(map) {
      const scoresByIndex = Object.entries(map).map(([key, value]) => [scoreIndex(key), value])
        .sort(([a], [b]) => a - b);
      uint(scoresByIndex.length);
      let previous = -1;
      for (const [index, score] of scoresByIndex) {
        uint((index - previous - 1) * 39 + score);
        previous = index;
      }
    }

    bytes.push(flags);
    uint(game.tickets);
    const gachaQueue = game.gachaQueue || [];
    const craneTickets = game.craneTickets || 0;
    const hasCraneRecord = craneTickets || gachaQueue.length || game.starter.queue.some(toy => toy.misses);
    bytes.push(game.starter.drawn | (game.starter.unlocked ? 8 : 0) | (hasCraneRecord ? 16 : 0) | (game.craneArmed ? 32 : 0));
    if (flags & 1) {
      uint(maskFor(game.owned));
      bytes.push(game.companion === null ? 0 : toyIndex(game.companion) + 1);
      const duplicates = game.owned.filter(id => game.copies[id] > 1);
      bytes.push(duplicates.length);
      for (const id of duplicates) {
        bytes.push(toyIndex(id));
        uint(game.copies[id] - 2);
      }
    }
    if (flags & 2) uint(maskFor(game.watched));
    if (flags & 4) {
      bytes.push(game.starter.queue.length);
      game.starter.queue.forEach(prize);
    }
    if (flags & 8) {
      prize(game.pending);
      uint(game.pending.misses);
    }
    if (flags & 16) scoreBlock(scores);
    if (flags & 32) scoreBlock(pastScores);
    if (flags & 64) {
      const mask = counters.reduce((bits, key, index) => bits | (game[key] ? 1 << index : 0), 0);
      bytes.push(mask);
      counters.forEach((key, index) => { if (mask & (1 << index)) uint(game[key]); });
    }
    if (flags & 128) {
      bytes.push(Number(audio.sound) | (Number(audio.voice) << 1) | (Number(audio.music) << 2));
      [audio.soundVolume, audio.voiceVolume, audio.musicVolume].forEach(value => number(value, 0, 100));
    }
    if (hasCraneRecord) {
      uint(craneTickets);
      uint(gachaQueue.length);
      for (const toy of gachaQueue) {
        prize(toy);
        uint(toy.misses || 0);
      }
      game.starter.queue.forEach(toy => uint(toy.misses || 0));
    }
    const check = checksum(bytes);
    bytes.push(check & 255, (check >>> 8) & 255);
    return "Q2-" + toBase32(bytes).match(/.{1,5}/g).join("-");
  }

  function decode(input) {
    const code = input.normalize("NFKC").replace(/[\s-]/g, "").toUpperCase();
    if (!code.startsWith("Q2") || code.length > maxCodeLength) throw new Error("Unknown record code");
    const bytes = fromBase32(code.slice(2).replace(/O/g, "0").replace(/[IL]/g, "1"));
    const checkHigh = bytes.pop();
    const checkLow = bytes.pop();
    if (checkLow === undefined || (checksum(bytes) & 65535) !== (checkLow | (checkHigh << 8))) {
      throw new Error("Invalid record checksum");
    }
    let offset = 0;
    function byte() {
      if (offset >= bytes.length) throw new Error("Incomplete record");
      return bytes[offset++];
    }

    function uint() {
      let number = 0;
      for (let shift = 0; shift <= 49; shift += 7) {
        const next = byte();
        number += (next & 127) * 2 ** shift;
        if (!(next & 128) && Number.isSafeInteger(number)) return number;
      }
      throw new Error("Invalid record number");
    }

    function number(offset, scale = 1) {
      const whole = byte();
      if (whole !== 255) return (whole - offset) / scale;
      return new DataView(Uint8Array.from({length: 8}, byte).buffer).getFloat64(0, true);
    }

    function prize() {
      return {id: roster[byte()], x: number(0), z: number(0), tilt: number(90)};
    }

    function scoreBlock() {
      const scores = {};
      const length = uint();
      if (length > 378) throw new Error("Too many scores");
      let index = -1;
      for (let i = 0; i < length; i++) {
        const packed = uint();
        index += Math.floor(packed / 39) + 1;
        const mask = (index >> 1) & 63;
        if (!mask || index >= 384) throw new Error("Unknown score configuration");
        const genres = [0, 1, 2, 3, 4, 5].filter(genre => mask & (1 << genre)).join("");
        scores[`${1 + 2 * (index >> 7)}|${genres}|${index & 1}`] = packed % 39;
      }
      return scores;
    }

    const flags = byte();
    const tickets = uint();
    const starterInfo = byte();
    if (starterInfo > 61 || (starterInfo & 7) > 5) throw new Error("Invalid starter record");
    const owned = flags & 1 ? idsFor(uint()) : [];
    const selected = flags & 1 ? byte() : 0;
    const copies = Object.fromEntries(owned.map(id => [id, 1]));
    if (flags & 1) {
      const length = byte();
      if (length > owned.length) throw new Error("Too many copies entries");
      for (let i = 0; i < length; i++) {
        const id = roster[byte()];
        if (copies[id] !== 1) throw new Error("Invalid copies entry");
        copies[id] = uint() + 2;
      }
    }
    const watched = flags & 2 ? idsFor(uint()) : [];
    const queueLength = flags & 4 ? byte() : 0;
    if (queueLength > 5) throw new Error("Too many starter prizes");
    const starter = {drawn: starterInfo & 7, unlocked: Boolean(starterInfo & 8),
      queue: Array.from({length: queueLength}, prize)};
    const pending = flags & 8 ? {...prize(), misses: uint()} : null;
    const scores = flags & 16 ? scoreBlock() : {};
    const pastScores = flags & 32 ? scoreBlock() : {};
    const statMask = flags & 64 ? byte() : 0;
    if (statMask >= 1 << counters.length) throw new Error("Invalid statistics");
    const stats = Object.fromEntries(counters.map((key, index) => [key, statMask & (1 << index) ? uint() : 0]));
    let audio = {...defaults};
    if (flags & 128) {
      const on = byte();
      if (on > 7) throw new Error("Invalid audio settings");
      audio = {sound: Boolean(on & 1), voice: Boolean(on & 2), music: Boolean(on & 4),
        soundVolume: number(0, 100), voiceVolume: number(0, 100), musicVolume: number(0, 100)};
    }
    const game = {tickets, owned, copies, watched, companion: selected ? roster[selected - 1] : null, starter, pending, ...stats};
    if (starterInfo & 32) game.craneArmed = true;
    if (starterInfo & 16) {
      game.craneTickets = uint();
      const waiting = uint();
      if (waiting > 30) throw new Error("Too many crane prizes");
      function readMisses(toy) {
        const misses = uint();
        if (misses) toy.misses = misses;
        return toy;
      }
      game.gachaQueue = Array.from({length: waiting}, () => readMisses(prize()));
      starter.queue.forEach(readMisses);
    }
    if (offset !== bytes.length || selected > roster.length) throw new Error("Extra record data");
    return {game, scores, pastScores, seen: [], audio};
  }

  return {encode, decode, checksum};
})();
