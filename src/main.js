import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GUI } from 'three/addons/libs/lil-gui.module.min.js';
import { FireSimulation, State } from './simulation.js?v=8';
import { loadRealTerrain, PRESETS, KIND, KIND_COLORS } from './realMap.js?v=8';

const N = 128;
const WORLD = 140;
const CELL = WORLD / N;
const TICKS_PER_SEC_DEFAULT = 20;
const TICK_MINUTES = 2;
const FIRE_PARTICLES_PER_CELL = 3;
const FIRE_CAP = 24000;
const SMOKE_CAP = 8000;

const params = {
  humidite: 38,
  ventVitesse: 15,
  ventDirection: 0,
  vegetation: 75,
  effetPente: 50,
  vitesse: TICKS_PER_SEC_DEFAULT,
  pause: false,
  seed: 1337,
  carte: 'clape',
  carteLat: 43.155,
  carteLon: 3.13,
  carteTailleKm: 10,
  exageration: 2.2,
  textureSatellite: true,
  renduTerrain: 'photo',
  arbres3D: true,
  editActif: false,
  editOutil: 'basse',
  editTaille: 3,
  editRelief: 2,
  tisons: true,
};

// Outils de l'éditeur bac à sable : type d'occupation posé + combustible associé.
const EDIT_TOOLS = {
  basse: { label: 'Végétation basse', kind: KIND.GRASS, fuel: 0.25 },
  feuillu: { label: 'Feuillus', kind: KIND.FOREST_LEAF, fuel: 0.85 },
  conifere: { label: 'Conifères', kind: KIND.FOREST_PINE, fuel: 0.95 },
  pyro: { label: 'Zone pyrotésistante', kind: KIND.PYRO, fuel: 0.04 },
  baties: { label: 'Zone bâtie', kind: KIND.URBAN, fuel: 0.02 },
  route: { label: 'Route (incombustible)', kind: KIND.ROAD, fuel: 0 },
  plus: { label: 'Monter le relief', relief: 1 },
  moins: { label: 'Abaisser le relief', relief: -1 },
  effacer: { label: 'Effacer (retour initial)', erase: true },
};

const statsEl = document.getElementById('stats');
const hintEl = document.getElementById('hint');

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9db8d2);
scene.fog = new THREE.Fog(0x9db8d2, 220, 620);

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.5, 1500);
camera.position.set(100, 85, 100);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 8, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = 1.48;
controls.minDistance = 15;
controls.maxDistance = 450;

scene.add(new THREE.HemisphereLight(0xbdd3ee, 0x4a4436, 0.85));
const sun = new THREE.DirectionalLight(0xfff2d8, 2.2);
sun.position.set(120, 160, 60);
sun.castShadow = true;
const isTouchDevice = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
sun.shadow.mapSize.set(isTouchDevice ? 1024 : 2048, isTouchDevice ? 1024 : 2048);
sun.shadow.camera.left = -WORLD;
sun.shadow.camera.right = WORLD;
sun.shadow.camera.top = WORLD;
sun.shadow.camera.bottom = -WORLD;
sun.shadow.camera.far = 600;
sun.shadow.bias = -0.0004;
scene.add(sun);

const fireLight = new THREE.PointLight(0xff6a1a, 0, 300, 1.8);
scene.add(fireLight);

let sim = new FireSimulation({
  size: N,
  seed: params.seed,
  humidity: params.humidite / 100,
  windSpeed: params.ventVitesse,
  windDirection: params.ventDirection,
  vegetation: params.vegetation / 100,
  slopeGain: params.effetPente / 100,
  spotting: params.tisons,
});
sim.beginEditBackup();

const half = WORLD / 2;
const cellAt = (x, z) => [Math.floor((x + half) / CELL), Math.floor((z + half) / CELL)];

const terrainGeo = new THREE.PlaneGeometry(WORLD, WORLD, N - 1, N - 1);
terrainGeo.rotateX(-Math.PI / 2);
const terrainPos = terrainGeo.attributes.position;
const terrainColors = new Float32Array(N * N * 3);
terrainGeo.setAttribute('color', new THREE.BufferAttribute(terrainColors, 3));
const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 });
const terrain = new THREE.Mesh(terrainGeo, terrainMat);
terrain.receiveShadow = true;
scene.add(terrain);

const cellHash = new Float32Array(N * N);
for (let k = 0; k < N * N; k++) cellHash[k] = (Math.imul(k + 1, 2654435761) >>> 0) / 4294967296;

