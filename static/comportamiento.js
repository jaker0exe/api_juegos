import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

let ws = null;
let pingTimer = null;
let roomCode = "";
let currentState = null;

// Variables 3D
let scene, camera, renderer, controls;
let tileMeshes = [];
let towerGroups = {};
let heroMeshes = {};
let heroVisualPos = {};
let animQueue = {};
let deckGroups = {};
let deckTopCards = {};
let runeCrystals = [];
let cardDrawAnim = null; // { deckKey, progress, label }
let raycaster, pointer;
let clock = new THREE.Clock();

const BOARD_SIDE = 10; // 10 casillas por lado incluyendo esquinas
const TILE_SIZE = 2.05;
const BOARD_SIZE = 36;

// Rutas de tus imágenes PNG o SVG en static/img/
const CENTER_IMAGE = "/static/img/logo.png";
const TILE_IMAGES = {
  source: "/static/img/fuente.jpg",
  roshan: "/static/img/torturador.jpg",
  secret_shop: "/static/img/tienda_secreta.png",
  go_roshan: "/static/img/ir_roshan.jpeg",
  gold_rune: "/static/img/runa_oro.jpeg",
  random_rune: "/static/img/runas.jpeg",
};

// Barajas a los lados del centro (opcionalmente usa mazo_oro.png / mazo_aleatoria.png)
const DECK_CONFIGS = {
  gold: {
    key: "gold",
    title: "RUNA DE ORO",
    subtitle: "Arca Comunal",
    color: "#ffd700",
    image: "/static/img/tipo_oro.jpeg",
    x: -4.6,
    z: -4.6,
    rotY: 0.22,
  },
  random: {
    key: "random",
    title: "RUNA ALEATORIA",
    subtitle: "Habilidades",
    color: "#ff2bd6",
    image: "/static/img/tipo_runa.png",
    x: 4.6,
    z: 4.6,
    rotY: -0.22,
  },
};

const RANDOM_RUNE_KINDS = new Set(["haste", "regen", "invis", "double", "illusion"]);

