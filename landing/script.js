// Bandait — pagina publica: menu del telefono, entradas al hacer scroll y el monitor de tarima
// de "Pruebalo aqui". Sin dependencias. Sin JavaScript la pagina se lee completa.
(function () {
  'use strict';
  var doc = document.documentElement;
  doc.classList.add('js');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------------- Menu del telefono ----------------
  var nav = document.querySelector('.tile-nav');
  var toggle = document.querySelector('.nav-toggle');
  if (nav && toggle) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.textContent = open ? 'Cerrar' : 'Menú';
    });
    nav.querySelectorAll('a').forEach(function (a) {
      a.addEventListener('click', function () {
        nav.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.textContent = 'Menú';
      });
    });
  }

  // ---------------- Entradas: titulo, texto y cuadro, escalonados ----------------
  var groups = [
    ['.stages', ['h2', '.stage']],
    ['.features', ['h2', '.cell']],
    ['.showcase', ['h2', '.showcase-head p', '.demo', '.demo-note']],
    ['.hub', ['h2', '.hub-board > *']],
    ['.access', ['.access-row > *', '.access-main h2', '.access-main p', '.access-links li']],
    ['.footer', ['.fm-bar', '.fm-word', '.footer-cols > *']],
  ];
  var risers = [];
  groups.forEach(function (g) {
    var root = document.querySelector(g[0]);
    if (!root) return;
    var i = 0;
    g[1].forEach(function (sel) {
      root.querySelectorAll(sel).forEach(function (el) {
        el.classList.add('rise');
        el.style.setProperty('--delay', Math.min(i, 8) * 70 + 'ms');
        risers.push(el);
        i++;
      });
    });
  });
  var shutter = document.querySelector('.shutter');
  if ('IntersectionObserver' in window && !reduced) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) {
          e.target.classList.add('in');
          io.unobserve(e.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    risers.forEach(function (el) { io.observe(el); });
  } else {
    risers.forEach(function (el) { el.classList.add('in'); });
  }
  if (shutter) requestAnimationFrame(function () { shutter.classList.add('open'); });
  var flank = document.querySelector('.access-flank');
  if (flank && !reduced) flank.classList.add('drift');

  // ---------------- Monitor de tarima ----------------
  var stage = document.getElementById('demo-stage');
  if (!stage) return;
  var beatEl = document.getElementById('demo-beat');
  var dotsEl = document.getElementById('demo-dots');
  var bpmEl = document.getElementById('demo-bpm');
  var linkEl = document.getElementById('demo-link');
  var sectionEl = document.getElementById('demo-section');
  var ctlPlay = document.getElementById('ctl-play');
  var ctlBpm = document.getElementById('ctl-bpm');
  var ctlMeter = document.getElementById('ctl-meter');
  var ctlWifi = document.getElementById('ctl-wifi');
  var ctlFlash = document.getElementById('ctl-flash');
  var ctlSound = document.getElementById('ctl-sound');

  var SECTIONS = ['Intro', 'Estrofa', 'Coro', 'Estrofa', 'Coro', 'Final'];
  var state = { bpm: 120, meter: 4, playing: !reduced, start: performance.now(), barsPerSection: 4 };
  if (reduced) ctlPlay.checked = false;
  var audio = null;
  var scheduledUntil = 0; // en segundos del AudioContext
  var audioStart = 0;

  function beatDur() { return 60 / state.bpm; }
  function buildDots() {
    dotsEl.innerHTML = '';
    for (var i = 0; i < state.meter; i++) {
      var d = document.createElement('i');
      if (i === 0) d.className = 'first';
      dotsEl.appendChild(d);
    }
  }
  buildDots();

  // Reinicia la fase manteniendo el compas en el uno (como un cambio de tempo del lider).
  function restart() {
    state.start = performance.now();
    if (audio) {
      audioStart = audio.currentTime + 0.06;
      scheduledUntil = audioStart;
    }
  }

  function click(time, accent) {
    var osc = audio.createOscillator();
    var gain = audio.createGain();
    osc.frequency.value = accent ? 1760 : 1175;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    osc.connect(gain).connect(audio.destination);
    osc.start(time);
    osc.stop(time + 0.06);
  }

  // Programador con anticipacion: agenda los clics de los proximos 120 ms en el reloj de audio.
  function schedule() {
    if (!audio || !ctlSound.checked || !state.playing) return;
    var horizon = audio.currentTime + 0.12;
    var d = beatDur();
    if (scheduledUntil < audio.currentTime) {
      var passed = Math.ceil((audio.currentTime - audioStart) / d);
      scheduledUntil = audioStart + passed * d;
    }
    while (scheduledUntil < horizon) {
      var n = Math.round((scheduledUntil - audioStart) / d);
      click(scheduledUntil, n % state.meter === 0);
      scheduledUntil += d;
    }
  }
  setInterval(schedule, 25);

  var lastBeat = -1;
  function frame(now) {
    if (state.playing) {
      var elapsed;
      if (audio && ctlSound.checked) elapsed = audio.currentTime - audioStart;
      else elapsed = (now - state.start) / 1000;
      var n = Math.max(0, Math.floor(elapsed / beatDur()));
      if (n !== lastBeat) {
        lastBeat = n;
        var inBar = n % state.meter;
        var bar = Math.floor(n / state.meter);
        beatEl.textContent = String(inBar + 1);
        beatEl.classList.toggle('down', inBar === 0);
        if (!reduced) {
          beatEl.classList.add('hit');
          setTimeout(function () { beatEl.classList.remove('hit'); }, 90);
        }
        var dots = dotsEl.children;
        for (var i = 0; i < dots.length; i++) dots[i].classList.toggle('on', i <= inBar);
        if (inBar === 0 && ctlFlash.checked) {
          stage.classList.add('flash');
          setTimeout(function () { stage.classList.remove('flash'); }, 110);
        }
        sectionEl.textContent = SECTIONS[Math.floor(bar / state.barsPerSection) % SECTIONS.length];
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  ctlPlay.addEventListener('change', function () {
    state.playing = ctlPlay.checked;
    if (state.playing) { lastBeat = -1; restart(); }
  });
  ctlBpm.addEventListener('input', function () {
    state.bpm = Number(ctlBpm.value);
    bpmEl.textContent = state.bpm + ' BPM';
    lastBeat = -1;
    restart();
  });
  ctlMeter.addEventListener('change', function () {
    state.meter = Number(ctlMeter.value);
    buildDots();
    lastBeat = -1;
    restart();
  });
  ctlWifi.addEventListener('change', function () {
    // El volante de inercia: el tempo sigue igual sin red; al volver, se realinea con el lider.
    stage.classList.toggle('offline', ctlWifi.checked);
    linkEl.textContent = ctlWifi.checked ? 'Sin red · sigue en tiempo' : 'Realineado con el líder';
    if (!ctlWifi.checked) setTimeout(function () { if (!ctlWifi.checked) linkEl.textContent = 'Conectado al líder'; }, 2400);
  });
  ctlSound.addEventListener('change', function () {
    if (ctlSound.checked) {
      try {
        if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
        if (audio.state === 'suspended') audio.resume();
        lastBeat = -1;
        restart();
      } catch (err) {
        ctlSound.checked = false;
      }
    }
  });
  document.getElementById('demo-controls').addEventListener('submit', function (e) { e.preventDefault(); });
})();