let visScale = 14;
let realScale = 14;
let isRealMap = false;
let satTexture = null;
let loadToken = 0;
let lastBboxM = 0;
const PROC_M_PER_UNIT = 20; // échelle indicative du terrain procédural (~2,5 km de côté)
let terrainFullDirty = true;
let terrainLastTick = -1;
let treeDirty = true;
let treeLastTick = -1;
function markDirty() {
  terrainFullDirty = true;
  treeDirty = true;
}

function applyHeights() {
  for (let k = 0; k < N * N; k++) terrainPos.setY(k, sim.height[k] * visScale);
  terrainPos.needsUpdate = true;
  terrainGeo.computeVertexNormals();
}

const treeGeo = new THREE.ConeGeometry(0.62, 2.4, 6);
treeGeo.translate(0, 1.2, 0);
const treeMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
const TREE_CAP = 14000;
const trees = new THREE.InstancedMesh(treeGeo, treeMat, TREE_CAP);
trees.castShadow = true;
trees.count = 0;
scene.add(trees);

const treeCell = new Int32Array(TREE_CAP);
const treeBase = new Float32Array(TREE_CAP * 3);
const treeColor = new Float32Array(TREE_CAP * 3);
trees.instanceColor = new THREE.InstancedBufferAttribute(treeColor, 3);
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _c = new THREE.Color();
const _up = new THREE.Vector3(0, 1, 0);

function buildTrees() {
  if (!params.arbres3D) {
    trees.count = 0;
    return;
  }
  let n = 0;
  const rngSeed = params.seed;
  let s = rngSeed >>> 0;
  const rand = () => {
    s = (Math.imul(s, 1597334677) + 12345) >>> 0;
    return s / 4294967296;
  };
  for (let j = 0; j < N && n < TREE_CAP; j++) {
    for (let i = 0; i < N && n < TREE_CAP; i++) {
      const k = j * N + i;
      let density = 0, sizeMul = 1;
      const kind = sim.kind[k];
      if (kind === KIND.FOREST_PINE || kind === KIND.FOREST_LEAF || kind === KIND.FOREST_MIXED) { density = 0.85; }
      else if (kind === KIND.SHRUB) { density = 0.55; sizeMul = 0.55; }
      else if (kind === KIND.GRASS) { density = 0.18; sizeMul = 0.4; }
      else if (kind === KIND.AGRI) { density = 0.05; sizeMul = 0.7; }
      else if (kind === KIND.UNKNOWN) { density = sim.fuel0[k] >= 0.45 ? 0.5 : 0; }
      if (density === 0 || rand() >= density) continue;
      const x = -half + (i + 0.5) * CELL, z = -half + (j + 0.5) * CELL;
      const scale = (0.7 + sim.fuel0[k] * 0.25 + rand() * 0.5) * sizeMul;
      _p.set(x + (rand() - 0.5) * CELL * 1.2, sim.height[k] * visScale - 0.1, z + (rand() - 0.5) * CELL * 1.2);
      _q.setFromAxisAngle(_up, rand() * Math.PI * 2);
      _s.setScalar(scale);
      trees.setMatrixAt(n, _m4.compose(_p, _q, _s));
      treeCell[n] = k;
      let r0 = 0.13, g0 = 0.38, b0 = 0.13;
      {
        const kind = sim.kind[k];
        if (kind === KIND.FOREST_LEAF) { r0 = 0.14, g0 = 0.42, b0 = 0.13; }
        else if (kind === KIND.FOREST_PINE) { r0 = 0.04, g0 = 0.28, b0 = 0.14; }
        else if (kind === KIND.FOREST_MIXED) { r0 = 0.10, g0 = 0.35, b0 = 0.14; }
        else if (kind === KIND.SHRUB) { r0 = 0.30, g0 = 0.38, b0 = 0.14; }
        else if (kind === KIND.GRASS) { r0 = 0.35, g0 = 0.42, b0 = 0.14; }
      }
      const g = 0.5 + rand() * 0.5;
      treeBase[n * 3] = r0 * g;
      treeBase[n * 3 + 1] = g0 * g;
      treeBase[n * 3 + 2] = b0 * g;
      treeColor[n * 3] = treeBase[n * 3];
      treeColor[n * 3 + 1] = treeBase[n * 3 + 1];
      treeColor[n * 3 + 2] = treeBase[n * 3 + 2];
      n++;
    }
  }
  trees.count = n;
  trees.instanceMatrix.needsUpdate = true;
  trees.instanceColor.needsUpdate = true;
  treeDirty = true;
  treeLastTick = -1;
}

