import {
  ACESFilmicToneMapping, AmbientLight, BoxGeometry, BufferGeometry, Color,
  DirectionalLight, EdgesGeometry, Float32BufferAttribute, Group, InstancedMesh,
  Line, LineBasicMaterial, LineLoop, LineSegments, Matrix4, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, OrthographicCamera, Points, PointsMaterial, Scene,
  SphereGeometry, Vector3, WebGLRenderer,
} from "three";

const MODES = {
  query: { accent: new Color(0xffa86d), spacing: 0.39, turn: 0, sweep: 0.46 },
  plan: { accent: new Color(0x79e4db), spacing: 0.61, turn: 0.21, sweep: 0.63 },
  error: { accent: new Color(0xff8178), spacing: 0.31, turn: -0.16, sweep: 0.51 },
};
const COLUMNS = 6;
const ROWS = 4;
const CELL_X = 0.45;
const CELL_Z = 0.38;
const BOARD_COLORS = [0x23393c, 0x31454a, 0x2d4048, 0x435954];

function polyline(points, material, closed = false) {
  const geometry = new BufferGeometry().setFromPoints(points.map((p) => new Vector3(...p)));
  return closed ? new LineLoop(geometry, material) : new Line(geometry, material);
}

function makeBoards(root) {
  const plateGeometry = new BoxGeometry(3.04, 0.15, 1.95);
  const edgeGeometry = new EdgesGeometry(plateGeometry);
  const edgeMaterial = new LineBasicMaterial({ color: 0xa7bbb1, transparent: true, opacity: 0.42 });
  const socketGeometry = new BoxGeometry(0.108, 0.036, 0.035);
  const socketMaterial = new MeshStandardMaterial({ color: 0x8a9a8e, roughness: 0.34, metalness: 0.56 });
  const matrix = new Matrix4();
  return BOARD_COLORS.map((color, index) => {
    const layer = new Group();
    const plateMaterial = new MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.26 });
    layer.add(new Mesh(plateGeometry, plateMaterial), new LineSegments(edgeGeometry, edgeMaterial));
    const sockets = new InstancedMesh(socketGeometry, socketMaterial, 13);
    for (let i = 0; i < sockets.count; i++) {
      sockets.setMatrixAt(i, matrix.makeTranslation((i - 6) * 0.205, -0.025, 0.985));
    }
    layer.add(sockets);
    const trace = new LineBasicMaterial({ color: 0xc49f72, transparent: true, opacity: 0.34 });
    layer.add(polyline([[-1.42, 0.08, -0.86], [1.42, 0.08, -0.86], [1.42, 0.08, 0.86], [-1.42, 0.08, 0.86]], trace, true));
    if (index < BOARD_COLORS.length - 1) {
      const lanes = [0.31, 0.53, 0.69].map((z) =>
        polyline([[-1.39, 0.082, z], [-0.87, 0.082, z], [-0.58, 0.082, z - 0.18], [1.36, 0.082, z - 0.18]], trace));
      layer.add(...lanes);
    }
    root.add(layer);
    return layer;
  });
}

function makeTable(board) {
  const cellMaterial = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.48, metalness: 0.15 });
  const cells = new InstancedMesh(new BoxGeometry(0.398, 0.04, 0.318), cellMaterial, COLUMNS * ROWS);
  const stripeMaterial = new MeshBasicMaterial({ color: 0xffffff });
  const stripes = new InstancedMesh(new BoxGeometry(0.166, 0.009, 0.026), stripeMaterial, COLUMNS * ROWS);
  const matrix = new Matrix4();
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLUMNS; col++) {
      const i = row * COLUMNS + col;
      const x = (col - (COLUMNS - 1) / 2) * CELL_X;
      const z = (row - (ROWS - 1) / 2) * CELL_Z;
      cells.setMatrixAt(i, matrix.makeTranslation(x, 0.102, z));
      stripes.setMatrixAt(i, matrix.makeTranslation(x - 0.07, 0.127, z + 0.058));
    }
  }
  board.add(cells, stripes);
  return { cells, stripes };
}

function makeOrbits(root) {
  const material = new LineBasicMaterial({ color: 0x86a4a2, transparent: true, opacity: 0.32 });
  const points = [];
  for (const radius of [1.98, 2.14]) {
    const ring = Array.from({ length: 100 }, (_, i) => {
      const a = i / 100 * Math.PI * 2;
      return [radius * Math.cos(a), -1.08, radius * 0.76 * Math.sin(a)];
    });
    root.add(polyline(ring, material, true));
    for (let i = 0; i < 32; i++) {
      const a = i / 32 * Math.PI * 2;
      points.push(new Vector3(radius * Math.cos(a), -1.07, radius * 0.76 * Math.sin(a)));
    }
  }
  root.add(new Points(new BufferGeometry().setFromPoints(points), new PointsMaterial({ color: 0x91aaa2, size: 0.027 })));
}

