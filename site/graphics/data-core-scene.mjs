// RustDB Data Foundry: Precision-Machined 3D Database Core.
// Represents actual RustDB engine stages verified from crates/engine/src/:
//   L4: SQL Intake & Lexer/Parser Rail (lexer.rs, parser.rs)
//   L3: AST Validation & Constraint Gates (validate.rs: PK, NOT NULL, TYPE)
//   L2: In-Memory Primary-Key Hash Index Frame (catalog.rs: lookup_by_primary_key)
//   L1: Table Record Deck (catalog.rs: typed rows, highlighted matched copper record)
//   L0: RUSTDB01 v1 Single-File Snapshot Plinth (codec.rs, storage.rs: 20-byte header + .lock)
//
// Zero external asset downloads: procedural beveled geometry, instanced cells,
// studio PMREM RoomEnvironment reflections, grounded contact shadow, and
// camera-projected HTML annotation anchors.

import {
  ACESFilmicToneMapping,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  InstancedMesh,
  Line,
  LineBasicMaterial,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  PMREMGenerator,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  SRGBColorSpace,
  Scene,
  Shape,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  CatmullRomCurve3,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export const LAYER_SPECS = [
  {
    id: "storage",
    index: 0,
    code: "L0",
    label: "RUSTDB01 v1 snapshot",
    detail: "20-byte binary header + atomic temp-write, sync_all, rename and .lock.",
    source: "crates/engine/src/storage.rs",
    anchorLocal: new Vector3(2.26, -0.96, 1.02),
    restY: -1.04,
  },
  {
    id: "records",
    index: 1,
    code: "L1",
    label: "Typed record deck",
    detail: "In-memory table rows (INTEGER, TEXT, BOOLEAN, NULL); selected row highlighted in copper.",
    source: "crates/engine/src/catalog.rs",
    anchorLocal: new Vector3(2.32, -0.44, -0.78),
    restY: -0.48,
  },
  {
    id: "index",
    index: 2,
    code: "L2",
    label: "PK hash index frame",
    detail: "Rebuilt on open for PrimaryKeyIndexScan equality lookups on the primary key.",
    source: "crates/engine/src/catalog.rs",
    anchorLocal: new Vector3(-2.36, 0.18, 0.85),
    restY: 0.14,
  },
  {
    id: "validate",
    index: 3,
    code: "L3",
    label: "Constraint gate bridge",
    detail: "Checks PRIMARY KEY uniqueness, NOT NULL, and strict column types on a candidate copy.",
    source: "crates/engine/src/validate.rs",
    anchorLocal: new Vector3(2.30, 0.72, -0.35),
    restY: 0.72,
  },
  {
    id: "parser",
    index: 4,
    code: "L4",
    label: "Lexer & SQL parser",
    detail: "Single-statement tokenization and recursive-descent AST construction.",
    source: "crates/engine/src/parser.rs",
    anchorLocal: new Vector3(-2.22, 1.24, -0.58),
    restY: 1.22,
  },
];

const MODE_CONFIG = {
  overview: {
    offsets: [0, 0, 0, 0, 0],
    camAngleY: 0.0,
    camElev: 0.0,
    focusLayer: -1,
    signalColor: 0x62c7d5,
    accentIntensity: 0.55,
    caption: "Five actual RustDB stages from SQL parse to single-file snapshot.",
  },
  query: {
    offsets: [-0.08, -0.02, 0.18, 0.24, 0.28],
    camAngleY: 0.16,
    camElev: 0.12,
    focusLayer: 2,
    signalColor: 0x62c7d5,
    accentIntensity: 0.92,
    caption: "PrimaryKeyIndexScan routes id = 2 through the rebuilt PK hash map to the copper row.",
  },
  storage: {
    offsets: [-0.14, 0.34, 0.56, 0.74, 0.88],
    camAngleY: -0.22,
    camElev: -0.14,
    focusLayer: 0,
    signalColor: 0xff7849,
    accentIntensity: 0.85,
    caption: "RUSTDB01 v1 writes a complete synced temp file, then atomically renames under .lock.",
  },
  integrity: {
    offsets: [-0.12, -0.08, 0.04, 0.34, 0.44],
    camAngleY: 0.1,
    camElev: 0.06,
    focusLayer: 3,
    signalColor: 0xff8585,
    accentIntensity: 1.0,
    caption: "Duplicate PRIMARY KEY rejected at the constraint bridge; storage plinth stays untouched.",
  },
};

const THEME_PALETTES = {
  dark: {
    graphiteBody: 0x1b1f26,
    graphiteTop: 0x282e38,
    machinedEdge: 0x4b5563,
    titaniumRod: 0x6c7788,
    ceramicDeck: 0x222730,
    cellNeutral: 0x2d3440,
    cellStripe: 0x5d697a,
    copper: 0xd96d43,
    copperBright: 0xff8557,
    signal: 0x62c7d5,
    reject: 0xff7a7a,
    keyColor: 0xfff0dc,
    keyIntensity: 2.75,
    fillColor: 0xb7d9f0,
    fillIntensity: 1.25,
    rimColor: 0x9de4ee,
    rimIntensity: 2.1,
    hemiSky: 0x8ea4be,
    hemiGround: 0x101318,
    hemiIntensity: 0.85,
    envIntensity: 0.88,
    exposure: 1.18,
    shadowOpacity: 0.62,
  },
  light: {
    graphiteBody: 0x242932,
    graphiteTop: 0x333a45,
    machinedEdge: 0x5c6675,
    titaniumRod: 0x7c8696,
    ceramicDeck: 0x2b313c,
    cellNeutral: 0x38404d,
    cellStripe: 0x808c9d,
    copper: 0xc2542b,
    copperBright: 0xe66a3c,
    signal: 0x1e8fa3,
    reject: 0xc73640,
    keyColor: 0xfff7ed,
    keyIntensity: 3.1,
    fillColor: 0xd6e6f5,
    fillIntensity: 1.65,
    rimColor: 0xffd5bc,
    rimIntensity: 1.6,
    hemiSky: 0xf4f2ec,
    hemiGround: 0x4b515c,
    hemiIntensity: 1.25,
    envIntensity: 0.95,
    exposure: 1.16,
    shadowOpacity: 0.28,
  },
};

function makeOctagonPlateShape(width, depth, chamfer) {
  const hw = width / 2;
  const hd = depth / 2;
  const c = chamfer;
  const s = new Shape();
  s.moveTo(-hw + c, -hd);
  s.lineTo(hw - c, -hd);
  s.lineTo(hw, -hd + c);
  s.lineTo(hw, hd - c);
  s.lineTo(hw - c, hd);
  s.lineTo(-hw + c, hd);
  s.lineTo(-hw, hd - c);
  s.lineTo(-hw, -hd + c);
  s.closePath();
  return s;
}

function makeFrameShape(outerW, outerD, outerC, innerW, innerD, innerC) {
  const outer = makeOctagonPlateShape(outerW, outerD, outerC);
  const hw = innerW / 2;
  const hd = innerD / 2;
  const c = innerC;
  const hole = new Shape();
  hole.moveTo(-hw + c, -hd);
  hole.lineTo(-hw, -hd + c);
  hole.lineTo(-hw, hd - c);
  hole.lineTo(-hw + c, hd);
  hole.lineTo(hw - c, hd);
  hole.lineTo(hw, hd - c);
  hole.lineTo(hw, -hd + c);
  hole.lineTo(hw - c, -hd);
  hole.closePath();
  outer.holes.push(hole);
  return outer;
}

function makeContactShadowTexture() {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.48);
  grad.addColorStop(0, "rgba(0, 0, 0, 0.85)");
  grad.addColorStop(0.42, "rgba(0, 0, 0, 0.42)");
  grad.addColorStop(0.75, "rgba(0, 0, 0, 0.12)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function makeEngravedDeckTexture() {
  const w = 512;
  const h = 352;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#222730";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(130, 148, 170, 0.14)";
  ctx.lineWidth = 1;
  // Precision datum border & calibration ticks (metrology motif, not a dense graph-paper grid)
  ctx.strokeRect(14, 14, w - 28, h - 28);
  ctx.strokeRect(22, 22, w - 44, h - 44);
  for (let i = 0; i <= 12; i++) {
    const x = 36 + (i * (w - 72)) / 12;
    ctx.beginPath();
    ctx.moveTo(x, 14);
    ctx.lineTo(x, 22);
    ctx.moveTo(x, h - 22);
    ctx.lineTo(x, h - 14);
    ctx.stroke();
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function tagLayer(group, layerIndex) {
  group.userData.layerIndex = layerIndex;
  group.traverse((child) => {
    child.userData.layerIndex = layerIndex;
  });
}

export function createDataCoreScene(canvas, context, { theme = "dark", framedOffsetX = 0 } = {}) {
  const isMobile = window.matchMedia("(max-width: 767px)").matches;
  const renderer = new WebGLRenderer({
    canvas,
    context,
    alpha: true,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
  renderer.shadowMap.enabled = !isMobile;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const envRenderTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRenderTarget.texture;

  const camera = new PerspectiveCamera(31, 1, 0.2, 45);
  const baseTarget = new Vector3(framedOffsetX, 0.04, 0);
  const baseRadius = 11.45;
  const baseAzimuth = 0.72;
  const basePolar = 1.03;

  // Studio 3-point lighting rig
  const hemi = new HemisphereLight(0x8ea4be, 0x101318, 0.85);
  const keyLight = new DirectionalLight(0xfff0dc, 2.75);
  keyLight.position.set(-5.8, 9.5, 6.8);
  if (!isMobile) {
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 24;
    keyLight.shadow.camera.left = -4.5;
    keyLight.shadow.camera.right = 4.5;
    keyLight.shadow.camera.top = 4.5;
    keyLight.shadow.camera.bottom = -4.5;
    keyLight.shadow.bias = -0.0006;
    keyLight.shadow.normalBias = 0.025;
  }
  const fillLight = new DirectionalLight(0xb7d9f0, 1.25);
  fillLight.position.set(7.0, 3.8, 4.6);
  const rimLight = new DirectionalLight(0x9de4ee, 2.1);
  rimLight.position.set(2.4, 6.6, -7.2);
  scene.add(hemi, keyLight, fillLight, rimLight);

  const root = new Group();
  scene.add(root);

  // Track resources for explicit disposal
  const geometries = [];
  const materials = [];
  const textures = [];
  const trackGeo = (g) => { geometries.push(g); return g; };
  const trackMat = (m) => { materials.push(m); return m; };
  const trackTex = (t) => { textures.push(t); return t; };

  // Shared PBR Materials
  const deckTex = trackTex(makeEngravedDeckTexture());
  const shadowTex = trackTex(makeContactShadowTexture());

  const matGraphite = trackMat(new MeshStandardMaterial({
    color: 0x1b1f26,
    roughness: 0.46,
    metalness: 0.78,
  }));
  const matGraphiteTop = trackMat(new MeshStandardMaterial({
    color: 0x282e38,
    roughness: 0.42,
    metalness: 0.72,
  }));
  const matEdgeMetal = trackMat(new MeshStandardMaterial({
    color: 0x4b5563,
    roughness: 0.28,
    metalness: 0.9,
  }));
  const matTitanium = trackMat(new MeshStandardMaterial({
    color: 0x6c7788,
    roughness: 0.26,
    metalness: 0.92,
  }));
  const matCeramic = trackMat(new MeshStandardMaterial({
    color: 0x222730,
    map: deckTex,
    roughness: 0.74,
    metalness: 0.14,
  }));
  const matCopper = trackMat(new MeshPhysicalMaterial({
    color: 0xd96d43,
    roughness: 0.30,
    metalness: 0.86,
    clearcoat: 0.18,
    clearcoatRoughness: 0.35,
  }));
  const matCopperAccent = trackMat(new MeshStandardMaterial({
    color: 0xff8557,
    emissive: new Color(0xd96d43),
    emissiveIntensity: 0.35,
    roughness: 0.28,
    metalness: 0.82,
  }));
  const matSignal = trackMat(new MeshStandardMaterial({
    color: 0x62c7d5,
    emissive: new Color(0x62c7d5),
    emissiveIntensity: 0.95,
    roughness: 0.2,
    metalness: 0.35,
  }));
  const matReject = trackMat(new MeshStandardMaterial({
    color: 0xff7a7a,
    emissive: new Color(0xff5a5a),
    emissiveIntensity: 0.0,
    roughness: 0.28,
    metalness: 0.55,
  }));
  const matShadow = trackMat(new MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  }));

  // Grounded soft contact shadow plane
  const shadowPlane = new Mesh(trackGeo(new PlaneGeometry(7.2, 5.4)), matShadow);
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.set(0, -1.32, 0);
  root.add(shadowPlane);

  // Four precision titanium corner alignment rods spanning the architectural stack
  const rodGeo = trackGeo(new CylinderGeometry(0.032, 0.032, 2.52, 12));
  const collarGeo = trackGeo(new CylinderGeometry(0.068, 0.068, 0.055, 16));
  const rodPositions = [
    [-2.04, -1.26],
    [2.04, -1.26],
    [-2.04, 1.26],
    [2.04, 1.26],
  ];
  const rodsGroup = new Group();
  for (const [rx, rz] of rodPositions) {
    const rod = new Mesh(rodGeo, matTitanium);
    rod.position.set(rx, 0.06, rz);
    rodsGroup.add(rod);
    for (const cy of [-1.06, 1.22]) {
      const collar = new Mesh(collarGeo, matEdgeMetal);
      collar.position.set(rx, cy, rz);
      rodsGroup.add(collar);
    }
  }
  root.add(rodsGroup);

  const layers = [];
  const tempMatrix = new Matrix4();

  // =========================================================================
  // L0: RUSTDB01 v1 Single-File Snapshot Plinth (codec.rs + storage.rs)
  // =========================================================================
  const l0 = new Group();
  const plinthShape = makeOctagonPlateShape(4.64, 3.16, 0.24);
  const plinthGeo = trackGeo(new ExtrudeGeometry(plinthShape, {
    depth: 0.22,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.045,
    bevelSegments: 3,
  }));
  plinthGeo.rotateX(Math.PI / 2);
  plinthGeo.translate(0, 0.11, 0);
  const plinthMesh = new Mesh(plinthGeo, matGraphite);
  plinthMesh.castShadow = !isMobile;
  plinthMesh.receiveShadow = !isMobile;
  l0.add(plinthMesh);

  // Recessed machined top collar plate on plinth
  const plinthTopGeo = trackGeo(new RoundedBoxGeometry(4.12, 0.04, 2.66, 3, 0.015));
  const plinthTop = new Mesh(plinthTopGeo, matGraphiteTop);
  plinthTop.position.set(0, 0.16, 0);
  plinthTop.receiveShadow = !isMobile;
  l0.add(plinthTop);

  // Front 20-byte RUSTDB01 header register: 8B magic (copper), 2B ver, 2B flags, 8B len
  const headerBayGeo = trackGeo(new RoundedBoxGeometry(0.145, 0.075, 0.06, 2, 0.012));
  const headerBays = new InstancedMesh(headerBayGeo, trackMat(new MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.34,
    metalness: 0.82,
  })), 20);
  const headerColorMagic = new Color(0xd96d43);
  const headerColorMeta = new Color(0x62c7d5);
  const headerColorLen = new Color(0x6e7b8e);
  for (let b = 0; b < 20; b++) {
    const bx = -1.78 + b * 0.187;
    tempMatrix.makeTranslation(bx, 0.02, 1.59);
    headerBays.setMatrixAt(b, tempMatrix);
    headerBays.setColorAt(b, b < 8 ? headerColorMagic : b < 12 ? headerColorMeta : headerColorLen);
  }
  headerBays.instanceMatrix.needsUpdate = true;
  headerBays.instanceColor.needsUpdate = true;
  l0.add(headerBays);

  // Advisory .lock detent block on the right-front chamfer
  const lockHousing = new Mesh(trackGeo(new RoundedBoxGeometry(0.34, 0.12, 0.24, 3, 0.02)), matEdgeMetal);
  lockHousing.position.set(1.94, 0.12, 1.24);
  const lockPin = new Mesh(trackGeo(new CylinderGeometry(0.062, 0.062, 0.16, 18)), matCopperAccent);
  lockPin.position.set(1.94, 0.17, 1.24);
  l0.add(lockHousing, lockPin);

  tagLayer(l0, 0);
  root.add(l0);
  layers.push(l0);

  // =========================================================================
  // L1: Table Record Deck (catalog.rs: 4 rows x 6 typed field cells)
  // =========================================================================
  const l1 = new Group();
  const deckShape = makeOctagonPlateShape(4.42, 2.94, 0.20);
  const deckGeo = trackGeo(new ExtrudeGeometry(deckShape, {
    depth: 0.14,
    bevelEnabled: true,
    bevelThickness: 0.032,
    bevelSize: 0.032,
    bevelSegments: 3,
  }));
  deckGeo.rotateX(Math.PI / 2);
  deckGeo.translate(0, 0.07, 0);
  const deckMesh = new Mesh(deckGeo, matGraphiteTop);
  deckMesh.castShadow = !isMobile;
  deckMesh.receiveShadow = !isMobile;
  l1.add(deckMesh);

  // Ceramic-slate inner recess surface
  const ceramicInset = new Mesh(trackGeo(new RoundedBoxGeometry(3.86, 0.028, 2.42, 2, 0.01)), matCeramic);
  ceramicInset.position.set(0, 0.098, 0);
  ceramicInset.receiveShadow = !isMobile;
  l1.add(ceramicInset);

  // Instanced beveled record cells (4 rows x 6 columns)
  const ROWS = 4;
  const COLS = 6;
  const cellGeo = trackGeo(new RoundedBoxGeometry(0.51, 0.056, 0.42, 3, 0.016));
  const cellMat = trackMat(new MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.64,
  }));
  const cells = new InstancedMesh(cellGeo, cellMat, ROWS * COLS);
  cells.castShadow = !isMobile;
  cells.receiveShadow = !isMobile;

  const grooveGeo = trackGeo(new RoundedBoxGeometry(0.24, 0.012, 0.042, 2, 0.005));
  const grooveMat = trackMat(new MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.3,
    metalness: 0.85,
  }));
  const grooves = new InstancedMesh(grooveGeo, grooveMat, ROWS * COLS);

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const idx = r * COLS + c;
      const cx = (c - (COLS - 1) / 2) * 0.59;
      const cz = (r - (ROWS - 1) / 2) * 0.52;
      tempMatrix.makeTranslation(cx, 0.132, cz);
      cells.setMatrixAt(idx, tempMatrix);
      tempMatrix.makeTranslation(cx - 0.09, 0.163, cz + 0.09);
      grooves.setMatrixAt(idx, tempMatrix);
    }
  }
  cells.instanceMatrix.needsUpdate = true;
  grooves.instanceMatrix.needsUpdate = true;
  l1.add(cells, grooves);

  // Row-index rail along left edge of record deck (PK column indicator)
  const pkRail = new Mesh(trackGeo(new RoundedBoxGeometry(0.08, 0.072, 2.04, 2, 0.015)), matCopper);
  pkRail.position.set(-1.86, 0.132, 0);
  l1.add(pkRail);

  tagLayer(l1, 1);
  root.add(l1);
  layers.push(l1);

  // =========================================================================
  // L2: In-Memory Primary-Key Hash Index Frame (open architectural aperture!)
  // =========================================================================
  const l2 = new Group();
  const indexFrameShape = makeFrameShape(4.36, 2.88, 0.22, 3.24, 1.82, 0.12);
  const indexFrameGeo = trackGeo(new ExtrudeGeometry(indexFrameShape, {
    depth: 0.12,
    bevelEnabled: true,
    bevelThickness: 0.028,
    bevelSize: 0.028,
    bevelSegments: 3,
  }));
  indexFrameGeo.rotateX(Math.PI / 2);
  indexFrameGeo.translate(0, 0.06, 0);
  const indexFrame = new Mesh(indexFrameGeo, matGraphite);
  indexFrame.castShadow = !isMobile;
  indexFrame.receiveShadow = !isMobile;
  l2.add(indexFrame);

  // Machined copper hash-bus bar spanning the aperture
  const busBar = new Mesh(trackGeo(new RoundedBoxGeometry(3.48, 0.048, 0.13, 3, 0.015)), matCopper);
  busBar.position.set(0, 0.06, -0.26);
  l2.add(busBar);

  // 8 precision hash-bucket fins mounted along the bus bar
  const bucketGeo = trackGeo(new RoundedBoxGeometry(0.24, 0.095, 0.34, 3, 0.016));
  const bucketMat = trackMat(new MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.32,
    metalness: 0.85,
  }));
  const buckets = new InstancedMesh(bucketGeo, bucketMat, 8);
  for (let b = 0; b < 8; b++) {
    const bx = (b - 3.5) * 0.42;
    tempMatrix.makeTranslation(bx, 0.072, -0.26);
    buckets.setMatrixAt(b, tempMatrix);
  }
  buckets.instanceMatrix.needsUpdate = true;
  l2.add(buckets);

  // Fine calibration pointer rail crossing from active bucket (#2) toward target row
  const indexGuide = new Mesh(trackGeo(new RoundedBoxGeometry(0.055, 0.025, 1.02, 2, 0.008)), matSignal);
  indexGuide.position.set(-0.63, 0.065, 0.24);
  l2.add(indexGuide);

  tagLayer(l2, 2);
  root.add(l2);
  layers.push(l2);

  // =========================================================================
  // L3: AST Validation & Constraint Gate Bridge (validate.rs)
  // =========================================================================
  const l3 = new Group();
  const bridgeFrameShape = makeFrameShape(4.06, 2.18, 0.18, 3.32, 1.38, 0.10);
  const bridgeGeo = trackGeo(new ExtrudeGeometry(bridgeFrameShape, {
    depth: 0.10,
    bevelEnabled: true,
    bevelThickness: 0.024,
    bevelSize: 0.024,
    bevelSegments: 3,
  }));
  bridgeGeo.rotateX(Math.PI / 2);
  bridgeGeo.translate(0, 0.05, 0);
  const bridgeMesh = new Mesh(bridgeGeo, matGraphiteTop);
  bridgeMesh.castShadow = !isMobile;
  l3.add(bridgeMesh);

  // Three distinct constraint gate modules: PK, NOT NULL, TYPE
  const gateHousingGeo = trackGeo(new RoundedBoxGeometry(0.86, 0.145, 0.56, 3, 0.025));
  const gateRailGeo = trackGeo(new RoundedBoxGeometry(0.66, 0.026, 0.08, 2, 0.008));
  const gatePositions = [-1.06, 0, 1.06];
  const gateIndicators = [];
  gatePositions.forEach((gx, gi) => {
    const gate = new Mesh(gateHousingGeo, gi === 0 ? matEdgeMetal : matGraphite);
    gate.position.set(gx, 0.085, 0);
    gate.castShadow = !isMobile;
    l3.add(gate);

    const indicatorMat = gi === 0 ? matReject : gi === 1 ? matCopperAccent : matSignal;
    const rail = new Mesh(gateRailGeo, indicatorMat);
    rail.position.set(gx, 0.168, 0.14);
    l3.add(rail);
    gateIndicators.push(rail);
  });

  // Cross-spar connecting gates
  const spar = new Mesh(trackGeo(new RoundedBoxGeometry(3.48, 0.04, 0.12, 2, 0.01)), matTitanium);
  spar.position.set(0, 0.05, 0);
  l3.add(spar);

  tagLayer(l3, 3);
  root.add(l3);
  layers.push(l3);

  // =========================================================================
  // L4: SQL Lexer & Recursive-Descent Parser Intake Rail (lexer.rs / parser.rs)
  // =========================================================================
  const l4 = new Group();
  const intakeBody = new Mesh(trackGeo(new RoundedBoxGeometry(3.46, 0.14, 0.86, 4, 0.032)), matGraphite);
  intakeBody.castShadow = !isMobile;
  l4.add(intakeBody);

  // Machined bevel crown
  const intakeCrown = new Mesh(trackGeo(new RoundedBoxGeometry(3.14, 0.045, 0.56, 3, 0.014)), matEdgeMetal);
  intakeCrown.position.set(0, 0.085, 0);
  l4.add(intakeCrown);

  // 9 precision token prisms along the intake edge
  const tokenGeo = trackGeo(new RoundedBoxGeometry(0.22, 0.042, 0.14, 2, 0.01));
  const tokenMat = trackMat(new MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.25,
    metalness: 0.82,
  }));
  const tokens = new InstancedMesh(tokenGeo, tokenMat, 9);
  for (let t = 0; t < 9; t++) {
    const tx = (t - 4) * 0.31;
    tempMatrix.makeTranslation(tx, 0.115, 0.16);
    tokens.setMatrixAt(t, tempMatrix);
  }
  tokens.instanceMatrix.needsUpdate = true;
  l4.add(tokens);

  tagLayer(l4, 4);
  root.add(l4);
  layers.push(l4);

  // =========================================================================
  // Calibrated Signal Fiber & Traveling Execution Pulse
  // =========================================================================
  const signalPts = [
    new Vector3(-1.55, 1.32, 0.24),
    new Vector3(-1.06, 0.86, 0.14),
    new Vector3(-0.63, 0.22, -0.26),
    new Vector3(-0.63, -0.32, -0.26),
    new Vector3(0.29, -0.32, -0.26),
  ];
  const fiberCurve = new CatmullRomCurve3(signalPts, false, "catmullrom", 0.12);
  const fiberGeo = trackGeo(new TubeGeometry(fiberCurve, 44, 0.016, 8, false));
  const fiberMat = trackMat(new MeshBasicMaterial({
    color: 0x62c7d5,
    transparent: true,
    opacity: 0.52,
  }));
  const fiberMesh = new Mesh(fiberGeo, fiberMat);
  root.add(fiberMesh);

  // Calibrated prism marker traveling along the pipeline (not a glowing polka-dot sphere!)
  const pulseMesh = new Mesh(
    trackGeo(new RoundedBoxGeometry(0.11, 0.075, 0.11, 2, 0.018)),
    trackMat(new MeshStandardMaterial({
      color: 0x62c7d5,
      emissive: new Color(0x62c7d5),
      emissiveIntensity: 1.4,
      roughness: 0.15,
      metalness: 0.4,
    }))
  );
  root.add(pulseMesh);

  // Vertical laser drop from PK bucket to target copper record
  const dropGeo = trackGeo(new BufferGeometry());
  const dropPos = new Float32BufferAttribute(new Float32Array(6), 3);
  dropGeo.setAttribute("position", dropPos);
  const dropMat = trackMat(new LineBasicMaterial({
    color: 0x62c7d5,
    transparent: true,
    opacity: 0.72,
  }));
  const dropLine = new Line(dropGeo, dropMat);
  dropLine.frustumCulled = false;
  root.add(dropLine);

  // Pre-allocated state & scratch objects (zero per-frame allocations)
  const paletteColorA = new Color();
  const paletteColorB = new Color();
  const scratchColor = new Color();
  const projVec = new Vector3();
  const raycaster = new Raycaster();
  const rayPointer = new Vector2();

  let currentTheme = theme === "light" ? "light" : "dark";
  let currentMode = "overview";
  let selectedLayer = -1;
  let hoveredLayer = -1;
  const currentOffsets = [0, 0, 0, 0, 0];
  let curAzimuth = baseAzimuth;
  let curPolar = basePolar;
  let curSignalColor = new Color(THEME_PALETTES[currentTheme].signal);
  let viewportW = 1;
  let viewportH = 1;

  function applyTheme(nextTheme) {
    currentTheme = nextTheme === "light" ? "light" : "dark";
    const p = THEME_PALETTES[currentTheme];
    matGraphite.color.setHex(p.graphiteBody);
    matGraphiteTop.color.setHex(p.graphiteTop);
    matEdgeMetal.color.setHex(p.machinedEdge);
    matTitanium.color.setHex(p.titaniumRod);
    matCeramic.color.setHex(p.ceramicDeck);
    matCopper.color.setHex(p.copper);
    matCopperAccent.color.setHex(p.copperBright);
    matCopperAccent.emissive.setHex(p.copper);
    matSignal.color.setHex(p.signal);
    matSignal.emissive.setHex(p.signal);
    matReject.color.setHex(p.reject);
    matReject.emissive.setHex(p.reject);
    matShadow.opacity = p.shadowOpacity;

    keyLight.color.setHex(p.keyColor);
    keyLight.intensity = p.keyIntensity;
    fillLight.color.setHex(p.fillColor);
    fillLight.intensity = p.fillIntensity;
    rimLight.color.setHex(p.rimColor);
    rimLight.intensity = p.rimIntensity;
    hemi.color.setHex(p.hemiSky);
    hemi.groundColor.setHex(p.hemiGround);
    hemi.intensity = p.hemiIntensity;
    scene.environmentIntensity = p.envIntensity;
    renderer.toneMappingExposure = p.exposure;
  }

  applyTheme(currentTheme);

  function resize(width, height) {
    viewportW = Math.max(1, width);
    viewportH = Math.max(1, height);
    camera.aspect = viewportW / viewportH;
    // Keep the machined core occupying ~66–74% of stage width/height across aspect ratios
    const compactFactor = viewportW < 520 ? 0.94 : 1.0;
    const aspectScale = camera.aspect < 1.15 ? 1.12 / Math.max(camera.aspect, 0.78) : 1.0;
    camera.fov = Math.min(38, Math.max(27, 29.5 * aspectScale * compactFactor));
    camera.updateProjectionMatrix();
    renderer.setSize(viewportW, viewportH, false);
  }

  function setMode(mode) {
    if (MODE_CONFIG[mode]) {
      currentMode = mode;
      selectedLayer = MODE_CONFIG[mode].focusLayer;
    }
  }

  function setSelectedLayer(idx) {
    selectedLayer = idx >= 0 && idx < LAYER_SPECS.length ? idx : -1;
  }

  function pickLayer(normX, normY) {
    rayPointer.set(normX, normY);
    raycaster.setFromCamera(rayPointer, camera);
    const hits = raycaster.intersectObjects(layers, true);
    if (!hits.length) return -1;
    const idx = hits[0].object.userData.layerIndex;
    return typeof idx === "number" ? idx : -1;
  }

  function setHoveredLayer(idx) {
    hoveredLayer = idx;
  }

  function getProjectedAnchors() {
    const out = [];
    for (let i = 0; i < LAYER_SPECS.length; i++) {
      const spec = LAYER_SPECS[i];
      const layer = layers[i];
      projVec.copy(spec.anchorLocal);
      projVec.y = layer.position.y + 0.08;
      projVec.applyMatrix4(root.matrixWorld);
      projVec.project(camera);
      const x = (projVec.x * 0.5 + 0.5) * viewportW;
      const y = (-projVec.y * 0.5 + 0.5) * viewportH;
      out.push({
        id: spec.id,
        index: i,
        code: spec.code,
        label: spec.label,
        x,
        y,
        active: selectedLayer === i || hoveredLayer === i,
      });
    }
    return out;
  }

  function draw(seconds, blend, pointer = { x: 0, y: 0 }, { settleProgress = 1 } = {}) {
    const cfg = MODE_CONFIG[currentMode] || MODE_CONFIG.overview;
    const p = THEME_PALETTES[currentTheme];

    // Smooth camera orbit: restrained ±2° slow oscillation + damped ±2.5° pointer parallax
    const settleAngle = (1 - settleProgress) * 0.088; // subtle +5 deg settle on load
    const idleYaw = Math.sin(seconds * 0.39) * 0.036; // ~16s period, ±2 deg
    const targetAz = baseAzimuth + cfg.camAngleY + idleYaw + pointer.x * 0.052 + settleAngle;
    const targetPol = basePolar + cfg.camElev * 0.16 - pointer.y * 0.038;

    curAzimuth += (targetAz - curAzimuth) * blend;
    curPolar += (targetPol - curPolar) * blend;

    const r = baseRadius;
    camera.position.set(
      baseTarget.x + r * Math.sin(curPolar) * Math.sin(curAzimuth),
      baseTarget.y + r * Math.cos(curPolar),
      baseTarget.z + r * Math.sin(curPolar) * Math.cos(curAzimuth)
    );
    camera.lookAt(baseTarget);

    // Layer elevation choreography (focused layer lifts cleanly by ~0.32u)
    for (let i = 0; i < layers.length; i++) {
      let targetOff = cfg.offsets[i];
      if (selectedLayer === i) targetOff += 0.24;
      else if (hoveredLayer === i) targetOff += 0.10;
      currentOffsets[i] += (targetOff - currentOffsets[i]) * blend;
      layers[i].position.y = LAYER_SPECS[i].restY + currentOffsets[i];
    }

    // Signal tint interpolation
    paletteColorA.setHex(
      currentMode === "integrity"
        ? p.reject
        : currentMode === "storage"
          ? p.copperBright
          : p.signal
    );
    curSignalColor.lerp(paletteColorA, blend);
    fiberMat.color.copy(curSignalColor);
    dropMat.color.copy(curSignalColor);
    pulseMesh.material.color.copy(curSignalColor);
    pulseMesh.material.emissive.copy(curSignalColor);
    matSignal.color.copy(curSignalColor);
    matSignal.emissive.copy(curSignalColor);
    matReject.emissiveIntensity = currentMode === "integrity"
      ? 0.72 + 0.28 * Math.sin(seconds * 4.2)
      : 0.08;
    matCopperAccent.emissiveIntensity = currentMode === "storage"
      ? 0.68 + 0.22 * Math.sin(seconds * 2.8)
      : 0.28;

    // Update record cells: row 1 is the matched copper record (id = 2)
    paletteColorA.setHex(p.cellNeutral);
    paletteColorB.setHex(p.copper);
    const wave = (seconds * 0.42) % 1;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const idx = r * COLS + c;
        const isMatchedRow = r === 1;
        const isTargetCell = r === 1 && c === 1;
        let mix = 0;
        if (currentMode === "integrity") {
          mix = isMatchedRow ? 0.35 : 0.0;
        } else if (currentMode === "storage") {
          const sweep = Math.max(0, 1 - Math.abs((r * 6 + c) / 23 - wave) * 3.5);
          mix = isMatchedRow ? 0.82 : sweep * 0.24;
        } else {
          const colScan = currentMode === "query"
            ? (isTargetCell ? 1.0 : isMatchedRow ? 0.78 : 0.0)
            : (isMatchedRow ? 0.72 : 0.04);
          mix = colScan;
        }
        scratchColor.copy(paletteColorA).lerp(paletteColorB, mix);
        if (currentMode === "query" && isTargetCell) {
          scratchColor.lerp(curSignalColor, 0.26);
        }
        cells.setColorAt(idx, scratchColor);
        scratchColor.setHex(p.cellStripe).lerp(
          isMatchedRow ? paletteColorB : curSignalColor,
          isMatchedRow ? 0.65 : mix * 0.6
        );
        grooves.setColorAt(idx, scratchColor);
      }
    }
    cells.instanceColor.needsUpdate = true;
    grooves.instanceColor.needsUpdate = true;

    // Update PK hash-bucket fins (bucket 2 lights up on Query)
    for (let b = 0; b < 8; b++) {
      const isHit = b === 2;
      scratchColor.setHex(p.machinedEdge);
      if (isHit) {
        scratchColor.lerp(currentMode === "query" ? curSignalColor : paletteColorB, currentMode === "query" ? 0.88 : 0.55);
      }
      buckets.setColorAt(b, scratchColor);
    }
    buckets.instanceColor.needsUpdate = true;

    // Update SQL intake token prisms
    for (let t = 0; t < 9; t++) {
      const phase = ((seconds * 0.65 - t * 0.08) % 1 + 1) % 1;
      const lit = Math.max(0, 1 - Math.abs(phase - 0.5) * 4.5);
      scratchColor.setHex(p.machinedEdge).lerp(curSignalColor, lit * 0.72);
      tokens.setColorAt(t, scratchColor);
    }
    tokens.instanceColor.needsUpdate = true;

    // Update traveling execution pulse along the calibrated fiber
    let progress = (seconds * 0.36) % 1;
    if (currentMode === "integrity") {
      // Bounces back at the L3 PK constraint gate (never reaches L1/L0!)
      const bounce = Math.sin(progress * Math.PI);
      progress = bounce * 0.26;
    } else if (currentMode === "storage") {
      progress = 0.45 + progress * 0.55;
    }
    fiberCurve.getPoint(Math.min(0.999, Math.max(0.001, progress)), projVec);
    pulseMesh.position.copy(projVec);
    pulseMesh.position.y += currentOffsets[2] * 0.45;
    pulseMesh.rotation.y = seconds * 0.9;

    // Update vertical drop beam from PK hash bucket (#2) to copper record cell
    dropPos.setXYZ(0, -0.63, layers[2].position.y + 0.05, -0.26);
    dropPos.setXYZ(1, -0.63, layers[1].position.y + 0.16, -0.26);
    dropPos.needsUpdate = true;
    dropMat.opacity = currentMode === "integrity" ? 0.14 : currentMode === "query" ? 0.92 : 0.46;
    fiberMat.opacity = currentMode === "storage" ? 0.32 : 0.58;

    root.updateMatrixWorld(true);
    renderer.render(scene, camera);
  }

  function dispose() {
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
    envRenderTarget.dispose();
    pmrem.dispose();
    renderer.dispose();
  }

  return {
    resize,
    draw,
    setMode,
    setSelectedLayer,
    setHoveredLayer,
    pickLayer,
    applyTheme,
    getProjectedAnchors,
    dispose,
    getCaption: () => (MODE_CONFIG[currentMode] || MODE_CONFIG.overview).caption,
  };
}