applyHeights();
buildTrees();

const fireGeometry = new THREE.BufferGeometry();
const firePos = new Float32Array(FIRE_CAP * 3);
const fireCol = new Float32Array(FIRE_CAP * 3);
const fireSize = new Float32Array(FIRE_CAP);
fireGeometry.setAttribute('position', new THREE.BufferAttribute(firePos, 3).setUsage(THREE.DynamicDrawUsage));
fireGeometry.setAttribute('aColor', new THREE.BufferAttribute(fireCol, 3).setUsage(THREE.DynamicDrawUsage));
fireGeometry.setAttribute('aSize', new THREE.BufferAttribute(fireSize, 1).setUsage(THREE.DynamicDrawUsage));
fireGeometry.setDrawRange(0, 0);

const fireMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  vertexShader: `
    attribute float aSize;
    attribute vec3 aColor;
    varying vec3 vColor;
    void main() {
      vColor = aColor;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = aSize * (800.0 / -mv.z);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    varying vec3 vColor;
    void main() {
      float d = length(gl_PointCoord - 0.5);
      float a = smoothstep(0.5, 0.04, d);
      gl_FragColor = vec4(vColor * a, a);
    }`,
});
const firePoints = new THREE.Points(fireGeometry, fireMat);
firePoints.frustumCulled = false;
scene.add(firePoints);

const smokeGeometry = new THREE.BufferGeometry();
const smokePos = new Float32Array(SMOKE_CAP * 3);
const smokeAlpha = new Float32Array(SMOKE_CAP);
const smokeSize = new Float32Array(SMOKE_CAP);
smokeGeometry.setAttribute('position', new THREE.BufferAttribute(smokePos, 3).setUsage(THREE.DynamicDrawUsage));
smokeGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(smokeAlpha, 1).setUsage(THREE.DynamicDrawUsage));
smokeGeometry.setAttribute('aSize', new THREE.BufferAttribute(smokeSize, 1).setUsage(THREE.DynamicDrawUsage));
smokeGeometry.setDrawRange(0, 0);

const smokeMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  vertexShader: `
    attribute float aSize;
    attribute float aAlpha;
    varying float vAlpha;
    void main() {
      vAlpha = aAlpha;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = aSize * (800.0 / -mv.z);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    varying float vAlpha;
    void main() {
      float d = length(gl_PointCoord - 0.5);
      float a = smoothstep(0.5, 0.0, d) * vAlpha;
      gl_FragColor = vec4(vec3(0.16), a);
    }`,
});
const smokePoints = new THREE.Points(smokeGeometry, smokeMat);
smokePoints.frustumCulled = false;
scene.add(smokePoints);

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downX = 0, downY = 0, downT = 0;
let painting = false, paintedSomething = false, paintedRelief = false;

function pickCell(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObject(terrain, false)[0];
  if (!hit) return null;
  const [i, j] = cellAt(hit.point.x, hit.point.z);
  return { i, j };
}

function paintAt(ci, cj) {
  const tool = EDIT_TOOLS[params.editOutil] || EDIT_TOOLS.basse;
  const r = Math.round(params.editTaille);
  const backup = sim._backup;
  let touched = false;
  for (let dj = -r; dj <= r; dj++) {
    const jj = cj + dj;
    if (jj < 0 || jj >= N) continue;
    for (let di = -r; di <= r; di++) {
      const ii = ci + di;
      if (ii < 0 || ii >= N) continue;
      if (di * di + dj * dj > r * r) continue;
      const k = jj * N + ii;
      if (tool.erase) {
        if (!backup) continue;
        if (sim.state[k] !== State.UNBURNED) continue;
        sim.fuel0[k] = backup.fuel0[k];
        sim.fuel[k] = backup.fuel0[k];
        if (backup.kind && sim.kind) sim.kind[k] = backup.kind[k];
        sim.height[k] = backup.height[k];
        touched = true;
      } else if (tool.relief) {
        sim.shiftCellHeight(k, tool.relief * params.editRelief / 400);
        touched = true;
        paintedRelief = true;
      } else {
        sim.paintCell(k, tool.kind, tool.fuel);
        touched = true;
      }
    }
  }
  if (touched) {
    paintedSomething = true;
    markDirty();
    if (paintedRelief) applyHeights();
  }
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  downX = e.clientX;
  downY = e.clientY;
  downT = performance.now();
  if (params.editActif && e.button === 0) {
    const p = pickCell(e);
    if (p) {
      painting = true;
      paintedSomething = false;
      paintedRelief = false;
      controls.enabled = false; // le pinceau prend le pas sur la rotation caméra
      paintAt(p.i, p.j);
    }
  }
});

