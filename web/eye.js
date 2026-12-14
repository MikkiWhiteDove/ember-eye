// Ember Eye — ASCII-глаз на весь экран. Общий рендерер для Mac (WKWebView) и Windows (WebView2).
// Два прохода WebGL2: (1) сцена считается в разрешении сетки символов, (2) каждая клетка рисуется глифом.
'use strict';

(() => {
  const STAGES = ['Тлеющий', 'Клинки', 'Звезда', 'Затмение'];
  const RAMP = " .'`,:;-~=+*ox%#@";          // от тёмного к яркому
  const CELL_CSS = { w: 6, h: 11 };          // размер клетки в CSS-пикселях
  const IRIS_R = 0.15;                       // радиус радужки в долях высоты экрана

  const canvas = document.getElementById('c');
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!gl) { document.body.innerHTML = '<p style="color:#f33;font:16px monospace;padding:2em">WebGL2 недоступен</p>'; return; }

  const VS = `#version 300 es
  in vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

  const SCENE_FS = `#version 300 es
  precision highp float;
  uniform vec2 uRes, uCell;
  uniform float uTime, uMix, uPulse, uBurst, uFinale, uLid, uEmbers;
  uniform int uStage, uPrev;
  uniform vec2 uLook;
  uniform vec3 uRipple;
  out vec4 o;
  const float R = ${IRIS_R.toFixed(3)};
  const float PI = 3.14159265;

  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
  float segd(vec2 p, vec2 a, vec2 b){ vec2 pa = p-a, ba = b-a; float h = clamp(dot(pa,ba)/dot(ba,ba), 0.0, 1.0); return length(pa - ba*h); }

  // Узор радужки: v — точка относительно центра радужки. Возвращает яркость 0..1.
  float pattern(int s, vec2 v, float t){
    float rho = length(v) / R;
    float a = atan(v.y, v.x);
    float fibers = 0.60 + 0.16*sin(a*46.0 + noise(vec2(a*5.0, rho*7.0))*3.0) * smoothstep(0.2, 0.9, rho);
    float val;
    if (s == 0) {            // Тлеющий: кольцо и до трёх угольков, зажигаются по клику
      float ring = smoothstep(0.04, 0.0, abs(rho - 0.56)) * clamp(uEmbers, 0.0, 1.0);
      float dots = 0.0;
      for (int i = 0; i < 3; i++) {
        float k = clamp(uEmbers - float(i), 0.0, 1.0);          // 0 — ещё не зажёгся, 1 — горит
        if (k <= 0.0) continue;
        float th = t*0.55*clamp(uEmbers, 0.0, 1.0) + float(i)*2.0943951 + (1.0 - k)*1.2;
        float r = mix(0.0, 0.026, k);
        // искра-астроида: четыре острых луча, вращается вокруг себя
        vec2 d = v - vec2(cos(th), sin(th))*0.56*R;
        float sa = t*1.7 + float(i);
        d = mat2(cos(sa), -sin(sa), sin(sa), cos(sa)) * d;
        float ast = pow(abs(d.x), 0.5) + pow(abs(d.y), 0.5);
        dots = max(dots, k * smoothstep(sqrt(r*1.6), sqrt(r*1.6)*0.8, ast));
      }
      val = fibers + 0.22*ring - 0.8*dots;
    } else if (s == 1) {     // Клинки: семь спиральных лезвий
      float sp = sin(7.0*(a - t*0.9) + 9.0*log(max(rho, 0.05)));
      float blade = smoothstep(0.5, 0.85, sp) * smoothstep(0.18, 0.32, rho) * smoothstep(1.0, 0.84, rho);
      val = fibers - 0.72*blade;
    } else if (s == 2) {     // Звезда: семиконечная звезда {7/3} в круге
      float d = 1e3, rot = -t*0.35;
      for (int i = 0; i < 7; i++) {
        float a1 = rot + float(i)*0.8975979, a2 = rot + float(i+3)*0.8975979;
        d = min(d, segd(v, vec2(cos(a1), sin(a1))*0.86*R, vec2(cos(a2), sin(a2))*0.86*R));
      }
      float line = smoothstep(0.011, 0.004, d);
      float circ = smoothstep(0.011, 0.004, abs(length(v) - 0.86*R));
      val = fibers - 0.78*max(line, circ);
    } else {                 // Затмение: тёмный диск и бегущие кольца короны
      float rings = 0.5 + 0.5*sin(rho*36.0 - t*5.0);
      val = mix(0.10, 0.88*rings, smoothstep(0.46, 0.6, rho));
      val += 0.65*smoothstep(0.07, 0.0, abs(rho - 0.47));
    }
    val = max(val, 0.95*smoothstep(0.05, 0.0, abs(rho - 0.94)));   // ободок радужки
    if (s != 3) val = mix(val, 0.02, smoothstep(0.2, 0.16, rho));   // зрачок
    return clamp(val, 0.0, 1.0);
  }

  void main(){
    vec2 cell = floor(gl_FragCoord.xy);
    vec2 q = ((cell + 0.5)*uCell - 0.5*uRes) / uRes.y;
    float t = uTime;
    float rad = length(q), ang = atan(q.y, q.x);

    // --- фон: лучи, кольца, цифровой дождь ---
    float rays = smoothstep(0.93, 1.0, sin(ang*9.0 + sin(rad*3.0 - t*0.2)*0.6)) * 0.22;
    float web  = smoothstep(0.96, 1.0, sin(rad*22.0 - t*0.4)) * 0.12 * smoothstep(0.2, 0.5, rad);
    float speed = 3.0 + 9.0*hash(vec2(cell.x, 7.0));
    float rain = step(0.955, hash(vec2(cell.x, floor(cell.y*0.5 + t*speed)))) * 0.28;
    float bg = max(max(rays, web), rain) + 0.05*noise(q*30.0 + t*0.3);
    // финал «Затмения»: весь экран затягивают кольца
    float storm = 0.33 + 0.27*sin(rad*28.0 - t*3.5 + sin(ang*3.0 + t)*0.8);
    bg = mix(bg, storm, uFinale*smoothstep(0.0, 0.25, rad));

    float val = bg;
    float white = 0.0;

    // --- глаз ---
    float scale = 1.0 + 0.07*uPulse + 0.18*uFinale;
    vec2 e = q / scale;
    float W = 0.46, H = 0.205 * uLid;
    float xn = clamp(e.x / W, -1.0, 1.0);
    float lidY = H * pow(max(1.0 - xn*xn, 0.0), 0.85);
    bool inEye = abs(e.x) < W && abs(e.y) < lidY;
    float lidEdge = (abs(e.x) < W) ? smoothstep(0.009, 0.0, abs(abs(e.y) - lidY)) : 0.0;

    vec2 v = e - uLook;
    // разлёт осколков при двойном клике
    float sector = floor((atan(v.y, v.x) + PI) / (2.0*PI) * 14.0);
    vec2 dir = normalize(v + 1e-5);
    vec2 pv = v - dir * uBurst * (0.04 + 0.32*hash(vec2(sector, 3.0)));
    float pr = length(pv);
    bool inIris = pr < R * (uStage == 3 ? 1.0 + 0.4*uFinale : 1.0);

    if (inEye) {
      float shade = 0.30 + 0.30*(1.0 - xn*xn);
      float stripes = 0.85 + 0.15*step(0.5, fract(cell.y*0.5));
      float vein = smoothstep(0.92, 1.0, noise(e*vec2(30.0, 60.0))) * 0.35;
      val = shade*stripes;
      white = 0.75 - vein;
      if (inIris) {
        float a = pattern(uPrev, pv, t), b = pattern(uStage, pv, t);
        float m = smoothstep(0.0, 1.0, uMix);
        val = mix(a, b, m);
        val += (hash(cell + floor(t*24.0)) - 0.5) * 0.9 * sin(m*PI);   // помехи на смене узора
        // блик
        val = max(val, smoothstep(0.022, 0.012, length(pv - vec2(-0.38, 0.4)*R)));
        white = smoothstep(0.022, 0.012, length(pv - vec2(-0.38, 0.4)*R));
        // тень от верхнего века
        val *= 0.55 + 0.45*smoothstep(0.0, 0.05, lidY - e.y);
      }
    } else if (inIris && uBurst > 0.02) {   // осколки, вылетевшие за пределы глаза
      val = pattern(uStage, pv, t) * (1.0 - 0.4*uBurst);
    }
    val = max(val, 0.8*lidEdge);

    // ударная волна от клика по глазу и рябь от клика по столу
    float wave = (1.0 - uPulse) * 1.5;
    val += 0.7*uPulse*smoothstep(0.035, 0.0, abs(rad - wave));
    if (uRipple.z >= 0.0 && uRipple.z < 1.5) {
      float rr = uRipple.z * 0.35;
      val += 0.5*(1.0 - uRipple.z/1.5)*smoothstep(0.012, 0.0, abs(length(q - uRipple.xy) - rr));
    }
    val += (hash(cell + floor(t*10.0)) - 0.5) * 0.04;   // лёгкое мерцание символов
    o = vec4(clamp(val, 0.0, 1.0), white, 0.0, 1.0);
  }`;

  const GLYPH_FS = `#version 300 es
  precision highp float;
  uniform sampler2D uScene, uAtlas;
  uniform vec2 uGrid, uCell;
  uniform float uN;
  out vec4 o;
  void main(){
    vec2 fc = gl_FragCoord.xy;
    vec2 cell = floor(fc / uCell);
    vec4 s = texture(uScene, (cell + 0.5) / uGrid);
    vec2 local = fract(fc / uCell); local.y = 1.0 - local.y;
    float v = s.r;
    float idx = floor(clamp(v, 0.0, 0.999) * uN);
    float g = texture(uAtlas, vec2((idx + local.x) / uN, local.y)).r;
    vec3 red = vec3(1.0, 0.09, 0.07);
    vec3 col = mix(red*(0.22 + 0.95*v), vec3(1.0, 0.84, 0.80)*(0.25 + 0.85*v), s.g);
    col += vec3(1.0, 0.55, 0.5) * smoothstep(0.86, 1.0, v) * 0.55;
    o = vec4(col * g, 1.0);
  }`;

  function compile(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }
  const scene = program(SCENE_FS), glyph = program(GLYPH_FS);

  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  function tex(filter) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  const sceneTex = tex(gl.NEAREST), atlasTex = tex(gl.NEAREST);
  const fbo = gl.createFramebuffer();

  let W = 0, H = 0, cw = 0, ch = 0, gw = 0, gh = 0, dpr = 1;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.round(innerWidth * dpr); H = Math.round(innerHeight * dpr);
    canvas.width = W; canvas.height = H;
    cw = Math.round(CELL_CSS.w * dpr); ch = Math.round(CELL_CSS.h * dpr);
    gw = Math.ceil(W / cw); gh = Math.ceil(H / ch);

    gl.bindTexture(gl.TEXTURE_2D, sceneTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gw, gh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // атлас глифов: одна строка символов, каждый в клетке cw×ch
    const a = document.createElement('canvas');
    a.width = cw * RAMP.length; a.height = ch;
    const x = a.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, a.width, a.height);
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = `bold ${Math.round(ch * 0.92)}px Menlo, Consolas, monospace`;
    for (let i = 0; i < RAMP.length; i++) x.fillText(RAMP[i], i * cw + cw / 2, ch / 2 + dpr * 0.5);
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, a);
  }
  addEventListener('resize', resize);
  resize();

  // ---------- состояние ----------
  const S = {
    stage: 0, prev: 0, mixStart: -10, pulseStart: -10, burstStart: -10,
    ripple: [0, 0, -1], rippleStart: -10,
    look: [0, 0], lookTarget: [0, 0],
    embers: 0, emberAnim: 0,
    finale: 0, nextBlink: 3, blinkStart: -10,
    paused: false, fps: 30, primary: true,
  };
  const now = () => performance.now() / 1000;
  const native = window.webkit?.messageHandlers?.ee;

  function toQ(x, y) {          // CSS-пиксели окна (0,0 слева сверху) → координаты сцены
    return [(x * dpr - W / 2) / H, (H / 2 - y * dpr) / H];
  }
  function eyeScale() { return 1 + 0.18 * S.finale; }
  function hitsEye(q) {
    const s = eyeScale();
    return Math.hypot(q[0] / s - S.look[0], q[1] / s - S.look[1]) < IRIS_R * 1.6;
  }

  function setStage(n, opts = {}) {
    n = ((n % STAGES.length) + STAGES.length) % STAGES.length;
    if (n === S.stage && !opts.force) return;
    const t = now();
    S.prev = S.stage; S.stage = n; S.mixStart = t; S.pulseStart = t;
    // по кругу после «Затмения» — пробуждение заново; выбор из меню — сразу полный узор
    S.embers = (n === 0 && opts.restart) ? 0 : 3;
    if (n === 0 && opts.restart) S.emberAnim = 0;
    if (!opts.silent && S.primary) Sound.stage(n);
    if (!opts.fromNative) native?.postMessage({ stage: n });
  }
  function burst() {
    S.burstStart = now(); S.pulseStart = now();
    if (S.primary) Sound.burst(S.stage);
  }
  function ripple(q) {
    S.ripple = [q[0], q[1], 0]; S.rippleStart = now();
    if (S.primary) Sound.tick();
  }

  let clickTimer = null;
  function click(x, y, count) {
    const q = toQ(x, y);
    if (!hitsEye(q)) { ripple(q); return; }
    if (count >= 2) {                 // двойной клик: отменяем смену узора, взрываем
      clearTimeout(clickTimer); clickTimer = null; burst(); return;
    }
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => { clickTimer = null; advance(); }, 260);
  }
  function advance() {
    if (S.stage === 0 && S.embers < 3) {     // пробуждение: зажигаем следующий уголёк
      S.embers++; S.pulseStart = now();
      if (S.primary) Sound.awaken(S.embers);
      native?.postMessage({ stage: 0, embers: S.embers });
      return;
    }
    setStage(S.stage + 1, { restart: S.stage === 3 });
  }
  function pointer(x, y) {
    const q = toQ(x, y);
    const d = Math.hypot(q[0], q[1]) || 1;
    const k = Math.min(d * 0.12, 0.045) / d;
    S.lookTarget = [q[0] * k, q[1] * k * 0.6];
  }

  // API для нативной оболочки (Mac: evaluateJavaScript, Windows: ExecuteScriptAsync)
  window.EE = {
    init(o = {}) {
      if (typeof o.primary === 'boolean') S.primary = o.primary;
      if (typeof o.sound === 'boolean') Sound.enabled = o.sound;
      if (typeof o.fps === 'number') S.fps = o.fps;
      if (typeof o.stage === 'number') { S.stage = S.prev = o.stage % STAGES.length; }
      if (typeof o.embers === 'number') { S.embers = S.emberAnim = Math.max(0, Math.min(3, o.embers)); }
    },
    click, pointer,
    setStage: (n, silent) => setStage(n, { fromNative: true, silent: !!silent, force: true }),
    restart: () => setStage(0, { restart: true, force: true }),
    setSound: (on) => { Sound.enabled = !!on; },
    setPaused: (p) => { S.paused = !!p; if (!p) loop(); },
    setFps: (f) => { S.fps = f; },
    audioState: () => Sound.state(),
    stages: STAGES,
  };

  // В обычном браузере (без оболочки) — мышь прямо по странице, для разработки.
  if (!native) {
    addEventListener('mousedown', (e) => click(e.clientX, e.clientY, e.detail));
    addEventListener('mousemove', (e) => pointer(e.clientX, e.clientY));
    addEventListener('keydown', (e) => {
      if (e.key >= '1' && e.key <= '4') setStage(+e.key - 1, { force: true });
      if (e.key === '0') EE.restart();
    });
  }

  // ---------- кадр ----------
  let last = 0, running = false;
  function frame(ts) {
    running = false;
    if (S.paused) return;
    loop();
    if (ts - last < 1000 / S.fps - 2) return;
    last = ts;
    const t = now();

    S.look[0] += (S.lookTarget[0] - S.look[0]) * 0.12;
    S.look[1] += (S.lookTarget[1] - S.look[1]) * 0.12;
    S.finale += ((S.stage === 3 ? 1 : 0) - S.finale) * 0.025;
    S.emberAnim += (S.embers - S.emberAnim) * 0.08;

    if (t > S.nextBlink) { S.blinkStart = t; S.nextBlink = t + 4 + Math.random() * 6; }
    const bt = (t - S.blinkStart) / 0.22;
    const lid = bt < 1 ? Math.max(0.04, Math.abs(1 - 2 * bt)) : 1;

    const mix = Math.min((t - S.mixStart) / 0.9, 1);
    const pulse = Math.max(0, 1 - (t - S.pulseStart) / 1.1);
    const bb = (t - S.burstStart) / 1.6;
    const burstAmt = bb < 1 ? Math.pow(Math.sin(Math.PI * bb), 0.6) : 0;
    const rippleAge = S.ripple[2] < 0 ? -1 : t - S.rippleStart;

    // проход 1: сцена в сетке символов
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, gw, gh);
    gl.useProgram(scene.p);
    const u = scene.u;
    gl.uniform2f(u.uRes, W, H);
    gl.uniform2f(u.uCell, cw, ch);
    gl.uniform1f(u.uTime, t % 3600);
    gl.uniform1f(u.uMix, mix);
    gl.uniform1f(u.uPulse, pulse);
    gl.uniform1f(u.uBurst, burstAmt);
    gl.uniform1f(u.uFinale, S.finale);
    gl.uniform1f(u.uLid, lid);
    gl.uniform1f(u.uEmbers, S.stage === 0 || S.prev === 0 ? S.emberAnim : 3);
    gl.uniform1i(u.uStage, S.stage);
    gl.uniform1i(u.uPrev, S.prev);
    gl.uniform2f(u.uLook, S.look[0], S.look[1]);
    gl.uniform3f(u.uRipple, S.ripple[0], S.ripple[1], rippleAge);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // проход 2: глифы
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.useProgram(glyph.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sceneTex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.uniform1i(glyph.u.uScene, 0);
    gl.uniform1i(glyph.u.uAtlas, 1);
    gl.uniform2f(glyph.u.uGrid, gw, gh);
    gl.uniform2f(glyph.u.uCell, cw, ch);
    gl.uniform1f(glyph.u.uN, RAMP.length);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function loop() { if (!running) { running = true; requestAnimationFrame(frame); } }
  loop();
})();