function getTileWorldPos(index) {
  const i = ((index % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
  const maxIdx = BOARD_SIDE - 1; // 9
  const half = (maxIdx * TILE_SIZE) / 2;
  let col = 0, row = 0;

  if (i < maxIdx) {
    col = i; row = maxIdx;
  } else if (i < maxIdx * 2) {
    col = maxIdx; row = maxIdx - (i - 9);
  } else if (i < maxIdx * 3) {
    col = maxIdx - (i - 18); row = 0;
  } else {
    col = 0; row = i - 27;
  }
  return new THREE.Vector3(col * TILE_SIZE - half, 0, row * TILE_SIZE - half);
}

function makeLabelTexture(text, subtext = "", borderColor = "#00f5ff") {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#10162b";
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 14;
  ctx.strokeRect(10, 10, 236, 236);

  ctx.fillStyle = borderColor;
  ctx.fillRect(10, 10, 236, 36);

  ctx.fillStyle = "#eef6ff";
  ctx.font = "bold 26px Segoe UI, sans-serif";
  ctx.textAlign = "center";
  const words = text.split(" ");
  let y = 115;
  let line = "";
  for (const w of words) {
    const test = line ? line + " " + w : w;
    if (ctx.measureText(test).width > 205) {
      ctx.fillText(line, 128, y);
      line = w;
      y += 32;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, 128, y);

  if (subtext) {
    ctx.fillStyle = "#ffd700";
    ctx.font = "bold 24px Segoe UI, sans-serif";
    ctx.fillText(subtext, 128, 212);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeDeckFallbackTexture(title, subtitle, borderColor) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 360;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#131b33";
  ctx.fillRect(0, 0, 512, 360);
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 14;
  ctx.strokeRect(14, 14, 484, 332);

  ctx.fillStyle = borderColor;
  ctx.font = "bold 42px Segoe UI, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(title, 256, 155);

  ctx.fillStyle = "#eef6ff";
  ctx.font = "600 28px Segoe UI, sans-serif";
  ctx.fillText(subtitle, 256, 215);

  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 4;
  ctx.strokeRect(48, 48, 416, 264);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildDeck3D(cfg, loader) {
  const group = new THREE.Group();
  group.position.set(cfg.x, 0.05, cfg.z);
  group.rotation.y = cfg.rotY;
  group.scale.setScalar(1.6); // mismo tamaño para las dos barajas

  const fallbackTex = makeDeckFallbackTexture(cfg.title, cfg.subtitle, cfg.color);
  const topMat = new THREE.MeshStandardMaterial({
    map: fallbackTex,
    roughness: 0.35,
    metalness: 0.2,
  });

  // Intenta cargar imagen personalizada si existe en static/img/
  loader.load(cfg.image, (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    topMat.map = tex;
    topMat.needsUpdate = true;
  });

  const sideMat = new THREE.MeshStandardMaterial({
    color: 0xf4efe2,
    roughness: 0.7,
  });
  const borderColor = new THREE.Color(cfg.color);

  // Pila de cartas base
  const stackCount = 5;
  for (let i = 0; i < stackCount; i++) {
    const isTop = i === stackCount - 1;
    const cardGeo = new THREE.BoxGeometry(2.5, 0.09, 1.75);
    const cardMats = isTop
      ? [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]
      : [sideMat, sideMat, sideMat, sideMat, sideMat, sideMat];

    const card = new THREE.Mesh(cardGeo, cardMats);
    card.position.set((i % 2) * 0.02, i * 0.095, 0);
    card.castShadow = true;
    card.receiveShadow = true;
    card.userData.deckKey = cfg.key;
    group.add(card);

    if (isTop) {
      deckTopCards[cfg.key] = card;
    }
  }

  // Marco luminoso alrededor de la baraja
  const rim = new THREE.Mesh(
    new THREE.BoxGeometry(2.64, 0.06, 1.89),
    new THREE.MeshBasicMaterial({ color: borderColor, wireframe: true })
  );
  rim.position.y = 0.24;
  rim.userData.deckKey = cfg.key;
  group.add(rim);

  scene.add(group);
  deckGroups[cfg.key] = group;
}

function buildCoinPiles() {
  const radio = 0.5;
  const grosor = 0.11;
  const perfil = [
    [0, -0.35], [0.85, -0.35], [0.85, -0.5], [1, -0.5],
    [1, 0.5], [0.85, 0.5], [0.85, 0.35], [0, 0.35],
  ].map(([r, h]) => new THREE.Vector2(r * radio, h * grosor));
  // Puntos interiores duplicados para que el borde en relieve quede marcado
  const perfilDuro = perfil.flatMap((p, i) =>
    i === 0 || i === perfil.length - 1 ? [p] : [p, p.clone()]
  );
  const geo = new THREE.LatheGeometry(perfilDuro, 24);

  // Entorno solo para el oro, sin cambiar la luz del resto del tablero
  const pmrem = new THREE.PMREMGenerator(renderer);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffd700,
    metalness: 0.85,
    roughness: 0.25,
    envMap: pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture,
  });
  pmrem.dispose();

  // Montón de oro: columnas altas al centro y monedas sueltas en los bordes
  const rnd = (n) => {
    const v = Math.sin(n * 12.9898) * 43758.5453;
    return v - Math.floor(v);
  };
  const coins = [];
  const paso = 0.23;
  const alto = 0.042;
  let n = 0;
  for (let row = -3; row <= 3; row++) {
    for (let col = -5; col <= 5; col++) {
      const x = col * paso + (row & 1 ? paso / 2 : 0);
      const z = row * paso * 0.9;
      if (Math.hypot(x / 1.12, z / 0.73) > 1) continue;
      const d = Math.min(1, Math.hypot(x / 1.05, (z + 0.12) / 0.7));
      const total = 1 + Math.round(15 * (1 - d) ** 1.4 * (0.65 + 0.55 * rnd(++n)));
      for (let k = 0; k < total; k++) {
        const top = k === total - 1;
        // La moneda de arriba se inclina en los bordes y al frente
        const tilt = top && (d > 0.6 || z > 0.2) ? (rnd(++n) - 0.3) * 1.1 : 0;
        coins.push({
          x: x + (rnd(++n) - 0.5) * 0.035,
          y: alto * (k + 0.5) + Math.abs(Math.sin(tilt)) * 0.12,
          z: z + (rnd(++n) - 0.5) * 0.035,
          rx: tilt,
          rz: top ? (rnd(++n) - 0.5) * Math.abs(tilt) : 0,
        });
      }
    }
  }

  const mesh = new THREE.InstancedMesh(geo, mat, coins.length);
  const dummy = new THREE.Object3D();
  dummy.scale.set(0.26, 0.38, 0.26);
  coins.forEach((c, idx) => {
    dummy.position.set(c.x, c.y, c.z);
    dummy.rotation.set(c.rx, 0, c.rz);
    dummy.updateMatrix();
    mesh.setMatrixAt(idx, dummy.matrix);
  });
  mesh.position.y = 0.045; // cara superior de la carta
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.deckKey = "gold";
  deckTopCards.gold.add(mesh);
}

function buildRuneCrystals() {
  const mat = (color, glow = 0.3) => new THREE.MeshStandardMaterial({
    color, emissive: color, emissiveIntensity: glow,
    roughness: 0.3, metalness: 0.15, flatShading: true,
  });

  // Cristal facetado: punta inferior, cuerpo y punta superior
  const shard = (parent, material, r, h, x = 0, y = 0, z = 0, tilt = 0) => {
    const pts = [[0, -0.5], [0.7, -0.28], [1, 0.3], [0.65, 0.42], [0, 0.5]]
      .map(([pr, ph]) => new THREE.Vector2(pr * r, ph * h));
    const mesh = new THREE.Mesh(new THREE.LatheGeometry(pts, 6), material);
    mesh.position.set(x, y, z);
    mesh.rotation.z = tilt;
    parent.add(mesh);
  };
  const ring = (parent, material, radius, tube, y, rx, ry) => {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 8, 32), material);
    mesh.position.y = y;
    mesh.rotation.set(rx, ry, 0);
    parent.add(mesh);
  };

  const builders = [
    (g) => { // verde con rama y hojas
      shard(g, mat(0x6fdc2f), 0.11, 0.55);
      const vine = mat(0x4a3428, 0);
      ring(g, vine, 0.11, 0.018, -0.08, 1.2, 0.3);
      ring(g, vine, 0.11, 0.018, 0.1, 1.9, -0.4);
      [[-0.14, 0.24], [0.14, 0.18], [-0.13, -0.06]].forEach(([x, y]) => {
        const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), mat(0x4fb520));
        leaf.scale.set(1.3, 0.6, 0.4);
        leaf.position.set(x, y, 0.04);
        g.add(leaf);
      });
    },
    (g) => shard(g, mat(0x3a3447, 0.15), 0.13, 0.5), // negro
    (g) => { // rojo
      const m = mat(0xe8260f);
      shard(g, m, 0.1, 0.58, -0.02);
      shard(g, m, 0.08, 0.4, 0.08, -0.02, 0, -0.1);
    },
    (g) => { // amarillo triple
      const m = mat(0xf2ad2e);
      shard(g, m, 0.075, 0.42, -0.085, -0.02, 0.02, 0.12);
      shard(g, m, 0.07, 0.38, 0, 0.04, -0.05);
      shard(g, m, 0.075, 0.42, 0.085, -0.02, 0.02, -0.12);
    },
    (g) => { // racimo azul
      const m = mat(0x5b8cff);
      shard(g, m, 0.055, 0.6, 0, 0.03);
      shard(g, m, 0.05, 0.45, -0.07, -0.04, 0.04, 0.3);
      shard(g, m, 0.05, 0.48, 0.07, -0.03, 0.03, -0.15);
      shard(g, m, 0.04, 0.3, -0.11, -0.1, 0, 0.7);
    },
    (g) => { // naranja con anillos
      shard(g, mat(0xe8740c), 0.12, 0.48);
      const m = mat(0xffbf0a, 0.6);
      ring(g, m, 0.18, 0.016, 0.06, 1.2, 0.45);
      ring(g, m, 0.18, 0.016, -0.12, 1.75, -0.2);
    },
    (g) => shard(g, mat(0xa62fd0), 0.13, 0.55, 0, 0, 0, -0.12), // morado
  ];

  runeCrystals = builders.map((build, i) => {
    const g = new THREE.Group();
    build(g);
    g.scale.setScalar(1.2);
    // Dos filas: 4 atrás y 3 delante
    const back = i < 4;
    g.position.set(back ? (i - 1.5) * 0.6 : (i - 5) * 0.6, 0.46, back ? -0.35 : 0.4);
    g.traverse((o) => {
      o.castShadow = true;
      o.userData.deckKey = "random"; // clic en un cristal = clic en la baraja
    });
    deckTopCards.random.add(g); // suben con la carta al robar
    return g;
  });
}