renderer.domElement.addEventListener('pointermove', (e) => {
  if (!painting) return;
  const p = pickCell(e);
  if (p) paintAt(p.i, p.j);
});

window.addEventListener('pointerup', (e) => {
  if (painting) {
    painting = false;
    controls.enabled = true;
    if (paintedSomething) {
      markDirty();
      buildTrees();
      if (paintedRelief) applyHeights();
      flashStats('Terrain modifié');
    }
    return;
  }
  const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
  if (moved > 6 || performance.now() - downT > 600) return;
  const p = pickCell(e);
  if (!p) return;
  markDirty();
  const n = sim.igniteArea(p.i, p.j, 1);
  if (n > 0) {
    hintEl.classList.add('hidden');
    flashStats('Feu allumé !');
  } else {
    flashStats('Végétation trop clairsemée ou mouillée ici');
  }
});

let flashTimer = null;
function flashStats(msg) {
  statsEl.dataset.flash = msg;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => delete statsEl.dataset.flash, 2500);
}

let burnedCellCount = 0;

function updateTerrainColors(time) {
  const st = sim.state;
  const tickChanged = sim.tickIndex !== terrainLastTick;
  if (!terrainFullDirty && !tickChanged) {
    if (!sim.burningCells.length) return;
    const list = sim.burningCells;
    for (let c = 0; c < list.length; c++) {
      const k = list[c];
      if (st[k] !== State.BURNING) continue;
      const flick = 0.5 + 0.5 * Math.sin(time * 21 + cellHash[k] * 40);
      const o = k * 3;
      terrainColors[o] = 0.55 + flick * 0.45;
      terrainColors[o + 1] = 0.14 + flick * 0.5;
      terrainColors[o + 2] = 0.02 + flick * 0.25;
    }
    terrainGeo.attributes.color.needsUpdate = true;
    return;
  }
  terrainLastTick = sim.tickIndex;
  terrainFullDirty = false;
  const fuel = sim.fuel;
  let burned = 0;
  for (let k = 0, c = 0; k < N * N; k++, c += 3) {
    const s = st[k];
    if (s === State.BURNING) {
      const flick = 0.5 + 0.5 * Math.sin(time * 21 + cellHash[k] * 40);
      terrainColors[c] = 0.55 + flick * 0.45;
      terrainColors[c + 1] = 0.14 + flick * 0.5;
      terrainColors[c + 2] = 0.02 + flick * 0.25;
    } else if (s === State.BURNED) {
      burned++;
      const v = 0.055 + cellHash[k] * 0.05;
      terrainColors[c] = v * 1.4;
      terrainColors[c + 1] = v;
      terrainColors[c + 2] = v * 0.9;
    } else {
      if (sim.water && sim.water[k]) {
        terrainColors[c] = 0.13;
        terrainColors[c + 1] = 0.26;
        terrainColors[c + 2] = 0.38;
        continue;
      }
      if (params.renduTerrain === 'occupation') {
        const kc = KIND_COLORS[sim.kind[k]] || KIND_COLORS[0];
        const jv = 0.92 + cellHash[k] * 0.16;
        terrainColors[c] = kc[0] * jv;
        terrainColors[c + 1] = kc[1] * jv;
        terrainColors[c + 2] = kc[2] * jv;
        continue;
      }
      if (isRealMap && satTexture && terrainMat.map) {
        terrainColors[c] = 1;
        terrainColors[c + 1] = 1;
        terrainColors[c + 2] = 1;
        continue;
      }
      const f = Math.min(1, fuel[k] * 1.5);
      const g = 0.5 + 0.5 * Math.sin(k * 0.37);
      terrainColors[c] = 0.5 * (1 - f) + (0.10 + g * 0.05) * f;
      terrainColors[c + 1] = 0.46 * (1 - f) + (0.36 + g * 0.08) * f;
      terrainColors[c + 2] = 0.33 * (1 - f) + (0.09 + g * 0.04) * f;
    }
  }
  burnedCellCount = burned;
  terrainGeo.attributes.color.needsUpdate = true;
}

