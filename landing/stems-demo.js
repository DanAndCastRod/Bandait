// Bandait — Consola de Stems en Vivo (#stems-demo)
// Motor multipista sincronizado en Web Audio API (4 canales a reloj comun, 0 dependencias externas).
(function () {
  'use strict';

  var consoleEl = document.getElementById('stems-console');
  if (!consoleEl) return;

  var playBtn = document.getElementById('stems-play-btn');
  var playLabel = document.getElementById('stems-play-label');
  var iconPlay = document.getElementById('stems-play-icon-play');
  var iconStop = document.getElementById('stems-play-icon-stop');
  var barNumEl = document.getElementById('stems-bar-num');
  var beatsWrap = document.getElementById('stems-beats');
  var bpmRange = document.getElementById('stems-bpm-range');
  var bpmValEl = document.getElementById('stems-bpm-val');
  var oledSwitch = document.getElementById('stems-oled-switch');
  var statusEl = document.getElementById('stems-status');
  var engineBadge = consoleEl.querySelector('.stems-engine-badge');
  var beatPills = beatsWrap ? Array.prototype.slice.call(beatsWrap.querySelectorAll('.stems-beat-pill')) : [];

  var STEM_IDS = ['drums', 'bass', 'guitar', 'click'];
  var channels = {};

  STEM_IDS.forEach(function (id) {
    var card = consoleEl.querySelector('.stem-channel[data-stem="' + id + '"]');
    if (!card) return;
    var volInput = card.querySelector('.stem-vol');
    channels[id] = {
      id: id,
      card: card,
      soloBtn: card.querySelector('[data-action="solo"]'),
      muteBtn: card.querySelector('[data-action="mute"]'),
      volInput: volInput,
      volOut: card.querySelector('.stem-vol-val'),
      vuFill: card.querySelector('.stem-vu-fill'),
      solo: false,
      mute: false,
      volume: volInput ? Number(volInput.value) / 100 : 0.8,
      gainNode: null,
      analyser: null,
      timeData: null,
      vuSmooth: 0,
    };
  });

  var state = {
    playing: false,
    bpm: bpmRange ? Number(bpmRange.value) : 118,
    stepIndex: 0,
    nextStepTime: 0,
    schedulerTimer: null,
    rafId: null,
    visualQueue: [],
  };

  var audioCtx = null;
  var masterGain = null;
  var noiseBuffer = null;

  // Patron de 2 compases (32 semicorcheas) en Mi menor (Em - G - A - B)
  var BASS_STEPS = [
    82.41, 0, 82.41, 0, 82.41, 0, 98.0, 0,
    110.0, 0, 110.0, 0, 98.0, 0, 73.42, 0,
    82.41, 0, 82.41, 0, 123.47, 0, 110.0, 0,
    98.0, 0, 98.0, 0, 110.0, 0, 123.47, 0,
  ];
  var GUITAR_STEPS = [
    164.81, 0, 0, 164.81, 0, 0, 196.0, 0,
    220.0, 0, 0, 196.0, 0, 146.83, 0, 0,
    164.81, 0, 0, 164.81, 246.94, 0, 220.0, 0,
    196.0, 0, 220.0, 0, 246.94, 0, 196.0, 0,
  ];

  function ensureAudio() {
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      audioCtx = new AC();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = 0.85;
      masterGain.connect(audioCtx.destination);

      // Buffer de ruido blanco reutilizable para snare y hi-hat
      var len = Math.floor(audioCtx.sampleRate * 0.25);
      noiseBuffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
      var data = noiseBuffer.getChannelData(0);
      for (var i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      STEM_IDS.forEach(function (id) {
        var ch = channels[id];
        if (!ch) return;
        ch.gainNode = audioCtx.createGain();
        ch.analyser = audioCtx.createAnalyser();
        ch.analyser.fftSize = 256;
        ch.timeData = new Uint8Array(ch.analyser.fftSize);
        ch.gainNode.connect(ch.analyser);
        ch.analyser.connect(masterGain);
      });
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    applyMixGains();
    return true;
  }

  function hasAnySolo() {
    return STEM_IDS.some(function (id) {
      return channels[id] && channels[id].solo;
    });
  }

  function isChannelAudible(ch) {
    if (ch.mute) return false;
    if (hasAnySolo()) return ch.solo;
    return true;
  }

  function applyMixGains() {
    var anySolo = hasAnySolo();
    STEM_IDS.forEach(function (id) {
      var ch = channels[id];
      if (!ch) return;
      var audible = isChannelAudible(ch);
      var target = audible ? ch.volume : 0;
      if (ch.gainNode && audioCtx) {
        ch.gainNode.gain.setTargetAtTime(target, audioCtx.currentTime, 0.015);
      }
      ch.card.classList.toggle('is-solo', ch.solo);
      ch.card.classList.toggle('is-muted', ch.mute);
      ch.card.classList.toggle('is-dimmed', ch.mute || (anySolo && !ch.solo));
      if (ch.soloBtn) ch.soloBtn.setAttribute('aria-pressed', ch.solo ? 'true' : 'false');
      if (ch.muteBtn) ch.muteBtn.setAttribute('aria-pressed', ch.mute ? 'true' : 'false');
    });
  }

  // ---- Sintesis por canal ----
  function triggerKick(time, dest) {
    var osc = audioCtx.createOscillator();
    var gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.12);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.85, time + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.22);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(time);
    osc.stop(time + 0.24);
  }

  function triggerSnare(time, dest) {
    var src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    var filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1850, time);
    filter.Q.value = 1.1;
    var nGain = audioCtx.createGain();
    nGain.gain.setValueAtTime(0.5, time);
    nGain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(dest);
    src.start(time);
    src.stop(time + 0.18);

    var body = audioCtx.createOscillator();
    var bGain = audioCtx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(210, time);
    body.frequency.exponentialRampToValueAtTime(115, time + 0.08);
    bGain.gain.setValueAtTime(0.32, time);
    bGain.gain.exponentialRampToValueAtTime(0.001, time + 0.11);
    body.connect(bGain);
    bGain.connect(dest);
    body.start(time);
    body.stop(time + 0.12);
  }

  function triggerHiHat(time, dest, accent) {
    var src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    var hp = audioCtx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(7200, time);
    var gain = audioCtx.createGain();
    gain.gain.setValueAtTime(accent ? 0.18 : 0.1, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.055);
    src.connect(hp);
    hp.connect(gain);
    gain.connect(dest);
    src.start(time);
    src.stop(time + 0.06);
  }

  function triggerBass(time, freq, stepDur, dest) {
    var osc = audioCtx.createOscillator();
    var sub = audioCtx.createOscillator();
    var filter = audioCtx.createBiquadFilter();
    var gain = audioCtx.createGain();
    osc.type = 'sawtooth';
    sub.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    sub.frequency.setValueAtTime(freq * 0.5, time);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(620, time);
    filter.frequency.exponentialRampToValueAtTime(190, time + stepDur * 1.8);
    filter.Q.value = 2.4;

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.42, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, time + stepDur * 1.9);

    osc.connect(filter);
    sub.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc.start(time);
    sub.start(time);
    osc.stop(time + stepDur * 2);
    sub.stop(time + stepDur * 2);
  }

  function triggerGuitar(time, freq, stepDur, dest) {
    var osc1 = audioCtx.createOscillator();
    var osc2 = audioCtx.createOscillator();
    var filter = audioCtx.createBiquadFilter();
    var gain = audioCtx.createGain();
    osc1.type = 'sawtooth';
    osc2.type = 'square';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 1.498, time); // Quinta justa
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1280, time);
    filter.Q.value = 1.3;

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.24, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, time + stepDur * 2.1);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + stepDur * 2.2);
    osc2.stop(time + stepDur * 2.2);
  }

  function triggerClick(time, isDownbeat, dest) {
    var osc = audioCtx.createOscillator();
    var gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isDownbeat ? 1760 : 1175, time);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(isDownbeat ? 0.36 : 0.22, time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.045);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(time);
    osc.stop(time + 0.05);
  }

  function scheduleStep(step, time) {
    var stepDur = 60 / state.bpm / 4; // semicorchea
    var inBar = step % 16;
    var inPattern = step % 32;

    // 1. Bateria
    if (channels.drums && channels.drums.gainNode) {
      var dDest = channels.drums.gainNode;
      if (inBar === 0 || inBar === 6 || inBar === 8 || inBar === 10) {
        triggerKick(time, dDest);
      }
      if (inBar === 4 || inBar === 12) {
        triggerSnare(time, dDest);
      }
      if (inBar % 2 === 0) {
        triggerHiHat(time, dDest, inBar % 4 === 0);
      }
    }

    // 2. Bajo
    if (channels.bass && channels.bass.gainNode && BASS_STEPS[inPattern] > 0) {
      triggerBass(time, BASS_STEPS[inPattern], stepDur, channels.bass.gainNode);
    }

    // 3. Guitarra / Synth
    if (channels.guitar && channels.guitar.gainNode && GUITAR_STEPS[inPattern] > 0) {
      triggerGuitar(time, GUITAR_STEPS[inPattern], stepDur, channels.guitar.gainNode);
    }

    // 4. Click / Guia (pulsos 1, 2, 3, 4)
    if (inBar % 4 === 0) {
      var beat = Math.floor(inBar / 4) + 1;
      var bar = Math.floor(step / 16) + 1;
      if (channels.click && channels.click.gainNode) {
        triggerClick(time, beat === 1, channels.click.gainNode);
      }
      state.visualQueue.push({ time: time, bar: bar, beat: beat });
    }
  }

  function schedulerTick() {
    if (!state.playing || !audioCtx) return;
    var horizon = audioCtx.currentTime + 0.12;
    while (state.nextStepTime < horizon) {
      scheduleStep(state.stepIndex, state.nextStepTime);
      state.nextStepTime += 60 / state.bpm / 4;
      state.stepIndex += 1;
    }
  }

  function updateBeatUI(bar, beat) {
    if (barNumEl) {
      barNumEl.textContent = bar < 10 ? '0' + bar : String(bar);
    }
    beatPills.forEach(function (pill, idx) {
      var active = idx + 1 === beat;
      pill.classList.toggle('is-active', active);
      pill.classList.toggle('is-downbeat', idx === 0);
    });
  }

  function renderFrame() {
    if (audioCtx && state.playing) {
      var now = audioCtx.currentTime;
      while (state.visualQueue.length > 0 && state.visualQueue[0].time <= now + 0.015) {
        var evt = state.visualQueue.shift();
        updateBeatUI(evt.bar, evt.beat);
      }
    }

    var anyActive = state.playing;
    STEM_IDS.forEach(function (id) {
      var ch = channels[id];
      if (!ch || !ch.vuFill) return;
      var targetPct = 0;
      if (state.playing && ch.analyser && ch.timeData && isChannelAudible(ch)) {
        ch.analyser.getByteTimeDomainData(ch.timeData);
        var sumSq = 0;
        for (var i = 0; i < ch.timeData.length; i++) {
          var v = (ch.timeData[i] - 128) / 128;
          sumSq += v * v;
        }
        var rms = Math.sqrt(sumSq / ch.timeData.length);
        targetPct = Math.min(100, Math.round(rms * 320));
      }
      ch.vuSmooth = ch.vuSmooth * 0.72 + targetPct * 0.28;
      if (ch.vuSmooth < 0.5) ch.vuSmooth = 0;
      ch.vuFill.style.width = ch.vuSmooth.toFixed(1) + '%';
      if (ch.vuSmooth > 0) anyActive = true;
    });

    if (anyActive) {
      state.rafId = requestAnimationFrame(renderFrame);
    } else {
      state.rafId = null;
    }
  }

  function startPlayback() {
    if (!ensureAudio()) {
      if (statusEl) statusEl.textContent = 'Web Audio API no disponible en este navegador.';
      return;
    }
    state.playing = true;
    state.stepIndex = 0;
    state.visualQueue = [];
    state.nextStepTime = audioCtx.currentTime + 0.05;
    if (state.schedulerTimer) clearInterval(state.schedulerTimer);
    state.schedulerTimer = setInterval(schedulerTick, 25);

    playBtn.setAttribute('aria-pressed', 'true');
    if (playLabel) playLabel.textContent = 'Detener ensayo';
    if (iconPlay) iconPlay.style.display = 'none';
    if (iconStop) iconStop.style.display = '';
    if (statusEl) statusEl.textContent = 'Ensayo en vivo activo · 4 pistas sincronizadas a ' + state.bpm + ' BPM.';
    if (!state.rafId) state.rafId = requestAnimationFrame(renderFrame);
  }

  function stopPlayback() {
    state.playing = false;
    if (state.schedulerTimer) {
      clearInterval(state.schedulerTimer);
      state.schedulerTimer = null;
    }
    state.visualQueue = [];
    beatPills.forEach(function (pill) {
      pill.classList.remove('is-active');
    });
    if (barNumEl) barNumEl.textContent = '01';

    playBtn.setAttribute('aria-pressed', 'false');
    if (playLabel) playLabel.textContent = 'Iniciar ensayo';
    if (iconPlay) iconPlay.style.display = '';
    if (iconStop) iconStop.style.display = 'none';
    if (statusEl) statusEl.textContent = 'Motor Web Audio en espera · 4 pistas sintetizadas en tiempo real (sin descargas externas).';
  }

  // ---- Eventos ----
  playBtn.addEventListener('click', function () {
    if (state.playing) stopPlayback();
    else startPlayback();
  });

  if (bpmRange) {
    bpmRange.addEventListener('input', function () {
      state.bpm = Number(bpmRange.value);
      if (bpmValEl) bpmValEl.textContent = state.bpm + ' BPM';
      if (engineBadge) engineBadge.textContent = 'WEB AUDIO SYNC · ' + state.bpm + ' BPM';
      if (state.playing && statusEl) {
        statusEl.textContent = 'Ensayo en vivo activo · 4 pistas sincronizadas a ' + state.bpm + ' BPM.';
      }
    });
  }

  if (oledSwitch) {
    oledSwitch.addEventListener('change', function () {
      var on = oledSwitch.checked;
      consoleEl.classList.toggle('is-oled', on);
      consoleEl.setAttribute('data-oled', on ? 'true' : 'false');
    });
  }

  STEM_IDS.forEach(function (id) {
    var ch = channels[id];
    if (!ch) return;
    if (ch.soloBtn) {
      ch.soloBtn.addEventListener('click', function () {
        ch.solo = !ch.solo;
        if (ch.solo) ch.mute = false;
        applyMixGains();
      });
    }
    if (ch.muteBtn) {
      ch.muteBtn.addEventListener('click', function () {
        ch.mute = !ch.mute;
        if (ch.mute) ch.solo = false;
        applyMixGains();
      });
    }
    if (ch.volInput) {
      ch.volInput.addEventListener('input', function () {
        var val = Number(ch.volInput.value);
        ch.volume = val / 100;
        if (ch.volOut) ch.volOut.textContent = val + '%';
        applyMixGains();
      });
    }
  });

  applyMixGains();
})();