function triggerCardDrawAnimation(deckKey, label) {
  if (!deckTopCards[deckKey]) return;
  cardDrawAnim = { deckKey, progress: 0, label };
}

function buildHero3D(hero) {
  const group = new THREE.Group();
  const color = new THREE.Color(hero.color);

  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.52, 0.14, 24),
    new THREE.MeshStandardMaterial({ color: 0x161c33, metalness: 0.7, roughness: 0.2 })
  );
  base.position.y = 0.07;
  group.add(base);

  const aura = new THREE.Mesh(
    new THREE.TorusGeometry(0.46, 0.04, 12, 32),
    new THREE.MeshBasicMaterial({ color })
  );
  aura.rotation.x = Math.PI / 2;
  aura.position.y = 0.15;
  group.add(aura);

  const body = new THREE.Mesh(
    new THREE.ConeGeometry(0.32, 0.95, 16),
    new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.3 })
  );
  body.position.y = 0.62;
  body.castShadow = true;
  group.add(body);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 18, 18),
    new THREE.MeshStandardMaterial({ color: 0xfff1dc, roughness: 0.4 })
  );
  head.position.y = 1.22;
  head.castShadow = true;
  group.add(head);

  if (hero.id === "juggernaut") {
    const sword = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.9, 0.12),
      new THREE.MeshStandardMaterial({ color: 0xffd700, metalness: 0.9, roughness: 0.15 })
    );
    sword.position.set(0.36, 0.75, 0.1);
    sword.rotation.z = -0.35;
    group.add(sword);
  } else if (hero.id === "cm") {
    const staff = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 1.25, 8),
      new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x007799 })
    );
    staff.position.set(0.35, 0.8, 0.1);
    group.add(staff);
  } else if (hero.id === "invoker") {
    [0x00e5ff, 0xff2bd6, 0xffae00].forEach((c, idx) => {
      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(0.09, 12, 12),
        new THREE.MeshBasicMaterial({ color: c })
      );
      const a = (idx / 3) * Math.PI * 2;
      orb.position.set(Math.cos(a) * 0.45, 1.35, Math.sin(a) * 0.45);
      orb.userData.isOrb = true;
      orb.userData.angle = a;
      group.add(orb);
    });
  } else {
    const hook = new THREE.Mesh(
      new THREE.TorusGeometry(0.16, 0.04, 8, 16, Math.PI * 1.4),
      new THREE.MeshStandardMaterial({ color: 0xbbbbbb, metalness: 0.9, roughness: 0.25 })
    );
    hook.position.set(0.36, 0.82, 0.1);
    group.add(hook);
  }

  return group;
}