function updateTreeColors(time) {
  const n = trees.count;
  if (!n) return;
  if (!treeDirty && sim.tickIndex === treeLastTick && sim.burningCells.length === 0) return;
  treeLastTick = sim.tickIndex;
  treeDirty = false;
  const st = sim.state;
  for (let t = 0; t < n; t++) {
    const k = treeCell[t];
    const s = st[k];
    let r = treeBase[t * 3], g = treeBase[t * 3 + 1], b = treeBase[t * 3 + 2];
    if (s === State.BURNING) {
      const flick = 0.5 + 0.5 * Math.sin(time * 16 + cellHash[k] * 50);
      r = 0.9;
      g = 0.18 + flick * 0.3;
      b = 0.02;
    } else if (s === State.BURNED) {
      r = 0.08;
      g = 0.07;
      b = 0.06;
    }
    treeColor[t * 3] = r;
    treeColor[t * 3 + 1] = g;
    treeColor[t * 3 + 2] = b;
  }
  trees.instanceColor.needsUpdate = true;
}

function updateParticles(time) {
  const list = sim.burningCells;
  const wx = sim._wx, wy = sim._wy;
  const wNorm = Math.min(1, Math.hypot(wx, wy));

  let fCount = Math.min(list.length * FIRE_PARTICLES_PER_CELL, FIRE_CAP);
  const cellsF = Math.min(list.length, Math.floor(FIRE_CAP / FIRE_PARTICLES_PER_CELL));
  for (let c = 0; c < cellsF; c++) {
    const k = list[c];
    const i = k % N, j = (k / N) | 0;
    const hx = cellHash[k];
    const x = -half + (i + 0.5) * CELL, z = -half + (j + 0.5) * CELL;
    const baseY = sim.height[k] * visScale;
    const rise = 1.4 + sim.fuel0[k] * 2.6;
    for (let q = 0; q < FIRE_PARTICLES_PER_CELL; q++) {
      const idx = c * FIRE_PARTICLES_PER_CELL + q;
      if (idx >= FIRE_CAP) break;
      const life = ((time * 0.9 + hx * 7.13 + q * 2.39) % 1);
      const wob = life * (3.0 + hx * 2.0);
      const jx = Math.sin(hx * 43.7 + time * 7 + q * 2.1) * 0.25 + wx * wob;
      const jz = Math.cos(hx * 29.3 + time * 6 + q * 1.7) * 0.25 + wy * wob;
      firePos[idx * 3] = x + jx;
      firePos[idx * 3 + 1] = baseY + 0.4 + life * rise;
      firePos[idx * 3 + 2] = z + jz;
      const cool = life;
      fireCol[idx * 3] = 1.0;
      fireCol[idx * 3 + 1] = 0.75 - cool * 0.6;
      fireCol[idx * 3 + 2] = 0.25 * (1 - cool) * (1 - cool);
      fireSize[idx] = (1.4 + hx * 1.2) * (1 - life * 0.25);
    }
  }
  fireGeometry.setDrawRange(0, fCount);
  fireGeometry.attributes.position.needsUpdate = true;
  fireGeometry.attributes.aColor.needsUpdate = true;
  fireGeometry.attributes.aSize.needsUpdate = true;

  let cellsS = Math.min(list.length, SMOKE_CAP);
  for (let c = 0; c < cellsS; c++) {
    const k = list[c];
    const i = k % N, j = (k / N) | 0;
    const hx = cellHash[k];
    const x = -half + (i + 0.5) * CELL, z = -half + (j + 0.5) * CELL;
    const baseY = sim.height[k] * visScale;
    const life = (time * 0.28 + hx * 5.31) % 1;
    const drift = life * (6 + wNorm * 16);
    smokePos[c * 3] = x + wx * drift + Math.sin(hx * 17 + time + life * 5) * life * 1.5;
    smokePos[c * 3 + 1] = baseY + 2 + life * 14;
    smokePos[c * 3 + 2] = z + wy * drift + Math.cos(hx * 23 + time + life * 5) * life * 1.5;
    smokeAlpha[c] = (1 - life) * Math.min(1, life * 8) * 0.25;
    smokeSize[c] = 3 + life * 14;
  }
  smokeGeometry.setDrawRange(0, cellsS);
  smokeGeometry.attributes.position.needsUpdate = true;
  smokeGeometry.attributes.aAlpha.needsUpdate = true;
  smokeGeometry.attributes.aSize.needsUpdate = true;

  if (list.length > 0) {
    let cx = 0, cy = 0, cz = 0;
    const step = Math.max(1, Math.floor(list.length / 200));
    let cnt = 0;
    for (let c = 0; c < list.length; c += step) {
      const k = list[c];
      const x = -half + ((k % N) + 0.5) * CELL, z = -half + (((k / N) | 0) + 0.5) * CELL;
      cx += x;
      cy += sim.height[k] * visScale;
      cz += z;
      cnt++;
    }
    fireLight.position.set(cx / cnt, cy / cnt + 6, cz / cnt);
    fireLight.intensity = Math.min(1, list.length / 120) * 900;
  } else {
    fireLight.intensity = 0;
  }
}

