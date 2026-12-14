// Ember Eye — звуки. Всё синтезируется на лету через WebAudio, без звуковых файлов.
'use strict';

const Sound = (() => {
  const AC = window.AudioContext || window.webkitAudioContext;
  let ctx = null, master = null, verb = null, noiseBuf = null;

  function init() {
    if (!ctx) {
      ctx = new AC();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 6;
      comp.connect(ctx.destination);
      master = ctx.createGain(); master.gain.value = 0.55; master.connect(comp);
      verb = ctx.createConvolver(); verb.buffer = impulse(3.2, 2.6);
      const wet = ctx.createGain(); wet.gain.value = 0.4; verb.connect(wet).connect(comp);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx.currentTime + 0.01;
  }

  function impulse(sec, decay) {
    const len = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return b;
  }

  // Подключить звук к выходу: сухой + доля в реверберацию.
  function out(node, wet = 0.5) {
    node.connect(master);
    const g = ctx.createGain(); g.gain.value = wet; node.connect(g).connect(verb);
  }
  function envGain(t0, attack, peak, decay) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
    return g;
  }

  // Низкий удар: синус, падающий по частоте.
  function boom(t0, f0, f1, dur, vol, wet = 0.3) {
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    const g = envGain(t0, 0.005, vol, dur);
    o.connect(g); out(g, wet);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }
  // Шум через фильтр, частота фильтра может плыть.
  function hiss(t0, type, f0, f1, q, attack, dur, vol, wet = 0.5) {
    const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t0);
    f.frequency.exponentialRampToValueAtTime(f1, t0 + attack + dur);
    const g = envGain(t0, attack, vol, dur);
    s.connect(f).connect(g); out(g, wet);
    s.start(t0); s.stop(t0 + attack + dur + 0.05);
  }
  // Колокол: несколько негармонических обертонов.
  function bell(t0, f, dur, vol, partials = [1, 2.76, 5.4, 8.93], wet = 0.6) {
    partials.forEach((p, i) => {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.value = f * p;
      const g = envGain(t0, 0.003, vol / (i + 1.3), dur / (1 + i * 0.6));
      o.connect(g); out(g, wet);
      o.start(t0); o.stop(t0 + dur + 0.05);
    });
  }
  // Гудящий дрон: две расстроенные пилы через плывущий фильтр.
  function drone(t0, f, dur, vol) {
    const f1 = ctx.createBiquadFilter(); f1.type = 'lowpass'; f1.Q.value = 8;
    f1.frequency.setValueAtTime(150, t0);
    f1.frequency.exponentialRampToValueAtTime(1400, t0 + dur * 0.35);
    f1.frequency.exponentialRampToValueAtTime(90, t0 + dur);
    const g = envGain(t0, dur * 0.25, vol, dur * 0.75);
    [f, f * 1.012, f * 2.003].forEach((fr) => {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr;
      o.connect(f1); o.start(t0); o.stop(t0 + dur + 0.05);
    });
    f1.connect(g); out(g, 0.6);
  }

  const api = {
    enabled: true,
    state: () => (ctx ? ctx.state : 'none'),

    // Пробуждение: зажёгся уголёк k = 1..3, каждый следующий выше и плотнее.
    awaken(k) {
      if (!api.enabled) return; const t = init();
      boom(t, 90 + k * 15, 38, 0.45, 0.7);
      hiss(t, 'lowpass', 900, 200, 0.7, 0.002, 0.18, 0.25, 0.2);
      bell(t + 0.02, [392, 466, 587][k - 1], 1.6, 0.18, [1, 2.0, 3.01]);
    },

    // Смена узора.
    stage(n) {
      if (!api.enabled) return; const t = init();
      if (n === 0) {            // Тлеющий: мягкий тёплый удар
        boom(t, 110, 40, 0.5, 0.8);
        hiss(t, 'lowpass', 500, 120, 0.7, 0.002, 0.25, 0.3, 0.2);
        bell(t, 330, 2.0, 0.15, [1, 2.0, 3.0]);
      } else if (n === 1) {     // Клинки: свист лезвий и металл
        boom(t, 150, 45, 0.45, 0.85);
        hiss(t, 'bandpass', 4200, 500, 3, 0.04, 0.4, 0.5, 0.4);
        bell(t + 0.03, 523, 2.4, 0.22);
        bell(t + 0.05, 529, 2.4, 0.16);
      } else if (n === 2) {     // Звезда: быстрое арпеджио из семи нот
        boom(t, 95, 34, 0.7, 0.9);
        [0, 3, 5, 7, 10, 12, 15].forEach((st, i) =>
          bell(t + i * 0.045, 392 * Math.pow(2, st / 12), 1.8, 0.12, [1, 2.76, 5.4]));
        hiss(t, 'highpass', 7000, 3000, 0.5, 0.002, 0.6, 0.12, 0.8);
      } else {                  // Затмение: всасывающий подъём, удар и долгий гул
        hiss(t, 'lowpass', 300, 3000, 1, 0.35, 0.05, 0.35, 0.3);
        boom(t + 0.35, 70, 22, 1.8, 1.0, 0.5);
        drone(t + 0.3, 55, 4.5, 0.22);
        bell(t + 0.35, 110, 5.0, 0.2, [1, 1.5, 2.76]);
      }
    },

    // Двойной клик: узор разлетается на осколки.
    burst(n) {
      if (!api.enabled) return; const t = init();
      boom(t, 180, 30, 0.6, 0.9);
      hiss(t, 'bandpass', 7000, 600, 1.5, 0.002, 0.5, 0.6, 0.5);
      for (let i = 0; i < 12; i++) {
        const f = 1600 + Math.random() * 4200 + n * 300;
        bell(t + Math.random() * 0.45, f, 0.25 + Math.random() * 0.5, 0.06, [1, 2.4], 0.7);
      }
    },

    // Клик мимо глаза: тихий щелчок.
    tick() {
      if (!api.enabled) return; const t = init();
      hiss(t, 'highpass', 3000, 2000, 0.5, 0.001, 0.05, 0.12, 0.3);
      bell(t, 1250, 0.4, 0.04, [1, 2.76]);
    },
  };
  return api;
})();