function init3D(boardData) {
  if (scene) return;
  const container = document.getElementById("sceneContainer");
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x070b18);
  scene.fog = new THREE.Fog(0x070b18, 28, 60);

  camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 120);
  camera.position.set(0, 22, 22);

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  container.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI / 2.2;
  controls.minDistance = 10;
  controls.maxDistance = 42;

  const ambient = new THREE.AmbientLight(0x8aa8ff, 0.85);
  scene.add(ambient);

  const dirLight = new THREE.DirectionalLight(0xffffff, 1.3);
  dirLight.position.set(14, 26, 14);
  dirLight.castShadow = true;
  // Área de sombras ampliada para cubrir el centro del tablero
  Object.assign(dirLight.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14 });
  dirLight.shadow.mapSize.set(2048, 2048);
  scene.add(dirLight);

  const loader = new THREE.TextureLoader();

  // Centro estilo Monopoly desde PNG o SVG
  const centerSpan = (BOARD_SIDE - 2) * TILE_SIZE + 0.1;
  const centerTex = loader.load(CENTER_IMAGE);
  centerTex.colorSpace = THREE.SRGBColorSpace;

  const centerFloor = new THREE.Mesh(
    new THREE.BoxGeometry(centerSpan, 0.35, centerSpan),
    [
      new THREE.MeshStandardMaterial({ color: 0x0f162c }),
      new THREE.MeshStandardMaterial({ color: 0x0f162c }),
      new THREE.MeshStandardMaterial({ map: centerTex, roughness: 0.45 }),
      new THREE.MeshStandardMaterial({ color: 0x0c1020 }),
      new THREE.MeshStandardMaterial({ color: 0x0f162c }),
      new THREE.MeshStandardMaterial({ color: 0x0f162c }),
    ]
  );
  centerFloor.position.y = -0.18;
  centerFloor.receiveShadow = true;
  scene.add(centerFloor);

  // 2 barajas a los lados del centro: Runa de Oro y Runa Aleatoria
  buildDeck3D(DECK_CONFIGS.gold, loader);
  buildDeck3D(DECK_CONFIGS.random, loader);

  buildCoinPiles();
  buildRuneCrystals();

  // Raycaster para hacer clic en las barajas
  raycaster = new THREE.Raycaster();
  pointer = new THREE.Vector2();
  renderer.domElement.addEventListener("pointerdown", (e) => {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    const targets = Object.values(deckGroups);
    const hits = raycaster.intersectObjects(targets, true);
    if (hits.length > 0) {
      const deckKey = hits[0].object.userData.deckKey;
      const cfg = DECK_CONFIGS[deckKey];
      if (cfg) {
        triggerCardDrawAnimation(deckKey, `${cfg.title} · ${cfg.subtitle}`);
        showToast(`Mazo ${cfg.title}: se activa al caer en su casilla`);
      }
    }
  });

  // 36 Casillas
  tileMeshes = [];
  boardData.forEach((tile) => {
    const pos = getTileWorldPos(tile.id);
    let topTex;

    if (TILE_IMAGES[tile.type]) {
      topTex = loader.load(TILE_IMAGES[tile.type]);
      topTex.colorSpace = THREE.SRGBColorSpace;
    } else {
      const sub = tile.price > 0 ? `${tile.price}g` : "";
      topTex = makeLabelTexture(tile.name, sub, tile.color);
    }

    const materials = [
      new THREE.MeshStandardMaterial({ color: tile.color, roughness: 0.5 }),
      new THREE.MeshStandardMaterial({ color: tile.color, roughness: 0.5 }),
      new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ color: 0x0c1020 }),
      new THREE.MeshStandardMaterial({ color: tile.color, roughness: 0.5 }),
      new THREE.MeshStandardMaterial({ color: tile.color, roughness: 0.5 }),
    ];

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(TILE_SIZE - 0.08, 0.35, TILE_SIZE - 0.08), materials);
    mesh.position.set(pos.x, 0, pos.z);
    mesh.receiveShadow = true;
    scene.add(mesh);
    tileMeshes.push(mesh);

    const tg = new THREE.Group();
    tg.position.set(pos.x, 0.2, pos.z);
    scene.add(tg);
    towerGroups[tile.id] = tg;
  });

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  animate3D();
}

