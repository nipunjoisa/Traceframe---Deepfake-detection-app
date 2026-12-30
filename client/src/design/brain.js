/* Particle brain: ~16k outlined triangles (instanced WebGL), assembles on load, spins,
   and glides with scroll. Original implementation — not the reference site's code.
   import { mount } from '/static/js/brain.js'
   mount(canvas, { frames:[{x,y,scale,dim}...], track:true, scan:false, spin:0.12, assemble:true }) */
import * as THREE from 'three';

const PALETTE = {
  amber:   new THREE.Color('#ffb829'),
  gold:    new THREE.Color('#f5a623'),
  violet:  new THREE.Color('#8052ff'),
  lilac:   new THREE.Color('#b79bff'),
  white:   new THREE.Color('#ffffff'),
  gray:    new THREE.Color('#bdbdbd'),
  teal:    new THREE.Color('#2fd1ac'),
  magenta: new THREE.Color('#e04bd8'),
  blue:    new THREE.Color('#4f7cff')
};

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (table) => {            // [[color, weight], ...]
  let r = Math.random() * table.reduce((s, t) => s + t[1], 0);
  for (const [c, w] of table) { if ((r -= w) <= 0) return c; }
  return table[0][0];
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (t) => t * t * (3 - 2 * t);

/* ---------- brain geometry (local units: brain ≈ 2.2 wide) ---------- */
function gyri(x, y, z) {   // fold displacement, gives the cortex its ridged look
  return 0.045 * Math.sin(x * 9 + Math.sin(y * 6) * 1.4) * Math.cos(z * 8 + y * 5)
       + 0.025 * Math.sin((x + z) * 15 + y * 7);
}

function shellPoint() {
  for (;;) {
    // random direction → hemisphere ellipsoid surface
    const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    const dx = s * Math.cos(th), dy = u, dz = s * Math.sin(th);
    const side = Math.random() < 0.5 ? -1 : 1;
    const cx = side * 0.46;
    let x = cx + dx * 0.7, y = 0.14 + dy * 0.8, z = dz * 1.0;
    if (side * x < 0.015) continue;                  // keep the central fissure open
    if (y < -0.42) y = -0.42 + (y + 0.42) * 0.15;    // flatten the underside
    const g = gyri(x, y, z);
    return [x + dx * g, y + dy * g, z + dz * g, 1, dx, dy, dz];
  }
}
function innerPoint() {
  for (;;) {
    const x = rnd(-1.1, 1.1), y = rnd(-0.55, 0.85), z = rnd(-0.9, 0.9);
    const hx = Math.abs(x) - 0.5;
    if ((hx * hx) / 0.36 + ((y - 0.12) ** 2) / 0.55 + (z * z) / 0.85 > 0.72) continue;
    if (Math.abs(x) < 0.03) continue;
    return [x, y, z];
  }
}
function stemPoint() {
  if (Math.random() < 0.28) {                        // cerebellum
    const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    return [s * Math.cos(th) * 0.5, -0.5 + u * 0.22, -0.62 + s * Math.sin(th) * 0.35];
  }
  const th = Math.random() * Math.PI * 2, y = rnd(-1.45, -0.45), r = 0.13 - (y + 0.45) * 0.01;
  return [Math.cos(th) * r, y, -0.18 + Math.sin(th) * r];
}

/* ---------- shaders ---------- */
const VERT = /* glsl */`
  attribute vec3 aTarget; attribute vec3 aStart; attribute vec3 aColor; attribute vec3 aNormal; attribute vec3 aBurst;
  attribute vec4 aMisc;        // size, seed, delay, kind(0 shell,1 inner,2 ambient)
  attribute float aWord;       // index into WORDS
  uniform float uWA[16];       // atlas cell aspect (w/h) per word (NW in brain.js)
  uniform float uCU[16];       // atlas cell width (0..1 of atlas) per word
  uniform float uLight;
  uniform float uTime, uAssemble, uRes, uPx, uDim, uScan, uScanOn, uBeat, uExplode, uAspect;
  uniform vec3 uTrail[14];
  uniform vec2 uView;
  varying vec3 vColor; varying vec2 vUv; varying float vAlpha; varying float vWord; varying float vCU;

  mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }

  void main(){
    float size = aMisc.x, seed = aMisc.y, delay = aMisc.z, kind = aMisc.w;
    float t = smoothstep(0.0, 1.0, clamp((uAssemble - delay) / (1.0 - delay * 0.9 + 0.001), 0.0, 1.0));
    t = t*t*(3.0-2.0*t);
    vec3 p = mix(aStart, aTarget, t);
    // slide 3: every particle drifts out to its own spot across the whole screen
    float ex = smoothstep(0.0, 1.0, clamp((uExplode - delay * 0.35) / (1.0 - 0.35 * 0.55), 0.0, 1.0));
    ex = ex * ex * (3.0 - 2.0 * ex);
    vec3 drift = vec3(sin(uTime * 0.21 + seed * 31.0), cos(uTime * 0.17 + seed * 17.0), sin(uTime * 0.13 + seed * 23.0)) * 0.22;
    p = mix(p, aBurst + drift, ex * step(kind, 1.5));

    // gentle breathing / shimmer so the field is never static
    float w = uTime * (kind > 1.5 ? 0.25 : 0.7) + seed * 40.0;
    p += vec3(sin(w), cos(w * 1.3), sin(w * 0.7)) * (kind > 1.5 ? 0.12 : 0.012) * (1.0 + uBeat * 2.0);

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float depth = -mv.z;
    float px = size * uPx * (5.2 / depth);
    if (kind > 1.5) px *= 1.0;

    vec4 clip = projectionMatrix * mv;

    // pointer burst: particles near the cursor (and its fading trail) swell, brighten and scatter
    float burst = 0.0; vec2 push = vec2(0.0);
    if (kind < 1.5) {
      vec2 ndc = clip.xy / clip.w;
      for (int i = 0; i < 14; i++) {
        vec3 tr = uTrail[i];
        if (tr.z > 0.001) {
          vec2 dv = (ndc - tr.xy) * vec2(uAspect, 1.0);
          float d = length(dv);
          float f = smoothstep(0.30, 0.04, d) * tr.z;
          burst = max(burst, f);
          push += (d > 0.0001 ? dv / d : vec2(0.0)) * f;
        }
      }
      burst *= 1.0 - ex;
    }
    px *= 1.0 + burst * 2.3;
    // roaming words (background + the slide-3 explosion) are large and readable; the brain at rest is untouched
    float roam = kind > 1.5 ? 1.0 : ex;
    float big = kind > 1.5 ? px * 1.75 : max(px * 2.4, 9.5 * uPx);
    px = mix(px, big, roam);
    px = mix(px, min(px, 14.0 * uPx), roam);        // nothing gets huge when it drifts near the camera
    vec2 jit = vec2(sin(seed * 91.0), cos(seed * 57.0));
    clip.xy += (push * vec2(0.5 / uAspect, 0.5) * 0.06 + jit * burst * 0.012) * clip.w;
    float spinA = seed * 6.2831 + uTime * (0.3 + fract(seed * 7.0) * 0.8) * (kind > 1.5 ? 1.0 : 0.5);
    float tilt = (fract(seed * 17.0) - 0.5) * 0.55 + sin(uTime * 0.4 + seed * 20.0) * 0.08;   // nearly upright
    float a = mix(spinA, tilt, roam);
    float wa = 1.0; float cuw = 0.1;
    for (int k = 0; k < 16; k++) { if (abs(float(k) - aWord) < 0.5) { wa = uWA[k]; cuw = uCU[k]; } }
    vec2 q = rot(a) * (position.xy * vec2(wa, 1.0) * 0.72);   // word-shaped quad, same spin as the old triangles
    clip.xy += q * px * 2.0 / uView * clip.w;

    float front = clamp(0.8 - (depth - 5.2) * 0.22, 0.45, 1.0); // far side dimmer
    vec3 n = normalize(normalMatrix * aNormal);
    float rim = (kind < 0.5) ? smoothstep(0.35, 0.92, 1.0 - abs(n.z)) : 0.0;
    float face = (kind < 0.5) ? (1.0 - rim) : 0.0;
    float scan = 0.0;
    if (uScanOn > 0.5) {
      float d = abs(aTarget.y - uScan);
      scan = smoothstep(0.35, 0.0, d);
    }
    vAlpha = (kind > 1.5 ? 0.8 : (kind > 0.5 ? 0.55 : 0.95)) * front * uDim * t * (1.0 + scan * 1.8);
    vec3 amber = vec3(1.0, 0.72, 0.16);
    vec3 col = mix(aColor, amber, rim * 0.85);
    col = mix(col, mix(vec3(1.0), vec3(0.62, 0.45, 1.0), step(0.5, fract(seed * 13.0))), face * 0.35 * step(0.55, fract(seed * 5.0)));
    vAlpha *= 1.0 + rim * 0.5 + burst * 0.7;
    vAlpha *= mix(1.0, 0.55, ex * step(kind, 1.5));
    // light mode: white/grey words turn ink-dark, bright hues deepen so they hold up on white
    float pale = smoothstep(0.55, 0.85, min(col.r, min(col.g, col.b)));
    vec3 lightCol = mix(col * 0.58, vec3(0.08, 0.08, 0.14), pale);
    col = mix(col, lightCol, uLight);
    vAlpha *= mix(1.0, 1.6, uLight);
    vColor = mix(col, mix(vec3(1.0), vec3(0.5, 0.32, 1.0), uLight), clamp(scan * 0.85, 0.0, 1.0));
    vUv = position.xy; vWord = aWord; vCU = cuw;
    gl_Position = clip;
  }`;

const FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D uAtlas;
  varying vec3 vColor; varying vec2 vUv; varying float vAlpha; varying float vWord; varying float vCU;
  void main(){
    float cu = vCU;
    float row = floor(vWord + 0.5);
    vec2 uv = vec2((vUv.x * 0.5 + 0.5) * cu, (row + (1.0 - (vUv.y * 0.5 + 0.5))) / 16.0);
    float al = texture2D(uAtlas, uv).a;
    if (al < 0.03) discard;
    gl_FragColor = vec4(vColor, al * vAlpha);
  }`;

/* ---------- word atlas: one row per word, white text on transparent ---------- */
// Decorative only (owner's choice, 24 Nov 2026): the words a viewer associates with deepfake checking. The shader handles
// up to NW words; add or remove freely within that.
const WORDS = ['FAKE', 'REAL', 'SYNTHETIC', 'AUTHENTIC', 'AI GENERATED', 'DEEPFAKE', 'GENUINE', 'MANIPULATED', 'FORGED', 'ORIGINAL', 'ALTERED', 'UNEDITED'];
const NW = 16; // atlas rows / shader array size
const ATLAS_W = 1024, ROW_H = 64;
const atlasCanvas = document.createElement('canvas');
atlasCanvas.width = ATLAS_W; atlasCanvas.height = ROW_H * NW;
const atlasTex = new THREE.CanvasTexture(atlasCanvas);
atlasTex.flipY = false; atlasTex.generateMipmaps = true;
atlasTex.minFilter = THREE.LinearMipmapLinearFilter; atlasTex.magFilter = THREE.LinearFilter;
atlasTex.anisotropy = 4;
const WA = new Array(NW).fill(1), CU = new Array(NW).fill(0.1);
function drawAtlas() {
  const c = atlasCanvas.getContext('2d');
  c.clearRect(0, 0, ATLAS_W, ROW_H * NW);
  c.fillStyle = '#fff'; c.textBaseline = 'middle'; c.textAlign = 'left';
  c.font = '800 44px Figtree, "Helvetica Neue", Arial, sans-serif';
  WORDS.forEach((w, i) => {
    const txt = w.split('').join('\u200A'), cell = Math.ceil(c.measureText(txt).width + 12);
    c.fillText(txt, 6, i * ROW_H + ROW_H / 2 + 2);
    WA[i] = cell / ROW_H; CU[i] = Math.min(1, cell / ATLAS_W);
  });
  atlasTex.needsUpdate = true;
}
drawAtlas();
if (document.fonts && document.fonts.load) document.fonts.load('800 44px Figtree').then(drawAtlas).catch(() => {});

function buildLayer(count, makeInstance, extra) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const burstA = new Float32Array(count * 3), normal = new Float32Array(count * 3), target = new Float32Array(count * 3), start = new Float32Array(count * 3),
        color = new Float32Array(count * 3), misc = new Float32Array(count * 4), word = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const inst = makeInstance(i);
    target.set(inst.t, i * 3); start.set(inst.s, i * 3); normal.set(inst.n || [0, 0, 1], i * 3); burstA.set(inst.b || inst.t, i * 3);
    color[i * 3] = inst.c.r; color[i * 3 + 1] = inst.c.g; color[i * 3 + 2] = inst.c.b;
    misc.set([inst.size, Math.random(), inst.delay, inst.kind], i * 4); word[i] = (Math.random() * WORDS.length) | 0;
  }
  g.setAttribute('aTarget', new THREE.InstancedBufferAttribute(target, 3));
  g.setAttribute('aBurst', new THREE.InstancedBufferAttribute(burstA, 3));
  g.setAttribute('aNormal', new THREE.InstancedBufferAttribute(normal, 3));
  g.setAttribute('aStart', new THREE.InstancedBufferAttribute(start, 3));
  g.setAttribute('aColor', new THREE.InstancedBufferAttribute(color, 3));
  g.setAttribute('aWord', new THREE.InstancedBufferAttribute(word, 1));
  g.setAttribute('aMisc', new THREE.InstancedBufferAttribute(misc, 4));
  g.instanceCount = count;
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.NormalBlending,
    uniforms: Object.assign({
      uTime: { value: 0 }, uAssemble: { value: 0 }, uPx: { value: 1 }, uView: { value: new THREE.Vector2(1, 1) },
      uLight: { value: 0 }, uAtlas: { value: atlasTex }, uWA: { value: WA }, uCU: { value: CU }, uExplode: { value: 0 }, uAspect: { value: 1 }, uTrail: { value: Array.from({ length: 14 }, () => new THREE.Vector3(0, 0, 0)) },
      uDim: { value: 1 }, uScan: { value: 0 }, uScanOn: { value: 0 }, uBeat: { value: 0 }, uRes: { value: 1 }
    }, extra || {})
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  return mesh;
}

const SHELL_COLORS = [[PALETTE.amber, 40], [PALETTE.gold, 10], [PALETTE.violet, 24], [PALETTE.lilac, 6],
                      [PALETTE.white, 11], [PALETTE.teal, 4], [PALETTE.magenta, 2], [PALETTE.blue, 0.5]];
const INNER_COLORS = [[PALETTE.white, 38], [PALETTE.gray, 22], [PALETTE.violet, 22], [PALETTE.teal, 8],
                      [PALETTE.blue, 1], [PALETTE.amber, 6]];

function scatter(r) {
  const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u), d = r * (0.6 + Math.random());
  return [s * Math.cos(th) * d, u * d, s * Math.sin(th) * d];
}

export function mount(canvas, opts) {
  opts = Object.assign({ frames: [{ x: 0, y: 0, scale: 1, dim: 1 }], track: false, scan: false,
                         spin: 0.12, assemble: true, beat: 0 }, opts || {});
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const mobile = innerWidth < 720;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
  camera.position.z = 6;

  const N_SHELL = mobile ? 2600 : 6200, N_INNER = mobile ? 700 : 1500, N_STEM = mobile ? 200 : 420, N_AMB = mobile ? 28 : 56;
  const kinds = [];
  for (let i = 0; i < N_SHELL; i++) kinds.push(0);
  for (let i = 0; i < N_INNER; i++) kinds.push(1);
  for (let i = 0; i < N_STEM; i++) kinds.push(3);
  const brainMesh = buildLayer(kinds.length, (i) => {
    const k = kinds[i];
    let t, c, size, nrm;
    if (k === 0) { const p = shellPoint(); t = p; c = pick(SHELL_COLORS); size = rnd(3.4, 5.4); nrm = [p[4], p[5], p[6]]; }
    else if (k === 1) { t = innerPoint(); c = pick(INNER_COLORS); size = rnd(2.4, 5.6); }
    else { t = stemPoint(); c = pick([[PALETTE.gray, 60], [PALETTE.white, 30], [PALETTE.violet, 10]]); size = rnd(2.2, 3.4); }
    const bd = scatter(1), bl = Math.hypot(bd[0], bd[1], bd[2]) || 1, br = rnd(1.2, 6.2);
    const b = [bd[0] / bl * br * 1.75, bd[1] / bl * br * 1.05, bd[2] / bl * br * 0.8 - 0.5];
    return { t: [t[0], t[1], t[2]], n: nrm, b, s: scatter(5), c, size, delay: Math.random() * 0.55, kind: k === 3 ? 1 : k };
  });
  const ambMesh = buildLayer(N_AMB, () => {
    const t = [rnd(-4.5, 4.5), rnd(-2.6, 2.6), rnd(-2.5, 1.5)];
    return { t, s: [t[0] * 1.6, t[1] * 1.6, t[2] - 3], c: pick([[PALETTE.violet, 30], [PALETTE.amber, 22], [PALETTE.teal, 14], [PALETTE.gray, 24], [PALETTE.blue, 10]]),
             size: rnd(5.5, 8.5), delay: Math.random() * 0.8, kind: 2 };
  });
  const brain = new THREE.Group();
  brain.add(brainMesh);
  scene.add(ambMesh, brain);
  brain.rotation.x = 0.08;

  const meshes = [brainMesh, ambMesh];
  const U = (k, v) => meshes.forEach((m) => { m.material.uniforms[k].value = v; });

  function resize() {
    const w = innerWidth, h = innerHeight, dpr = Math.min(devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    U('uView', new THREE.Vector2(w * dpr, h * dpr)); U('uPx', dpr * clamp(Math.min(h, w * 0.75) / 760, 0.4, 1.3));
  }
  resize(); addEventListener('resize', resize);

  /* ---- scroll → brain pose (damped) ---- */
  const cur = { ...opts.frames[0] }, tgt = { ...opts.frames[0] };
  function frameAt(s) {
    const f = opts.frames, i = clamp(Math.floor(s), 0, f.length - 1), j = Math.min(i + 1, f.length - 1);
    const t = opts.driven ? clamp(s - i, 0, 1) : smooth(clamp(s - i, 0, 1)), o = {};
    for (const k of ['x', 'y', 'scale', 'dim']) o[k] = f[i][k] + (f[j][k] - f[i][k]) * t;
    return o;
  }
  let sProg = 0;
  function readScroll() { if (!opts.driven) sProg = opts.track ? scrollY / innerHeight : 0; }
  addEventListener('scroll', readScroll, { passive: true }); readScroll();

  let mx = 0, my = 0, pointerIn = false;
  const trail = [];                       // recent pointer positions (ndc) + time
  addEventListener('pointermove', (e) => {
    mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; pointerIn = e.pointerType !== 'touch';
    const now = performance.now(), last = trail[trail.length - 1];
    if (!last || now - last.t > 45) {
      trail.push({ x: (e.clientX / innerWidth) * 2 - 1, y: -((e.clientY / innerHeight) * 2 - 1), t: now });
      if (trail.length > 13) trail.shift();
    } else { last.x = (e.clientX / innerWidth) * 2 - 1; last.y = -((e.clientY / innerHeight) * 2 - 1); last.t = now; }
  }, { passive: true });
  document.addEventListener('pointerleave', () => { pointerIn = false; });
  const TRAIL_LIFE = 950;                 // ms a burst lingers before settling

  const halfW = () => Math.tan((camera.fov * Math.PI) / 360) * camera.position.z * camera.aspect;
  const halfH = () => Math.tan((camera.fov * Math.PI) / 360) * camera.position.z;

  /* ---- loop ---- */
  const clock = new THREE.Clock();
  let light = document.documentElement.dataset.theme === 'light' ? 1 : 0;
  let assemble = opts.assemble && !reduce ? 0 : 1, raf = 0, spinAngle = 0, spinBoost = 0;
  const api = { setProgress(p) { sProg = p; dirty = true; }, setScan(on) { opts.scan = on; dirty = true; }, setSpin(v) { opts.spin = v; }, setFrames(f) { opts.frames = f; dirty = true; }, pulse() { if (!reduce) spinBoost = 1; } };

  let dead = false;
  // prefers-reduced-motion: the field is drawn as a still image. It re-renders only when something actually
  // changes (progress, theme, resize); there is no spin, no shader time, no scan sweep, no trail.
  let dirty = true;
  function frame() {
    if (dead) return;
    if (!reduce) tick(Math.min(clock.getDelta(), 0.05), clock.elapsedTime);
    else if (dirty) { dirty = false; tick(1, 0); }
    raf = requestAnimationFrame(frame);
  }
  if (reduce) {
    addEventListener('resize', () => { dirty = true; });
    new MutationObserver(() => { dirty = true; }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }
  function tick(dt, t) {
    if (assemble < 1) assemble = Math.min(1, assemble + dt / 3.2);
    U('uAssemble', assemble); U('uTime', t);

    Object.assign(tgt, frameAt(sProg));
    const k = 1 - Math.pow(0.0015, dt);            // frame-rate independent damping
    for (const key of ['x', 'y', 'scale', 'dim']) cur[key] = opts.driven ? tgt[key] : cur[key] + (tgt[key] - cur[key]) * k;
    spinBoost *= Math.pow(0.2, dt);
    if (!reduce) spinAngle += dt * (opts.spin + spinBoost * 1.2);
    const mobileShift = mobile ? 0.35 : 1;
    brain.position.set(cur.x * halfW() * mobileShift, cur.y * halfH(), 0);
    const sc = cur.scale * (mobile ? 0.8 : 1) * Math.min(1.25, camera.aspect / 1.2 + 0.35);
    brain.scale.setScalar(sc);
    brain.rotation.y = spinAngle + sProg * (opts.driven ? 1.8 : 0.9) + (opts.interactive === false ? 0 : mx) * 0.5;
    brain.rotation.x = 0.08 + (opts.interactive === false ? 0 : my) * 0.25;
    U('uDim', cur.dim);
    U('uAspect', camera.aspect);
    light += ((document.documentElement.dataset.theme === 'light' ? 1 : 0) - light) * (1 - Math.pow(0.002, dt));
    U('uLight', light);
    const ex = opts.driven ? smooth(clamp(sProg - 1, 0, 1)) : 0;
    U('uExplode', ex);
    if (!reduce && opts.hover !== false) {
      const now = performance.now(), arr = brainMesh.material.uniforms.uTrail.value;
      for (let i = 0; i < 14; i++) {
        const tp = trail[trail.length - 1 - i];
        if (!tp) { arr[i].z = 0; continue; }
        const age = now - tp.t, life = clamp(1 - age / TRAIL_LIFE, 0, 1);
        arr[i].set(tp.x, tp.y, life * life * (pointerIn || age < TRAIL_LIFE ? 1 : 0) * (1 - ex));
      }
    }
    U('uScanOn', opts.scan ? 1 : 0);
    if (opts.scan) U('uScan', reduce ? 0 : Math.sin(t * 1.4) * 1.1 - 0.1);
    renderer.render(scene, camera);
  }
  const onVis = () => {
    cancelAnimationFrame(raf);
    if (!document.hidden && !dead) { clock.getDelta(); raf = requestAnimationFrame(frame); }
  };
  document.addEventListener('visibilitychange', onVis);
  api.destroy = () => { dead = true; cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', onVis); renderer.dispose(); };
  if (reduce) { assemble = 1; }
  raf = requestAnimationFrame(frame);
  return api;
}
