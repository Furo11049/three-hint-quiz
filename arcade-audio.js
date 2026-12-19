const arcadeAudio = (() => {
  let noise;
  let voiceAudio, voiceSource, voiceBus;
  let musicAudio, musicBus;
  let musicActivated = false;

  function activateMusic() {
    if (musicActivated && (!music || (musicAudio && !musicAudio.paused))) return;
    musicActivated = true;
    syncMusic();
  }

  function syncMusic() {
    if (!musicActivated) return;
    if (!music || musicVolume === 0 || document.hidden) {
      musicAudio?.pause();
      return;
    }
    const context = actx();
    if (!musicAudio) {
      musicAudio = new Audio("arcade-audio/arcade-bgm.mp3");
      musicAudio.loop = true;
      if (context?.state === "running") {
        try {
          const source = context.createMediaElementSource(musicAudio);
          musicBus = context.createGain();
          source.connect(musicBus);
          musicBus.connect(context.destination);
        } catch {
          musicBus = null;
        }
      }
    }
    const level = musicVolume * .46;
    if (musicBus) musicBus.gain.value = level;
    else musicAudio.volume = level;
    if (musicAudio.paused) musicAudio.play().catch(() => {});
  }

  function voiceLine(name, fallback) {
    if (!vo || !voiceVolume) return;
    stopSpeech();
    voiceAudio = new Audio(`arcade-audio/${name}.mp3`);
    const context = actx();
    if (context?.state === "running") {
      try {
        if (!voiceBus) {
          voiceBus = context.createGain();
          voiceBus.connect(context.destination);
        }
        voiceSource = context.createMediaElementSource(voiceAudio);
        voiceSource.connect(voiceBus);
      } catch {
        voiceSource?.disconnect();
        voiceSource = null;
      }
    }
    applyVoiceVolume();
    const clip = voiceAudio;
    function tryNarration() {
      if (voiceAudio === clip && fallback) say(fallback);
    }
    clip.addEventListener("error", tryNarration, {once: true});
    clip.play().catch(tryNarration);
  }

  function answerSound(correct) {
    if (!snd || !soundVolume) return;
    const clip = new Audio(`arcade-audio/answer-${correct ? "correct" : "incorrect"}.mp3`);
    clip.volume = .65 * soundVolume;
    const context = actx();
    if (context?.state === "running") {
      try {
        const source = context.createMediaElementSource(clip);
        const gain = context.createGain();
        gain.gain.value = .65;
        source.connect(gain);
        gain.connect(soundOutput(context));
        clip.volume = 1;
        clip.addEventListener("ended", () => {
          source.disconnect();
          gain.disconnect();
        }, {once: true});
      } catch {}
    }
    clip.play().catch(() => beep(correct ? 660 : 180, .18));
  }

  function applyVoiceVolume() {
    if (voiceBus) voiceBus.gain.value = vo ? .75 * voiceVolume : 0;
    if (voiceAudio && !voiceSource) voiceAudio.volume = vo ? .75 * voiceVolume : 0;
  }

  function stopVoice() {
    if (voiceAudio) voiceAudio.pause();
    if (voiceSource) voiceSource.disconnect();
    voiceAudio = null;
    voiceSource = null;
  }

  function oscillator(context, time, duration, from, to, volume, type = "triangle", sustain = false) {
    const source = context.createOscillator();
    source.type = type;
    source.frequency.setValueAtTime(from, time);
    source.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope(context, source, time, duration, volume, source, 0, sustain);
  }

  function envelope(context, source, time, duration, volume, output, offset, sustain = false) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + Math.min(.012, duration / 3));
    if (sustain) gain.gain.setValueAtTime(volume, time + duration - Math.min(.085, duration / 3));
    gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
    output.connect(gain);
    gain.connect(soundOutput(context));
    source.start(time, offset);
    source.stop(time + duration);
  }

  function texture(context, time, duration, frequency, volume, bandwidth = 1, sustain = false) {
    if (!noise) {
      noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const data = noise.getChannelData(0);
      for (let index = 0; index < data.length; index++) data[index] = 2 * Math.random() - 1;
    }
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = sustain;
    const filter = context.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = frequency;
    filter.Q.value = bandwidth;
    source.connect(filter);
    envelope(context, source, time, duration, volume, filter, Math.random() * .55, sustain);
  }

  function click(context, time, pitch, volume) {
    texture(context, time, .045, pitch, volume, 1.3);
    oscillator(context, time, .07, pitch / 3, pitch / 4, volume * .34, "sine");
  }

  function play(cue, duration = .37) {
    if (!snd || !soundVolume) return;
    const context = actx();
    if (!context || context.state === "closed") return;
    const now = context.currentTime + .012;
    if (cue === "capsule") {
      click(context, now, 2150, .16);
      click(context, now + .15, 1410, .12);
      [900, 1250, 690, 1020].forEach((pitch, index) => click(context, now + .29 + index * .093, pitch, .15 - index * .02));
      oscillator(context, now + .59, .14, 145, 76, .12, "sine");
    } else if (cue === "grip") {
      click(context, now, 2700, .19);
      click(context, now + .058, 1720, .15);
    } else if (cue === "land") {
      texture(context, now, .105, 330, .24, .6);
      oscillator(context, now, .17, 128, 55, .14, "sine");
      click(context, now + .07, 1020, .065);
    } else if (cue === "gacha-charge") {
      oscillator(context, now, .62, 196, 522, .06, "sine");
      texture(context, now + .16, .43, 1450, .05, .85);
    } else if (cue === "gacha-open") {
      click(context, now, 2600, .2);
      oscillator(context, now, .32, 740, 988, .07, "triangle");
    } else if (cue === "gacha-jackpot") {
      [523, 659, 784, 1047].forEach((pitch, index) => {
        oscillator(context, now + index * .11, .28, pitch, pitch, .075, "triangle");
      });
      [1047, 1319, 1568].forEach(pitch => oscillator(context, now + .48, .54, pitch, pitch, .04, "sine"));
    } else if (cue.startsWith("hint-")) {
      const pitches = {
        "hint-soft": [620],
        "hint-bright": [622, 740],
        "hint-prismatic": [622, 831, 932, 1109]
      }[cue];
      pitches.forEach((pitch, index) => oscillator(context, now + index * .16, .24, pitch, pitch, .045, "sine"));
    } else {
      const pitch = cue === "lower" ? 122 : cue === "lift" ? 165 : 148;
      oscillator(context, now, duration, pitch, pitch * 1.025, .044, "sawtooth", true);
      oscillator(context, now, duration, pitch * .52, pitch * .52, .025, "sine", true);
      texture(context, now, duration, 725, .057, .7, true);
      click(context, now + Math.max(0, duration - .04), 1830, .08);
    }
  }

  return {play, voiceLine, answerSound, stopVoice, applyVoiceVolume, activateMusic, syncMusic};
})();
