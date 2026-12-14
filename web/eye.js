// Ember Eye — ASCII-глаз на весь экран. Общий рендерер для Mac (WKWebView) и Windows (WebView2).
// Проход 1: сцена считается в разрешении сетки символов (яркость, белизна, жар).
// Проход 2: каждая клетка рисуется глифом; на контурах — наклонные символы по направлению линии, вокруг ярких мест — свечение.
'use strict';

(() => {
  const STAGES = ['Тлеющий', 'Клинки', 'Звезда', 'Затмение'];
  const CHARSET = " .'`^\",:;Il!i><~+_?][}{1)(tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";
  const RAMP_N = 34;                         // сколько градаций яркости берём из набора
  const DIR = '-/|\\';                       // глифы для контуров: 0°, 45°, 90°, 135°
  const CELL_CSS = { w: 5, h: 9 };
  const IRIS_R = 0.215;

  const canvas = document.getElementById('c');
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!gl) { document.body.innerHTML = '<p style="color:#f33;font:16px monospace;padding:2em">WebGL2 недоступен</p>'; return; }

  const VS = `#version 300 es
  in vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

  const SCENE_FS = `#version 300 es
  precision highp float;
  uniform vec2 uRes, uCell, uLook, uShake;
  uniform float uTime, uMix, uPulse, uBurst, uFinale, uLid, uEmbers, uZoom, uFlash, uSeal, uSpin, uDilate;
  uniform int uStage, uPrev;
  uniform vec3 uRipple;
  out vec4 o;
  const float R = ${IRIS_R.toFixed(3)};
  const float PI = 3.14159265, TAU = 6.2831853;

  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
  float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a*noise(p); p = p*2.03 + 1.7; a *= 0.5; } return s; }
  float ridge(vec2 p){ return 1.0 - abs(fbm(p)*2.0 - 1.0); }
  float segd(vec2 p, vec2 a, vec2 b){ vec2 pa = p-a, ba = b-a; float h = clamp(dot(pa,ba)/dot(ba,ba), 0.0, 1.0); return length(pa - ba*h); }
  mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
  vec2 polar(float a, float r){ return vec2(cos(a), sin(a))*r; }

  // Узор радужки. v — точка относительно центра радужки. Возвращает (чернила, свечение).
  vec2 pattern(int s, vec2 v, float t){
    float rho = length(v)/R, a = atan(v.y, v.x);
    float ink = 0.0, glow = 0.0;
    if (s == 0) {                 // Тлеющий: до трёх горящих искр, каждая на своей орбите, со светящимся хвостом
      float on = clamp(uEmbers, 0.0, 1.0);
      for (int i = 0; i < 3; i++) {
        float k = clamp(uEmbers - float(i), 0.0, 1.0);
        if (k <= 0.0) continue;
        float orb = 0.42 + 0.18*float(i);                                       // свой радиус орбиты
        float dirn = (i == 1) ? -1.0 : 1.0;                                     // средняя летит навстречу
        float th = dirn*(t*(0.5 + 0.25*float(i)) + uSpin)*on + float(i)*2.3 + (1.0 - k)*2.0;
        vec2 d = rot(t*2.2*dirn) * (v - polar(th, orb*R));
        float r = 0.2*R*k;
        float ast = pow(abs(d.x)/r, 0.72) + pow(abs(d.y)/r, 0.72) - 1.0;       // четырёхлучевая искра
        glow = max(glow, k*smoothstep(0.15, -0.2, ast));                        // искра горит, а не темнеет
        float da = mod(dirn*(th - a), TAU);                                     // светящийся хвост позади
        glow = max(glow, 0.55*k*smoothstep(0.035, 0.0, abs(rho - orb))*smoothstep(1.4, 0.0, da));
        ink = max(ink, 0.35*k*smoothstep(0.05*R, 0.0, abs(length(d) - 0.45*r)));  // тёмный ореол вокруг искры
      }
      glow = max(glow, 0.12*on*smoothstep(0.6, 0.2, rho));                      // радужка теплеет изнутри
    } else if (s == 1) {          // Клинки: семь спиральных лезвий с горящей кромкой
      float sp = sin(7.0*(a - t*0.9 - uSpin) + 8.0*log(max(rho, 0.05)));
      float zone = smoothstep(0.26, 0.38, rho) * smoothstep(1.0, 0.86, rho);
      ink = smoothstep(0.45, 0.8, sp) * zone;
      glow = (smoothstep(0.25, 0.42, sp) - smoothstep(0.42, 0.58, sp)) * zone * 0.7;
      ink = max(ink, smoothstep(0.03, 0.01, abs(rho - 0.3)));
    } else if (s == 2) {          // Звезда {7/3}: двойные линии, тёмная сердцевина, огни на вершинах
      float r0 = -t*0.35 - uSpin, d1 = 1e3, d2 = 1e3, vtx = 0.0;
      for (int i = 0; i < 7; i++) {
        float a1 = r0 + float(i)*TAU/7.0, a2 = r0 + float(i+3)*TAU/7.0;
        d1 = min(d1, segd(v, polar(a1, 0.86*R), polar(a2, 0.86*R)));
        d2 = min(d2, segd(v, polar(a1, 0.74*R), polar(a2, 0.74*R)));
        vtx = max(vtx, smoothstep(0.05*R, 0.0, length(v - polar(a1, 0.86*R))));
      }
      float sector = mod(a - r0, TAU/7.0) - PI/7.0;
      float inner = rho*cos(sector) < 0.86*cos(3.0*PI/7.0)/cos(PI/7.0) ? 0.55 : 0.0;
      ink = max(max(smoothstep(0.009, 0.003, d1), 0.8*smoothstep(0.006, 0.002, d2)), inner);
      ink = max(ink, smoothstep(0.012, 0.004, abs(length(v) - 0.86*R)));
      glow = vtx;
    } else {                      // Затмение: чёрный диск, огненная корона, встречные кольца
      ink = smoothstep(0.52, 0.49, rho) * 0.97;
      float flame = fbm(vec2(a*5.0 + t*0.2, rho*5.0 - t*1.6));
      glow = smoothstep(0.49, 0.53, rho) * smoothstep(0.9, 0.52, rho) * flame * 1.6;
      float rings = smoothstep(0.82, 1.0, sin(rho*42.0 + t*4.0 + sin(a*3.0 - uSpin)*0.6));
      ink = max(ink, 0.5*rings*smoothstep(0.55, 0.6, rho));
    }
    return vec2(clamp(ink, 0.0, 1.0), clamp(glow, 0.0, 1.0));
  }

  // Радужка целиком: волокна, лимб, воротничок, крипты, узор, зрачок, блики. Возвращает (яркость, белизна, жар).
  vec3 iris(vec2 v, float t){
    float rho = length(v)/R, a = atan(v.y, v.x);
    float fib = 0.5*noise(vec2(a*28.0, rho*4.0)) + 0.3*noise(vec2(a*70.0, rho*2.0 + t*0.1));
    float base = 0.52 + 0.3*fib;
    base *= mix(0.62, 1.0, smoothstep(1.0, 0.72, rho));
    base -= 0.38*smoothstep(0.84, 0.95, rho)*smoothstep(1.02, 0.96, rho);       // тёмный лимб
    float coll = 0.42 + 0.05*noise(vec2(a*10.0, 1.0) + t*0.2);
    base += 0.22*smoothstep(0.03, 0.0, abs(rho - coll));                         // воротничок
    base -= 0.22*smoothstep(0.68, 0.84, noise(v/R*9.0 + 4.0));                   // крипты
    float m = smoothstep(0.0, 1.0, uMix);
    vec2 p = mix(pattern(uPrev, v, t), pattern(uStage, v, t), m);
    float val = base*(1.0 - 0.9*p.x) + p.y;
    float pr = 0.2*uDilate*(uStage == 3 ? 0.55 : 1.0);
    val = mix(val, 0.0, smoothstep(pr + 0.025, pr, rho));                        // зрачок
    val += 0.3*smoothstep(0.03, 0.0, abs(rho - pr - 0.03));                      // светящийся край зрачка
    float h1 = smoothstep(0.13, 0.06, length(v/R - vec2(-0.38, 0.4)));
    float h2 = smoothstep(0.06, 0.025, length(v/R - vec2(0.3, -0.32)));
    val *= 0.72 + 0.28*smoothstep(1.1, 0.2, length(v/R - vec2(-0.2, 0.25)));    // объём
    val = max(val, max(h1, 0.75*h2));
    return vec3(clamp(val, 0.0, 1.0), max(h1, 0.8*h2), p.y);
  }

  void main(){
    vec2 cell = floor(gl_FragCoord.xy);
    vec2 q0 = ((cell + 0.5)*uCell - 0.5*uRes) / uRes.y;
    float t = uTime;
    vec2 q = uLook*(1.0 - 1.0/uZoom) + (q0 + uShake)/uZoom;     // камера: тряска и «нырок» в радужку
    float rad = length(q), ang = atan(q.y, q.x);

    // ---------- фон ----------
    float bg = 0.06 + 0.07*noise(q0*45.0 + vec2(0.0, t*0.6));                    // плотная тусклая текстура
    vec2 cp = q*2.2 + vec2(0.0, t*0.015);
    float crack = pow(0.6*ridge(cp*1.3) + 0.4*ridge(cp*2.9 + 3.1), 11.0);       // трещины-молнии
    float side = smoothstep(0.35, 0.95, abs(q.x)) + 0.6*smoothstep(0.3, 0.5, abs(q.y));
    bg += crack * side * (0.55 + 0.45*sin(rad*18.0 - t*2.0)) * 0.95;
    float gd = 1e3, gr = t*0.02;                                                 // большая медленная звезда
    for (int i = 0; i < 7; i++) gd = min(gd, segd(q, polar(gr + float(i)*TAU/7.0, 1.0), polar(gr + float(i+2)*TAU/7.0, 1.0)));
    bg += 0.26*smoothstep(0.004, 0.0, gd);
    bg += 0.2*smoothstep(0.004, 0.0, abs(rad - 0.58)) + 0.13*smoothstep(0.003, 0.0, abs(rad - 0.62));
    bg += 0.2*step(0.5, fract(ang*72.0/TAU + t*0.04)) * smoothstep(0.01, 0.0, abs(rad - 0.66));
    float spd = 2.0 + 8.0*hash(vec2(cell.x, 7.0));
    bg += 0.24*step(0.965, hash(vec2(cell.x, floor(cell.y*0.4 + t*spd))));        // цифровой дождь
    bg *= 1.0 - 0.6*smoothstep(0.45, 1.15, length(q0*vec2(0.8, 1.25)));           // виньетка
    float storm = 0.3 + 0.25*sin(rad*26.0 - t*3.5 + sin(ang*3.0 + t)*0.8);
    bg = mix(bg, storm, uFinale*smoothstep(0.0, 0.3, rad));
    bg += uFlash*0.5;

    float val = bg, white = 0.0, hot = 0.0;

    // ---------- глаз ----------
    float sc = 1.0 + 0.06*uPulse + 0.15*uFinale;
    vec2 e = q / sc;
    float Wd = 0.5;
    float xn = e.x / Wd;
    float k = pow(max(1.0 - xn*xn, 0.0), 0.75);
    float lu = 0.26*uLid*k, ll = -0.22*(0.6 + 0.4*uLid)*k;      // верхнее веко опускается сильнее нижнего
    bool inX = abs(xn) < 1.0;
    bool inEye = inX && e.y < lu && e.y > ll;

    vec2 v = e - uLook;
    float sector = floor((atan(v.y, v.x) + PI)/TAU*16.0);
    vec2 dir = normalize(v + 1e-5);
    vec2 pv = rot(uBurst*(hash(vec2(sector, 5.0)) - 0.5)*1.6) * (v - dir*uBurst*(0.05 + 0.35*hash(vec2(sector, 3.0))));
    bool inIris = length(pv) < R*(uStage == 3 ? 1.0 + 0.3*uFinale : 1.0);

    if (inEye) {
      float sh = 0.62 - 0.4*xn*xn;
      sh *= 0.42 + 0.58*smoothstep(0.0, 0.09, lu - e.y);                         // тень от верхнего века
      sh *= 0.8 + 0.2*mod(cell.y, 2.0);                                          // строчки
      float vein = pow(ridge(e*vec2(9.0, 14.0) + 2.0), 14.0) * smoothstep(0.25, 0.85, abs(xn));
      val = mix(sh, 0.62, vein*0.85);
      white = 0.85*(1.0 - vein);
      val *= 0.6 + 0.4*smoothstep(R, R*1.18, length(v));                         // тень вокруг радужки
      if (inIris) {
        vec3 ir = iris(pv, t);
        val = ir.x * (0.5 + 0.5*smoothstep(0.0, 0.08, lu - e.y));
        white = ir.y; hot = ir.z;
        float m = sin(smoothstep(0.0, 1.0, uMix)*PI);                            // помехи при смене узора
        val += (hash(vec2(floor(cell.y/3.0), floor(t*20.0))) - 0.5)*0.7*m;
      }
    } else {
      float ed = length(vec2(xn, e.y/0.26));
      val *= mix(0.3, 1.0, smoothstep(1.0, 1.4, ed));                            // глазница
      val += 0.18*smoothstep(0.025, 0.0, abs(ed - 1.12));                        // ореол
      if (inIris && uBurst > 0.02) {                                             // осколки за пределами глаза
        vec3 ir = iris(pv, t);
        val = ir.x*(1.0 - 0.3*uBurst); white = ir.y; hot = ir.z;
      }
    }
    if (inX) {
      float dl = min(abs(e.y - lu), abs(e.y - ll));
      float lid = smoothstep(0.012, 0.0, dl);
      val = max(val, 0.85*lid); white = max(white, 0.5*lid);
      float crease = smoothstep(0.006, 0.0, abs(e.y - (0.33*k + 0.02))) * smoothstep(0.95, 0.6, abs(xn));
      val = max(val, 0.45*crease);
    }

    // ---------- печать при клике: круг прорисовывается, внутри семиугольник и руны ----------
    if (uSeal >= 0.0) {
      float sp = clamp(uSeal*1.7, 0.0, 1.0);
      float fade = 1.0 - smoothstep(0.65, 1.0, uSeal);
      float sr = 0.37 + 0.03*uSeal;
      float aa = fract((PI*0.5 - ang)/TAU);
      float arcs = max(step(aa, sp)*smoothstep(0.005, 0.0, abs(rad - sr)),
                       step(1.0 - aa, sp)*smoothstep(0.004, 0.0, abs(rad - sr - 0.035)));
      float hd = 1e3, rr = t*0.3;
      for (int i = 0; i < 7; i++) hd = min(hd, segd(q, polar(rr + float(i)*TAU/7.0, sr*0.97), polar(rr + float(i+1)*TAU/7.0, sr*0.97)));
      float runes = 0.0;
      for (int i = 0; i < 7; i++) {
        vec2 d = rot(rr*2.0) * (q - polar(-rr + float(i)*TAU/7.0 + PI/7.0, sr + 0.075));
        runes = max(runes, smoothstep(0.02, 0.0, pow(abs(d.x), 0.5) + pow(abs(d.y), 0.5) - 0.13));
      }
      float s = max(arcs, max(smoothstep(0.004, 0.0, hd), runes)*smoothstep(0.35, 0.6, uSeal)) * fade;
      val = max(val, s); white = max(white, 0.85*s);
    }

    // ударная волна, рябь, мерцание
    val += 0.7*uPulse*smoothstep(0.035, 0.0, abs(rad - (1.0 - uPulse)*1.6));
    if (uRipple.z >= 0.0 && uRipple.z < 1.5) {
      val += 0.5*(1.0 - uRipple.z/1.5)*smoothstep(0.012, 0.0, abs(length(q0 - uRipple.xy) - uRipple.z*0.35));
    }
    val += (hash(cell + floor(t*10.0)) - 0.5)*0.035;
    o = vec4(clamp(val, 0.0, 1.0), clamp(white, 0.0, 1.0), clamp(hot, 0.0, 1.0), 1.0);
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
    vec2 px = 1.0 / uGrid, uv = (cell + 0.5)*px;
    vec4 s = texture(uScene, uv);
    float l = texture(uScene, uv - vec2(px.x, 0.0)).r, r = texture(uScene, uv + vec2(px.x, 0.0)).r;
    float d = texture(uScene, uv - vec2(0.0, px.y)).r, u = texture(uScene, uv + vec2(0.0, px.y)).r;
    vec2 g = vec2((r - l)/uCell.x, (u - d)/uCell.y);
    float gm = length(vec2(r - l, u - d));
    float v = s.r;
    float idx;
    if (gm > 0.42 && v > 0.12) {                       // контур: символ по направлению линии
      float a = mod(atan(g.y, g.x) + 1.5707963, 3.1415926);
      idx = uN + mod(floor(a/0.7853982 + 0.5), 4.0);
    } else {
      idx = floor(clamp(v, 0.0, 0.999)*uN);
    }
    vec2 local = fract(fc / uCell); local.y = 1.0 - local.y;
    float glyph = texture(uAtlas, vec2((idx + local.x)/(uN + 4.0), local.y)).r;
    vec3 red = vec3(1.0, 0.1, 0.08);
    vec3 col = mix(red*(0.25 + 0.9*v), vec3(1.0, 0.86, 0.82)*(0.3 + 0.8*v), s.g);
    col = mix(col, vec3(1.0, 0.5, 0.32)*(0.6 + 0.7*v), s.b*0.7);
    col += vec3(1.0, 0.55, 0.5)*smoothstep(0.86, 1.0, v)*0.5;
    float halo = (l + r + u + d)*0.25;
    vec3 outc = col*glyph + red*halo*halo*0.22 + vec3(0.35, 0.05, 0.0)*s.b*0.25;   // свечение под символами
    outc *= 0.9 + 0.1*step(0.5, fract(fc.y*0.5));                                     // лёгкие строки развёртки
    o = vec4(outc, 1.0);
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

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  function tex() {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  const sceneTex = tex(), atlasTex = tex();
  const fbo = gl.createFramebuffer();

  // Атлас: символы набора сортируются по реальной заливке пикселей, берутся RAMP_N равномерных ступеней + 4 контурных.
  function buildAtlas(cw, ch, dpr) {
    const font = `bold ${Math.round(ch * 0.9)}px Menlo, Consolas, monospace`;
    const probe = document.createElement('canvas'); probe.width = cw; probe.height = ch;
    const px = probe.getContext('2d', { willReadFrequently: true });
    const cover = (c) => {
      px.fillStyle = '#000'; px.fillRect(0, 0, cw, ch);
      px.fillStyle = '#fff'; px.font = font; px.textAlign = 'center'; px.textBaseline = 'middle';
      px.fillText(c, cw / 2, ch / 2 + dpr * 0.5);
      const d = px.getImageData(0, 0, cw, ch).data; let s = 0;
      for (let i = 0; i < d.length; i += 4) s += d[i];
      return s;
    };
    const sorted = [...new Set(CHARSET)].map((c) => [c, cover(c)]).sort((a, b) => a[1] - b[1]);
    const ramp = [];
    for (let i = 0; i < RAMP_N; i++) ramp.push(sorted[Math.round(i * (sorted.length - 1) / (RAMP_N - 1))][0]);
    const all = ramp.join('') + DIR;
    const a = document.createElement('canvas'); a.width = cw * all.length; a.height = ch;
    const x = a.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, a.width, a.height);
    x.fillStyle = '#fff'; x.font = font; x.textAlign = 'center'; x.textBaseline = 'middle';
    for (let i = 0; i < all.length; i++) x.fillText(all[i], i * cw + cw / 2, ch / 2 + dpr * 0.5);
    return a;
  }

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
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, buildAtlas(cw, ch, dpr));
  }
  addEventListener('resize', resize);
  resize();

  // ---------- HUD в правом верхнем углу ----------
  const hud = document.createElement('div');
  hud.style.cssText = 'position:fixed;top:34px;right:18px;font:11px Menlo,Consolas,monospace;color:#ff3b30;' +
    'letter-spacing:1px;opacity:.75;text-shadow:0 0 6px #ff1a00;pointer-events:none;transition:color .3s';
  document.body.appendChild(hud);

  // ---------- состояние ----------
  const S = {
    stage: 0, prev: 0, mixStart: -10, pulseStart: -10, burstStart: -10, flashStart: -10, sealStart: -10,
    ripple: [0, 0, -1], rippleStart: -10,
    look: [0, 0], lookTarget: [0, 0], lastPointer: -10, nextWander: 0, nextSaccade: 0, saccade: [0, 0],
    embers: 0, emberAnim: 0, spin: 0, spinVel: 0, dilate: 1, dilateVel: 0, hover: false,
    finale: 0, nextBlink: 3, blinkStart: -10, blinkTwice: false,
    paused: false, fps: 30, primary: true,
  };
  const now = () => performance.now() / 1000;
  const native = window.webkit?.messageHandlers?.ee ?? window.chrome?.webview;

  function updateHud() {
    const name = S.stage === 0 && S.embers < 3 ? `ПРОБУЖДЕНИЕ ${S.embers}/3` : STAGES[S.stage].toUpperCase();
    hud.textContent = `[ ember·eye :: ${name} :: звук ${Sound.enabled ? 'вкл' : 'выкл'} ]`;
    hud.style.color = '#fff'; setTimeout(() => { hud.style.color = '#ff3b30'; }, 250);
  }

  function toQ(x, y) { return [(x * dpr - W / 2) / H, (H / 2 - y * dpr) / H]; }
  function eyeScale() { return 1 + 0.15 * S.finale; }
  function irisDist(q) { const s = eyeScale(); return Math.hypot(q[0] / s - S.look[0], q[1] / s - S.look[1]); }
  function hitsEye(q) { return irisDist(q) < IRIS_R * 1.3; }

  function slam(strength = 1) {        // общий «удар»: вспышка, тряска, печать, зрачок сжимается
    const t = now();
    S.pulseStart = t; S.flashStart = t; S.sealStart = t;
    S.spinVel += 5 * strength;
    S.dilate = 0.55; S.dilateVel = 0;
  }
  function setStage(n, opts = {}) {
    n = ((n % STAGES.length) + STAGES.length) % STAGES.length;
    if (n === S.stage && !opts.force) return;
    S.prev = S.stage; S.stage = n; S.mixStart = now();
    S.embers = (n === 0 && opts.restart) ? 0 : 3;
    if (n === 0 && opts.restart) S.emberAnim = 0;
    slam(1.5);
    if (!opts.silent && S.primary) Sound.stage(n);
    if (!opts.fromNative) native?.postMessage({ stage: n, embers: S.embers });
    updateHud();
  }
  function burst() {
    S.burstStart = now(); slam(2);
    if (S.primary) Sound.burst(S.stage);
  }
  function ripple(q) {
    S.ripple = [q[0], q[1], 0]; S.rippleStart = now();
    lookAt(q); S.lastPointer = now();
    if (S.primary) Sound.tick();
  }
  function advance() {
    if (S.stage === 0 && S.embers < 3) {
      S.embers++; slam(0.8);
      if (S.primary) Sound.awaken(S.embers);
      native?.postMessage({ stage: 0, embers: S.embers });
      updateHud();
      return;
    }
    setStage(S.stage + 1, { restart: S.stage === 3 });
  }

  let clickTimer = null;
  function click(x, y, count) {
    const q = toQ(x, y);
    if (!hitsEye(q)) { ripple(q); return 'мимо глаза'; }
    if (count >= 2) { clearTimeout(clickTimer); clickTimer = null; burst(); return 'двойной'; }
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => { clickTimer = null; advance(); }, 260);
    return 'глаз' + (S.paused ? ' (пауза)' : '');
  }
  function lookAt(q) {
    const d = Math.hypot(q[0], q[1]) || 1;
    const k = Math.min(d * 0.4, 0.22) / d;
    S.lookTarget = [q[0] * k, q[1] * k * 0.4];
  }
  function pointer(x, y) {
    const q = toQ(x, y);
    lookAt(q);
    S.lastPointer = now();
    S.hover = irisDist(q) < IRIS_R * 1.6;
  }

  window.EE = {
    init(o = {}) {
      if (typeof o.primary === 'boolean') S.primary = o.primary;
      if (typeof o.sound === 'boolean') Sound.enabled = o.sound;
      if (typeof o.fps === 'number') S.fps = o.fps;
      if (typeof o.stage === 'number') { S.stage = S.prev = o.stage % STAGES.length; }
      if (typeof o.embers === 'number') { S.embers = S.emberAnim = Math.max(0, Math.min(3, o.embers)); }
      updateHud();
    },
    click, pointer,
    setStage: (n, silent) => setStage(n, { fromNative: true, silent: !!silent, force: true }),
    restart: () => setStage(0, { restart: true, force: true }),
    setSound: (on) => { Sound.enabled = !!on; updateHud(); },
    setPaused: (p) => { S.paused = !!p; if (!p) loop(); },
    setFps: (f) => { S.fps = f; },
    audioState: () => Sound.state(),
    paused: () => S.paused,
    capture: () => { draw(); return canvas.toDataURL('image/jpeg', 0.85); },   // кадр для отладки
    stages: STAGES,
  };

  if (!native) {                         // обычный браузер: мышь прямо по странице, клавиши 0–4
    addEventListener('mousedown', (e) => click(e.clientX, e.clientY, e.detail));
    addEventListener('mousemove', (e) => pointer(e.clientX, e.clientY));
    addEventListener('keydown', (e) => {
      if (e.key >= '1' && e.key <= '4') setStage(+e.key - 1, { force: true });
      if (e.key === '0') EE.restart();
    });
  }
  updateHud();

  // ---------- кадр ----------
  let last = 0, lastT = now(), running = false;
  function frame(ts) {
    running = false;
    if (S.paused) return;
    loop();
    if (ts - last < 1000 / S.fps - 2) return;
    last = ts;
    draw();
  }
  function draw() {
    const t = now(), dt = Math.min(t - lastT, 0.1); lastT = t;

    // взгляд: курсор, а без движения мыши — сам оглядывается; плюс микродвижения
    if (t - S.lastPointer > 6 && t > S.nextWander) {
      S.lookTarget = [(Math.random() * 2 - 1) * 0.2, (Math.random() * 2 - 1) * 0.06];
      S.nextWander = t + 1.5 + Math.random() * 2.5;
    }
    if (t > S.nextSaccade) {
      S.saccade = [(Math.random() - 0.5) * 0.008, (Math.random() - 0.5) * 0.005];
      S.nextSaccade = t + 0.4 + Math.random() * 1.2;
    }
    const lk = 1 - Math.pow(0.0005, dt);          // быстрый, но плавный перевод взгляда
    S.look[0] += (S.lookTarget[0] + S.saccade[0] - S.look[0]) * lk;
    S.look[1] += (S.lookTarget[1] + S.saccade[1] - S.look[1]) * lk;

    S.finale += ((S.stage === 3 ? 1 : 0) - S.finale) * (1 - Math.pow(0.4, dt));
    S.emberAnim += (S.embers - S.emberAnim) * (1 - Math.pow(0.05, dt));
    S.spin += S.spinVel * dt; S.spinVel *= Math.pow(0.15, dt);

    // зрачок — пружина: сжимается от удара, чуть расширяется в ответ, на наведение — сужается
    const target = S.hover ? 0.82 : 1.0;
    S.dilateVel += ((target - S.dilate) * 60 - S.dilateVel * 7) * dt;
    S.dilate += S.dilateVel * dt;

    // моргание, иногда двойное
    if (t > S.nextBlink) {
      S.blinkStart = t;
      S.blinkTwice = Math.random() < 0.25;
      S.nextBlink = t + 3.5 + Math.random() * 5;
    }
    let bt = (t - S.blinkStart) / 0.2;
    if (S.blinkTwice && bt >= 1 && bt < 2.2) bt = (bt - 1.2);
    const lid = bt >= 0 && bt < 1 ? Math.max(0.03, Math.abs(1 - 2 * bt)) : 1;

    const mix = Math.min((t - S.mixStart) / 0.9, 1);
    const pulse = Math.max(0, 1 - (t - S.pulseStart) / 1.1);
    const flash = Math.pow(Math.max(0, 1 - (t - S.flashStart) / 0.4), 2);
    const sealT = (t - S.sealStart) / 1.6;
    const bb = (t - S.burstStart) / 2.0;
    const burstAmt = bb < 1 ? Math.pow(Math.sin(Math.PI * Math.min(bb * 1.3, 1)), 0.6) : 0;
    const zoom = bb < 1 ? 1 + 2.6 * Math.pow(Math.sin(Math.PI * bb), 1.5) : 1;
    const sh = 0.014 * pulse * pulse;
    const rippleAge = S.ripple[2] < 0 ? -1 : t - S.rippleStart;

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
    gl.uniform1f(u.uZoom, zoom);
    gl.uniform1f(u.uFlash, flash);
    gl.uniform1f(u.uSeal, sealT >= 0 && sealT < 1 ? sealT : -1);
    gl.uniform1f(u.uSpin, S.spin);
    gl.uniform1f(u.uDilate, S.dilate);
    gl.uniform1i(u.uStage, S.stage);
    gl.uniform1i(u.uPrev, S.prev);
    gl.uniform2f(u.uLook, S.look[0], S.look[1]);
    gl.uniform2f(u.uShake, (Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh);
    gl.uniform3f(u.uRipple, S.ripple[0], S.ripple[1], rippleAge);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.useProgram(glyph.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sceneTex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.uniform1i(glyph.u.uScene, 0);
    gl.uniform1i(glyph.u.uAtlas, 1);
    gl.uniform2f(glyph.u.uGrid, gw, gh);
    gl.uniform2f(glyph.u.uCell, cw, ch);
    gl.uniform1f(glyph.u.uN, RAMP_N);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function loop() { if (!running) { running = true; requestAnimationFrame(frame); } }
  loop();
})();