const gui = new GUI({ title: 'Simulateur de feux de forêt' });
const fConditions = gui.addFolder('Conditions météo');
fConditions.add(params, 'humidite', 0, 100, 1).name('Hygrométrie (%)').onChange((v) => sim.setHumidity(v / 100));
fConditions.add(params, 'ventVitesse', 0, 80, 1).name('Vent (km/h)').onChange((v) => sim.setWind(params.ventDirection, v));
fConditions.add(params, 'ventDirection', 0, 360, 5).name('Direction du vent (°)').onChange((v) => sim.setWind(v, params.ventVitesse));
fConditions.add(params, 'tisons').name('Tisons (sauts de feu)').onChange((v) => { sim.spotting = v; });
const fTerrain = gui.addFolder('Terrain & végétation');
fTerrain.add(params, 'vegetation', 0, 100, 1).name('Densité végétation (%)').onChange((v) => {
  sim.setVegetation(v / 100);
  terrainFullDirty = true;
});
fTerrain.add(params, 'effetPente', 0, 100, 1).name('Effet de la pente (%)').onChange((v) => sim.setSlopeGain(v / 100));
const fSim = gui.addFolder('Simulation');
fSim.add(params, 'vitesse', 0, 60, 1).name('Vitesse (ticks/s)');
fSim.add(params, 'pause').name('Pause');
fSim.add({ reset: () => { sim.resetFire(); markDirty(); } }, 'reset').name('Réinitialiser le feu');
fSim.add({ regen: () => regen() }, 'regen').name('Nouveau terrain');
fSim.add({ ignite: () => sim.igniteArea(N / 2, N / 2, 2) }, 'ignite').name('Feu au centre');
fConditions.close();
fTerrain.close();

const fCarte = gui.addFolder('Carte réelle');
fCarte
  .add(params, 'carte', {
    '— Choisir un site —': 'none',
    'Massif de la Clape': 'clape',
    'Massif de Fontfroide': 'fontfroide',
    'Corbières — Peyrepertuse': 'peyrepertuse',
    'Cévennes — Mont Aigoual': 'aigoual',
    'Sainte-Victoire': 'sainte-victoire',
    'Zone personnalisée': 'custom',
  })
  .name('Site')
  .onChange((id) => {
    if (id === 'none') {
      flashStats("Terrain procédural — rechargez-le via 'Nouveau terrain' si besoin");
      return;
    }
    const preset = PRESETS[id] || PRESETS.clape;
    params.carteLat = preset.lat;
    params.carteLon = preset.lon;
    params.carteTailleKm = preset.sizeKm;
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
    loadRealMap();
  });
fCarte.add(params, 'carteLat', -60, 75, 0.005).name('Latitude centre');
fCarte.add(params, 'carteLon', -180, 180, 0.005).name('Longitude centre');
fCarte
  .add(params, 'carteTailleKm', 3, 25, 1)
  .name('Côté de la zone (km)')
  .onFinishChange(() => {
    if (params.carte !== 'none') loadRealMap();
  });
fCarte
  .add(params, 'exageration', 0.5, 4, 0.1)
  .name('Exagération verticale')
  .onChange(() => {
    if (isRealMap) setVerticalScale();
  });
fCarte.add(params, 'textureSatellite').name('Texture satellite').onChange((v) => {
  terrainMat.map = v && isRealMap && satTexture && params.renduTerrain === 'photo' ? satTexture : null;
  terrainMat.needsUpdate = true;
  terrainFullDirty = true;
  updateTerrainColors(0);
});
fCarte
  .add(params, 'renduTerrain', { 'Photo satellite': 'photo', 'Occupation du sol (CLC)': 'occupation' })
  .name('Rendu du sol')
  .onChange(() => {
    terrainMat.map = params.renduTerrain === 'photo' && params.textureSatellite && isRealMap ? satTexture : null;
    terrainMat.needsUpdate = true;
    terrainFullDirty = true;
    updateTerrainColors(0);
  });