function makeSignals(root) {
  const glow = new MeshBasicMaterial({ color: 0xffac79 });
  const geometry = new SphereGeometry(0.061, 10, 7);
  const signals = Array.from({ length: 8 }, () => {
    const signal = new Mesh(geometry, glow);
    root.add(signal);
    return signal;
  });
  const beam = new LineBasicMaterial({ color: 0xffa86d, transparent: true, opacity: 0.64 });
  const trace = new BufferGeometry();
  const positions = new Float32BufferAttribute(new Float32Array(18), 3);
  trace.setAttribute("position", positions);
  const line = new Line(trace, beam);
  line.frustumCulled = false;
  root.add(line);
  return { signals, glow, beam, positions };
}

export function createQueryScene(canvas, context) {
  const renderer = new WebGLRenderer({ canvas, context, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.35;

  const scene = new Scene();
  const camera = new OrthographicCamera();
  camera.position.set(6.9, 5.2, 7.6);
  camera.lookAt(0, -0.08, 0);
  camera.near = 0.1;
  camera.far = 28;
  const mainLight = new DirectionalLight(0xffdfb7, 2.5);
  mainLight.position.set(-5, 8, 4);
  const rimLight = new DirectionalLight(0xa8e5eb, 1.9);
  rimLight.position.set(4, 3, -7);
  const root = new Group();
  scene.add(new AmbientLight(0x9aa9bf, 1.05), mainLight, rimLight, root);

  makeOrbits(root);
  const layers = makeBoards(root);
  const { cells, stripes } = makeTable(layers.at(-1));
  const { signals, glow, beam, positions } = makeSignals(root);
  const neutralCell = new Color(0x364b43);
  const neutralStripe = new Color(0x92a49a);
  const ink = MODES.query.accent.clone();
  const tint = new Color();
  let spacing = MODES.query.spacing;
  let turn = 0;
  let tilt = 0;

  function resize(width, height) {
    const aspect = width / height;
    const halfHeight = Math.max(1.96, 2.76 / aspect);
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  }

  function draw(seconds, blend, mode, pointer) {
    const target = MODES[mode];
    spacing += (target.spacing + Math.sin(seconds * 1.54) * 0.046 - spacing) * blend;
    turn += (target.turn + pointer.x * 0.19 - turn) * blend;
    tilt += (pointer.y * 0.11 - tilt) * blend;
    ink.lerp(target.accent, blend);
    root.rotation.y = turn + Math.sin(seconds * 0.69) * 0.24;
    root.rotation.x = tilt;
    root.position.y = Math.sin(seconds * 1.03) * 0.12;

    layers.forEach((layer, index) => {
      layer.position.y = (index - 1.5) * spacing + Math.sin(seconds * 1.7 + index * 0.66) * 0.057;
      layer.rotation.y = Math.sin(seconds * 1.1 + index * 0.7) * 0.036;
    });

    const wave = seconds * target.sweep % 1;
    const pulse = 0.64 + 0.36 * Math.sin(seconds * 3.8);
    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < COLUMNS; col++) {
        const i = row * COLUMNS + col;
        const intensity = mode === "query"
          ? Math.max(0, 1 - Math.abs((row + col * 0.16) / 3.8 - wave) * 4)
          : (row === 1 && col === 1 ? pulse : col === 1 && mode === "plan" ? 0.33 : 0);
        cells.setColorAt(i, tint.copy(neutralCell).lerp(ink, 0.08 + intensity * 0.71));
        stripes.setColorAt(i, tint.copy(neutralStripe).lerp(ink, intensity));
      }
    }
    cells.instanceColor.needsUpdate = true;
    stripes.instanceColor.needsUpdate = true;

    const top = layers.at(-1).position.y + 0.17;
    const checkpoint = mode === "query" ? 1.22 : -0.66;
    positions.setXYZ(0, -2.50, -0.50, 0.70);
    positions.setXYZ(1, -1.73, -0.50, 0.70);
    positions.setXYZ(2, -1.56, 0.04, 0.54);
    positions.setXYZ(3, -1.56, top, 0.54);
    positions.setXYZ(4, checkpoint, top, 0.54);
    positions.setXYZ(5, checkpoint, top, -0.18);
    positions.needsUpdate = true;
    glow.color.copy(ink);
    beam.color.copy(ink);
    signals.forEach((signal, i) => {
      const phase = (wave + i / signals.length) % 1;
      const progress = mode === "error" ? 1 - Math.abs(1 - phase * 2) : phase;
      const offset = Math.min(progress * 5, 4.999);
      const from = Math.floor(offset);
      const mix = offset - from;
      const to = from + 1;
      signal.position.set(
        positions.getX(from) + (positions.getX(to) - positions.getX(from)) * mix,
        positions.getY(from) + (positions.getY(to) - positions.getY(from)) * mix,
        positions.getZ(from) + (positions.getZ(to) - positions.getZ(from)) * mix,
      );
      signal.scale.setScalar(0.48 + Math.sin(phase * Math.PI) * 0.78);
    });

    renderer.render(scene, camera);
  }

  return { resize, draw };
}
