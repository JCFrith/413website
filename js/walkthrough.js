/* 413 Solution: scroll-driven building walkthrough.
   A generic single-storey restaurant building: brick veneer over unreinforced CMU, steel bar joists,
   metal deck, rigid insulation, single-ply membrane. Everything on screen, including the data labels,
   is a pure function of one number: position along the walk, u in [0, LEN]. Scroll progress p in [0, 1] maps to u = p * LEN. */
import * as THREE from './vendor/three.module.min.js';

const root = document.querySelector('[data-walkthrough]');
if (root) init(root);

function init(root) {
  const stage = root.querySelector('.walk-stage');
  const canvas = root.querySelector('canvas');
  const blackout = root.querySelector('.walk-black');
  const intro = root.querySelector('.walk-intro');
  const hudNum = root.querySelector('[data-walk-num]');
  const hudName = root.querySelector('[data-walk-name]');
  const hudBar = root.querySelector('[data-walk-bar]');
  const end = root.querySelector('[data-walk-end]');
  const fallback = root.querySelector('.walk-fallback');
  const btnPrev = root.querySelector('[data-walk-prev]');
  const btnNext = root.querySelector('[data-walk-next]');
  const live = root.querySelector('[data-walk-live]');
  const LEN = 1.08;            // one unit is ten screens of scroll; css/walkthrough.css sets the matching height

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch (e) {
    root.classList.add('walk-nogl');
    if (fallback) fallback.hidden = false;
    return;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // roll off highlights only; everything below 76% passes through untouched, so brand colours stay exact
  THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
    'vec3 CustomToneMapping( vec3 color ) { return color; }',
    `vec3 CustomToneMapping( vec3 color ) {
      color *= toneMappingExposure;
      float peak = max( color.r, max( color.g, color.b ) );
      if ( peak < 0.76 ) return color;
      float soft = 1.0 - 0.0576 / ( peak - 0.52 );
      return mix( color * soft / peak, vec3( soft ), 1.0 - 1.0 / ( 0.15 * ( peak - soft ) + 1.0 ) );
    }`);
  renderer.toneMapping = THREE.CustomToneMapping;

  const V3 = THREE.Vector3;
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const seg = (p, a, b) => clamp01((p - a) / (b - a));
  const ease = (t) => t * t * (3 - 2 * t);
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;

  /* ---------- scene and light ---------- */
  const BLACK = 0x0a0a0a;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BLACK);
  scene.fog = new THREE.Fog(BLACK, 55, 130);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 300);

  scene.add(new THREE.HemisphereLight(0xe6eef7, 0x6b7178, 0.95)); // ground colour lights ceilings and deck undersides
  const sun = new THREE.DirectionalLight(0xfffaf4, 2.1);
  sun.position.set(12, 20, 16);
  scene.add(sun);
  // the sun casts shadows; smaller map on phones, redrawn only when something in the scene moves
  // near things first: what they hide never has to be shaded
  renderer.setOpaqueSort((a, b) => a.renderOrder - b.renderOrder || a.z - b.z || a.id - b.id);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  sun.castShadow = true;
  sun.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 2, far: 70 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  // interior lighting, since the roof shades the inside from the sun
  for (const [x, y, z, i] of [[-2.6, 2.5, 8.2, 5], [2.6, 2.5, 8.2, 5], [-2.6, 2.5, 4.4, 5], [2.6, 2.5, 4.4, 5], [-1.8, 2.7, -4.2, 10], [0.4, 2.7, -7.2, 7]]) {
    const l = new THREE.PointLight(0xfff0dc, i, 11, 1.6);
    l.position.set(x, y, z);
    scene.add(l);
  }
  const fill = new THREE.DirectionalLight(0xcfe0f2, 0.45);
  fill.position.set(-10, 8, -12);
  scene.add(fill);

  // what metal and glass reflect: outside, a dark horizon with pale sky and one bright patch for the sun...
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = (() => {
    const es = new THREE.Scene();
    const geo = new THREE.SphereGeometry(50, 32, 16), pos = geo.attributes.position, col = [];
    for (let i = 0; i < pos.count; i++) {
      const t = clamp01(pos.getY(i) / 50 * 0.5 + 0.5), v = 0.03 + 0.85 * t * t;
      col.push(v * 0.86, v * 0.93, v);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    es.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    const patch = new THREE.Mesh(new THREE.SphereGeometry(6, 16, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    patch.position.set(12, 20, 16).setLength(40);
    es.add(patch);
    return pmrem.fromScene(es, 0.02).texture;
  })();
  // ...inside, a lit room: pale walls, darker floor, rows of ceiling lights
  const envRoom = (() => {
    const es = new THREE.Scene(), flat = (c) => new THREE.MeshBasicMaterial({ color: c, side: THREE.BackSide });
    es.add(new THREE.Mesh(new THREE.BoxGeometry(12, 6, 20), [flat(0x8f959b), flat(0x8f959b), flat(0xb9bdc1), flat(0x3a3f44), flat(0x7d848b), flat(0x7d848b)]));
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 4.8, 4.4) });
    for (const x of [-3, 3]) for (const z of [-7, -2.4, 2.4, 7]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(2, 0.05, 1), glow);
      m.position.set(x, 2.9, z);
      es.add(m);
    }
    return pmrem.fromScene(es, 0.03).texture;
  })();
  pmrem.dispose();

  const lam = (color, extra) => new THREE.MeshLambertMaterial(Object.assign({ color }, extra));
  const std = (color, roughness, metalness, extra) =>
    new THREE.MeshStandardMaterial(Object.assign({ color, roughness, metalness, envMap, envMapIntensity: 0.9 }, extra));
  const glowMat = (color) => new THREE.MeshBasicMaterial({ color, toneMapped: false });

  /* ---------- surfaces ----------
     Repeating textures drawn in code. Each covers a stated real-world size so coursing is to scale.
     Masonry gets a second drawing used as relief, so joints catch the light. */
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const rnd = (i) => ((Math.sin(i * 127.1 + 311.7) * 43758.5453) % 1 + 1) % 1;
  function toTexture(cv, srgb = true, repeat = true) {
    const t = new THREE.CanvasTexture(cv);
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = maxAniso;
    return t;
  }
  function sheet(w, h) {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    return [cv, cv.getContext('2d')];
  }
  function tile(w, h, draw, srgb = true) {
    const [cv, g] = sheet(w, h);
    draw(g, w, h);
    return toTexture(cv, srgb);
  }
  // fine grain, so flat colour does not read as plastic
  function speckle(g, w, h, n, lo, hi, a, seed = 1) {
    for (let i = 0; i < n; i++) {
      const v = Math.round(lo + (hi - lo) * rnd(i * 3 + seed)), s = 1 + 2 * rnd(i * 7 + seed);
      g.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + a + ')';
      g.fillRect(rnd(i + seed) * w, rnd(i * 13 + 5 + seed) * h, s, s);
    }
  }
  const grey = (v, a = 1) => 'rgba(' + v + ',' + v + ',' + v + ',' + a + ')';
  // colour and relief for a running-bond wall
  function masonry({ w, h, cols, rows, joint, mortar, unit, grain }) {
    const [cv, g] = sheet(w, h), [bv, b] = sheet(w, h);
    g.fillStyle = mortar; g.fillRect(0, 0, w, h);
    b.fillStyle = '#4a4a4a'; b.fillRect(0, 0, w, h);
    speckle(g, w, h, grain, 60, 200, 0.10, 3);
    const uw = w / cols, uh = h / rows;
    for (let r = 0; r < rows; r++) for (let c = -1; c < cols; c++) {
      const x = c * uw + (r % 2) * uw / 2 + joint / 2, y = r * uh + joint / 2, id = r * 31 + ((c + cols) % cols) * 7 + 3;
      g.fillStyle = unit(rnd(id), rnd(id + 91));
      g.fillRect(x, y, uw - joint, uh - joint);
      b.fillStyle = grey(190 + Math.round(rnd(id + 17) * 40)); b.fillRect(x, y, uw - joint, uh - joint);
      // worn edges: a light line on top, a dark one underneath
      g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillRect(x, y, uw - joint, 2);
      g.fillStyle = 'rgba(0,0,0,0.14)'; g.fillRect(x, y + uh - joint - 2, uw - joint, 2);
    }
    speckle(g, w, h, grain, 20, 235, 0.09, 11);
    speckle(b, w, h, grain, 60, 255, 0.16, 23);
    return { map: toTexture(cv), bumpMap: toTexture(bv, false) };
  }
  const brickTone = (k, m) => {
    const dark = m > 0.86 ? 0.74 : 1;      // a few darker, harder-fired bricks
    return 'rgb(' + Math.round((128 + k * 40) * dark) + ',' + Math.round((60 + k * 22) * dark) + ',' + Math.round((46 + k * 17) * dark) + ')';
  };
  const T = {
    // 1.6 m x 0.8 m of face brick
    brick: masonry({ w: 1024, h: 512, cols: 8, rows: 12, joint: 7, mortar: '#9a9287', unit: brickTone, grain: 5200 }),
    // 0.8 m of bricks standing on end, one course high
    soldier: masonry({ w: 1024, h: 256, cols: 12, rows: 1, joint: 9, mortar: '#9a9287', unit: brickTone, grain: 1600 }),
    // 1.6 m x 1.6 m of 8 x 16 block
    cmu: masonry({ w: 1024, h: 1024, cols: 4, rows: 8, joint: 9, mortar: '#8a9095', grain: 9000,
      unit: (k) => { const v = Math.round(160 + k * 22); return 'rgb(' + v + ',' + (v + 3) + ',' + (v + 6) + ')'; } }),
    // 1.2 m x 0.6 m lay-in ceiling panels in a white grid
    ceiling: tile(512, 512, (g, w, h) => {
      g.fillStyle = '#eef0f1'; g.fillRect(0, 0, w, h);
      speckle(g, w, h, 2600, 120, 190, 0.35, 5);
      g.fillStyle = '#fbfcfc';
      for (const y of [0, h / 2]) g.fillRect(0, y - 6, w, 12);
      g.fillRect(-6, 0, 12, h); g.fillRect(w - 6, 0, 12, h); g.fillRect(0, h - 6, w, 6);
      g.fillStyle = 'rgba(70,80,90,0.35)';
      for (const y of [6, h / 2 + 6]) g.fillRect(0, y, w, 2);
      g.fillRect(6, 0, 2, h);
    }),
    // 3 m membrane sheets with a lap seam
    membrane: tile(512, 512, (g, w, h) => {
      g.fillStyle = '#eef1f3'; g.fillRect(0, 0, w, h);
      speckle(g, w, h, 900, 150, 230, 0.10, 14);
      g.fillStyle = '#c9d0d6'; g.fillRect(0, 0, w, 4);
      g.fillStyle = '#fafbfc'; g.fillRect(0, 4, w, 12);
    }),
    // 1.2 m x 2.4 m insulation boards, staggered
    insul: tile(512, 512, (g, w, h) => {
      g.fillStyle = '#d9dcd8'; g.fillRect(0, 0, w, h);
      speckle(g, w, h, 1800, 120, 240, 0.18, 8);
      g.fillStyle = '#99a199';
      g.fillRect(0, 0, w, 4); g.fillRect(0, h / 2, w, 4); g.fillRect(0, 0, 4, h / 2); g.fillRect(w / 2, h / 2, 4, h / 2);
    }),
    // 2.4 m of 0.6 m porcelain floor tile, each a slightly different shade
    floor: tile(1024, 1024, (g, w, h) => {
      g.fillStyle = '#6f757a'; g.fillRect(0, 0, w, h);
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
        const v = 158 + Math.round(rnd(r * 9 + c * 5 + 2) * 16);
        g.fillStyle = 'rgb(' + v + ',' + (v + 1) + ',' + (v + 1) + ')';
        g.fillRect(c * w / 4 + 2, r * h / 4 + 2, w / 4 - 4, h / 4 - 4);
      }
      speckle(g, w, h, 5200, 90, 225, 0.10, 4);
    }),
    // 0.8 m of 0.2 m kitchen quarry tile
    quarry: tile(512, 512, (g, w, h) => {
      g.fillStyle = '#565b60'; g.fillRect(0, 0, w, h);
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
        const v = 108 + Math.round(rnd(r * 9 + c * 5 + 7) * 20);
        g.fillStyle = 'rgb(' + v + ',' + (v + 2) + ',' + (v + 5) + ')';
        g.fillRect(c * w / 4 + 3, r * h / 4 + 3, w / 4 - 6, h / 4 - 6);
      }
      speckle(g, w, h, 2200, 60, 190, 0.12, 6);
    }),
    // 1.5 m sidewalk panels
    walk: tile(512, 512, (g, w, h) => {
      g.fillStyle = '#7d858c'; g.fillRect(0, 0, w, h);
      speckle(g, w, h, 5200, 70, 200, 0.14, 9);
      g.strokeStyle = '#4b5258'; g.lineWidth = 6; g.strokeRect(0, 0, w, h);
    }),
    // cut concrete, for the slab edge and footing
    concrete: tile(512, 512, (g, w, h) => {
      g.fillStyle = '#8d9398'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 520; i++) { const v = Math.round(118 + rnd(i) * 48); g.fillStyle = 'rgb(' + v + ',' + v + ',' + (v + 3) + ')'; const s = 2 + rnd(i + 2) * 6; g.beginPath(); g.ellipse(rnd(i + 7) * w, rnd(i + 19) * h, s, s * 0.7, rnd(i) * 3, 0, 7); g.fill(); }
      speckle(g, w, h, 3000, 60, 210, 0.15, 12);
    }),
    // square ceiling air diffuser
    vent: (() => {
      const [cv, g] = sheet(128, 128);
      g.fillStyle = '#f4f6f7'; g.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 5; i++) { g.strokeStyle = i % 2 ? '#c4cbd1' : '#8b949c'; g.lineWidth = 4; g.strokeRect(8 + i * 11, 8 + i * 11, 112 - i * 22, 112 - i * 22); }
      return toTexture(cv, true, false);
    })(),
    // rooftop unit coil fins
    fins: tile(128, 128, (g, w, h) => {
      g.fillStyle = '#23292e'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#59636c';
      for (let x = 0; x < w; x += 8) g.fillRect(x, 0, 3, h);
      g.fillStyle = 'rgba(0,0,0,0.35)';
      for (let y = 0; y < h; y += 32) g.fillRect(0, y, w, 4);
    }),
    // fan guard, seen from above
    fan: (() => {
      const [cv, g] = sheet(256, 256);
      g.fillStyle = '#171c20'; g.fillRect(0, 0, 256, 256);
      g.translate(128, 128);
      g.fillStyle = '#39434b';
      for (let i = 0; i < 4; i++) { g.rotate(Math.PI / 2); g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(60, -52, 112, -14); g.lineTo(104, 26); g.quadraticCurveTo(50, 4, 0, 0); g.fill(); }
      g.strokeStyle = '#8f9ba5'; g.lineWidth = 3;
      for (let r = 20; r < 128; r += 18) { g.beginPath(); g.arc(0, 0, r, 0, 7); g.stroke(); }
      for (let i = 0; i < 8; i++) { g.rotate(Math.PI / 4); g.beginPath(); g.moveTo(20, 0); g.lineTo(126, 0); g.stroke(); }
      return toTexture(cv, true, false);
    })(),
  };

  // raised joints cost about a third more per pixel on a wall that fills the screen, so phones get the painted joints only
  const masonryMat = (t, scale) => lam(0xffffff, small ? { map: t.map } : { map: t.map, bumpMap: t.bumpMap, bumpScale: scale });
  const M = {
    veneer: masonryMat(T.brick, 3), soldier: masonryMat(T.soldier, 3), cmu: masonryMat(T.cmu, 2.4), cmuCover: masonryMat(T.cmu, 2.4),
    drywall: lam(0xf1f2f1), precast: lam(0xb3b8bb),
    slab: lam(0xffffff, { map: T.concrete }), walk: lam(0xffffff, { map: T.walk }),
    floor: std(0xffffff, 0.34, 0, { map: T.floor, envMap: envRoom, envMapIntensity: 0.32 }),
    quarry: std(0xffffff, 0.5, 0, { map: T.quarry, envMap: envRoom, envMapIntensity: 0.25 }),
    soil: lam(0x2a2622), footing: lam(0xffffff, { map: T.concrete }), grout: lam(0x8a9095), block: lam(0xb2b6b9), cell: lam(0x4d5256),
    steel: std(0x98a5b2, 0.5, 0.7), deck: std(0xaeb8c2, 0.55, 0.5), zinc: std(0xc3ccd3, 0.36, 0.85),
    insul: lam(0xffffff, { map: T.insul }), membrane: lam(0xf8fbff, { map: T.membrane, emissive: 0xffffff, emissiveMap: T.membrane, emissiveIntensity: 0.1 }),
    rtu: std(0xc9cfd3, 0.55, 0.35), fins: lam(0xffffff, { map: T.fins }), fan: lam(0xffffff, { map: T.fan }),
    ceiling: lam(0xffffff, { map: T.ceiling, emissive: 0xffffff, emissiveMap: T.ceiling, emissiveIntensity: 0.34 }),
    vent: lam(0xffffff, { map: T.vent, emissive: 0xffffff, emissiveMap: T.vent, emissiveIntensity: 0.34 }),
    counter: std(0x3d464d, 0.45, 0.1, { envMap: envRoom, envMapIntensity: 0.4 }), stone: std(0xd5d8d9, 0.25, 0, { envMap: envRoom, envMapIntensity: 0.4 }),
    inox: std(0xc4c9cd, 0.28, 0.9, { envMap: envRoom, envMapIntensity: 1.05 }), hood: std(0xaeb4b9, 0.42, 0.7, { envMap: envRoom, envMapIntensity: 0.85 }), inoxDark: std(0x5a6066, 0.4, 0.85, { envMap: envRoom, envMapIntensity: 0.8 }),
    panel: std(0x7d868e, 0.5, 0.45, { envMap: envRoom, envMapIntensity: 0.7 }), deadFront: std(0x9aa2a9, 0.5, 0.4, { envMap: envRoom, envMapIntensity: 0.7 }),
    breaker: std(0x15181b, 0.5, 0, { envMap: envRoom, envMapIntensity: 0.5 }), handle: std(0x2b3035, 0.4, 0, { envMap: envRoom, envMapIntensity: 0.6 }),
    coping: std(0xcfd7de, 0.4, 0.7), door: std(0x59636c, 0.55, 0.3), frame: std(0x2a3138, 0.35, 0.8),
    accent: std(0x7fb2e0, 0.45, 0.5), wood: lam(0x9b8468), seat: std(0x3b79b4, 0.55, 0, { envMap: envRoom, envMapIntensity: 0.35 }),
    dark: lam(0x1b2025), oil: std(0x3a2a12, 0.12, 0.1, { envMap: envRoom, envMapIntensity: 1 }),
    red: std(0xb3261e, 0.35, 0.1, { envMap: envRoom, envMapIntensity: 0.6 }), pipe: std(0xa5342c, 0.5, 0.2), curb: lam(0x9aa1a7),
    shrub: lam(0x46564b, { flatShading: true }), mulch: lam(0x2c241d), paint: lam(0xc3c9ce),
    glass: std(0x7fa9cc, 0.03, 0.1, { transparent: true, opacity: 0.24, envMapIntensity: 1.9 }),
    light: glowMat(0xfffaf0), screen: glowMat(0x9cc4e8),
  };
  const TILE = new Map([[M.veneer, [1.6, 0.8]], [M.soldier, [0.8, 0.2]], [M.cmu, [1.6, 1.6]], [M.cmuCover, [1.6, 1.6]], [M.slab, [1.2, 1.2]], [M.footing, [1.2, 1.2]],
    [M.walk, [1.5, 1.5]], [M.floor, [2.4, 2.4]], [M.quarry, [0.8, 0.8]], [M.insul, [2.4, 2.4]], [M.membrane, [3, 3]], [M.ceiling, [1.2, 1.2]], [M.fins, [0.5, 0.5]]]);

  // Map a box's texture by where it sits in the world, so coursing runs unbroken from one piece to the next.
  function worldUV(mesh, tu, tv) {
    const g = mesh.geometry, pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv, o = mesh.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + o.x, y = pos.getY(i) + o.y, z = pos.getZ(i) + o.z;
      if (Math.abs(nor.getX(i)) > 0.5) uv.setXY(i, z / tu, y / tv);
      else if (Math.abs(nor.getY(i)) > 0.5) uv.setXY(i, x / tu, z / tv);
      else uv.setXY(i, x / tu, y / tv);
    }
    uv.needsUpdate = true;
  }

  /* ---------- building blocks ---------- */
  const colliders = [];      // moving objects the camera must never be inside
  const staticBoxes = [];    // fixed ones, as plain boxes
  // Fixed geometry is gathered and drawn in one go per material and room, so whatever is behind the camera is skipped.
  const still = [new Map(), new Map()];
  const repeats = [new Map(), new Map()]; // small untextured parts, drawn as instances
  const room = (z) => (z > 1.5 ? 0 : 1);  // dining side, kitchen side

  function addEdges(mesh, color = 0x9fb4c9, opacity = 0.28) {
    const line = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity })
    );
    line.userData.base = opacity;
    mesh.add(line);
    mesh.userData.edges = line;
  }

  // box(size, center, material, options). Fixed boxes are merged; pass live, fade or parent for one that moves.
  function box(w, h, d, x, y, z, material, o = {}) {
    let mat = material;
    if (o.fade) { mat = material.clone(); mat.transparent = true; }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    if (TILE.has(material)) worldUV(mesh, ...TILE.get(material));
    mesh.name = o.name || '';
    if (!o.live && !o.fade && !o.parent) {
      const bin = still[room(z)];
      if (!bin.has(material)) bin.set(material, []);
      bin.get(material).push(mesh);
      if (o.collide !== false) staticBoxes.push({ name: mesh.name, box: new THREE.Box3(new V3(x - w / 2, y - h / 2, z - d / 2), new V3(x + w / 2, y + h / 2, z + d / 2)) });
      return mesh;
    }
    mesh.userData.base = mat.opacity;
    if (o.edges) addEdges(mesh);
    (o.parent || scene).add(mesh);
    if (o.collide !== false) colliders.push(mesh);
    return mesh;
  }
  // part(): a small plain box that never moves and never needs a texture. ry turns it about the vertical.
  const UNIT_Y = new V3(0, 1, 0);
  function part(mat, w, h, d, x, y, z, ry = 0) {
    const bin = repeats[room(z)];
    if (!bin.has(mat)) bin.set(mat, []);
    bin.get(mat).push(new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UNIT_Y, ry), new V3(w, h, d)));
  }
  const solid = (name, w, h, d, x, y, z) =>
    staticBoxes.push({ name, box: new THREE.Box3(new V3(x - w / 2, y - h / 2, z - d / 2), new V3(x + w / 2, y + h / 2, z + d / 2)) });
  function instances(geo, mat, list, parent = scene) {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, i) => im.setMatrixAt(i, m));
    parent.add(im);
    return im;
  }
  const at = (x, y, z, sx = 1, sy = sx, sz = sx) => new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion(), new V3(sx, sy, sz));
  // a straight round bar between two points
  function rod(a, b, r) {
    const A = new V3(...a), B = new V3(...b), d = B.clone().sub(A);
    return new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(UNIT_Y, d.clone().normalize()), new V3(r, d.length(), r));
  }
  const ROD = new THREE.CylinderGeometry(1, 1, 1, 12);
  function flushStill() {
    for (const [mat, list] of [...still[0], ...still[1]]) {
      let nv = 0, ni = 0;
      for (const m of list) { nv += m.geometry.attributes.position.count; ni += m.geometry.index.count; }
      const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), idx = new Uint32Array(ni);
      let v = 0, k = 0;
      for (const m of list) {
        const g = m.geometry, p = g.attributes.position, o = m.position;
        for (let i = 0; i < p.count; i++) { pos[(v + i) * 3] = p.getX(i) + o.x; pos[(v + i) * 3 + 1] = p.getY(i) + o.y; pos[(v + i) * 3 + 2] = p.getZ(i) + o.z; }
        nor.set(g.attributes.normal.array, v * 3); uv.set(g.attributes.uv.array, v * 2);
        for (let i = 0; i < g.index.count; i++) idx[k++] = g.index.getX(i) + v;
        v += p.count;
        g.dispose();
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      scene.add(new THREE.Mesh(g, mat));
    }
    const cube = new THREE.BoxGeometry(1, 1, 1);
    for (const [mat, list] of [...repeats[0], ...repeats[1]]) instances(cube, mat, list);
  }

  function setOpacity(mesh, v) {
    mesh.visible = v > 0.01;
    mesh.material.opacity = v * mesh.userData.base;
    const e = mesh.userData.edges;
    if (e) e.material.opacity = v * e.userData.base;
  }

  // soft darkening where surfaces meet, standing in for the shade real corners have
  const shadeStrips = [];
  function shade(w, l, x, y, z, normal, out) {          // dark along one edge, fading in the direction "out"
    const N = new V3(...normal), W = new V3(...out), L = new V3().crossVectors(N, W);
    const m = new THREE.Matrix4().makeBasis(W.clone().multiplyScalar(w), L.multiplyScalar(l), N);
    m.setPosition(x + W.x * w / 2 + N.x * 0.004, y + W.y * w / 2 + N.y * 0.004, z + W.z * w / 2 + N.z * 0.004);
    shadeStrips.push(m);
  }

  /* ---------- building: 12 m x 22 m, front faces +z ----------
     Exterior wall: 0.1 brick veneer over 0.2 unreinforced CMU. Inner CMU face at x = +-5.7, z = +-10.7.
     The veneer turns every corner, so no block shows from outside. */
  const PANEL_Z = -3.77;
  const VEN = 0.1, CMU = 0.2, H = 5.0, GRADE = -0.16;
  // foundation cutaway at the west wall: floor opening, and the part of the block face opened to show the bolts
  const CUT = { x0: -5.7, x1: -4.3, z0: 4.2, z1: 7.0 }, NOTCH = { z0: 4.4, z1: 6.8, top: 0.6 };

  function wall({ axis, outer, sign, from, to, brickFrom = from, brickTo = to, openings = [], liner = null, notch = null, name }) {
    const layer = (a, b, y0, y1, offset, th, mat, opts) => {
      const c = outer - sign * offset, len = b - a, hh = y1 - y0, mid = (a + b) / 2, cy = (y0 + y1) / 2;
      return axis === 'x' ? box(len, hh, th, mid, cy, c, mat, opts) : box(th, hh, len, c, cy, mid, mat, opts);
    };
    const spans = [];
    let cur = from;
    for (const o of openings.slice().sort((p, q) => p.a - q.a)) {
      if (o.a > cur) spans.push([cur, o.a, 0, H]);
      if (o.y0 > 0) spans.push([o.a, o.b, 0, o.y0]);
      else layer(o.a, o.b, GRADE, 0, 0.15, 0.3, M.slab, { name: name + ' threshold' });
      if (o.y1 < H) spans.push([o.a, o.b, o.y1, H]);
      const trim = { collide: false };
      layer(o.a - 0.1, o.b + 0.1, o.y1, o.y1 + 0.2, -0.006, 0.02, M.soldier, trim);                // soldier course over the opening
      if (o.y0 > 0) layer(o.a - 0.06, o.b + 0.06, o.y0 - 0.08, o.y0, 0.02, 0.14, M.precast, trim); // sill
      if (o.fill === 'glass') {
        layer(o.a, o.b, o.y0, o.y1, 0.15, 0.03, M.glass, { name: name + ' glazing' });
        const n = Math.max(1, Math.ceil((o.b - o.a) / 1.5));
        layer(o.a, o.b, o.y0, o.y0 + 0.07, 0.15, 0.12, M.frame, trim);
        layer(o.a, o.b, o.y1 - 0.07, o.y1, 0.15, 0.12, M.frame, trim);
        for (let i = 0; i <= n; i++) {
          const x = o.a + (o.b - o.a) * i / n, x0 = Math.min(o.b - 0.06, Math.max(o.a, x - 0.03));
          layer(x0, x0 + 0.06, o.y0, o.y1, 0.15, 0.12, M.frame, trim);
        }
      }
      if (o.fill === 'entry') {
        layer(o.a - 0.06, o.a, 0, o.y1 + 0.06, 0.15, 0.12, M.frame, trim);
        layer(o.b, o.b + 0.06, 0, o.y1 + 0.06, 0.15, 0.12, M.frame, trim);
        layer(o.a, o.b, o.y1, o.y1 + 0.06, 0.15, 0.12, M.frame, trim);
      }
      if (o.fill === 'door') {
        layer(o.a, o.b, o.y0, o.y1, 0.14, 0.05, M.door, { name: name + ' door' });
        layer(o.a - 0.06, o.a, o.y0, o.y1 + 0.06, 0.16, 0.3, M.frame, trim);
        layer(o.b, o.b + 0.06, o.y0, o.y1 + 0.06, 0.16, 0.3, M.frame, trim);
        layer(o.a, o.b, o.y1, o.y1 + 0.06, 0.16, 0.3, M.frame, trim);
      }
      cur = o.b;
    }
    if (cur < to) spans.push([cur, to, 0, H]);
    for (const [a, b, y0, y1] of spans) {
      const base = y0 === 0 ? GRADE : y0;
      layer(a === from ? brickFrom : a, b === to ? brickTo : b, base, y1, VEN / 2, VEN, M.veneer, { name: name + ' veneer' });
      if (notch && a < notch.z0 && b > notch.z1) {        // leave the inner half of the block open where the cutaway goes
        layer(a, b, base, y1, VEN + CMU / 4, CMU / 2, M.cmu, { name: name + ' CMU' });
        layer(a, notch.z0, base, y1, VEN + CMU * 0.75, CMU / 2, M.cmu, { name: name + ' CMU' });
        layer(notch.z1, b, base, y1, VEN + CMU * 0.75, CMU / 2, M.cmu, { name: name + ' CMU' });
        layer(notch.z0, notch.z1, notch.top, y1, VEN + CMU * 0.75, CMU / 2, M.cmu, { name: name + ' CMU' });
      } else layer(a, b, base, y1, VEN + CMU / 2, CMU, M.cmu, { name: name + ' CMU' });
      if (liner) {
        const la = Math.max(a, liner.from), lb = Math.min(b, liner.to), ly = Math.min(y1, 3.0);
        if (lb - la > 0.01 && ly - y0 > 0.01) layer(la, lb, y0, ly, VEN + CMU + 0.03, 0.02, M.drywall, { name: name + ' drywall' });
      }
    }
    // one soldier course below the roof edge, all the way round
    layer(brickFrom, brickTo, 4.5, 4.7, -0.006, 0.02, M.soldier, { collide: false });
  }

  wall({ name: 'front', axis: 'x', outer: 11, sign: 1, from: -5.7, to: 5.7, brickFrom: -6, brickTo: 6, liner: { from: -5.7, to: 5.7 },
    openings: [{ a: -3.4, b: -1.6, y0: 0, y1: 2.3, fill: 'entry' }, { a: -0.9, b: 5.0, y0: 0.7, y1: 2.6, fill: 'glass' }] });
  wall({ name: 'rear', axis: 'x', outer: -11, sign: -1, from: -5.7, to: 5.7, brickFrom: -6, brickTo: 6,
    openings: [{ a: 2.2, b: 3.2, y0: 0, y1: 2.2, fill: 'door' }] });
  wall({ name: 'east', axis: 'z', outer: 6, sign: 1, from: -10.9, to: 10.9, liner: { from: 1.56, to: 10.7 },
    openings: [{ a: -3.2, b: -2.0, y0: 1.0, y1: 2.2, fill: 'glass' }, { a: 3.6, b: 10.0, y0: 0.7, y1: 2.6, fill: 'glass' }] });
  wall({ name: 'west', axis: 'z', outer: -6, sign: -1, from: -10.9, to: 10.9, notch: NOTCH,
    openings: [{ a: -8.6, b: -7.6, y0: 0, y1: 2.2, fill: 'door' }] });

  // parapet coping (edge metal)
  box(12.1, 0.06, 0.38, 0, 5.03, 10.85, M.coping, { name: 'coping' });
  box(12.1, 0.06, 0.38, 0, 5.03, -10.85, M.coping, { name: 'coping' });
  box(0.38, 0.06, 21.34, 5.85, 5.03, 0, M.coping, { name: 'coping' });
  box(0.38, 0.06, 21.34, -5.85, 5.03, 0, M.coping, { name: 'coping' });

  // front entry: two glass leaves that swing inward
  function leaf(hingeX, dir) {
    const pivot = new THREE.Group();
    pivot.position.set(hingeX, 0, 10.85);
    scene.add(pivot);
    const bar = { parent: pivot, collide: false };
    box(0.88, 2.25, 0.03, dir * 0.45, 1.135, 0, M.glass, { parent: pivot, name: 'entry door' });
    box(0.07, 2.27, 0.05, dir * 0.045, 1.14, 0, M.frame, bar);
    box(0.07, 2.27, 0.05, dir * 0.855, 1.14, 0, M.frame, bar);
    box(0.88, 0.1, 0.05, dir * 0.45, 2.225, 0, M.frame, bar);
    box(0.88, 0.2, 0.05, dir * 0.45, 0.11, 0, M.frame, bar);
    box(0.62, 0.045, 0.04, dir * 0.45, 1.05, -0.05, M.inox, bar);   // push bar
    box(0.03, 0.5, 0.04, dir * 0.78, 1.15, 0.06, M.inox, bar);      // pull
    return pivot;
  }
  const doorL = leaf(-3.4, 1), doorR = leaf(-1.6, -1);

  /* ---------- site ---------- */
  {
    // parking lot: asphalt that fades out into the black, with the footprint cut out
    const s = new THREE.Shape();
    s.moveTo(-34, -34); s.lineTo(34, -34); s.lineTo(34, 34); s.lineTo(-34, 34); s.closePath();
    const hole = new THREE.Path();
    hole.moveTo(-5.95, -10.95); hole.lineTo(-5.95, 10.95); hole.lineTo(5.95, 10.95); hole.lineTo(5.95, -10.95); hole.closePath();
    s.holes.push(hole);
    const asphalt = tile(1024, 1024, (g, w, h) => {
      g.fillStyle = '#4a5157'; g.fillRect(0, 0, w, h);
      speckle(g, w, h, 26000, 20, 150, 0.22, 31);
      for (let i = 0; i < 26; i++) { g.fillStyle = 'rgba(15,18,21,0.035)'; g.beginPath(); g.ellipse(rnd(i + 40) * w, rnd(i + 60) * h, 30 + rnd(i) * 90, 20 + rnd(i + 1) * 50, rnd(i) * 3, 0, 7); g.fill(); }
    });
    const mask = tile(256, 256, (g, w, h) => {
      g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
      const r = g.createRadialGradient(w / 2, h / 2, w * 0.17, w / 2, h / 2, w * 0.5);
      r.addColorStop(0, '#fff'); r.addColorStop(0.45, '#8a8a8a'); r.addColorStop(1, '#000');
      g.fillStyle = r; g.fillRect(0, 0, w, h);
    }, false);
    const geo = new THREE.ShapeGeometry(s), pos = geo.attributes.position, uv = geo.attributes.uv, uv1 = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, pos.getX(i) / 4, pos.getY(i) / 4);
      uv1[i * 2] = pos.getX(i) / 68 + 0.5; uv1[i * 2 + 1] = pos.getY(i) / 68 + 0.5;
    }
    geo.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
    mask.channel = 1;
    const g = new THREE.Mesh(geo, lam(0xffffff, { map: asphalt, alphaMap: mask, transparent: true, depthWrite: false }));
    g.rotation.x = -Math.PI / 2;
    g.position.set(0, GRADE, 3);
    // the footprint hole must stay on the building, so shift the shape back by the same amount
    for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getX(i)) < 7) pos.setY(i, pos.getY(i) + 3);
    g.renderOrder = -2;
    scene.add(g);
  }
  box(15.6, 0.13, 2.6, 0.6, GRADE + 0.065, 12.3, M.walk, { name: 'sidewalk' });
  box(1.8, 0.13, 22, 6.9, GRADE + 0.065, 0, M.walk, { name: 'sidewalk' });
  part(M.curb, 15.9, 0.15, 0.15, 0.6, GRADE + 0.075, 13.67);                   // curbs
  part(M.curb, 0.15, 0.15, 24.7, 7.87, GRADE + 0.075, 1.4);
  box(3.4, 0.14, 1.5, -2.5, 2.85, 11.75, M.coping, { name: 'entry canopy' });
  for (const x of [-3.6, -1.4]) part(M.light, 0.16, 0.012, 0.16, x, 2.775, 11.9);   // canopy downlights
  for (const x of [-4.1, -0.9]) part(M.steel, 0.025, 0.9, 0.025, x, 3.35, 11.06);
  {
    const list = [];
    for (const x of [-4.4, -0.6]) list.push(at(x, GRADE + 0.63, 13.3, 0.08, 1.0, 0.08));
    for (const z of [-3.6, -1.6]) list.push(at(8.15, GRADE + 0.5, z, 0.08, 1.0, 0.08));      // drive-through bollards at the window
    instances(ROD, M.accent, list);
    list.length = 0;
    for (const x of [-4.4, -0.6]) list.push(at(x, GRADE + 1.05, 13.3, 0.083, 0.07, 0.083));
    for (const z of [-3.6, -1.6]) list.push(at(8.15, GRADE + 0.92, z, 0.083, 0.07, 0.083));
    instances(ROD, M.paint, list);
  }
  {
    // stalls facing the building, wheel stops, the drive-through lane and its arrows
    const y = GRADE + 0.012;
    for (let x = -13.5; x <= 13.6; x += 2.7) part(M.paint, 0.1, 0.01, 5.0, x, y, 17.6);
    for (let x = -12.15; x <= 13.6; x += 2.7) part(M.curb, 1.7, 0.12, 0.16, x, GRADE + 0.06, 15.45);
    part(M.paint, 0.1, 0.01, 22, 11.5, y, 0);
    for (const z of [-8, 3.5]) {
      part(M.paint, 0.16, 0.01, 1.5, 9.8, y, z);
      part(M.paint, 0.16, 0.01, 0.75, 9.58, y, z - 0.6, -0.7);
      part(M.paint, 0.16, 0.01, 0.75, 10.02, y, z - 0.6, 0.7);
    }
    // planted island along the lane, with the order board and two light poles
    part(M.curb, 1.9, 0.16, 21, 12.9, GRADE + 0.08, -0.5);
    part(M.mulch, 1.6, 0.05, 20.7, 12.9, GRADE + 0.18, -0.5);
    const shrubs = [];
    for (let i = 0; i < 26; i++) {
      const z = -10.2 + i * 0.77;
      if (Math.abs(z + 6.4) < 1.2) continue;
      const k = 0.24 + rnd(i + 70) * 0.2;
      shrubs.push(at(12.9 + (rnd(i + 20) - 0.5) * 0.7, GRADE + 0.18 + k * 0.6, z, k * 1.15, k * 0.95, k * 1.15));
    }
    instances(new THREE.IcosahedronGeometry(1, 1), M.shrub, shrubs);
    part(M.frame, 0.16, 1.9, 1.5, 12.5, GRADE + 1.35, -6.4);
    part(M.screen, 0.02, 1.35, 1.2, 12.41, GRADE + 1.5, -6.4);
    for (const z of [-3.4]) {
      instances(ROD, M.frame, [rod([13.3, GRADE, z], [13.3, 5.2, z], 0.06)]);
      part(M.frame, 0.7, 0.07, 0.28, 13.0, 5.22, z);
      part(M.light, 0.5, 0.012, 0.2, 12.95, 5.18, z);
      solid('light pole', 0.9, 5.6, 0.4, 13.1, 2.6, z);
    }
    // pickup window: awning and shelf
    part(M.coping, 0.7, 0.07, 1.8, 6.35, 2.5, -2.6);
    part(M.inox, 0.28, 0.04, 1.2, 6.1, 1.0, -2.6);
    // wall lights
    for (const z of [-8, 1.4]) { part(M.frame, 0.12, 0.22, 0.3, 6.06, 3.5, z); part(M.light, 0.06, 0.015, 0.22, 6.07, 3.385, z); }
  }

  // signage: wordmark over the storefront
  {
    const loader = new THREE.TextureLoader(), white = lam(0xf6f8fa, { emissive: 0xffffff, emissiveIntensity: 0.14 });
    const art = (url, w, h) => {
      const t = loader.load(url, () => { if (typeof kick === 'function') { needsRender = true; kick(); } });
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = maxAniso;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshLambertMaterial({ map: t, transparent: true }));
      m.userData.noShadow = true;
      scene.add(m);
      return m;
    };
    box(5.0, 1.15, 0.1, 2.05, 3.68, 11.05, white, { name: 'sign', collide: false });
    part(M.frame, 5.06, 1.21, 0.06, 2.05, 3.68, 11.03);
    art('image/Horizontal-Logo.png', 4.5, 4.5 * 118 / 727).position.set(2.05, 3.68, 11.106);
  }

  /* ---------- floor and foundation ---------- */
  const PATCH_Z = (CUT.z0 + CUT.z1) / 2, PATCH_L = CUT.z1 - CUT.z0, CW = CUT.x1 - CUT.x0, CX = (CUT.x0 + CUT.x1) / 2;
  const REST_W = 5.7 - CUT.x1, REST_X = (5.7 + CUT.x1) / 2;
  box(REST_W, 0.15, 21.4, REST_X, -0.075, 0, M.slab, { name: 'slab' });
  box(CW, 0.15, CUT.z0 + 10.7, CX, -0.075, (CUT.z0 - 10.7) / 2, M.slab, { name: 'slab' });
  box(CW, 0.15, 10.7 - CUT.z1, CX, -0.075, (CUT.z1 + 10.7) / 2, M.slab, { name: 'slab' });
  const cutCover = box(CW, 0.15, PATCH_L, CX, -0.075, PATCH_Z, M.slab, { fade: true, name: 'slab cutaway cover', collide: false });
  // floor tile: porcelain in front of house, quarry tile in the kitchen
  const FT = { collide: false, name: 'floor tile' };
  box(REST_W, 0.012, 9.14, REST_X, 0.006, 6.13, M.floor, FT);
  box(CW, 0.012, CUT.z0 - 1.56, CX, 0.006, (CUT.z0 + 1.56) / 2, M.floor, FT);
  box(CW, 0.012, 10.7 - CUT.z1, CX, 0.006, (CUT.z1 + 10.7) / 2, M.floor, FT);
  box(11.4, 0.012, 12.14, 0, 0.006, -4.63, M.quarry, FT);
  const tileCover = box(CW, 0.012, PATCH_L, CX, 0.006, PATCH_Z, M.floor, Object.assign({ fade: true }, FT));
  // below the floor: stem wall on a continuous footing, bolts cast into the footing and grouted into the block above
  box(CW + 0.1, 0.04, PATCH_L, CX, -1.12, PATCH_Z, M.soil, { collide: false });
  box(0.04, 1.0, PATCH_L, CUT.x1 + 0.02, -0.65, PATCH_Z, M.soil, { collide: false });
  box(CW, 1.0, 0.04, CX, -0.65, CUT.z0 - 0.02, M.soil, { collide: false });
  box(CW, 1.0, 0.04, CX, -0.65, CUT.z1 + 0.02, M.soil, { collide: false });
  box(1.1, 0.32, PATCH_L, -5.65, -0.80, PATCH_Z, M.footing, { name: 'footing' });
  box(0.1, 0.49, PATCH_L, -5.85, -0.395, PATCH_Z, M.cmu, { collide: false });             // outer half of the stem wall
  for (const [a, b] of [[CUT.z0, NOTCH.z0], [NOTCH.z1, CUT.z1]]) box(0.1, 0.49, b - a, -5.75, -0.395, (a + b) / 2, M.cmu, { collide: false });
  const notchCovers = [
    box(0.1, NOTCH.top - GRADE, NOTCH.z1 - NOTCH.z0, -5.75, (NOTCH.top + GRADE) / 2, (NOTCH.z0 + NOTCH.z1) / 2, M.cmuCover, { fade: true, collide: false }),
  ];
  const bolts = [];
  {
    // block cells: a web every 0.2 m, grout in the cells that carry a bolt
    part(M.cell, 0.004, NOTCH.top + 0.64, NOTCH.z1 - NOTCH.z0, -5.797, (NOTCH.top - 0.64) / 2, (NOTCH.z0 + NOTCH.z1) / 2);
    for (let z = NOTCH.z0; z < NOTCH.z1 + 0.01; z += 0.2) part(M.block, 0.094, NOTCH.top + 0.64, 0.036, -5.751, (NOTCH.top - 0.64) / 2, z);
    const list = [];
    for (const z of [4.7, 5.3, 5.9, 6.5]) {
      part(M.grout, 0.05, NOTCH.top + 0.64, 0.164, -5.77, (NOTCH.top - 0.64) / 2, z);
      list.push(rod([-5.728, -0.7, z], [-5.728, 0.46, z], 0.016));
    }
    const boltMat = std(0x9cc8ee, 0.3, 0.6, { emissive: 0x3b79b4, emissiveIntensity: 0.55, transparent: true });
    const im = instances(ROD, boltMat, list);
    const nuts = [];
    for (const z of [4.7, 5.3, 5.9, 6.5]) { nuts.push(at(-5.728, 0.44, z, 0.034, 0.03, 0.034)); nuts.push(at(-5.728, -0.625, z, 0.05, 0.02, 0.05)); }
    bolts.push(im, instances(new THREE.CylinderGeometry(1, 1, 1, 6), boltMat, nuts));
  }

  /* ---------- dining room ---------- */
  const exitMat = new THREE.MeshBasicMaterial({ toneMapped: false, map: tile(256, 112, (g, w, h) => {
    g.fillStyle = '#f3f6f4'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1f8a4c'; g.font = '700 84px Inter, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('EXIT', w / 2, h / 2 + 5);
  }) });
  function exitSign(x, y, z) {
    part(M.frame, 0.36, 0.17, 0.03, x, y, z);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.144), exitMat);
    m.position.set(x, y, z + 0.017);
    scene.add(m);
  }
  box(6.7, 2.9, 0.12, -2.35, 1.45, 1.5, M.drywall, { name: 'partition' });
  box(3.7, 2.9, 0.12, 3.85, 1.45, 1.5, M.drywall, { name: 'partition' });
  box(1.0, 0.7, 0.12, 1.5, 2.55, 1.5, M.drywall, { name: 'partition header' });
  box(6.0, 1.0, 0.7, 0.4, 0.5, 2.7, M.counter, { name: 'counter' });
  part(M.stone, 6.12, 0.05, 0.82, 0.4, 1.025, 2.7);
  part(M.seat, 6.0, 0.05, 0.012, 0.4, 0.86, 3.056);
  {
    // menu boards over the counter, lit, with nothing legible on them
    const board = tile(512, 256, (g, w, h) => {
      g.fillStyle = '#10151a'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#7fb2e0'; g.fillRect(28, 26, 170, 16);
      for (let r = 0; r < 5; r++) for (const x of [28, 276]) {
        g.fillStyle = 'rgba(255,255,255,0.72)'; g.fillRect(x, 70 + r * 34, 90 + rnd(r + x) * 60, 9);
        g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(x + 176, 70 + r * 34, 28, 9);
      }
    });
    const mat = new THREE.MeshBasicMaterial({ map: board, toneMapped: false });
    for (let i = 0; i < 4; i++) {
      const x = -1.75 + i * 1.43;
      part(M.frame, 1.36, 0.7, 0.07, x, 2.42, 1.75);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1.28, 0.62), mat);
      m.position.set(x, 2.42, 1.787);
      scene.add(m);
    }
    for (const x of [-1.4, 0.4, 2.2]) {                          // order terminals
      part(M.frame, 0.3, 0.02, 0.24, x, 1.06, 2.6);
      part(M.frame, 0.05, 0.22, 0.05, x, 1.16, 2.6);
      part(M.frame, 0.36, 0.25, 0.03, x, 1.32, 2.58);
      part(M.screen, 0.32, 0.21, 0.004, x, 1.32, 2.562);
    }
    exitSign(1.5, 2.35, 1.575);
  }
  // loose tables with chairs, booths under the east windows
  const legs = [];
  function chair(x, z, ry) {
    const c = Math.cos(ry), s = Math.sin(ry), P = (dx, dz) => [x + dx * c + dz * s, z - dx * s + dz * c];
    part(M.seat, 0.42, 0.045, 0.42, x, 0.46, z, ry);
    const [bx, bz] = P(0, 0.2); part(M.seat, 0.42, 0.34, 0.035, bx, 0.78, bz, ry);
    for (const [dx, dz, h] of [[-0.18, 0.2, 0.95], [0.18, 0.2, 0.95], [-0.18, -0.18, 0.45], [0.18, -0.18, 0.45]]) { const [lx, lz] = P(dx, dz); legs.push(at(lx, h / 2, lz, 0.013, h, 0.013)); }
  }
  for (const z of [5.0, 7.3, 9.4]) {
    part(M.wood, 0.75, 0.04, 0.75, 1.5, 0.74, z);
    part(M.frame, 0.78, 0.025, 0.78, 1.5, 0.715, z);
    legs.push(at(1.5, 0.36, z, 0.035, 0.72, 0.035), at(1.5, 0.015, z, 0.24, 0.03, 0.24));
    solid('table', 0.8, 0.8, 0.8, 1.5, 0.4, z);
    chair(1.5, z + 0.62, 0); chair(1.5, z - 0.62, Math.PI);
    shade(0.5, 0.9, 1.5, 0.014, z, [0, 1, 0], [1, 0, 0]); shade(0.5, 0.9, 1.5, 0.014, z, [0, 1, 0], [-1, 0, 0]);
  }
  for (const z of [4.5, 6.6, 8.7]) {
    part(M.wood, 1.15, 0.04, 0.72, 4.95, 0.74, z);
    legs.push(at(4.6, 0.36, z, 0.035, 0.72, 0.035), at(4.6, 0.015, z, 0.24, 0.03, 0.24));
    for (const d of [-1, 1]) {
      part(M.counter, 1.2, 0.4, 0.46, 4.95, 0.2, z + d * 0.72);
      part(M.seat, 1.2, 0.09, 0.46, 4.95, 0.445, z + d * 0.72);
      part(M.seat, 1.2, 0.62, 0.1, 4.95, 0.78, z + d * 0.92);
    }
    solid('booth', 1.3, 1.1, 2.1, 4.95, 0.55, z);
  }
  instances(ROD, M.frame, legs);

  /* ---------- kitchen ---------- */
  {
    const zb = -10.7;                                                            // inner face of the rear wall
    // cooking line under the hood: two fryers, a grill, a second grill
    const line = [[-3.95, 0.46, 'fryer'], [-3.45, 0.46, 'fryer'], [-2.55, 1.2, 'grill'], [-1.25, 1.2, 'grill']];
    for (const [x, w, kind] of line) {
      part(M.inox, w - 0.02, 0.72, 0.78, x, 0.52, zb + 0.45);
      part(M.inoxDark, w - 0.08, 0.12, 0.7, x, 0.09, zb + 0.45);
      part(M.inox, w - 0.02, 0.28, 0.05, x, 1.06, zb + 0.09);                    // splash
      if (kind === 'fryer') {
        part(M.oil, w - 0.1, 0.02, 0.46, x, 0.885, zb + 0.47);
        for (const dx of [-0.1, 0.1]) { part(M.inoxDark, 0.15, 0.1, 0.3, x + dx, 0.93, zb + 0.42); part(M.inoxDark, 0.02, 0.02, 0.3, x + dx, 1.0, zb + 0.72); }
        part(M.dark, w - 0.12, 0.3, 0.01, x, 0.5, zb + 0.846);
      } else {
        part(M.inoxDark, w - 0.08, 0.035, 0.62, x, 0.895, zb + 0.47);
        part(M.inox, w - 0.02, 0.05, 0.05, x, 0.8, zb + 0.87);
      }
      for (const dx of kind === 'fryer' ? [-0.12, 0.12] : [-0.4, -0.13, 0.13, 0.4]) part(M.handle, 0.045, 0.045, 0.03, x + dx, 0.74, zb + 0.855);
    }
    solid('cooking line', 3.6, 1.2, 0.9, -2.45, 0.6, zb + 0.45);
    // exhaust hood, grease filters, ducts to the fans on the roof
    {
      const sh = new THREE.Shape([[0.02, 2.06], [0.3, 2.06], [0.62, 2.5], [1.18, 2.5], [1.18, 2.06], [1.24, 2.06], [1.24, 2.2], [0.86, 2.68], [0.02, 2.68]].map(([z, y]) => new THREE.Vector2(z, y)));
      const g = new THREE.ExtrudeGeometry(sh, { depth: 4.1, bevelEnabled: false, steps: 1 });
      g.rotateY(-Math.PI / 2);                       // profile runs out from the wall, length runs along it
      const m = new THREE.Mesh(g, M.hood);
      m.position.set(-0.4, 0, zb);
      scene.add(m);
    }
    for (const x of [-4.48, -0.42]) part(M.hood, 0.02, 0.44, 1.2, x, 2.28, zb + 0.62);
    part(M.inoxDark, 4.1, 0.03, 0.012, -2.45, 2.2, zb + 1.247);
    for (const x of [-3.3, -1.6]) part(M.light, 0.34, 0.03, 0.12, x, 2.52, zb + 0.85);
    solid('hood', 4.2, 0.6, 1.3, -2.45, 2.3, zb + 0.62);
    for (const x of [-3.3, -1.5]) { part(M.zinc, 0.5, 1.5, 0.5, x, 3.32, zb + 0.95); solid('exhaust duct', 0.5, 1.5, 0.5, x, 3.32, zb + 0.95); }
    // hood suppression: supply pipe with a nozzle over each appliance, agent cabinet, pull station
    const pipes = [rod([-4.3, 2.18, zb + 0.72], [0.35, 2.18, zb + 0.72], 0.014), rod([0.35, 2.18, zb + 0.72], [0.35, 2.18, zb + 0.12], 0.014), rod([0.35, 2.18, zb + 0.12], [0.35, 1.95, zb + 0.12], 0.014)];
    for (const x of [-3.95, -3.45, -2.85, -2.25, -1.55, -0.95]) { pipes.push(rod([x, 2.18, zb + 0.72], [x, 2.02, zb + 0.66], 0.011)); pipes.push(rod([x, 2.03, zb + 0.664], [x, 1.98, zb + 0.645], 0.024)); }
    instances(ROD, M.zinc, pipes);
    part(M.inox, 0.42, 0.66, 0.2, 0.35, 1.62, zb + 0.1);
    part(M.red, 0.3, 0.05, 0.01, 0.35, 1.82, zb + 0.206);
    part(M.paint, 0.22, 0.16, 0.01, 0.35, 1.62, zb + 0.206);
    part(M.red, 0.13, 0.17, 0.05, 1.05, 1.42, zb + 0.025);                       // manual pull
    part(M.paint, 0.07, 0.03, 0.02, 1.05, 1.41, zb + 0.06);
    // extinguisher on its bracket by the rear door
    instances(ROD, M.red, [rod([1.62, 0.92, zb + 0.12], [1.62, 1.36, zb + 0.12], 0.085), rod([1.62, 1.36, zb + 0.12], [1.62, 1.42, zb + 0.12], 0.045)]);
    instances(ROD, M.dark, [rod([1.62, 1.42, zb + 0.12], [1.62, 1.48, zb + 0.12], 0.025), rod([1.66, 1.44, zb + 0.14], [1.73, 1.05, zb + 0.16], 0.012)]);
    part(M.dark, 0.05, 0.03, 0.16, 1.62, 1.49, zb + 0.16);
    part(M.paint, 0.1, 0.14, 0.01, 1.62, 1.14, zb + 0.207);
    part(M.red, 0.2, 0.26, 0.012, 1.62, 1.82, zb + 0.01);                        // sign
    exitSign(2.7, 2.42, zb + 0.03);
    // stainless wall behind the line
    part(M.inox, 4.3, 1.3, 0.012, -2.45, 1.4, zb + 0.008);

    // prep island with shelf
    part(M.inox, 2.4, 0.05, 0.9, 1.9, 0.9, -7.0);
    part(M.inoxDark, 2.3, 0.03, 0.8, 1.9, 0.3, -7.0);
    for (const x of [0.75, 3.05]) for (const z of [-7.4, -6.6]) part(M.inox, 0.05, 0.9, 0.05, x, 0.45, z);
    part(M.stone, 0.5, 0.03, 0.35, 1.4, 0.94, -7.0);
    for (const [x, w] of [[2.2, 0.34], [2.6, 0.3]]) part(M.inoxDark, w, 0.16, 0.5, x, 1.0, -7.0);
    solid('prep island', 2.4, 1.1, 0.9, 1.9, 0.5, -7.0);
    // drive-through counter, walk-in cooler, shelving, water heater
    part(M.inox, 0.8, 0.05, 4.4, 5.27, 0.92, -2.4);
    part(M.inox, 0.72, 0.8, 4.3, 5.3, 0.45, -2.4);
    solid('service counter', 0.8, 1, 4.4, 5.27, 0.5, -2.4);
    part(M.rtu, 2.1, 2.45, 3.6, 4.62, 1.225, -7.6);
    part(M.zinc, 0.012, 2.0, 0.95, 3.565, 1.05, -7.6);
    part(M.handle, 0.05, 0.3, 0.05, 3.54, 1.1, -7.25);
    solid('walk-in cooler', 2.1, 2.5, 3.6, 4.62, 1.25, -7.6);
    for (const y of [0.35, 0.95, 1.55]) part(M.inox, 1.7, 0.03, 0.45, -2.0, y, 1.1);
    for (const x of [-2.83, -1.17]) for (const z of [0.89, 1.31]) part(M.inox, 0.03, 1.8, 0.03, x, 0.9, z);
    for (let i = 0; i < 7; i++) part(i % 3 ? M.wood : M.paint, 0.36, 0.26 + rnd(i) * 0.12, 0.34, -2.6 + (i % 4) * 0.42, i < 4 ? 0.52 : 1.12, 1.1);
    solid('shelving', 1.8, 1.8, 0.5, -2.0, 0.9, 1.1);
    instances(new THREE.CylinderGeometry(1, 1, 1, 28), M.rtu, [at(-5.3, 0.95, -6.1, 0.28, 1.5, 0.28)]);
    instances(ROD, M.zinc, [rod([-5.4, 1.7, -6.0], [-5.4, 3.0, -6.0], 0.018), rod([-5.2, 1.7, -6.0], [-5.2, 3.0, -6.0], 0.018), rod([-5.3, 1.7, -6.2], [-5.3, 4.0, -6.2], 0.06)]);
    solid('water heater', 0.6, 1.8, 0.6, -5.3, 0.9, -6.1);
  }

  /* ---------- above the ceiling ---------- */
  {
    // supply duct with branches to the diffusers
    box(0.6, 0.4, 18.5, 3.3, 3.26, 0, M.zinc, { name: 'supply duct' });
    for (let z = -8.4; z <= 8.5; z += 2.4) part(M.zinc, 0.64, 0.44, 0.04, 3.3, 3.26, z);
    // wet-pipe sprinklers: one main, branch lines parallel to the joists, a pendant head every 3 m
    const y = 3.42, main = 4.7, branches = [8.2, 3.75, 0.7, -2.2, -5.2, -8.2], pipes = [rod([main, y, -9.4], [main, y, 9.4], 0.034)], heads = [];
    for (const z of branches) {
      pipes.push(rod([-5.0, y, z], [main, y, z], 0.021));
      for (const x of [-4.4, -1.5, 1.4, 4.3]) { pipes.push(rod([x, y, z], [x, 2.92, z], 0.014)); heads.push(at(x, 2.885, z, 0.034, 0.014, 0.034), at(x, 2.862, z, 0.013, 0.05, 0.013), at(x, 2.838, z, 0.026, 0.005, 0.026)); }
      solid('sprinkler branch', 9.7, 0.06, 0.06, -0.15, y, z);
    }
    solid('sprinkler main', 0.08, 0.08, 18.8, main, y, 0);
    instances(ROD, M.pipe, pipes);
    instances(ROD, M.inox, heads);
  }
  for (const z of [PANEL_Z - 0.12, PANEL_Z, PANEL_Z + 0.1]) instances(ROD, M.zinc, [rod([-5.665, 2.06, z], [-5.665, 3.95, z], 0.019)]);   // conduit rising from the panel

  // west wall, dining side: furring over CMU, then removable drywall panels
  const FUR = [];
  for (let z = 1.7; z < 10.7; z += 0.6) FUR.push(z);
  for (const z of FUR) {
    if (z > NOTCH.z0 && z < NOTCH.z1) part(M.zinc, 0.035, 3.0 - NOTCH.top, 0.045, -5.6825, (3.0 + NOTCH.top) / 2, z);   // stops above the cutaway
    else part(M.zinc, 0.035, 3.0, 0.045, -5.6825, 1.5, z);
  }
  const drywall = [];
  {
    const n = 8, z0 = 1.56, w = (10.7 - z0) / n;
    for (let i = 0; i < n; i++) {
      const z = z0 + w * (i + 0.5);
      const mesh = box(0.016, 3.0, w - 0.004, -5.655, 1.5, z, M.drywall, { fade: true, name: 'drywall panel' });
      const trim = box(0.012, 0.1, w - 0.004, 0.012, -1.45, 0, M.counter, { fade: true, parent: mesh, collide: false });    // base trim goes with the panel
      drywall.push({ mesh, trim, z, dist: Math.abs(z - 5.5) });
    }
    drywall.slice().sort((a, b) => a.dist - b.dist).forEach((d, rank) => { d.delay = (rank / (n - 1)) * 0.5; });
  }

  // suspended ceiling, as strips that drop away
  const strips = [];
  {
    const n = 18, z0 = -10.7, d = 21.4 / n;
    for (let i = 0; i < n; i++) {
      const z = z0 + d * (i + 0.5);
      const mesh = box(11.4, 0.02, d - 0.004, 0, 2.9, z, M.ceiling, { fade: true, name: 'ceiling' });
      strips.push({ mesh, dist: Math.abs(z - 5.25) });
    }
    // recessed light fixtures and air diffusers, carried by the ceiling strip they sit in
    const hang = (x, z, w, l, mat) => {
      const host = strips[Math.min(n - 1, Math.floor((z - z0) / d))];
      const f = box(w, 0.012, l, x, -0.012, z - host.mesh.position.z, mat, { fade: true, collide: false, parent: host.mesh });
      (host.lights = host.lights || []).push(f);
    };
    for (const [x, z] of [[-2.6, 8.2], [2.6, 8.2], [-2.6, 4.6], [2.6, 4.6], [-2.4, -3.1], [2.4, -3.1], [-3.6, -8.0], [0.6, -8.0]]) hang(x, z, 1.18, 0.56, M.light);
    for (const [x, z] of [[-0.2, 6.4], [-4.4, 6.4], [-0.2, -1.0]]) hang(x, z, 0.56, 0.56, M.vent);
    strips.slice().sort((a, b) => a.dist - b.dist).forEach((s, rank) => { s.delay = (rank / (n - 1)) * 0.6; });
  }

  /* ---------- roof ---------- */
  // open-web steel bar joists spanning east-west, 1.5 m on centre, double-angle chords
  const JOIST_Z = [];
  for (let k = 0; k < 15; k++) JOIST_Z.push(-10.5 + 1.5 * k);
  {
    const parts = [], webs = [];
    for (const z of JOIST_Z) {
      for (const s of [-1, 1]) {
        parts.push(at(0, 4.094, z + s * 0.034, 11.4, 0.012, 0.055), at(0, 4.072, z + s * 0.011, 11.4, 0.05, 0.008));
        parts.push(at(0, 3.606, z + s * 0.034, 10.2, 0.012, 0.05), at(0, 3.628, z + s * 0.011, 10.2, 0.05, 0.008));
      }
      const n = 16, x0 = -5.1, dx = 10.2 / n;
      for (let i = 0; i < n; i++) webs.push(rod([x0 + dx * i, i % 2 ? 4.07 : 3.63, z], [x0 + dx * (i + 1), i % 2 ? 3.63 : 4.07, z], 0.0135));
      webs.push(rod([-5.6, 4.06, z], [x0, 3.63, z], 0.016), rod([5.6, 4.06, z], [-x0, 3.63, z], 0.016));
      staticBoxes.push({ name: 'joist', box: new THREE.Box3(new V3(-5.7, 3.58, z - 0.07), new V3(5.7, 4.1, z + 0.07)) });
    }
    instances(new THREE.BoxGeometry(1, 1, 1), M.steel, parts);
    instances(ROD, M.steel, webs);
    // bridging: light angles tying the bottom chords together
    instances(new THREE.BoxGeometry(1, 1, 1), M.steel, [-2.7, 2.7].map((x) => at(x, 3.592, 0, 0.03, 0.012, 21)));
    // each joist end sits on a steel bearing plate in the masonry
    const seats = [];
    for (const z of JOIST_Z) for (const s of [-1, 1]) seats.push(at(s * 5.64, 4.035, z, 0.2, 0.02, 0.26), at(s * 5.6, 4.066, z, 0.2, 0.045, 0.1));
    instances(new THREE.BoxGeometry(1, 1, 1), M.accent, seats);
  }

  // roof assembly, bottom to top: fluted metal deck, rigid insulation, single-ply membrane, rooftop equipment
  const DECK_Y = 4.112;
  const deck = (() => {
    const width = 11.4, depth = 21.4, pitch = 0.3, rise = 0.06, t = 0.012, n = Math.round(width / pitch), x0 = -width / 2;
    const top = [];
    for (let i = 0; i < n; i++) { const x = x0 + i * pitch; top.push([x, 0], [x + 0.1, 0], [x + 0.15, rise], [x + 0.25, rise]); }
    top.push([x0 + n * pitch, 0]);
    const sh = new THREE.Shape();
    top.forEach(([x, y], i) => (i ? sh.lineTo(x, y) : sh.moveTo(x, y)));
    for (let i = top.length - 1; i >= 0; i--) sh.lineTo(top[i][0], top[i][1] - t);
    sh.closePath();
    const geo = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false, steps: 1 });
    geo.translate(0, 0, -depth / 2);
    const mesh = new THREE.Mesh(geo, M.deck);
    mesh.position.y = DECK_Y;
    mesh.name = 'metal deck';
    scene.add(mesh);
    colliders.push(mesh);
    return mesh;
  })();
  const insul = box(11.4, 0.2, 21.4, 0, 4.28, 0, M.insul, { live: true, name: 'insulation' });
  const membrane = new THREE.Group();
  membrane.position.y = 4.40;
  membrane.name = 'membrane';
  scene.add(membrane);
  colliders.push(membrane);
  const onRoof = { parent: membrane, collide: false };
  box(11.4, 0.04, 21.4, 0, 0, 0, M.membrane, onRoof);
  for (const [w, d, x, z] of [[0.02, 21.4, 5.69, 0], [0.02, 21.4, -5.69, 0], [11.4, 0.02, 0, 10.69], [11.4, 0.02, 0, -10.69]]) {
    box(w, 0.5, d, x, 0.27, z, M.membrane, onRoof);              // flashing up the parapet
  }
  for (const [w, d, x, z] of [[0.7, 7.6, -0.3, 1.9], [2.6, 0.7, 0.7, 5.3]]) box(w, 0.012, d, x, 0.026, z, M.rtu, onRoof);   // walkway pads
  instances(ROD, M.dark, [at(-4.6, 0.03, 4.2, 0.13, 0.02, 0.13), at(-4.6, 0.03, -8.6, 0.13, 0.02, 0.13)], membrane);        // roof drains

  const rtus = new THREE.Group();
  rtus.position.y = 4.42;
  rtus.name = 'rooftop equipment';
  scene.add(rtus);
  colliders.push(rtus);
  const RTU = [[-2.4, -6.0, 2.4, 1.4], [2.3, -1.6, 2.4, 1.4], [1.6, 6.9, 2.0, 1.3]];
  {
    const up = { parent: rtus, collide: false }, fans = [], cones = [], stems = [];
    for (const [x, z, w, d] of RTU) {
      box(w + 0.16, 0.3, d + 0.16, x, 0.15, z, M.membrane, up);                                 // curb, wrapped in roofing
      box(w, 1.15, d, x, 0.9, z, M.rtu, Object.assign({ edges: true }, up));
      box(w + 0.05, 0.05, d + 0.05, x, 1.49, z, M.rtu, up);                                     // cap
      box(w * 0.36, 0.86, 0.02, x - w * 0.27, 0.93, z + d / 2 + 0.011, M.fins, up);             // coil faces
      box(0.02, 0.86, d * 0.8, x - w / 2 - 0.011, 0.93, z, M.fins, up);
      box(w * 0.3, 0.8, 0.014, x + w * 0.27, 0.92, z + d / 2 + 0.008, M.panel, up);             // service door
      box(0.03, 0.12, 0.03, x + w * 0.16, 0.95, z + d / 2 + 0.025, M.frame, up);
      box(0.42, 0.5, 0.36, x + w / 2 + 0.2, 0.75, z - d * 0.12, M.rtu, up);                     // outside-air hood
      for (const fx of [-0.24, 0.24]) fans.push(at(x + fx * w, 1.53, z, 0.4, 0.05, 0.4));
    }
    instances(new THREE.CylinderGeometry(1, 1, 1, 28), [M.frame, M.fan, M.frame], fans, rtus);
    // exhaust fans over the kitchen hood
    for (const x of [-3.3, -1.5]) {
      box(0.62, 0.34, 0.62, x, 0.17, -9.75, M.membrane, up);
      cones.push(at(x, 0.62, -9.75, 1, 1, 1)); stems.push(at(x, 0.42, -9.75, 0.25, 0.2, 0.25), at(x, 0.8, -9.75, 0.17, 0.12, 0.17));
    }
    instances(new THREE.CylinderGeometry(0.3, 0.46, 0.24, 24), M.zinc, cones, rtus);
    instances(ROD, M.zinc, stems, rtus);
    // gas line to the units, on blocks
    instances(ROD, M.steel, [rod([-0.9, 0.16, -8.6], [-0.9, 0.16, 7.2], 0.028), rod([-0.9, 0.16, -6.0], [-1.2, 0.16, -6.0], 0.022), rod([-0.9, 0.16, -1.6], [1.1, 0.16, -1.6], 0.022), rod([-0.9, 0.16, 6.9], [0.6, 0.16, 6.9], 0.022)], rtus);
    for (let z = -8; z < 7.5; z += 2.2) box(0.22, 0.12, 0.12, -0.9, 0.07, z, M.dark, up);
  }

  /* ---------- electrical panel on the west wall, back of house ----------
     Main breaker on top, then 17 rows of two. The thermal view below reads from the same layout. */
  const PANEL = { y: 1.5, z: PANEL_Z, w: 0.42, h: 1.125, rows: 20, first: 3, row0: 1.95, pitch: 0.0474, colZ: 0.062, bw: 0.1, bh: 0.04 };
  const MAIN = { y: PANEL.row0 - PANEL.pitch, w: 0.13, h: 0.12 };
  const rowY = (r) => PANEL.row0 - r * PANEL.pitch;
  box(0.1, PANEL.h, PANEL.w, -5.65, PANEL.y, PANEL.z, M.panel, { name: 'panel enclosure' });
  part(M.deadFront, 0.006, PANEL.h - 0.07, PANEL.w - 0.06, -5.597, PANEL.y, PANEL.z);
  {
    // breaker bodies, handles thrown toward the centre, and a small white rating mark on each handle
    for (let r = PANEL.first; r < PANEL.rows; r++) for (const s of [1, -1]) {
      const y = rowY(r), z = PANEL.z + s * PANEL.colZ;
      part(M.breaker, 0.014, PANEL.bh, PANEL.bw, -5.588, y, z);
      part(M.handle, 0.02, 0.02, 0.034, -5.576, y, z - s * 0.02);
      part(M.paint, 0.001, 0.007, 0.01, -5.5655, y, z - s * 0.02);
      part(M.paint, 0.001, 0.006, 0.018, -5.5805, y, z + s * 0.03);
    }
    part(M.breaker, 0.02, MAIN.h, MAIN.w, -5.585, MAIN.y, PANEL.z);
    part(M.handle, 0.034, 0.05, 0.036, -5.565, MAIN.y + 0.012, PANEL.z);
    part(M.paint, 0.001, 0.012, 0.022, -5.5745, MAIN.y - 0.04, PANEL.z);
    for (const y of [PANEL.y + 0.49, PANEL.y - 0.49]) for (const z of [-0.15, 0.15]) part(M.handle, 0.004, 0.012, 0.012, -5.592, y, PANEL.z + z);   // cover screws
    // circuit numbers down both sides of the cover
    const [cv, g] = sheet(420, 1056);
    g.fillStyle = '#20262b'; g.font = '700 19px Inter, Arial, sans-serif'; g.textBaseline = 'middle';
    for (let r = PANEL.first; r < PANEL.rows; r++) {
      const y = 1056 / 2 - (rowY(r) - PANEL.y) * 1000, k = (r - PANEL.first) * 2 + 1;
      g.textAlign = 'right'; g.fillText(String(k), 210 - 62 - 56, y);
      g.textAlign = 'left'; g.fillText(String(k + 1), 210 + 62 + 56, y);
    }
    const nums = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 1.056), new THREE.MeshBasicMaterial({ map: toTexture(cv, true, false), transparent: true }));
    nums.rotation.y = Math.PI / 2;
    nums.position.set(-5.5932, PANEL.y, PANEL.z);
    scene.add(nums);
  }
  const panelDoor = new THREE.Group();
  panelDoor.position.set(-5.56, PANEL.y, PANEL.z + PANEL.w / 2);
  scene.add(panelDoor);
  box(0.012, PANEL.h, PANEL.w, 0, 0, -PANEL.w / 2, M.panel, { parent: panelDoor, name: 'panel door', collide: false });
  box(0.012, 0.09, 0.03, 0.01, 0, -PANEL.w + 0.04, M.handle, { parent: panelDoor, collide: false });
  {
    // circuit directory on the inside of the door
    const [cv, g] = sheet(280, 440);
    g.fillStyle = '#eceeef'; g.fillRect(0, 0, 280, 440);
    g.fillStyle = '#59636c'; g.fillRect(16, 16, 150, 12);
    for (let r = 0; r < 17; r++) for (const x of [16, 146]) {
      g.fillStyle = '#aab2b9'; g.fillRect(x, 62 + r * 22, 118, 1.5);
      g.fillStyle = '#5b6670'; g.fillRect(x + 14, 50 + r * 22, 36 + rnd(r + x) * 60, 5);
    }
    const card = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.44), lam(0xffffff, { map: toTexture(cv, true, false) }));
    card.rotation.y = -Math.PI / 2;
    card.position.set(-0.008, 0.18, -PANEL.w / 2);
    panelDoor.add(card);
  }

  /* ---------- thermal view ----------
     A temperature field worked out for the modelled panel, breaker for breaker, softened the way a sensor sees it, then coloured. */
  const THERMAL = { x: -5.5, y: PANEL.y, z: PANEL.z, w: 4.0, h: 2.8, lo: 68, hi: 135 };
  const HOT_ROW = 9;
  const HOT = new V3(THERMAL.x, rowY(HOT_ROW), PANEL.z - PANEL.colZ);
  const NORMAL = new V3(THERMAL.x, rowY(16), PANEL.z + PANEL.colZ);
  function drawThermal() {
    const S = small ? 240 : 320, W = Math.round(THERMAL.w * S), Hh = Math.round(THERMAL.h * S), F = new Float32Array(W * Hh);
    const X = (z) => ((THERMAL.z + THERMAL.w / 2) - z) * S, Y = (y) => ((THERMAL.y + THERMAL.h / 2) - y) * S;   // the camera's right is -z
    const rect = (zc, yc, w, h, temp) => {
      const x0 = Math.max(0, Math.round(X(zc + w / 2))), x1 = Math.min(W, Math.round(X(zc - w / 2)));
      const y0 = Math.max(0, Math.round(Y(yc + h / 2))), y1 = Math.min(Hh, Math.round(Y(yc - h / 2)));
      for (let y = y0; y < y1; y++) F.fill(temp, y * W + x0, y * W + x1);
    };
    const warm = (zc, yc, r, add) => {                             // heat spreading from a point
      const cx = X(zc), cy = Y(yc), R = r * S;
      for (let y = Math.max(0, Math.floor(cy - R)); y < Math.min(Hh, cy + R); y++) for (let x = Math.max(0, Math.floor(cx - R)); x < Math.min(W, cx + R); x++) {
        const d = Math.hypot(x - cx, y - cy) / R;
        if (d < 1) F[y * W + x] += add * (1 - d) * (1 - d);
      }
    };
    const tmp = new Float32Array(W * Hh);
    const blur = (r) => {                                          // box blur, both directions
      const n = 2 * r + 1;
      for (let y = 0; y < Hh; y++) { let s = 0; const o = y * W; for (let i = -r; i <= r; i++) s += F[o + Math.min(W - 1, Math.max(0, i))];
        for (let x = 0; x < W; x++) { tmp[o + x] = s / n; s += F[o + Math.min(W - 1, x + r + 1)] - F[o + Math.max(0, x - r)]; } }
      for (let x = 0; x < W; x++) { let s = 0; for (let i = -r; i <= r; i++) s += tmp[Math.min(Hh - 1, Math.max(0, i)) * W + x];
        for (let y = 0; y < Hh; y++) { F[y * W + x] = s / n; s += tmp[Math.min(Hh - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x]; } }
    };
    // wall: cool masonry, joints a touch cooler
    F.fill(71);
    for (let y = 0; y <= 3.0; y += 0.2) rect(THERMAL.z, y, THERMAL.w, 0.012, 69.6);
    for (let y = 0, r = 0; y < 3.0; y += 0.2, r++) for (let z = -8 + (r % 2) * 0.2; z < 0; z += 0.4) rect(z, y + 0.1, 0.012, 0.2, 69.6);
    warm(PANEL.z, PANEL.y, 1.3, 5);
    for (const z of [PANEL.z - 0.12, PANEL.z, PANEL.z + 0.1]) rect(z, 2.6, 0.04, 1.1, 76);          // conduit
    rect(PANEL.z + PANEL.w + 0.01, PANEL.y, PANEL.w, PANEL.h, 73);                                   // open door
    blur(3);
    rect(PANEL.z, PANEL.y, PANEL.w, PANEL.h, 78);                                                    // enclosure
    rect(PANEL.z, PANEL.y, PANEL.w - 0.06, PANEL.h - 0.07, 81);                                      // dead front
    blur(2);
    rect(PANEL.z, MAIN.y, MAIN.w, MAIN.h, 90);
    const tempAt = (r, c) => {
      const dr = Math.abs(r - HOT_ROW);
      if (c === 1) { if (dr === 0) return 127; if (dr === 1) return 103; if (dr === 2) return 94; }
      else { if (dr === 0) return 97; if (dr === 1) return 91; }
      return 83.5 + rnd(r * 13 + c * 78) * 5.5;
    };
    for (let r = PANEL.first; r < PANEL.rows; r++) for (let c = 0; c < 2; c++) rect(PANEL.z + (c ? -PANEL.colZ : PANEL.colZ), rowY(r), PANEL.bw, PANEL.bh, tempAt(r, c));
    rect(NORMAL.z, NORMAL.y, PANEL.bw, PANEL.bh, 86);
    blur(1); blur(1);
    warm(HOT.z, HOT.y, 0.17, 12);
    // colour it
    const PAL = [[0, [6, 3, 24]], [0.16, [44, 10, 98]], [0.36, [122, 22, 138]], [0.56, [208, 58, 60]], [0.76, [247, 152, 28]], [0.92, [255, 236, 140]], [1, [255, 255, 250]]];
    const LUT = new Uint8ClampedArray(256 * 3);
    for (let i = 0; i < 256; i++) {
      const t = i / 255; let k = 0;
      while (k < PAL.length - 2 && t > PAL[k + 1][0]) k++;
      const [ta, ca] = PAL[k], [tb, cb] = PAL[k + 1], u = clamp01((t - ta) / (tb - ta));
      for (let j = 0; j < 3; j++) LUT[i * 3 + j] = ca[j] + (cb[j] - ca[j]) * u;
    }
    const [cv, g] = sheet(W, Hh), img = g.createImageData(W, Hh), D = img.data;
    let seed = 7;
    for (let i = 0; i < W * Hh; i++) {
      seed = (seed * 16807) % 2147483647;                          // sensor grain, about half a degree
      const k = Math.round(clamp01((F[i] + (seed / 2147483647 - 0.5) * 1.1 - THERMAL.lo) / (THERMAL.hi - THERMAL.lo)) * 255) * 3;
      D[i * 4] = LUT[k]; D[i * 4 + 1] = LUT[k + 1]; D[i * 4 + 2] = LUT[k + 2]; D[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return cv;
  }
  const thermal = new THREE.Mesh(new THREE.PlaneGeometry(THERMAL.w, THERMAL.h),
    new THREE.MeshBasicMaterial({ color: 0x14062e, transparent: true, opacity: 0, fog: false, toneMapped: false }));
  thermal.rotation.y = Math.PI / 2;
  thermal.position.set(THERMAL.x, THERMAL.y, THERMAL.z);
  thermal.renderOrder = 5;
  scene.add(thermal);
  let thermalDrawn = false;
  function finishThermal() {                                       // drawn after the first frame is up; it is the last thing anyone sees
    if (thermalDrawn) return;
    thermalDrawn = true;
    thermal.material.color.set(0xffffff);
    thermal.material.map = toTexture(drawThermal(), true, false);
    thermal.material.needsUpdate = true;
  }

  /* ---------- finish the fixed scene ---------- */
  // shade along the room edges, under the furniture and at the foot of the building
  for (const [x0, x1, z0, z1, y] of [[-5.65, 5.65, 1.56, 10.65, 0.014], [-5.7, 5.7, -10.7, 1.44, 0.014]]) {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = 0.7;
    shade(w, x1 - x0, cx, y, z0, [0, 1, 0], [0, 0, 1]);
    shade(w, x1 - x0, cx, y, z1, [0, 1, 0], [0, 0, -1]);
    shade(w, z1 - z0, x1, y, cz, [0, 1, 0], [-1, 0, 0]);
    if (z0 < 0) shade(w, z1 - z0, x0, y, cz, [0, 1, 0], [1, 0, 0]);
  }
  shade(0.45, 6.0, 0.4, 0.014, 3.05, [0, 1, 0], [0, 0, 1]);                       // counter
  shade(0.5, 11.3, 0, 2.885, 1.561, [0, 0, 1], [0, -1, 0]);                       // partition, under the ceiling
  shade(0.6, 3.6, -2.45, 0.014, -9.82, [0, 1, 0], [0, 0, 1]);                     // cooking line
  shade(0.5, 12, 0, -0.03, 11.0, [0, 1, 0], [0, 0, 1]);                           // building on its sidewalk
  shade(0.5, 22, 6.0, -0.03, 0, [0, 1, 0], [1, 0, 0]);
  shade(0.5, 12, 0, GRADE, 11.001, [0, 0, 1], [0, 1, 0]);
  shade(0.5, 22, 6.001, GRADE, 0, [1, 0, 0], [0, 1, 0]);
  {
    const [cv, g] = sheet(64, 64), l = g.createLinearGradient(0, 0, 64, 0);
    l.addColorStop(0, 'rgba(0,0,0,0.5)'); l.addColorStop(0.3, 'rgba(0,0,0,0.22)'); l.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = l; g.fillRect(0, 0, 64, 64);
    const ends = g.createLinearGradient(0, 0, 0, 64);
    ends.addColorStop(0, 'rgba(0,0,0,0)'); ends.addColorStop(0.1, '#000'); ends.addColorStop(0.9, '#000'); ends.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalCompositeOperation = 'destination-in'; g.fillStyle = ends; g.fillRect(0, 0, 64, 64);
    const im = instances(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: toTexture(cv, true, false), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), shadeStrips);
    im.renderOrder = -1;
  }
  flushStill();

  /* ---------- camera path ----------
     t = position along the walk, pos = camera position, look = point it faces (narrow: the point to face on a phone). Smooth curve through all of them. */
  const KF = [
    { t: 0.000, pos: [14, 10.5, 21.5],     look: [0, 2.2, 2.5], wide: 1 }, // aerial three-quarter
    { t: 0.080, pos: [12.5, 9.2, 20.5],    look: [0, 2.2, 2.5], wide: 1 },
    { t: 0.120, pos: [11, 8.3, 21],        look: [-0.3, 2.2, 4], wide: 1 },
    { t: 0.165, pos: [5, 5.5, 23],         look: [-1.5, 2.0, 9], wide: 0.5 },     // descend toward the entry
    { t: 0.215, pos: [-2.5, 1.8, 17],      look: [-2.5, 1.5, 8] },
    { t: 0.255, pos: [-2.5, 1.7, 11.6],    look: [-2.2, 1.5, 4] },     // at the door
    { t: 0.290, pos: [-2.5, 1.7, 9.2],     look: [-1.5, 1.55, 3] },    // inside
    { t: 0.345, pos: [-1.3, 1.7, 6.3],     look: [-5.7, 1.7, 5.6] },   // face the west wall
    { t: 0.400, pos: [-1.1, 1.7, 6.0],     look: [-5.7, 1.5, 5.5] },   // drywall comes off
    { t: 0.450, pos: [-2.5, 2.05, 6.0],    look: [-5.7, 0.1, 5.5] },   // down to the foundation connection
    { t: 0.490, pos: [-1.9, 1.95, 5.6],    look: [-5.6, 2.5, 5.0], narrow: [-5.6, 2.5, 4.2] },   // tilt up, ceiling drops
    { t: 0.545, pos: [-1.6, 2.6, 5.25],    look: [-5.7, 3.85, 4.6], narrow: [-5.7, 3.85, 4.2] },  // joist bearing at the wall
    { t: 0.600, pos: [-1.3, 3.4, 5.25],    look: [-4.5, 4.6, 3.5] },   // rise between two joists
    { t: 0.645, pos: [-0.6, 5.6, 5.25],    look: [-3, 4.6, 1] },       // above the joists, under the lifted deck
    { t: 0.685, pos: [4.5, 6.1, 6.5],      look: [-2, 4.8, 0] },       // out over the east parapet
    { t: 0.715, pos: [9.5, 7.6, 10],       look: [0, 6.6, 0], wide: 0.5 },
    { t: 0.755, pos: [17, 12.5, 14],       look: [0, 6.8, 0], wide: 1 },        // exploded roof from outside
    { t: 0.800, pos: [18, 12.8, 5],        look: [0, 6.8, -1], wide: 1 },
    { t: 0.835, pos: [9.5, 7.0, -1.5],     look: [-1.6, 3.2, -6.5] },  // back in over the parapet
    { t: 0.860, pos: [2.2, 5.7, -3.75],    look: [-2.2, 1.8, -9.5] },
    { t: 0.884, pos: [0.5, 3.0, -3.75],    look: [-1.8, 1.6, -10.5] }, // down between joists into the kitchen
    { t: 0.910, pos: [0.0, 1.95, -4.4],    look: [-1.45, 1.55, -10.6], narrow: [-0.45, 1.5, -10.6] },
    { t: 0.932, pos: [-0.3, 1.85, -4.6],   look: [-1.6, 1.52, -10.6], narrow: [-0.45, 1.5, -10.6] },
    { t: 0.955, pos: [-1.3, 1.7, -4.2],    look: [-5.4, 1.5, -6.4] },  // turn to the panel
    { t: 0.980, pos: [-3.0, 1.58, -3.78],  look: [-5.7, 1.5, -3.75] },
    { t: 1.005, pos: [-3.9, 1.55, -3.77],  look: [-5.7, 1.5, -3.77] }, // panel framed
    { t: 1.045, pos: [-4.5, 1.54, -3.8],   look: [HOT.x, HOT.y, HOT.z] },
    { t: 1.080, pos: [-5.3, HOT.y, HOT.z], look: [HOT.x - 0.5, HOT.y, HOT.z] }, // into the hot breaker
  ];
  // On narrow screens the exterior shots pull straight back from what they look at, so the building still fits.
  let posCurve, lookCurve, pullback = 0;
  function buildCurves(k) {
    if (k === pullback) return;
    pullback = k;
    posCurve = new THREE.CatmullRomCurve3(KF.map((f) => {
      const look = new V3(...f.look), pos = new V3(...f.pos);
      return look.add(pos.sub(look).multiplyScalar(1 + (k - 1) * (f.wide || 0)));
    }), false, 'centripetal');
    lookCurve = new THREE.CatmullRomCurve3(KF.map((f) => new V3(...(k > 1.3 && f.narrow || f.look))), false, 'centripetal');
  }
  buildCurves(1);
  const _pos = new V3(), _look = new V3();
  function placeCamera(u) {
    let i = 0;
    while (i < KF.length - 2 && u > KF[i + 1].t) i++;
    const k = (i + clamp01((u - KF[i].t) / (KF[i + 1].t - KF[i].t))) / (KF.length - 1);
    posCurve.getPoint(k, _pos);
    lookCurve.getPoint(k, _look);
    camera.position.copy(_pos);
    camera.lookAt(_look);
  }

  // everything solid casts and receives the sun's shadow; glass and glowing surfaces do not
  scene.traverse((o) => {
    if (!o.isMesh || o.material.isMeshBasicMaterial) return;
    o.receiveShadow = true;
    o.castShadow = o.material !== M.glass && !o.material.alphaMap && !o.userData.noShadow;
  });

  /* ---------- data labels, pinned to the component they describe ----------
     at: point in the world (functions follow moving parts). on: window along the walk. off: where the tag sits from its dot, px.
     narrow: on a phone, park the tag at the left or right edge at this height (share of the stage), clear of the building;
     a third number is the point along the walk where the tag starts moving there.
     lead: phones hide the field name to save space; this keeps it, for values that do not say what they are ("Occupancy: Restaurant"). */
  let labelU = 0;
  const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const LABELS = [
    { tag: 'COPE',   field: 'Exterior walls',   value: 'Brick veneer, CMU',        at: () => [-4.9, 3.6, 11.02],               on: [0.045, 0.165], off: [-40, -78], narrow: ['l', 0.16] },
    { tag: 'NatCat', field: 'Roof equipment',   value: 'Roof mounted unit',        at: () => [1.6, rtus.position.y + 1.5, 6.9], on: [0.055, 0.135], off: [60, -64], narrow: ['r', 0.24] },
    { tag: 'NatCat', field: 'Windows',          value: 'Storefront glazing',       at: () => [2.9, 1.7, 11.0],                 on: [0.065, 0.200], off: [70, 60], narrow: ['r', 0.64] },
    { tag: 'NatCat', field: 'Door openings',    value: 'Glass entry',              at: () => [-2.5, 2.25, 11.0],               on: [0.075, 0.236], off: [-60, 54], narrow: ['l', 0.72] },
    { tag: 'COPE',   field: 'Interior wall',    value: 'Drywall',                  at: () => [-5.64, 1.9, 2.6 + 3.4 * ease(seg(labelU, 0.295, 0.335))], on: [0.250, 0.352], off: [60, -64], lead: true },
    { tag: 'COPE',   field: 'Occupancy',        value: 'Restaurant',               at: () => mix3([0.4, 2.1, 1.8], [-1.6, 2.1, 1.8], ease(seg(labelU, 0.285, 0.315))), on: [0.236, 0.318], off: [70, 70], lead: true },
    { tag: 'COPE',   field: 'Floor surface',    value: 'Tile',                     at: () => [-3.0, 0.02, 4.4],                on: [0.264, 0.326], off: [80, 40], lead: true },
    { tag: 'COPE',   field: 'Wall construction', value: 'CMU, ISO 4',              at: () => [-5.7, 1.3, 4.75],                on: [0.395, 0.474], off: [80, -60], lead: true },
    { tag: 'NatCat', field: 'Foundation',       value: 'Anchor bolts',             at: () => [-5.71, 0.2, 5.9],                on: [0.436, 0.486], off: [-90, 40], lead: true },
    { tag: 'COPE',   field: 'Fire protection',  value: 'Automatic sprinklers',     at: () => [-4.4, 2.86, 3.75],               on: [0.482, 0.578], off: [70, 60], tip: 'Sprinklers' },
    { tag: 'COPE',   field: 'Roof framing',     value: 'Steel bar joists',         at: () => [-3.4, 3.61, 4.5],                on: [0.520, 0.604], off: [90, 60] },
    { tag: 'NatCat', field: 'Roof-to-wall',     value: 'Joist seat, bearing plate', at: () => [-5.58, 4.04, 4.5],              on: [0.532, 0.600], off: [-70, 40] },
    { tag: 'NatCat', field: 'Roof equipment',   value: 'Roof mounted unit',        at: () => [2.3, rtus.position.y + 1.5, -1.6], on: [0.738, 0.815], off: [70, -50], narrow: ['r', 0.22] },
    { tag: 'NatCat', field: 'Roof cover',       value: 'Single-ply membrane',      at: () => [5.7, membrane.position.y + 0.2, 7.6], on: [0.744, 0.815], off: [-70, -56], narrow: ['l', 0.14] },
    { tag: 'NatCat', field: 'Roof deck',        value: 'Metal deck',               at: () => mix3([-4.0, deck.position.y, -5.0], [5.7, deck.position.y + 0.03, 5.5], ease(seg(labelU, 0.715, 0.75))), on: [0.618, 0.815], off: [-80, 20], narrow: ['l', 0.6, 0.725] },
    { tag: 'COPE',   field: 'Roof framing',     value: 'Steel bar joists',         at: () => mix3([-2.6, 4.1, 1.5], [3.4, 4.1, -7.5], ease(seg(labelU, 0.715, 0.75))), on: [0.612, 0.815], off: [90, 26], narrow: ['r', 0.76, 0.725] },
    { tag: 'COPE',   field: 'Fire protection',  value: 'Hood suppression system',  at: () => [-1.55, 2.0, -10.06],             on: [0.868, 0.944], off: [-60, -70], tip: 'Hood' },
    { tag: 'COPE',   field: 'Fire protection',  value: 'Fire extinguisher',        at: () => [1.62, 1.3, -10.5],               on: [0.880, 0.944], off: [40, 70], tip: 'Extinguisher' },
    { tag: 'COPE',   field: 'Electrical',       value: 'Main panel',               at: () => [-5.6, 2.02, PANEL_Z - 0.21],     on: [0.966, 1.010], off: [70, -50], lead: true },
    { tag: 'Thermal', field: 'Panel scan',      value: 'Breaker running hot',      at: () => [HOT.x, HOT.y, HOT.z],            on: [1.024, 1.059], off: [-90, -70], pin: false },
  ];
  // Plain-language help for each field: what it is, and how it is captured on site.
  const TIPS = {
    'Exterior walls': ['What the outside walls are made of. Here, one layer of brick over concrete block (CMU). The brick is a facing. The block behind it is what holds the building up.',
      'Recorded from outside, then confirmed at door and window openings, where the thickness of the wall can be seen.'],
    'Roof equipment': ['Heating and cooling units that sit on the roof. Anything mounted on a roof is exposed to wind and hail, so it is listed.',
      'Photographed and counted from the roof or from aerial photos, including how each unit is mounted.'],
    'Windows': ['The kind of glass in the building. Storefront glazing means large fixed panes held in metal frames.',
      'Each side of the building is photographed and the type of opening is noted.'],
    'Door openings': ['The kind of exterior doors. Here, a pair of glass doors in a metal frame.',
      'Each exterior door is photographed and its type is noted.'],
    'Interior wall': ['The finish on the inside face of the wall. Drywall is the painted board found in most buildings. It covers the structure and does not hold anything up.',
      'Noted during the walk through the inside of the building.'],
    'Occupancy': ['What the building is used for. A restaurant, an office and a warehouse of the same size are different risks, so the use is recorded on its own.',
      'Observed on site during the visit.'],
    'Floor surface': ['The finished floor people walk on. Here, tile laid over a concrete slab.',
      'Noted during the walk through the inside of the building.'],
    'Wall construction': ['What actually holds the building up. CMU is concrete block. ISO 4 is an insurance industry class for masonry walls with a roof that will not burn, such as steel joists and metal deck.',
      'Confirmed where the structure is exposed: above the ceiling, in back rooms and at wall openings.'],
    'Foundation': ['How the walls are tied down to the foundation. Anchor bolts are steel rods set into the concrete.',
      'Recorded only where it can be seen. Where it is hidden, it is reported as not visible.'],
    'Sprinklers': ['Whether the building has fire sprinklers. Water-filled pipes run above the ceiling, with a small head showing below it every few feet.',
      'Recorded as provided or not provided, with photos of the riser and the system design plate where there is one.'],
    'Hood': ['A fire system built into the kitchen exhaust hood. Nozzles above the fryers and grills spray a fire-stopping agent if a cooking fire starts.',
      'Recorded as present or not, with photos of the system and its inspection and cleaning tags.'],
    'Extinguisher': ['Portable fire extinguishers, and whether they are being serviced.',
      'Photographed with the annual service tag and the monthly check record.'],
    'Roof framing': ['The structure that holds up the roof. Bar joists are light steel trusses that span from wall to wall.',
      'Photographed from below, above the ceiling tiles or in open back rooms.'],
    'Roof-to-wall': ['How the roof structure meets the wall. Each joist end rests on a steel plate set into the top of the block wall.',
      'Photographed above the ceiling along the wall. It is only recorded as fastened when the fastener can be seen.'],
    'Roof cover': ['The outer waterproof layer of the roof. Single-ply membrane is one sheet of flexible roofing, usually white, laid over the insulation.',
      'Recorded from the roof or from aerial photos.'],
    'Roof deck': ['The layer the roofing sits on. Metal deck is ribbed steel sheet laid across the joists.',
      'Seen from below, above the ceiling tiles.'],
    'Electrical': ['The breaker box that feeds power to the building.',
      'Located and photographed with its door open and the inner cover left in place.'],
    'Panel scan': ['A heat picture of the panel. Brighter means warmer. One breaker here reads hotter than the ones around it.',
      'Taken with a thermal camera with the inner cover in place, so it reads the surface of the breakers, not the wiring behind them.'],
  };
  const TAG_NOTE = {
    COPE: 'COPE: Construction, Occupancy, Protection, Exposure. The standard property details insurers ask for.',
    NatCat: 'NatCat: details that matter in natural catastrophes such as wind, hail, flood and earthquake.',
  };
  const layer = document.createElement('div');
  layer.className = 'walk-label-layer';
  layer.setAttribute('aria-hidden', 'true');
  stage.insertBefore(layer, blackout);
  // thermal readouts: spot temperatures pinned to two breakers, and the scale
  const SPOTS = [{ at: HOT, text: '132°F' }, { at: NORMAL, text: '86°F' }].map((s) => {
    const el = document.createElement('div');
    el.className = 'walk-spot';
    el.innerHTML = '<svg viewBox="-20 -20 40 40" width="52" height="52">' + ['wk', 'wh'].map((c) => '<g class="' + c + '"><circle r="10"/><path d="M-18 0H-6M6 0H18M0-18V-6M0 6V18"/></g>').join('') + '</svg><b>' + s.text + '</b>';
    layer.appendChild(el);
    return { at: s.at, el };
  });
  const scale = document.createElement('div');
  scale.className = 'walk-scale';
  scale.innerHTML = '<b>' + THERMAL.hi + '°F</b><i></i><b>' + THERMAL.lo + '°F</b>';
  layer.appendChild(scale);
  for (const L of LABELS) {
    const el = document.createElement('div'), tip = TIPS[L.tip || L.field];
    el.className = 'walk-label';
    el.innerHTML = '<i class="wl-line"></i><i class="wl-dot"></i><div class="wl-chip"><div class="wl-top"><span class="wl-tag wl-' +
      L.tag.toLowerCase() + '">' + L.tag + '</span><span class="wl-field">' + L.field + '</span></div><div class="wl-value">' + (L.lead ? '<span class="wl-lead">' + L.field + ': </span>' : '') + L.value + '<span class="wl-i">i</span></div>' +
      '<div class="wl-tip"><div class="wl-tip-title">' + L.field + ': ' + L.value + '</div>' +
      '<div class="wl-tip-h">What it is</div><p>' + tip[0] + '</p>' +
      '<div class="wl-tip-h">How it is captured</div><p>' + tip[1] + '</p>' +
      (TAG_NOTE[L.tag] ? '<p class="wl-tip-note">' + TAG_NOTE[L.tag] + '</p>' : '') + '</div></div>';
    layer.appendChild(el);
    L.el = el; L.line = el.children[0]; L.dot = el.children[1]; L.chip = el.children[2]; L.shown = false;
    if (L.pin === false) L.dot.style.display = 'none';
    L.tipEl = L.chip.querySelector('.wl-tip');
    // mouse: open on hover. touch and pen: tap to toggle.
    L.chip.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') openTip(L); });
    L.chip.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && openL === L) openTip(null); });
    L.chip.addEventListener('click', () => { if (!matchMedia('(hover: hover) and (pointer: fine)').matches) openTip(openL === L ? null : L); });
  }
  let openL = null;
  function openTip(L) {
    if (openL && openL !== L) openL.el.classList.remove('is-open');
    openL = L;
    if (L) { L.el.classList.add('is-open'); placeTip(L); }
  }
  // keep the help panel inside the stage: below its tag when there is room, otherwise above
  function placeTip(L) {
    const tw = L.tipEl.offsetWidth, th = L.tipEl.offsetHeight;
    const below = L.cy + L.h + 8 + th <= stageH - 8, above = L.cy - 8 - th >= 8;
    const up = !below && above;
    L.tipEl.style.top = up ? 'auto' : (L.h + 8) + 'px';
    L.tipEl.style.bottom = up ? (L.h + 8) + 'px' : 'auto';
    L.tipEl.style.left = (Math.min(Math.max(L.cx, 8), Math.max(8, stageW - tw - 8)) - Math.round(L.cx)) + 'px';
  }
  document.addEventListener('pointerdown', (e) => { if (openL && !openL.chip.contains(e.target)) openTip(null); });
  let stageW = 1, stageH = 1;
  function measureLabels() {
    stageW = stage.clientWidth; stageH = stage.clientHeight;
    for (const L of LABELS) { L.w = L.chip.offsetWidth; L.h = L.chip.offsetHeight; }
  }
  const _a = new V3(), _c = new V3();
  // screen position of a world point; false when it is behind the camera
  function project(v) {
    if (_c.copy(v).applyMatrix4(camera.matrixWorldInverse).z > -0.1) return false;
    v.project(camera);
    v.x = (v.x * 0.5 + 0.5) * stageW; v.y = (-v.y * 0.5 + 0.5) * stageH;
    return true;
  }
  function placeLabels(u) {
    const phone = stageW < 600, k = phone ? 0.6 : 1, bottom = stageH - (phone ? 128 : 118), up = [];
    camera.updateMatrixWorld(true);
    labelU = u;
    for (const L of LABELS) {
      let o = Math.min(seg(u, L.on[0], L.on[0] + 0.012), 1 - seg(u, L.on[1] - 0.012, L.on[1])), sx = 0, sy = 0;
      if (o > 0) {
        if (!project(_a.fromArray(L.at()))) o = 0;
        else {
          sx = _a.x; sy = _a.y;
          if (sx < -10 || sx > stageW + 10 || sy < -10 || sy > stageH + 10) o = 0;
        }
      }
      if (o <= 0.001) {
        if (L.shown) { L.shown = false; L.el.style.opacity = 0; L.el.style.visibility = 'hidden'; }
        if (openL === L) openTip(null);
        continue;
      }
      L.o = o; L.sx = sx; L.sy = sy;
      L.cx = Math.min(Math.max(sx + L.off[0] * k - (L.off[0] < 0 ? L.w : 0), 8), stageW - L.w - 8);
      L.cy = Math.min(Math.max(sy + L.off[1] * k - L.h / 2, 8), bottom - L.h);
      if (phone && L.narrow) {
        const [side, y, from] = L.narrow, t = from ? ease(seg(u, from, from + 0.02)) : 1;
        L.cx += ((side === 'l' ? 8 : stageW - L.w - 8) - L.cx) * t;
        L.cy += (Math.min(y * stageH, bottom - L.h) - L.cy) * t;
      }
      up.push(L);
    }
    // keep tags from sitting on each other: work down the screen, pushing each one clear of those above it
    up.sort((m, n) => m.cy - n.cy);
    for (let i = 1; i < up.length; i++) {
      const L = up[i];
      for (let pass = 0; pass < 4; pass++) {
        let moved = false;
        for (let j = 0; j < i; j++) {
          const U = up[j];
          if (L.cx < U.cx + U.w + 6 && U.cx < L.cx + L.w + 6 && L.cy < U.cy + U.h + 6 && U.cy < L.cy + L.h + 6) {
            L.cy = U.cy + U.h + 6; moved = true;
          }
        }
        if (!moved) break;
      }
      if (L.cy > bottom - L.h) L.cy = bottom - L.h;
    }
    for (const L of up) {
      const ax = Math.min(Math.max(L.sx, L.cx), L.cx + L.w), ay = Math.min(Math.max(L.sy, L.cy), L.cy + L.h);
      L.line.style.width = Math.hypot(ax - L.sx, ay - L.sy) + 'px';
      L.line.style.transform = 'translate(' + L.sx + 'px,' + L.sy + 'px) rotate(' + Math.atan2(ay - L.sy, ax - L.sx) + 'rad)';
      L.dot.style.transform = 'translate(' + (L.sx - 5) + 'px,' + (L.sy - 5) + 'px)';
      L.chip.style.transform = 'translate(' + Math.round(L.cx) + 'px,' + Math.round(L.cy) + 'px)';
      L.el.style.opacity = L.o;
      if (!L.shown) { L.shown = true; L.el.style.visibility = 'visible'; }
    }
    if (openL) placeTip(openL);
    const so = Math.min(seg(u, 1.028, 1.038), 1 - seg(u, 1.055, 1.065));
    for (const s of SPOTS) {
      const vis = so > 0 && project(_a.copy(s.at));
      s.el.style.visibility = vis ? 'visible' : 'hidden';
      if (vis) { s.el.style.opacity = so; s.el.style.transform = 'translate(' + (_a.x - 26) + 'px,' + (_a.y - 26) + 'px)'; }
    }
    scale.style.opacity = so;
  }

  const STEPS = [
    { until: 0.215, at: 0.105, name: 'Exterior' },
    { until: 0.320, at: 0.285, name: 'Entry' },
    { until: 0.472, at: 0.455, name: 'Interior wall' },
    { until: 0.560, at: 0.545, name: 'Above the ceiling' },
    { until: 0.820, at: 0.782, name: 'Roof assembly' },
    { until: 0.950, at: 0.918, name: 'Kitchen' },
    { until: 1.008, at: 0.996, name: 'Electrical panel' },
    { until: 1.081, at: 1.042, name: 'Thermal scan' },
  ];

  /* ---------- everything as a function of position along the walk ---------- */
  const lift = (obj, base, amount, u, a, b) => { obj.position.y = base + amount * ease(seg(u, a, b)); };
  let lastStep = null, lastPose = '';

  function update(p) {
    const u = p * LEN;
    const d = ease(seg(u, 0.185, 0.245));
    doorL.rotation.y = d * Math.PI / 2;
    doorR.rotation.y = -d * Math.PI / 2;

    const q = seg(u, 0.345, 0.425);
    for (const pn of drywall) {
      const t = seg(q, pn.delay, pn.delay + 0.5), e = t * t;
      pn.mesh.position.set(-5.655 + 1.1 * e, 1.5 + 0.35 * e, pn.z);
      pn.mesh.rotation.z = -0.25 * e;
      setOpacity(pn.mesh, 1 - seg(t, 0.3, 1));
      setOpacity(pn.trim, 1 - seg(t, 0.1, 0.8));
    }

    const f = ease(seg(u, 0.400, 0.442));
    cutCover.position.y = -0.075 - 0.3 * f;
    setOpacity(cutCover, 1 - f);
    tileCover.position.y = 0.006 - 0.3 * f;
    setOpacity(tileCover, 1 - f);
    for (const c of notchCovers) setOpacity(c, 1 - f);
    for (const b of bolts) b.visible = f > 0.01;

    const cq = seg(u, 0.47, 0.535);
    for (const s of strips) {
      const t = seg(cq, s.delay, s.delay + 0.4);
      s.mesh.position.y = 2.9 - 0.7 * t * t;
      setOpacity(s.mesh, 1 - ease(t));
      if (s.lights) for (const l of s.lights) setOpacity(l, 1 - ease(t));
    }

    const shut = 1 - ease(seg(u, 0.872, 0.912));                 // the roof comes back down behind the camera
    lift(rtus, 4.42, 6.6 * shut, u, 0.555, 0.62);
    lift(membrane, 4.40, 5.4 * shut, u, 0.56, 0.625);
    lift(insul, 4.28, 4.2 * shut, u, 0.565, 0.63);
    lift(deck, DECK_Y, 3.0 * shut, u, 0.57, 0.64);

    panelDoor.rotation.y = -ease(seg(u, 0.952, 0.982)) * (174 * Math.PI / 180);
    const th = ease(seg(u, 1.005, 1.036));
    if (th > 0) finishThermal();
    thermal.material.opacity = th;
    thermal.visible = th > 0.01;

    // redraw the shadow map only when something that casts a shadow has moved
    const pose = [d, q, f, cq, seg(u, 0.555, 0.64), shut, seg(u, 0.952, 0.982)].map((v) => v.toFixed(4)).join();
    if (pose !== lastPose) { lastPose = pose; renderer.shadowMap.needsUpdate = true; }

    placeCamera(u);
    placeLabels(u);

    if (blackout) blackout.style.opacity = ease(seg(u, 1.052, 1.078));
    if (intro) intro.style.opacity = 1 - seg(u, 0.012, 0.05);
    if (btnPrev) btnPrev.disabled = p < 0.004;
    let from = 0;
    STEPS.forEach((s, i) => { if (s.fill) s.fill.style.transform = 'scaleX(' + seg(u, from, Math.min(s.until, LEN)) + ')'; from = s.until; });
    if (end) { const o = ease(seg(u, 1.062, 1.078)); end.style.opacity = o; end.style.visibility = o > 0 ? 'visible' : 'hidden'; }
    // -1: the opening shot, before the first step. STEPS.length: the closing screen, after the last one
    const si = u < 0.03 ? -1 : end && u > 1.07 ? STEPS.length : STEPS.findIndex((s) => u < s.until);
    const step = STEPS[si];
    if (si !== lastStep) {
      lastStep = si;
      if (hudNum) hudNum.textContent = !step ? STEPS.length + ' steps' : String(si + 1).padStart(2, '0') + ' / ' + String(STEPS.length).padStart(2, '0');
      if (hudName) hudName.textContent = step ? step.name : si < 0 ? 'Start' : 'Complete';
      STEPS.forEach((s, i) => { if (s.btn) { if (i === si) s.btn.setAttribute('aria-current', 'step'); else s.btn.removeAttribute('aria-current'); } });
    }
  }

  /* ---------- scroll, resize, render loop ---------- */
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let target = 0, current = 0, needsRender = true, visible = true, started = false, last = performance.now(), raf = 0;
  let ratio = Math.min(window.devicePixelRatio || 1, 2), slow = 0;

  function readScroll() {
    const r = root.getBoundingClientRect();
    const navH = stage.offsetTop >= 0 ? parseFloat(getComputedStyle(stage).top) || 0 : 0;
    const span = r.height - stage.clientHeight;
    let p = span > 0 ? clamp01((navH - r.top) / span) : 0;
    // with motion turned off, show one still per step instead of flying between them
    if (reduceMotion) {
      const u = p * LEN, i = STEPS.findIndex((s) => u < s.until);
      p = u < 0.03 ? 0 : u > 1.066 ? 1 : STEPS[i < 0 ? STEPS.length - 1 : i].at / LEN;
    }
    target = p;
    kick();
  }
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // keep at least ~48 degrees of horizontal view on narrow screens
    const need = 2 * Math.atan(Math.tan((48 * Math.PI / 180) / 2) / camera.aspect) * 180 / Math.PI;
    camera.fov = Math.min(75, Math.max(50, need));
    camera.updateProjectionMatrix();
    measureLabels();
    const tanHalfH = Math.tan(camera.fov * Math.PI / 360) * camera.aspect;
    buildCurves(Math.min(2.4, Math.max(1, Math.tan(34 * Math.PI / 180) / tanHalfH)));
    needsRender = true;
    kick();
  }
  function frame(now) {
    raf = 0;
    const raw = (now - last) / 1000, dt = Math.min(0.1, raw);
    last = now;
    const diff = target - current;
    if (Math.abs(diff) > 0.00005) {
      current += reduceMotion ? diff : diff * (1 - Math.exp(-dt * 7));
      needsRender = true;
    } else if (current !== target) {
      current = target;
      needsRender = true;
    }
    if (needsRender) {
      needsRender = false;
      update(current);
      renderer.render(scene, camera);
      // if a device cannot hold about 30 frames a second, draw fewer pixels rather than stutter
      slow = raw > 0.034 && raw < 0.4 ? slow + 1 : Math.max(0, slow - 0.5);
      if (slow > 14 && ratio > 1) { ratio = Math.max(1, ratio - 0.5); slow = 0; resize(); }
    }
    if (visible && Math.abs(target - current) > 0.00005) kick();
  }
  function kick() {
    if (!raf && visible && started) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }

  /* Step controls: each press scrolls the page to that step's key frame, at a pace that lets the transition play. */
  let tween = 0;
  const navTop = () => parseFloat(getComputedStyle(stage).top) || 0;
  const docTop = () => root.getBoundingClientRect().top + window.scrollY;
  const scrollYFor = (u) => docTop() - navTop() + u / LEN * (root.offsetHeight - stage.clientHeight);
  const jump = (y) => window.scrollTo({ top: y, behavior: 'instant' });
  function stopTween() { if (tween) { cancelAnimationFrame(tween); tween = 0; } }
  function scrollToY(dest) {
    stopTween();
    const start = window.scrollY, dist = dest - start;
    if (Math.abs(dist) < 2) return;
    if (reduceMotion) { jump(dest); return; }
    const span = root.offsetHeight - stage.clientHeight;
    const dur = Math.min(3200, Math.max(1100, 900 + 9000 * Math.abs(dist) / span)), t0 = performance.now();
    const tick = (now) => {
      const t = clamp01((now - t0) / dur), e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      jump(start + dist * e);
      tween = t < 1 ? requestAnimationFrame(tick) : 0;
    };
    tween = requestAnimationFrame(tick);
  }
  const say = (i) => { if (live) live.textContent = i >= 0 ? 'Step ' + (i + 1) + ' of ' + STEPS.length + ': ' + STEPS[i].name : 'End of walkthrough'; };
  function go(dir) {
    const here = target * LEN;
    let i = -1;
    if (dir > 0) i = STEPS.findIndex((s) => s.at > here + 0.004);
    else for (let k = STEPS.length - 1; k >= 0; k--) if (STEPS[k].at < here - 0.004) { i = k; break; }
    if (i < 0 && dir < 0) { scrollToY(scrollYFor(0)); return; }                                 // before the first step: the opening shot
    // past the last step: the closing screen first, then the next section
    scrollToY(i >= 0 ? scrollYFor(STEPS[i].at) : end && here < LEN - 0.004 ? scrollYFor(LEN) : docTop() + root.offsetHeight - navTop());
    say(i);
  }
  if (btnPrev) btnPrev.addEventListener('click', () => go(-1));
  if (btnNext) btnNext.addEventListener('click', () => go(1));
  // progress bar, one segment per step; each one jumps to its step
  if (hudBar) {
    hudBar.textContent = '';
    STEPS.forEach((s, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'walk-seg';
      b.setAttribute('aria-label', 'Go to step ' + (i + 1) + ': ' + s.name);
      b.innerHTML = '<span class="walk-seg-name">' + s.name + '</span><i></i>';
      b.style.flexGrow = String(s.until - (i ? STEPS[i - 1].until : 0));
      b.addEventListener('click', () => { scrollToY(scrollYFor(s.at)); say(i); });
      hudBar.appendChild(b);
      s.btn = b; s.fill = b.lastChild;
    });
  }
  const btnSkip = root.querySelector('[data-walk-skip]');
  if (btnSkip) btnSkip.addEventListener('click', () => {
    stopTween();
    window.scrollTo({ top: docTop() + root.offsetHeight - navTop(), behavior: 'instant' });
  });
  window.addEventListener('wheel', stopTween, { passive: true });
  window.addEventListener('touchstart', stopTween, { passive: true });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') { stopTween(); return; }
    if (!visible || e.altKey || e.ctrlKey || e.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
    const r = root.getBoundingClientRect();
    if (r.top > window.innerHeight * 0.5 || r.bottom < window.innerHeight * 0.5) return;
    e.preventDefault();
    go(e.key === 'ArrowRight' ? 1 : -1);
  });

  window.addEventListener('scroll', readScroll, { passive: true });
  window.addEventListener('resize', () => { resize(); readScroll(); });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) { needsRender = true; kick(); } }).observe(root);
  }
  resize();
  readScroll();
  current = target;
  update(current);
  // The poster stays up while the graphics driver prepares the scene in the background, then the live view fades in over it.
  let begun = false;
  function begin() {
    if (begun) return;
    begun = true;
    started = true;
    current = target;
    renderer.shadowMap.needsUpdate = true;
    update(current);
    renderer.render(scene, camera);
    root.classList.add('walk-ready');
    requestAnimationFrame(() => root.classList.add('walk-live'));
    kick();
    (window.requestIdleCallback || ((f) => setTimeout(f, 600)))(finishThermal);
  }
  if (renderer.compileAsync) renderer.compileAsync(scene, camera).then(begin, begin);
  setTimeout(begin, 4000);

  /* ---------- debug hooks used for automated checks ---------- */
  window.__walk = {
    LEN, STEPS: STEPS.map((s) => ({ name: s.name, at: s.at })), renderer,
    get ready() { return begun; },
    get progress() { return current; },
    get target() { return target; },
    set(u) { finishThermal(); current = target = clamp01(u / LEN); update(current); renderer.shadowMap.needsUpdate = true; renderer.render(scene, camera); return camera.position.toArray(); },
    labels(u) { update(clamp01(u / LEN)); return LABELS.filter((L) => L.shown && L.o > 0.5).map((L) => ({ v: L.value, x: L.cx, y: L.cy, w: L.w, h: L.h, sx: L.sx, sy: L.sy })); },
    collisions(samples = 800, margin = 0.12) {
      const hits = [], b = new THREE.Box3(), seen = new Set();
      for (let i = 0; i <= samples; i++) {
        const p = i / samples;
        update(p);
        scene.updateMatrixWorld(true);
        const c = camera.position;
        const test = (name, bx) => {
          if (bx.containsPoint(c)) {
            const key = name + '@' + p.toFixed(2);
            if (!seen.has(key)) { seen.add(key); hits.push({ u: +(p * LEN).toFixed(4), name, cam: c.toArray().map((v) => +v.toFixed(2)) }); }
          }
        };
        for (const o of colliders) {
          if (!o.visible || (o.material && o.material.opacity < 0.05)) continue;
          b.setFromObject(o).expandByScalar(margin);
          test(o.name, b);
        }
        for (const s of staticBoxes) test(s.name, b.copy(s.box).expandByScalar(margin));
      }
      update(current);
      return hits;
    },
  };
}