function animate3D() {
  requestAnimationFrame(animate3D);
  const dt = clock.getDelta();
  const t = clock.getElapsedTime();

  // Animación de robo de carta en la baraja activa
  if (cardDrawAnim) {
    cardDrawAnim.progress += dt * 1.1;
    const p = cardDrawAnim.progress;
    const topCard = deckTopCards[cardDrawAnim.deckKey];
    if (topCard) {
      if (p < 1) {
        const arc = Math.sin(p * Math.PI);
        topCard.position.y = 0.38 + arc * 1.65;
        topCard.rotation.x = -arc * 0.55;
        topCard.rotation.z = arc * 0.25;
      } else {
        topCard.position.y = 0.38;
        topCard.rotation.set(0, 0, 0);
        cardDrawAnim = null;
      }
    } else {
      cardDrawAnim = null;
    }
  }

  Object.entries(heroMeshes).forEach(([pid, mesh], idx) => {
    const targetTile = animQueue[pid] ?? 0;
    const current = heroVisualPos[pid] ?? 0;

    let hopY = 0;
    if (Math.abs(targetTile - current) > 0.02) {
      const next = current + Math.sign(targetTile - current) * Math.min(Math.abs(targetTile - current), dt * 5.0);
      heroVisualPos[pid] = next;
      const frac = next - Math.floor(next);
      hopY = Math.sin(frac * Math.PI) * 1.15;
    } else {
      heroVisualPos[pid] = targetTile;
    }

    const tileIdx = ((Math.round(heroVisualPos[pid]) % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
    const basePos = getTileWorldPos(tileIdx);
    const offsetAngle = (idx / 4) * Math.PI * 2;
    mesh.position.x = THREE.MathUtils.lerp(mesh.position.x, basePos.x + Math.cos(offsetAngle) * 0.4, 0.2);
    mesh.position.z = THREE.MathUtils.lerp(mesh.position.z, basePos.z + Math.sin(offsetAngle) * 0.4, 0.2);
    mesh.position.y = 0.18 + hopY + Math.sin(t * 3.5 + idx) * 0.04;
    mesh.rotation.y = t * 0.8 + idx;

    mesh.children.forEach((child) => {
      if (child.userData.isOrb) {
        const a = child.userData.angle + t * 3.2;
        child.position.set(Math.cos(a) * 0.48, 1.35 + Math.sin(t * 4) * 0.06, Math.sin(a) * 0.48);
      }
    });
  });

  // Los cristales flotan y giran lentamente
  runeCrystals.forEach((g, i) => {
    g.position.y = 0.46 + Math.sin(t * 1.8 + i * 0.9) * 0.04; // flotar, desfasados
    g.rotation.y = t * 0.6 + i * 0.9; // una vuelta cada ~10 s
  });

  controls.update();
  renderer.render(scene, camera);
}

function sync3DState(state) {
  init3D(state.board);

  const activeIds = new Set();
  state.players.forEach((p) => {
    activeIds.add(p.pid);
    if (!heroMeshes[p.pid]) {
      const mesh = buildHero3D(p.hero);
      const start = getTileWorldPos(p.position);
      mesh.position.set(start.x, 0.18, start.z);
      scene.add(mesh);
      heroMeshes[p.pid] = mesh;
      heroVisualPos[p.pid] = p.position;
    }
    animQueue[p.pid] = p.position;
    heroMeshes[p.pid].visible = !p.bankrupt;
  });

  Object.keys(heroMeshes).forEach((pid) => {
    if (!activeIds.has(pid)) {
      scene.remove(heroMeshes[pid]);
      delete heroMeshes[pid];
    }
  });

  Object.values(towerGroups).forEach((g) => g.clear());
  Object.entries(state.owners || {}).forEach(([tid, ownerPid]) => {
    const owner = state.players.find((p) => p.pid === ownerPid);
    if (!owner) return;
    const g = towerGroups[Number(tid)];
    if (!g) return;
    const level = state.towers?.[tid] ?? 0;

    const flag = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 0.25 + level * 0.28, 12),
      new THREE.MeshStandardMaterial({ color: owner.hero.color, emissive: owner.hero.color, emissiveIntensity: 0.3 })
    );
    flag.position.set(0.58, 0.15 + level * 0.14, -0.58);
    g.add(flag);
  });

  // Dispara animación de robo en la baraja correspondiente cuando toca runa
  const ev = state.last_event;
  if (ev && state.status === "playing" && ev.tile_id !== window._lastAnimatedTileEvent) {
    window._lastAnimatedTileEvent = `${ev.tile_id}-${ev.text}`;
    if (ev.kind === "gold_rune") {
      triggerCardDrawAnimation("gold", ev.text);
    } else if (RANDOM_RUNE_KINDS.has(ev.kind)) {
      triggerCardDrawAnimation("random", ev.text);
    }
  }
}

