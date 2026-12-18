const arcadeAudio = (() => {
  let noise;
  let voiceAudio, voiceSource, voiceBus;

  function voiceLine(name, fallback) {
    if (!vo || !voiceVolume) return;
    stopSpeech();
    voiceAudio = new Audio(`arcade-audio/${name}.mp3`);
    const context = actx();
    if (context) {
      if (!voiceBus) {
        voiceBus = context.createGain();
        voiceBus.connect(context.destination);
      }
      voiceSource = context.createMediaElementSource(voiceAudio);
      voiceSource.connect(voiceBus);
    }
    applyVoiceVolume();
    const clip = voiceAudio;
    clip.play().catch(() => {
      if (voiceAudio === clip && fallback) say(fallback);
    });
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

  function oscillator(context, time, duration, from, to, volume, type = "triangle") {
    const source = context.createOscillator();
    source.type = type;
    source.frequency.setValueAtTime(from, time);
    source.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope(context, source, time, duration, volume);
  }

  function envelope(context, source, time, duration, volume, output = source, offset = 0) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + Math.min(.012, duration / 3));
    gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
    output.connect(gain);
    gain.connect(soundOutput(context));
    source.start(time, offset);
    source.stop(time + duration);
  }

  function texture(context, time, duration, frequency, volume, bandwidth = 1) {
    if (!noise) {
      noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const data = noise.getChannelData(0);
      for (let index = 0; index < data.length; index++) data[index] = 2 * Math.random() - 1;
    }
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = frequency;
    filter.Q.value = bandwidth;
    source.connect(filter);
    envelope(context, source, time, duration, volume, filter, Math.random() * .55);
  }

  function click(context, time, pitch, volume) {
    texture(context, time, .045, pitch, volume, 1.3);
    oscillator(context, time, .07, pitch / 3, pitch / 4, volume * .34, "sine");
  }

  function play(cue) {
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
    } else {
      const pitch = cue === "lower" ? 122 : cue === "lift" ? 165 : 148;
      oscillator(context, now, .37, pitch, pitch * 1.18, .068, "sawtooth");
      oscillator(context, now, .36, pitch * .52, pitch * .56, .035, "sine");
      texture(context, now, .37, 725, .10, .7);
      click(context, now + .34, 1830, .08);
    }
  }

  return {play, voiceLine, stopVoice, applyVoiceVolume};
})();