fCarte.add(params, 'arbres3D').name('Arbres 3D').onChange((v) => {
  trees.visible = v;
  if (v) buildTrees();
});
fCarte.add({ load: () => loadRealMap() }, 'load').name('Charger la carte réelle');
fCarte.close();

const fEdit = gui.addFolder('Éditeur (bac à sable)');
fEdit.add(params, 'editActif').name('Mode édition').onChange((v) => {
  hintEl.classList.remove('hidden');
  hintEl.textContent = v
    ? 'Pinceau : peignez sur le terrain (glisser) — molette pour zoomer'
    : 'Cliquez sur le terrain pour allumer un feu — molette / clic droit pour naviguer';
});
fEdit.add(params, 'editOutil', {
  'Végétation basse': 'basse',
  'Végétation haute — feuillus': 'feuillu',
  'Végétation haute — conifères': 'conifere',
  'Zone pyrotésistante': 'pyro',
  'Zone bâtie': 'baties',
  'Route (coupe-feu)': 'route',
  'Monter le relief': 'plus',
  'Abaisser le relief': 'moins',
  'Effacer (retour initial)': 'effacer',
}).name('Outil');
fEdit.add(params, 'editTaille', 1, 10, 1).name('Taille du pinceau');
fEdit.add(params, 'editRelief', 0.5, 5, 0.5).name('Ampleur du relief');
fEdit.add({
  reset: () => {
    sim.restoreEdit();
    markDirty();
    applyHeights();
    buildTrees();
    flashStats("Retouches effacées : terrain d'origine restauré");
  },
}, 'reset').name('Tout effacer');
fEdit.close();

function setVerticalScale() {
  visScale = isRealMap ? realScale * params.exageration : sim.heightScale;
  applyHeights();
}

async function loadRealMap() {
  const token = ++loadToken;
  const loadingEl = document.getElementById('loading');
  const loadingMsg = document.getElementById('loading-msg');
  loadingEl.classList.remove('hidden');
  try {
    const data = await loadRealTerrain({
      lat: params.carteLat,
      lon: params.carteLon,
      sizeKm: params.carteTailleKm,
      gridN: N,
      onProgress: (done, total, what) => {
        if (token === loadToken) {
          loadingMsg.textContent = 'Téléchargement ' + what + '… ' + done + '/' + Math.max(total, 1) + ' tuiles';
        }
      },
    });
    if (token !== loadToken) return;
    loadingMsg.textContent = 'Construction du terrain 3D…';
    await new Promise((res) => setTimeout(res, 30));
    if (token !== loadToken) return;
    sim = new FireSimulation({
      size: N,
      heightScale: ((data.elevationMax - data.elevationMin) * WORLD) / data.bbox.sizeM,
      humidity: params.humidite / 100,
      windSpeed: params.ventVitesse,
      windDirection: params.ventDirection,
      vegetation: params.vegetation / 100,
      slopeGain: params.effetPente / 100,
      realHeightM: data.heightsM,
      realFuel: data.fuels,
      realWater: data.water,
      realKind: data.landKind,
      spotting: params.tisons,
    });
    sim.beginEditBackup();
    lastBboxM = data.bbox.sizeM;
    markDirty();
    realScale = sim.heightScale;
    isRealMap = true;
    if (satTexture) satTexture.dispose();
    satTexture = new THREE.CanvasTexture(data.textureCanvas);
    satTexture.colorSpace = THREE.SRGBColorSpace;
    satTexture.anisotropy = 4;
    terrainMat.map = params.textureSatellite && params.renduTerrain === 'photo' && isRealMap ? satTexture : null;
    terrainMat.needsUpdate = true;
    setVerticalScale();
    buildTrees();
    if (satTexture) satTexture.needsUpdate = true;
    loadingEl.classList.add('hidden');
    flashStats(
      'Carte chargée : relief ' + Math.round(data.elevationMin) + '–' + Math.round(data.elevationMax) +
      ' m · occupation du sol : ' + (data.landCoverSource.degraded
        ? 'services cartes.gouv.fr indisponibles, végétation par défaut'
        : data.landCoverSource.clcCells + ' cellules CLC, ' + data.landCoverSource.orthoCells + ' par ortho') +
      ' · arbres : ' + trees.count
    );
  } catch (err) {
    console.error(err);
    if (token === loadToken) {
      loadingEl.classList.add('hidden');
      flashStats('Échec du chargement de la carte : ' + (err.message || err));
    }
  }
}