function showToast(text) {
  const toast = document.getElementById("eventToast");
  toast.textContent = text;
  toast.classList.remove("hidden");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => toast.classList.add("hidden"), 2800);
}

function renderHUD(state) {
  document.getElementById("roomCodeText").textContent = state.room_code;
  document.getElementById("potAmount").textContent = state.secret_shop_pot;

  const myPlayer = state.players.find((p) => p.pid === state.player_id);
  const current = state.players.find((p) => p.pid === state.current_turn);
  const isMyTurn = state.status === "playing" && state.current_turn === state.player_id;

  const turnBanner = document.getElementById("turnBanner");
  if (state.status === "lobby") {
    turnBanner.textContent = `Lobby (${state.players.length} héroes) — Mínimo 2 para iniciar`;
  } else if (state.status === "finished") {
    const winner = state.players.find((p) => p.pid === state.winner_id);
    turnBanner.textContent = winner ? `🏆 ¡Ganador: ${winner.username}!` : "Partida finalizada";
  } else if (current) {
    turnBanner.textContent = isMyTurn ? "¡ES TU TURNO!" : `Turno de: ${current.username}`;
  }

  const panel = document.getElementById("playersPanel");
  panel.innerHTML = "";
  state.players.forEach((p) => {
    const div = document.createElement("div");
    div.className = `player-card${p.pid === state.current_turn && state.status === "playing" ? " active" : ""}${p.bankrupt ? " dead" : ""}`;
    div.style.borderLeftColor = p.hero.color;
    const statusTags = [
      p.in_roshan ? "👹 Roshan" : "",
      p.buff_invis ? "👻 Invis" : "",
      p.buff_double ? "⚔️ x2" : "",
      p.bankrupt ? "💀 Eliminado" : "",
    ].filter(Boolean).join(" ");
    div.innerHTML = `<strong>${p.username}</strong> (${p.hero.name})<br>💰 ${p.gold} oro ${statusTags ? `<br><small>${statusTags}</small>` : ""}`;
    panel.appendChild(div);
  });

  const logPanel = document.getElementById("logPanel");
  logPanel.innerHTML = "";
  (state.logs || []).slice().reverse().forEach((line) => {
    const d = document.createElement("div");
    d.className = "log-line";
    d.textContent = line;
    logPanel.appendChild(d);
  });

  const btnStart = document.getElementById("btnStart");
  const btnRoll = document.getElementById("btnRoll");
  const btnPayRoshan = document.getElementById("btnPayRoshan");
  const btnBuy = document.getElementById("btnBuy");
  const btnUpgrade = document.getElementById("btnUpgrade");
  const btnEndTurn = document.getElementById("btnEndTurn");
  const diceBadge = document.getElementById("diceBadge");

  [btnStart, btnRoll, btnPayRoshan, btnBuy, btnUpgrade, btnEndTurn, diceBadge].forEach((el) => el.classList.add("hidden"));

  if (state.status === "lobby" && state.players.length >= 2) {
    btnStart.classList.remove("hidden");
  }

  if (state.status === "playing") {
    diceBadge.classList.remove("hidden");
    diceBadge.textContent = `🎲 ${state.last_dice[0]} + ${state.last_dice[1]}`;
  }

  if (isMyTurn && myPlayer) {
    const tile = state.board[myPlayer.position];
    const owner = state.owners?.[String(tile.id)];
    const towerLv = state.towers?.[String(tile.id)] ?? 0;

    if (!state.has_rolled) {
      btnRoll.classList.remove("hidden");
      if (myPlayer.in_roshan && myPlayer.gold >= 150) {
        btnPayRoshan.classList.remove("hidden");
      }
    } else {
      btnEndTurn.classList.remove("hidden");
      if (tile.type === "property" && !owner && myPlayer.gold >= tile.price) {
        btnBuy.classList.remove("hidden");
        btnBuy.textContent = `Comprar ${tile.name} (${tile.price}g)`;
      }
      if (owner === myPlayer.pid && towerLv < 3) {
        const upCost = Math.max(60, Math.floor(tile.price * 0.5));
        if (myPlayer.gold >= upCost) {
          btnUpgrade.classList.remove("hidden");
          btnUpgrade.textContent = `Mejorar Torre Nv.${towerLv + 1} (${upCost}g)`;
        }
      }
    }
  }

  if (state.last_event?.text && state.status === "playing") {
    showToast(state.last_event.text);
  }
}

function sendMsg(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function getUsername() {
  const input = document.getElementById("usernameInput");
  const raw = (input?.value || "").trim().slice(0, 16);
  if (raw) localStorage.setItem("dota_monopoly_user", raw);
  return raw || localStorage.getItem("dota_monopoly_user") || "";
}

function conectarSala(code, username) {
  roomCode = code.toUpperCase();
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${proto}//${location.host}/ws/${roomCode}?username=${encodeURIComponent(username)}`);

  ws.onopen = () => {
    document.getElementById("lobbyView").classList.add("hidden");
    document.getElementById("gameView").classList.remove("hidden");
    pingTimer = setInterval(() => sendMsg({ type: "ping" }), 20000);
  };

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === "state") {
      currentState = msg;
      sync3DState(msg);
      renderHUD(msg);
    }
  };

  ws.onclose = () => {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
  };
}

window.crearSala = async () => {
  const username = getUsername();
  if (!username) { document.getElementById("lobbyMsg").textContent = "Escribe tu nombre primero."; return; }
  const res = await fetch("/api/rooms", { method: "POST" });
  const data = await res.json();
  conectarSala(data.room_code, username);
};

window.unirseSala = () => {
  const username = getUsername();
  const code = document.getElementById("joinCode").value.trim().toUpperCase();
  if (!username || !code) { document.getElementById("lobbyMsg").textContent = "Ingresa usuario y código."; return; }
  conectarSala(code, username);
};

window.salirSala = () => {
  if (ws) ws.close();
  location.reload();
};

window.copiarEnlace = () => {
  navigator.clipboard.writeText(`${location.origin}/?sala=${roomCode}`);
  showToast("Enlace copiado al portapapeles");
};

window.iniciarPartida = () => sendMsg({ type: "start_game" });
window.lanzarDados = () => sendMsg({ type: "roll" });
window.pagarRoshan = () => sendMsg({ type: "pay_roshan" });
window.comprarPropiedad = () => sendMsg({ type: "buy_property" });
window.mejorarTorre = () => sendMsg({ type: "upgrade_tower" });
window.terminarTurno = () => sendMsg({ type: "end_turn" });

const saved = localStorage.getItem("dota_monopoly_user");
if (saved) document.getElementById("usernameInput").value = saved;
const salaParam = new URLSearchParams(location.search).get("sala");
if (salaParam) document.getElementById("joinCode").value = salaParam.toUpperCase();