function loadProcedural(seed) {
  params.seed = seed;
  isRealMap = false;
  if (satTexture) satTexture.dispose();
  satTexture = null;
  lastBboxM = 0;
  markDirty();
  terrainMat.map = null;
  terrainMat.needsUpdate = true;
  sim = new FireSimulation({
    size: N,
    seed,
    humidity: params.humidite / 100,
    windSpeed: params.ventVitesse,
    windDirection: params.ventDirection,
    vegetation: params.vegetation / 100,
    slopeGain: params.effetPente / 100,
    spotting: params.tisons,
  });
  sim.beginEditBackup();
  setVerticalScale();
  buildTrees();
  updateTerrainColors(0);
  flashStats('Terrain procédural');
}

function regen() {
  if (isRealMap) {
    loadRealMap();
  } else {
    loadProcedural(params.seed);
  }
}

// HUD : boussole (nord de la scène projeté à l'écran) + échelle dynamique
const compassNeedle = document.getElementById('compass-needle');
const scaleBar = document.getElementById('scale-bar');
const scaleLabel = document.getElementById('scale-label');
const _pv1 = new THREE.Vector3();
const _pv2 = new THREE.Vector3();
const _north = new THREE.Vector3(0, 0, 1); // world z = nord
const _east = new THREE.Vector3(1, 0, 0); // world x = est

function updateHUD() {
  if (compassNeedle) {
    _pv1.copy(controls.target).project(camera);
    _pv2.copy(controls.target).add(_north).project(camera);
    const ang = (Math.atan2(_pv2.x - _pv1.x, _pv2.y - _pv1.y) * 180) / Math.PI;
    compassNeedle.style.transform = 'rotate(' + ang.toFixed(1) + 'deg)';
  }
  if (scaleBar && scaleLabel) {
    _pv1.copy(controls.target).project(camera);
    _pv2.copy(controls.target).add(_east).project(camera);
    const pxPerUnit = (Math.abs(_pv2.x - _pv1.x) / 2) * renderer.domElement.clientWidth;
    if (pxPerUnit > 1e-6) {
      const mPerUnit = isRealMap ? lastBboxM / WORLD : PROC_M_PER_UNIT;
      const raw = pxPerUnit * mPerUnit * 140; // largeur cible ~ 140 px
      const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-6))));
      let nice = 10 * pow;
      for (const x of [1, 2, 5, 10]) {
        if (Math.abs(x * pow - raw) < Math.abs(nice - raw)) nice = x * pow;
      }
      const px = Math.max(24, Math.min(340, nice / (pxPerUnit * mPerUnit)));
      scaleBar.style.width = px.toFixed(0) + 'px';
      scaleLabel.textContent = nice >= 1000 ? (nice / 1000).toLocaleString('fr-FR') + ' km' : nice + ' m';
    }
  }
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const clock = new THREE.Clock();
let tickAccumulator = 0;
let statTimer = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.1);
  const time = clock.elapsedTime;
  if (!params.pause) {
    tickAccumulator += dt * params.vitesse;
    let guard = 0;
    while (tickAccumulator >= 1 && guard < 6) {
      sim.tick();
      tickAccumulator -= 1;
      guard++;
    }
    if (tickAccumulator > 1) tickAccumulator = 0;
  }
  updateTerrainColors(time);
  updateTreeColors(time);
  updateParticles(time);
  controls.update();
  updateHUD();
  renderer.render(scene, camera);
  statTimer += dt;
  if (statTimer > 0.25) {
    statTimer = 0;
    const total = sim.cells;
    const burnedPct = (burnedCellCount / total * 100);
    const minutes = sim.tickIndex * TICK_MINUTES;
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mm = String(minutes % 60).padStart(2, '0');
    statsEl.innerHTML =
      `Surface brûlée : <b>${burnedPct.toFixed(1)} %</b><br>` +
      `Foyers actifs : <b>${sim.burningCells.length}</b><br>` +
      `Temps simulé : <b>${hh}:${mm}</b>`;
  }
}

animate();
