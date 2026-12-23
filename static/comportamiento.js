import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { buildMapa } from "./mapa.js";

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
let runeCrystals = [];
let runaAnim = null;
let oroAnim = null;
let monedas = null;
let voladoras = null;
let logsPrevios = null;
let raycaster, pointer;
let clock = new THREE.Clock();
let estadosEnEspera = [];
const braseros = [];

// Variables Roshan y Tienda
let roshanGroup = null;
let roshanModel = null;
let animarMapa = null;
let roshanAura = null;
let tiendaGroup = null;
let tiendaModel = null;
let tiendaLuz = null;
let cromlechNucleo = null;

const TILE_SIZE = 2.05;
const CORNER_SIZE = 3.0;
const BORDE = (9 * TILE_SIZE + CORNER_SIZE) / 2;
const BOARD_SIZE = 40;
const SECRET_SHOP_POS = 20;
const ROSHAN_POS = 10;        // Casilla "Pozo de Roshan" (cárcel lógica)
const ROSHAN_VISUAL_POS = 30; // Casilla "Ir a Roshan" (donde va roshan.glb)

const TILE_IMAGES = {
  source: "/static/img/fuente.jpg",
  roshan: "/static/img/torturador.jpg",
  secret_shop: "/static/img/tienda_secreta.png",
  go_roshan: "/static/img/ir_roshan.jpeg",
  gold_rune: "/static/img/runa_oro.jpeg",
  random_rune: "/static/img/runas.jpeg",
};

// Centro del tablero: la cueva del tesoro y el monolito circular de las runas
const DECK_CONFIGS = {
  gold: { key: "gold", title: "Cueva del Oro", x: -4.6, z: -4.6, rotY: Math.PI / 4 },
  random: { key: "random", title: "Círculo de Runas", x: 4.6, z: 4.6, rotY: 0 },
};

const RUNAS = {
  haste:    { cristal: 2, marca: "(Haste)" },
  regen:    { cristal: 0, marca: "Regeneración" },
  invis:    { cristal: 6, marca: "Invisibilidad (" },
  double:   { cristal: 4, marca: "Doble Daño (" },
  illusion: { cristal: 3, marca: "Ilusión" },
};

function imagenDeCasilla(tile) {
  if (tile.type === "random_rune") return undefined;
  return TILE_IMAGES[tile.type];
}

function giroCasilla(id) {
  return [0, -Math.PI / 2, Math.PI, Math.PI / 2][Math.floor(id / 10)];
}

function getTileWorldPos(index) {
  const i = ((index % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
  const lado = Math.floor(i / 10);
  const k = i % 10;
  const a = k === 0 ? BORDE : TILE_SIZE * (5 - k);
  const [x, z] = [[a, BORDE], [-BORDE, a], [-a, -BORDE], [BORDE, -a]][lado];
  return new THREE.Vector3(x, 0, z);
}

function _mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness ?? 0.65,
    metalness: opts.metalness ?? 0.1,
    flatShading: opts.flatShading ?? true,
  });
}

// ============================================================
// ROSHAN — SOBRE LA CASILLA IR_ROSHAN (30)
// ============================================================
const ROSHAN_COLORS = {
  cuerpo: 0x9a3b2c,
  lomo: 0x3b2438,
  base: 0x4a4d55,
  rock: 0x3a3d44,
  aura: 0xff4500,
};
const ROSHAN_GIRO = Math.PI * 0.25;
const ROSHAN_ESCALA = 0.78;
const ROSHAN_ALTURA_CASILLA = 0.18;
const CUEVA_GRANDE = 2.6;    // cueva del centro del tablero
const CUEVA_CASILLA = 1.0;   // ancho aprox. 1.6 unidades en cada casilla Runa de Oro
const CUEVA_FONDO = 0.45;    // cuánto se corre hacia el borde exterior de la casilla
let cuevaPromesa = null;

function _rosMat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness ?? 0.8,
    metalness: opts.metalness ?? 0.1,
    flatShading: opts.flatShading ?? true,
  });
}

function buildRoshanPit(parent) {
  const rock = new THREE.Mesh(
    new THREE.CylinderGeometry(0.95, 1.05, 0.1, 8),
    _rosMat(ROSHAN_COLORS.rock, { roughness: 0.95 })
  );
  rock.position.y = 0.05;
  rock.receiveShadow = true;
  rock.castShadow = true;
  parent.add(rock);

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(1.0, 0.045, 8, 32),
    _rosMat(0x4a4d55, { metalness: 0.5, roughness: 0.6 })
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.11;
  parent.add(rim);

  const chainMat = _rosMat(0x6a6a70, { metalness: 0.85, roughness: 0.35 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.32, 6), chainMat);
    post.position.set(Math.cos(a) * 0.92, 0.22, Math.sin(a) * 0.92);
    post.castShadow = true;
    parent.add(post);
  }
}

function buildRoshanAura(parent) {
  roshanAura = new THREE.Mesh(
    new THREE.TorusGeometry(1.18, 0.035, 8, 48),
    new THREE.MeshBasicMaterial({ color: ROSHAN_COLORS.aura, transparent: true, opacity: 0.55 })
  );
  roshanAura.rotation.x = Math.PI / 2;
  roshanAura.position.y = 0.14;
  parent.add(roshanAura);
}

// La boca de cueva.glb mira hacia +z; el interior va de z=-0.65 a z=0.45 (a escala 1).
function ponerCueva(padre, escala, deckKey) {
  cuevaPromesa ??= new GLTFLoader().loadAsync("/static/cueva.glb");
  cuevaPromesa.then((gltf) => {
    const cueva = gltf.scene.clone();
    cueva.scale.setScalar(escala);
    // El GLB trae colores por vértice pero sin material propio
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.9, metalness: 0, flatShading: true, side: THREE.DoubleSide,
    });
    material.color.setScalar(1.5);
    cueva.traverse((o) => {
      if (!o.isMesh) return;
      o.material = material;
      o.castShadow = true;
      o.receiveShadow = true;
      if (deckKey) o.userData.deckKey = deckKey;
    });
    padre.add(cueva);
  }).catch((err) => console.error("No se pudo cargar cueva.glb", err));
}

function buildCuevaGrande() {
  const cfg = DECK_CONFIGS.gold;
  const group = new THREE.Group();
  group.position.set(cfg.x, 0.05, cfg.z);
  group.rotation.y = cfg.rotY;
  scene.add(group);
  deckGroups.gold = group;
  ponerCueva(group, CUEVA_GRANDE, "gold");

  const luz = new THREE.PointLight(0xffc233, 5, 4.5);
  luz.position.set(0, 0.95, 0.35); // dentro de la cueva, ilumina el tesoro
  group.add(luz);
}

// Un montoncito de oro dentro de la cueva de cada casilla "Runa de Oro"
function buildCuevaDeCasilla(tile, pos) {
  const giro = giroCasilla(tile.id);
  const haciaFuera = new THREE.Vector3(0, 0, CUEVA_FONDO)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), giro);
  const group = new THREE.Group();
  group.position.set(pos.x + haciaFuera.x, ROSHAN_ALTURA_CASILLA, pos.z + haciaFuera.z);
  group.rotation.y = giro + Math.PI; // boca hacia el centro del tablero
  scene.add(group);
  ponerCueva(group, CUEVA_CASILLA);

  // [x, z, piso]: tres pilas bajas al fondo y dos monedas sueltas en la boca
  const oro = [
    [-0.13, -0.12, 0], [0.02, -0.18, 0], [0.15, -0.08, 0], [-0.03, -0.02, 0],
    [-0.08, -0.14, 1], [0.07, -0.12, 1], [-0.01, -0.13, 2],
    [-0.12, 0.3, 0], [0.14, 0.42, 0],
  ];
  const rnd = azarConSemilla(tile.id);
  const mesh = new THREE.InstancedMesh(monedas.mesh.geometry, monedas.mesh.material, oro.length);
  const dummy = new THREE.Object3D();
  dummy.scale.set(0.22, 0.35, 0.22);
  oro.forEach(([x, z, piso], i) => {
    dummy.position.set(x, 0.03 + piso * 0.04, z);
    dummy.rotation.set((rnd() - 0.5) * 0.3, rnd() * 6, (rnd() - 0.5) * 0.3);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  });
  mesh.receiveShadow = true;
  group.add(mesh);
}

// Escala un modelo, lo centra y lo apoya en el suelo (y = 0).
function ajustarModelo(modelo, calcularEscala) {
  const caja = new THREE.Box3().setFromObject(modelo);
  const escala = calcularEscala(caja.getSize(new THREE.Vector3()));
  const centro = caja.getCenter(new THREE.Vector3());
  modelo.scale.setScalar(escala);
  modelo.position.set(-centro.x * escala, -caja.min.y * escala, -centro.z * escala);
}

// ============================================================
// TORRES — SOBRE LAS PROPIEDADES COMPRADAS
// ============================================================
const TORRE_ALTO = 0.9;          // altura al comprar (nivel 0)
const TORRE_ALTO_POR_NIVEL = 0.3;
let torreBase = null;
const ANILLO_GEO = new THREE.CylinderGeometry(0.34, 0.38, 0.08, 24);
const anilloMats = {};

function cargarTorre() {
  new GLTFLoader().load(
    "/static/torre.glb",
    (gltf) => {
      const modelo = gltf.scene;
      modelo.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
      });
      ajustarModelo(modelo, (tam) => 1 / tam.y); // altura 1; el nivel la escala
      torreBase = new THREE.Group();
      torreBase.add(modelo);
      pintarTorres(); // por si ya había propiedades compradas
    },
    undefined,
    (err) => console.error("No se pudo cargar torre.glb", err)
  );
}

function pintarTorres() {
  Object.values(towerGroups).forEach((g) => g.clear());
  Object.entries(currentState?.owners || {}).forEach(([tid, ownerPid]) => {
    const owner = currentState.players.find((p) => p.pid === ownerPid);
    const g = towerGroups[Number(tid)];
    if (!owner || !g) return;
    const nivel = currentState.towers?.[tid] ?? 0;
    const z = -CORNER_SIZE / 2 + 0.33; // sobre la franja de color

    // Anillo con el color del dueño (geometría y materiales reutilizados)
    if (!anilloMats[ownerPid]) {
      anilloMats[ownerPid] = new THREE.MeshStandardMaterial({
        color: owner.hero.color, emissive: owner.hero.color, emissiveIntensity: 0.6,
      });
    }
    const anillo = new THREE.Mesh(ANILLO_GEO, anilloMats[ownerPid]);
    anillo.position.set(0, 0.02, z);
    g.add(anillo);

    if (!torreBase) return;
    const torre = torreBase.clone();
    torre.scale.setScalar(TORRE_ALTO + nivel * TORRE_ALTO_POR_NIVEL);
    torre.position.set(0, 0.06, z);
    g.add(torre);
  });
}

function pintarRoshan(geo) {
  const pos = geo.attributes.position;
  const colores = new Float32Array(pos.count * 3);
  const cuerpo = new THREE.Color(ROSHAN_COLORS.cuerpo);
  const lomo = new THREE.Color(ROSHAN_COLORS.lomo);
  const base = new THREE.Color(ROSHAN_COLORS.base);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < 0.11) c.copy(base);
    else c.copy(cuerpo).lerp(lomo, THREE.MathUtils.smoothstep(y, 1.1, 1.75));
    c.toArray(colores, i * 3);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colores, 3));
}

function buildRoshan() {
  if (roshanGroup) return;
  const pos = getTileWorldPos(ROSHAN_VISUAL_POS);
  roshanGroup = new THREE.Group();
  roshanGroup.position.set(pos.x, ROSHAN_ALTURA_CASILLA, pos.z);
  roshanGroup.rotation.y = ROSHAN_GIRO;
  scene.add(roshanGroup);

  buildRoshanPit(roshanGroup);
  buildRoshanAura(roshanGroup);

  // Roshan (modelo original) va en la casilla "Ir a Roshan" (30)
  new GLTFLoader().load(
    "/static/roshan.glb",
    (gltf) => {
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        pintarRoshan(o.geometry);
        o.material = new THREE.MeshStandardMaterial({
          vertexColors: true, roughness: 0.65, metalness: 0.15, side: THREE.DoubleSide,
        });
        o.castShadow = true;
        o.receiveShadow = true;
      });
      roshanModel = gltf.scene;
      roshanModel.scale.setScalar(ROSHAN_ESCALA);
      roshanModel.userData.baseScale = ROSHAN_ESCALA;
      roshanModel.rotation.y = Math.PI / 2;
      roshanModel.position.y = 0.09;
      roshanGroup.add(roshanModel);
    },
    undefined,
    (err) => console.error("No se pudo cargar roshan.glb", err)
  );
}

// Torturador/pozo en la casilla "Pozo de Roshan" (10)
let torturadorGroup = null;
function buildTorturador() {
  if (torturadorGroup) return;
  const pos = getTileWorldPos(ROSHAN_POS);
  torturadorGroup = new THREE.Group();
  torturadorGroup.position.set(pos.x, ROSHAN_ALTURA_CASILLA, pos.z);
  torturadorGroup.rotation.y = ROSHAN_GIRO;
  scene.add(torturadorGroup);

  new GLTFLoader().load(
    "/static/torturador.glb",
    (gltf) => {
      const modelo = gltf.scene;
      modelo.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => {
          if (!m) return;
          if ("metalness" in m) m.metalness = Math.min(Number.isFinite(m.metalness) ? m.metalness : 0, 0.35);
          if ("roughness" in m) m.roughness = Math.max(Number.isFinite(m.roughness) ? m.roughness : 1, 0.4);
        });
      });
      // Escala por altura para que encaje sobre la casilla
      const caja = new THREE.Box3().setFromObject(modelo);
      const tam = caja.getSize(new THREE.Vector3());
      const escala = 2.0 / Math.max(tam.y, 0.001);
      const centro = caja.getCenter(new THREE.Vector3());
      modelo.scale.setScalar(escala);
      modelo.position.set(-centro.x * escala, -caja.min.y * escala + 0.09, -centro.z * escala);
      modelo.rotation.y = -Math.PI / 4;
      torturadorGroup.add(modelo);
    },
    undefined,
    (err) => console.error("No se pudo cargar torturador.glb", err)
  );
}

function animateRoshan(t, anyTrapped) {
  if (!roshanGroup) return;
  if (roshanAura) {
    roshanAura.scale.setScalar(1 + Math.sin(t * 2.5) * 0.05);
    roshanAura.material.opacity = anyTrapped ? 0.88 : 0.5;
  }
  if (roshanModel) {
    const base = roshanModel.userData.baseScale ?? ROSHAN_ESCALA;
    const respiro = Math.sin(t * (anyTrapped ? 3.5 : 1)) * (anyTrapped ? 0.04 : 0.015);
    roshanModel.scale.y = base * (1 + respiro);
  }
  roshanGroup.rotation.y = ROSHAN_GIRO + (anyTrapped ? Math.sin(t * 0.9) * 0.25 : 0);
}

// ============================================================
// TIENDA SECRETA — PUESTO DEL MERCADER SOBRE TIENDA_SECRETA (20)
// ============================================================
const TIENDA_ESCALA = 0.72;
const TIENDA_ALTURA_CASILLA = 0.18;

function buildTienda() {
  if (tiendaGroup) return;
  const pos = getTileWorldPos(SECRET_SHOP_POS);
  const haciaCentro = new THREE.Vector3(-pos.x, 0, -pos.z).normalize();

  tiendaGroup = new THREE.Group();
  tiendaGroup.position.set(pos.x, TIENDA_ALTURA_CASILLA, pos.z);
  tiendaGroup.rotation.y = Math.atan2(haciaCentro.x, haciaCentro.z);
  scene.add(tiendaGroup);

  tiendaLuz = new THREE.PointLight(0xffb45a, 1.8, 4.5);
  tiendaLuz.position.set(0, 1.4, 0.8);
  tiendaGroup.add(tiendaLuz);

  new GLTFLoader().load(
    "/static/carreta_mercader.glb",
    (gltf) => {
      const modelo = gltf.scene;
      modelo.updateMatrixWorld(true);

      const caja = new THREE.Box3().setFromObject(modelo);
      const maxDim = Math.max(caja.max.x - caja.min.x, caja.max.z - caja.min.z, 0.001);
      const escala = (CORNER_SIZE * 0.72 * TIENDA_ESCALA) / maxDim;
      const centro = caja.getCenter(new THREE.Vector3());

      modelo.scale.setScalar(escala);
      modelo.position.set(-centro.x * escala, -caja.min.y * escala, -centro.z * escala);

      modelo.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        if (o.material) {
          o.material = o.material.clone();
          o.material.flatShading = true;
        }
      });

      tiendaModel = modelo;
      tiendaGroup.add(modelo);
    },
    undefined,
    (err) => console.error("No se pudo cargar carreta_mercader.glb", err)
  );
}

function animarTienda(t) {
  if (!tiendaLuz) return;
  const hayCliente = currentState?.players?.some(
    (p) => p.position === SECRET_SHOP_POS && !p.in_roshan && !p.bankrupt
  ) ?? false;
  tiendaLuz.intensity = (hayCliente ? 3.2 : 1.8) + Math.sin(t * 7) * 0.15;
}

// ============================================================
// LECHO AJUSTADO AL BORDE REAL DE LAS CASILLAS
// ============================================================
function zonaDelMapa(x, z) {
  const u = (x - z) / Math.SQRT2;
  const d = (x + z) / Math.SQRT2 - (1.1 * Math.sin(u * 0.55) + 0.45 * Math.sin(u * 1.4 + 1));
  if (Math.abs(d) < 1.5) return "rio";
  return d < 0 ? "radiant" : "dire";
}

function azarConSemilla(n) {
  let semilla = (n + 11) * 48271;
  return () => (semilla = (semilla * 16807) % 2147483647) / 2147483647;
}

function construirLecho() {
  const colores = { radiant: 0x2f6b24, dire: 0x5c221d, rio: 0x174f55 };
  const rnd = azarConSemilla(500);
  const pasos = 240;
  const dentro = 9.2;
  const fuera = BORDE + CORNER_SIZE / 2 - 0.04;
  const pos = [], col = [];
  const borde = [];
  for (let i = 0; i < pasos; i++) {
    const a = (i / pasos) * Math.PI * 2;
    const m = Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    const x = Math.cos(a) / m, z = Math.sin(a) / m;
    const r = fuera + (rnd() - 0.5) * 0.04;
    borde.push({ i: [x * dentro, z * dentro], f: [x * r, z * r] });
  }
  const c = new THREE.Color();
  const vertice = ([x, z]) => {
    c.set(colores[zonaDelMapa(x, z)]);
    pos.push(x, -0.05, z);
    col.push(c.r, c.g, c.b);
  };
  for (let k = 0; k < pasos; k++) {
    const A = borde[k], B = borde[(k + 1) % pasos];
    [A.i, B.i, A.f, B.i, B.f, A.f].forEach(vertice);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const lecho = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.95, side: THREE.DoubleSide,
  }));
  lecho.receiveShadow = true;
  scene.add(lecho);
}

// Marco de piedra y oro alrededor del tablero, con cristales de bando en las esquinas
function buildMarcoTablero() {
  const borde = BORDE + CORNER_SIZE / 2;
  const grosor = 0.5;
  const largo = borde * 2 + grosor * 2;
  const piedra = _mat(0x241e1d, { roughness: 0.75, metalness: 0.35 });
  const dorado = _mat(0xc9963b, { roughness: 0.35, metalness: 0.8 });

  [[0, -borde - grosor / 2], [0, borde + grosor / 2]].forEach(([x, z]) => {
    const barra = new THREE.Mesh(new THREE.BoxGeometry(largo, 0.28, grosor), piedra);
    barra.position.set(x, -0.02, z); barra.receiveShadow = true; scene.add(barra);
    const filete = new THREE.Mesh(new THREE.BoxGeometry(largo, 0.05, 0.07), dorado);
    filete.position.set(x, 0.13, z); scene.add(filete);
  });
  [[-borde - grosor / 2, 0], [borde + grosor / 2, 0]].forEach(([x, z]) => {
    const barra = new THREE.Mesh(new THREE.BoxGeometry(grosor, 0.28, largo), piedra);
    barra.position.set(x, -0.02, z); barra.receiveShadow = true; scene.add(barra);
    const filete = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, largo), dorado);
    filete.position.set(x, 0.13, z); scene.add(filete);
  });

  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz], i) => {
    const x = sx * (borde + 0.25), z = sz * (borde + 0.25);
    const color = zonaDelMapa(x, z) === "radiant" ? 0x4be3ff : 0xff4b2b;
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.36, 0.42, 8), piedra);
    pedestal.position.set(x, 0.02, z); pedestal.castShadow = true; scene.add(pedestal);
    const gema = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.22),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.1, flatShading: true })
    );
    gema.position.set(x, 0.46, z); gema.castShadow = true;
    gema.userData.brasero = i;
    scene.add(gema);
    braseros.push(gema);
  });
}

// ============================================================
// CASILLAS ESTILO DOTA 2 (PIEDRA OSCURA, ORO, RADIANT / DIRE)
// ============================================================
const PX = 240;
const ORO = "#d9a441";
const ORO_CLARO = "#ffe29a";
const TEXTO = "#f4ecd8";
const RADIANT_HEX = "#37d6c4";
const DIRE_HEX = "#e8533f";

const EMBLEMA_GRUPO = {
  "carril bot": "lane",
  "río": "river",
  "jungla": "jungle",
  "carril mid": "lane",
  "offlane": "lane",
  "torre t2": "tower",
  "base dire": "fortress",
  "trono / ancestral": "ancient",
};

const tileTextures = {};

function acentoCasilla(tile) {
  switch (tile.type) {
    case "source": return "#00f5ff";
    case "roshan": return "#ff5a1f";
    case "secret_shop": return "#f5b942";
    case "go_roshan": return "#ff3158";
    case "gold_rune": return "#ffd700";
    case "random_rune": return "#d85cff";
    default: {
      const pos = getTileWorldPos(tile.id);
      return zonaDelMapa(pos.x, pos.z) === "radiant" ? RADIANT_HEX : DIRE_HEX;
    }
  }
}

function medidasCasilla(id) {
  return id % 10 === 0 ? [CORNER_SIZE, CORNER_SIZE] : [TILE_SIZE, CORNER_SIZE];
}

// Textura de piedra tallada + vetas, determinista por casilla
function fondoPiedra(ctx, W, H, id, acento) {
  const grad = ctx.createRadialGradient(W / 2, H * 0.42, 20, W / 2, H / 2, Math.max(W, H) * 0.78);
  grad.addColorStop(0, "#292735");
  grad.addColorStop(0.65, "#1b1a26");
  grad.addColorStop(1, "#101019");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  let sem = (id + 7) * 7919;
  const rnd = () => (sem = (sem * 16807) % 2147483647) / 2147483647;
  ctx.fillStyle = "rgba(255,255,255,0.045)";
  for (let i = 0; i < 90; i++) {
    const x = rnd() * W, y = rnd() * H, r = 1 + rnd() * 3;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = "rgba(0,0,0,0.28)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 3; i++) {
    let x = rnd() * W, y = rnd() * H;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let k = 0; k < 4; k++) { x += (rnd() - 0.5) * 90; y += (rnd() - 0.5) * 90; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  // Resplandor sutil del bando / runa
  const halo = ctx.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, W * 0.7);
  halo.addColorStop(0, "rgba(0,0,0,0)");
  halo.addColorStop(1, acento + "22");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);
}

function marcoDorado(ctx, W, H, acento, esquinas = false) {
  ctx.save();
  if (esquinas) {
    ctx.shadowColor = acento;
    ctx.shadowBlur = 18;
  }
  ctx.strokeStyle = ORO;
  ctx.lineWidth = esquinas ? 12 : 10;
  ctx.strokeRect(5, 5, W - 10, H - 10);
  ctx.restore();
  ctx.strokeStyle = acento;
  ctx.lineWidth = 3;
  ctx.strokeRect(18, 18, W - 36, H - 36);
  // Remaches dorados
  [[28, 28], [W - 28, 28], [28, H - 28], [W - 28, H - 28]].forEach(([x, y]) => {
    ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.fillStyle = ORO_CLARO; ctx.fill();
    ctx.strokeStyle = "#3b2a12"; ctx.lineWidth = 2; ctx.stroke();
  });
}

function monedaIcono(ctx, x, y, r) {
  ctx.save();
  ctx.shadowColor = "#ffcf40";
  ctx.shadowBlur = 10;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = "#f6c94c"; ctx.fill();
  ctx.restore();
  ctx.beginPath(); ctx.arc(x, y, r * 0.72, 0, Math.PI * 2);
  ctx.strokeStyle = "#7b5314"; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.fillStyle = "#7b5314";
  ctx.font = `bold ${Math.round(r * 1.15)}px Segoe UI, sans-serif`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText("G", x, y + 1);
}

// Emblemas vectoriales por tipo de casilla / grupo (sin assets externos)
function dibujarEmblema(ctx, tipo, cx, cy, r, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = color;
  ctx.shadowBlur = 20;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 5;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const R = r;

  if (tipo === "lane") {
    for (let i = -1; i <= 1; i++) {
      const y = i * R * 0.42;
      ctx.beginPath();
      ctx.moveTo(-R * 0.62, y + R * 0.22);
      ctx.lineTo(0, y - R * 0.22);
      ctx.lineTo(R * 0.62, y + R * 0.22);
      ctx.stroke();
    }
  } else if (tipo === "river") {
    for (let i = -1; i <= 1; i++) {
      const y = i * R * 0.38;
      ctx.beginPath();
      ctx.moveTo(-R * 0.7, y);
      ctx.bezierCurveTo(-R * 0.25, y - R * 0.3, R * 0.25, y + R * 0.3, R * 0.7, y);
      ctx.stroke();
    }
  } else if (tipo === "jungle") {
    ctx.beginPath();
    ctx.moveTo(0, -R * 0.75); ctx.lineTo(R * 0.6, R * 0.25);
    ctx.lineTo(-R * 0.6, R * 0.25); ctx.closePath(); ctx.fill();
    ctx.fillRect(-R * 0.1, R * 0.22, R * 0.2, R * 0.55);
    [-1, 1].forEach((s) => {
      ctx.beginPath();
      ctx.moveTo(s * R * 0.72, -R * 0.45);
      ctx.quadraticCurveTo(s * R * 0.3, -R * 0.2, s * R * 0.55, R * 0.1);
      ctx.stroke();
    });
  } else if (tipo === "tower") {
    ctx.beginPath();
    ctx.moveTo(-R * 0.45, R * 0.65); ctx.lineTo(-R * 0.45, -R * 0.15);
    for (let i = 0; i < 3; i++) {
      const x = -R * 0.45 + i * R * 0.3;
      ctx.lineTo(x, -R * 0.15); ctx.lineTo(x, -R * 0.45);
      ctx.lineTo(x + R * 0.15, -R * 0.45); ctx.lineTo(x + R * 0.15, -R * 0.15);
    }
    ctx.lineTo(R * 0.45, -R * 0.15); ctx.lineTo(R * 0.45, R * 0.65);
    ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, R * 0.18, R * 0.16, 0, Math.PI * 2); ctx.fill();
  } else if (tipo === "fortress") {
    ctx.beginPath();
    ctx.moveTo(0, -R * 0.75); ctx.lineTo(R * 0.62, -R * 0.45);
    ctx.lineTo(R * 0.5, R * 0.35); ctx.lineTo(0, R * 0.78);
    ctx.lineTo(-R * 0.5, R * 0.35); ctx.lineTo(-R * 0.62, -R * 0.45);
    ctx.closePath(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-R * 0.35, 0); ctx.lineTo(R * 0.35, 0);
    ctx.moveTo(0, -R * 0.4); ctx.lineTo(0, R * 0.45);
    ctx.stroke();
  } else if (tipo === "ancient" || tipo === "source") {
    ctx.beginPath();
    ctx.moveTo(0, -R * 0.85); ctx.lineTo(R * 0.5, 0);
    ctx.lineTo(0, R * 0.85); ctx.lineTo(-R * 0.5, 0);
    ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, R * 0.9, 0, Math.PI * 2); ctx.stroke();
    [-1, 1].forEach((s) => {
      ctx.beginPath();
      ctx.moveTo(s * R * 0.72, -R * 0.35); ctx.lineTo(s * R * 0.95, -R * 0.6);
      ctx.moveTo(s * R * 0.72, R * 0.35); ctx.lineTo(s * R * 0.95, R * 0.6);
      ctx.stroke();
    });
  } else if (tipo === "roshan") {
    ctx.beginPath(); ctx.arc(0, R * 0.1, R * 0.6, Math.PI, 0); ctx.stroke();
    [-1, 1].forEach((s) => {
      ctx.beginPath();
      ctx.moveTo(s * R * 0.5, -R * 0.25);
      ctx.quadraticCurveTo(s * R * 0.95, -R * 0.85, s * R * 0.35, -R * 0.72);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(s * R * 0.22, -R * 0.05, R * 0.09, 0, Math.PI * 2); ctx.fill();
    });
  } else if (tipo === "secret_shop") {
    ctx.beginPath(); ctx.arc(0, 0, R * 0.78, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * R * 0.3, Math.sin(a) * R * 0.3);
      ctx.lineTo(Math.cos(a) * R * 0.72, Math.sin(a) * R * 0.72);
      ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(0, 0, R * 0.22, 0, Math.PI * 2); ctx.fill();
  } else if (tipo === "go_roshan") {
    ctx.beginPath(); ctx.arc(0, -R * 0.1, R * 0.6, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -R * 0.5); ctx.lineTo(R * 0.25, R * 0.1); ctx.lineTo(-R * 0.25, R * 0.1);
    ctx.closePath(); ctx.fill();
  } else if (tipo === "gold_rune") {
    monedaIcono(ctx, 0, 0, R * 0.72);
  } else {
    // Runa aleatoria: círculo rúnico con estrella
    ctx.beginPath(); ctx.arc(0, 0, R * 0.76, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const rad = i % 2 ? R * 0.32 : R * 0.72;
      i ? ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad) : ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath(); ctx.stroke();
  }
  ctx.restore();
}

function makeTileTexture(tile, imagen) {
  const [ancho, fondo] = medidasCasilla(tile.id);
  const W = Math.round(ancho * PX), H = Math.round(fondo * PX);
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const acento = acentoCasilla(tile);

  const texto = (t, x, y, tam, maximo, color = TEXTO) => {
    ctx.font = `bold ${tam}px Segoe UI, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0,0,0,0.9)";
    ctx.shadowBlur = 6;
    ctx.fillStyle = color;
    ctx.fillText(t.toUpperCase(), x, y, maximo);
    ctx.shadowBlur = 0;
  };
  const corte = tile.name.lastIndexOf(" ");
  const lineas = corte < 0 ? [tile.name] : [tile.name.slice(0, corte), tile.name.slice(corte + 1)];

  const foto = (img, x, y, lado) => {
    const m = Math.min(img.width, img.height);
    ctx.save();
    ctx.shadowColor = acento;
    ctx.shadowBlur = 16;
    ctx.drawImage(img, (img.width - m) / 2, (img.height - m) / 2, m, m, x, y, lado, lado);
    ctx.restore();
    ctx.strokeStyle = ORO;
    ctx.lineWidth = 5;
    ctx.strokeRect(x, y, lado, lado);
  };

  const entry = { tile, canvas, ctx, tex, img: null, firma: "" };

  const dibujar = () => {
    const img = entry.img;
    ctx.clearRect(0, 0, W, H);
    fondoPiedra(ctx, W, H, tile.id, acento);

    if (tile.id % 10 === 0) {
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.rotate(-Math.PI / 4);
      const lado = W * 0.62;
      ctx.save();
      ctx.shadowColor = acento;
      ctx.shadowBlur = 28;
      ctx.fillStyle = "#1c1b27";
      ctx.fillRect(-lado / 2, -lado / 2, lado, lado);
      ctx.restore();
      ctx.strokeStyle = ORO;
      ctx.lineWidth = 10;
      ctx.strokeRect(-lado / 2, -lado / 2, lado, lado);
      ctx.strokeStyle = acento;
      ctx.lineWidth = 3;
      ctx.strokeRect(-lado / 2 + 14, -lado / 2 + 14, lado - 28, lado - 28);
      if (img) foto(img, -lado * 0.32, -lado * 0.32, lado * 0.64);
      else dibujarEmblema(ctx, tile.type, 0, 0, lado * 0.24, acento);
      texto(lineas[0], 0, -W * 0.40, 45, W * 0.58, ORO_CLARO);
      texto(lineas.slice(1).join(" "), 0, W * 0.40, 42, W * 0.58, TEXTO);
      ctx.restore();
      marcoDorado(ctx, W, H, acento, true);
    } else {
      const esPropiedad = tile.type === "property";
      const banda = esPropiedad ? H * 0.21 : 0;
      const ownerId = currentState?.owners?.[String(tile.id)];
      const owner = ownerId ? currentState?.players?.find((p) => p.pid === ownerId) : null;
      const nivel = currentState?.towers?.[String(tile.id)] ?? 0;

      if (esPropiedad) {
        const grad = ctx.createLinearGradient(0, 0, 0, banda);
        grad.addColorStop(0, tile.color);
        grad.addColorStop(1, "#181822");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, banda);
        ctx.fillStyle = ORO;
        ctx.fillRect(0, banda - 6, W, 6);
      }

      lineas.forEach((l, i) => texto(l, W / 2, banda + 50 + i * 44, 40, W - 40, ORO_CLARO));

      const centroY = banda + (H - banda - 120) * 0.56;
      if (esPropiedad) {
        dibujarEmblema(ctx, EMBLEMA_GRUPO[tile.group] || "ancient", W / 2, centroY, 62, tile.color);
      } else if (img && tile.type === "gold_rune") {
        foto(img, (W - 200) / 2, centroY - 100, 200);
      } else {
        dibujarEmblema(ctx, tile.type, W / 2, centroY, 66, acento);
      }

      if (esPropiedad && owner) {
        // Color del héroe dueño + indicadores de torres construidas
        ctx.fillStyle = owner.hero.color;
        ctx.fillRect(0, 0, 14, H);
        ctx.fillRect(0, 0, W, 9);
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.arc(W - 40 - i * 34, banda / 2, 10, 0, Math.PI * 2);
          ctx.fillStyle = i <= nivel ? ORO_CLARO : "rgba(255,255,255,0.2)";
          ctx.fill();
          ctx.strokeStyle = "#2a1e10";
          ctx.lineWidth = 3;
          ctx.stroke();
        }
      }

      if (tile.price > 0) {
        const py = H - 126;
        ctx.fillStyle = "rgba(9,10,18,0.94)";
        ctx.fillRect(18, py, W - 36, 106);
        ctx.strokeStyle = ORO;
        ctx.lineWidth = 4;
        ctx.strokeRect(18, py, W - 36, 106);
        monedaIcono(ctx, 50, py + 36, 19);
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillStyle = ORO_CLARO;
        ctx.font = "bold 40px Segoe UI, sans-serif";
        ctx.fillText(`${tile.price} G`, 82, py + 36, W - 110);
        ctx.fillStyle = TEXTO;
        ctx.font = "600 26px Segoe UI, sans-serif";
        ctx.fillText(`RENTA ${tile.rent} G`, 82, py + 80, W - 110);
      } else {
        ctx.fillStyle = "rgba(9,10,18,0.88)";
        ctx.fillRect(18, H - 66, W - 36, 46);
        texto(tile.type === "gold_rune" ? "RUNA DE ORO" : "RUNA ALEATORIA", W / 2, H - 43, 26, W - 50, acento);
      }

      marcoDorado(ctx, W, H, acento);
    }
    tex.needsUpdate = true;
  };

  entry.dibujar = dibujar;
  entry.firma = `${currentState?.owners?.[String(tile.id)] || ""}:${currentState?.towers?.[String(tile.id)] ?? 0}`;
  dibujar();
  if (imagen) {
    const img = new Image();
    img.onload = () => { entry.img = img; dibujar(); };
    img.onerror = () => console.error(`No se pudo cargar ${imagen}`);
    img.src = imagen;
  }
  tileTextures[tile.id] = entry;
  return tex;
}

// Redibuja solo las casillas cuyo dueño o nivel de torre cambió
function refrescarCasillas() {
  Object.values(tileTextures).forEach((e) => {
    const owner = currentState?.owners?.[String(e.tile.id)] || "";
    const nivel = currentState?.towers?.[String(e.tile.id)] ?? 0;
    const firma = `${owner}:${nivel}`;
    if (firma !== e.firma) {
      e.firma = firma;
      e.dibujar();
    }
  });
}

// Monolito / círculo de runas: usa monolito.glb como base en el suelo.
function buildCromlech() {
  const cfg = DECK_CONFIGS.random;
  const group = new THREE.Group();
  group.position.set(cfg.x, 0.0, cfg.z);
  group.rotation.y = cfg.rotY;
  scene.add(group);
  deckGroups.random = group;

  new GLTFLoader().load(
    "/static/monolito.glb",
    (gltf) => {
      const modelo = gltf.scene;
      const tintePiedra = new THREE.Color(0x7a7368); // piedra neutra que combina con el entorno
      modelo.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        o.userData.deckKey = "random";
        const aplicar = (m) => {
          if (!m) return m;
          const mc = m.clone ? m.clone() : m;
          if (mc.color) mc.color.lerp(tintePiedra, 0.45);
          if ("metalness" in mc) mc.metalness = Math.min(Number.isFinite(mc.metalness) ? mc.metalness : 0, 0.12);
          if ("roughness" in mc) mc.roughness = Math.max(Number.isFinite(mc.roughness) ? mc.roughness : 1, 0.88);
          mc.needsUpdate = true;
          return mc;
        };
        o.material = Array.isArray(o.material) ? o.material.map(aplicar) : aplicar(o.material);
      });
      // Escala el monolito para que funcione como base/círculo bajo los cristales
      const caja = new THREE.Box3().setFromObject(modelo);
      const tam = caja.getSize(new THREE.Vector3());
      const escala = 4.4 / Math.max(Math.max(tam.x, tam.z), 0.001);
      const centro = caja.getCenter(new THREE.Vector3());
      modelo.scale.setScalar(escala);
      // Apoyado en el suelo del mapa
      modelo.position.set(-centro.x * escala, -caja.min.y * escala - 0.01, -centro.z * escala);
      group.add(modelo);
      cromlechNucleo = null; // base fija en el suelo
    },
    undefined,
    (err) => console.error("No se pudo cargar monolito.glb", err)
  );
}

function buildCoinPiles() {
  const radio = 0.5, grosor = 0.11;
  const perfil = [
    [0, -0.35], [0.85, -0.35], [0.85, -0.5], [1, -0.5],
    [1, 0.5], [0.85, 0.5], [0.85, 0.35], [0, 0.35],
  ].map(([r, h]) => new THREE.Vector2(r * radio, h * grosor));
  const perfilDuro = perfil.flatMap((p, i) =>
    i === 0 || i === perfil.length - 1 ? [p] : [p, p.clone()]
  );
  const geo = new THREE.LatheGeometry(perfilDuro, 24);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffd700, metalness: 0.85, roughness: 0.25,
    emissive: 0x3a2400, // brilla un poco aun en la sombra de la cueva
    envMap: pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture,
  });
  pmrem.dispose();
  const rnd = (n) => { const v = Math.sin(n * 12.9898) * 43758.5453; return v - Math.floor(v); };
  const coins = [];
  const paso = 0.2, alto = 0.042;
  let n = 0;
  // montaña dentro de la cueva: más alta al fondo y bajando hacia la boca
  for (let row = -8; row <= 8; row++) {
    for (let col = -5; col <= 5; col++) {
      const x = col * paso + (row & 1 ? paso / 2 : 0);
      const z = -0.3 + row * paso * 0.82;
      if (Math.hypot(x / 0.85, (z + 0.3) / 1.2) > 1) continue;
      const d = Math.min(1, Math.hypot(x / 0.95, (z + 0.55) / 1.4));
      const total = 1 + Math.round(17 * (1 - d) ** 1.1 * (0.7 + 0.5 * rnd(++n)));
      for (let k = 0; k < total; k++) {
        const top = k === total - 1;
        const tilt = top ? (rnd(++n) - 0.4) * 0.9 : 0;
        coins.push({
          x: x + (rnd(++n) - 0.5) * 0.05,
          y: alto * (k + 0.5) + Math.abs(Math.sin(tilt)) * 0.1,
          z: z + (rnd(++n) - 0.5) * 0.05,
          rx: tilt,
          rz: top ? (rnd(++n) - 0.5) * Math.abs(tilt) : 0,
        });
      }
    }
  }
  // oro que se derrama por la boca
  for (let i = 0; i < 60; i++) {
    const lejos = rnd(++n) ** 1.6;
    coins.push({
      x: (rnd(++n) - 0.5) * (1.3 + lejos),
      y: 0.025,
      z: 0.8 + lejos * 1.3,
      rx: (rnd(++n) - 0.5) * 0.3,
      rz: (rnd(++n) - 0.5) * 0.3,
    });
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
  mesh.position.y = 0.02;
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.userData.deckKey = "gold";
  mesh.frustumCulled = false;
  deckGroups.gold.add(mesh);

  monedas = {
    mesh,
    lista: coins.map((c, i) => ({
      ...c,
      demora: rnd(i + 0.3) * 0.25,
      fuerza: 0.03 + rnd(i + 0.7) * 0.12,
      giro: (rnd(i + 1.9) - 0.5) * 14,
    })),
  };
}

function ponerBorde(grupo, grosor = 0.018) {
  const negro = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide });
  const piezas = grupo.children.filter((o) => o.isMesh);
  piezas.forEach((pieza) => {
    const geo = pieza.geometry.clone();
    geo.computeVertexNormals();
    const pos = geo.attributes.position, nor = geo.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      pos.setXYZ(
        i,
        pos.getX(i) + (nor.getX(i) * grosor) / pieza.scale.x,
        pos.getY(i) + (nor.getY(i) * grosor) / pieza.scale.y,
        pos.getZ(i) + (nor.getZ(i) * grosor) / pieza.scale.z
      );
    }
    const borde = new THREE.Mesh(geo, negro);
    borde.position.copy(pieza.position);
    borde.rotation.copy(pieza.rotation);
    borde.scale.copy(pieza.scale);
    grupo.add(borde);
  });
}

function creadoresDeRunas() {
  const mat = (color, glow = 0.3) => new THREE.MeshStandardMaterial({
    color, emissive: color, emissiveIntensity: glow,
    roughness: 0.3, metalness: 0.15, flatShading: true,
  });
  const shard = (parent, material, r, h, x = 0, y = 0, z = 0, tilt = 0) => {
    const pts = [[0, -0.5], [0.7, -0.28], [1, 0.3], [0.65, 0.42], [0, 0.5]]
      .map(([pr, ph]) => new THREE.Vector2(pr * r, ph * h));
    const mesh = new THREE.Mesh(new THREE.LatheGeometry(pts, 6), material);
    mesh.position.set(x, y, z); mesh.rotation.z = tilt; parent.add(mesh);
  };
  const ring = (parent, material, radius, tube, y, rx, ry) => {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 8, 32), material);
    mesh.position.y = y; mesh.rotation.set(rx, ry, 0); parent.add(mesh);
  };
  return [
    (g) => {
      shard(g, mat(0x6fdc2f), 0.11, 0.55);
      const vine = mat(0x4a3428, 0);
      ring(g, vine, 0.11, 0.018, -0.08, 1.2, 0.3);
      ring(g, vine, 0.11, 0.018, 0.1, 1.9, -0.4);
      [[-0.14, 0.24], [0.14, 0.18], [-0.13, -0.06]].forEach(([x, y]) => {
        const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), mat(0x4fb520));
        leaf.scale.set(1.3, 0.6, 0.4); leaf.position.set(x, y, 0.04); g.add(leaf);
      });
    },
    (g) => shard(g, mat(0x3a3447, 0.15), 0.13, 0.5),
    (g) => {
      const m = mat(0xe8260f);
      shard(g, m, 0.1, 0.58, -0.02);
      shard(g, m, 0.08, 0.4, 0.08, -0.02, 0, -0.1);
    },
    (g) => {
      const m = mat(0xf2ad2e);
      shard(g, m, 0.075, 0.42, -0.085, -0.02, 0.02, 0.12);
      shard(g, m, 0.07, 0.38, 0, 0.04, -0.05);
      shard(g, m, 0.075, 0.42, 0.085, -0.02, 0.02, -0.12);
    },
    (g) => {
      const m = mat(0x5b8cff);
      shard(g, m, 0.055, 0.6, 0, 0.03);
      shard(g, m, 0.05, 0.45, -0.07, -0.04, 0.04, 0.3);
      shard(g, m, 0.05, 0.48, 0.07, -0.03, 0.03, -0.15);
      shard(g, m, 0.04, 0.3, -0.11, -0.1, 0, 0.7);
    },
    (g) => {
      shard(g, mat(0xe8740c), 0.12, 0.48);
      const m = mat(0xffbf0a, 0.6);
      ring(g, m, 0.18, 0.016, 0.06, 1.2, 0.45);
      ring(g, m, 0.18, 0.016, -0.12, 1.75, -0.2);
    },
    (g) => shard(g, mat(0xa62fd0), 0.13, 0.55, 0, 0, 0, -0.12),
  ];
}

const RUNA_ALTURA = 0.7;
const RUNA_ESCALA = 1.6;

// Las 5 runas giran en círculo alrededor del monolito (crómlech)
function buildRuneCrystals() {
  const creadores = creadoresDeRunas();
  runeCrystals = creadores.map((build, i) => {
    const g = new THREE.Group();
    build(g); ponerBorde(g); g.scale.setScalar(RUNA_ESCALA);
    const a = (i / creadores.length) * Math.PI * 2;
    g.position.set(Math.cos(a) * 1.3, RUNA_ALTURA, Math.sin(a) * 1.3);
    g.traverse((o) => { o.castShadow = true; o.userData.deckKey = "random"; });
    deckGroups.random.add(g);

    let color = null;
    g.traverse((o) => { if (!color && o.material?.emissive) color = o.material.color; });
    const brillo = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.3, 32),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, side: THREE.DoubleSide })
    );
    brillo.rotation.x = -Math.PI / 2;
    brillo.position.set(g.position.x, 0.09, g.position.z);
    brillo.userData.deckKey = "random";
    deckGroups.random.add(brillo);
    return g;
  });
}

const RUNA_CAMBIO = 2;
const RUNAS_CASILLA = [
  { tipo: "haste",    color: 0xe8260f },
  { tipo: "regen",    color: 0x6fdc2f },
  { tipo: "invis",    color: 0xa62fd0 },
  { tipo: "double",   color: 0x5b8cff },
  { tipo: "illusion", color: 0xf2ad2e },
];
let runasCasilla = [];

function buildRunaDeCasilla(tile, pos) {
  const creadores = creadoresDeRunas();

  const piedra = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.56, 0.1, 9), _mat(0x5d5752, { roughness: 0.95 }));
  piedra.position.set(pos.x, 0.22, pos.z);
  piedra.receiveShadow = true;
  scene.add(piedra);

  const brillo = new THREE.Mesh(
    new THREE.RingGeometry(0.22, 0.4, 32),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.7, side: THREE.DoubleSide })
  );
  brillo.rotation.x = -Math.PI / 2;
  brillo.position.set(pos.x, 0.278, pos.z);
  scene.add(brillo);

  const flotante = new THREE.Group();
  flotante.position.set(pos.x, 0.9, pos.z);
  scene.add(flotante);

  const modelos = RUNAS_CASILLA.map(({ tipo }) => {
    const g = new THREE.Group();
    creadores[RUNAS[tipo].cristal](g);
    ponerBorde(g);
    g.traverse((o) => { o.castShadow = true; });
    g.visible = false;
    flotante.add(g);
    return g;
  });

  runasCasilla.push({ id: tile.id, flotante, brillo, modelos, desfase: runasCasilla.length });
}

function animarRunasCasilla(t, dt) {
  runasCasilla.forEach((r) => {
    const actual = (Math.floor(t / RUNA_CAMBIO) + r.desfase) % RUNAS_CASILLA.length;
    r.modelos.forEach((m, i) => { m.visible = i === actual; });
    r.brillo.material.color.set(RUNAS_CASILLA[actual].color);

    const ocupada = currentState?.players?.some(
      (p) => p.position === r.id && !p.in_roshan && !p.bankrupt
    ) ?? false;
    const altura = (ocupada ? 2.4 : 0.9) + Math.sin(t * 2 + r.desfase) * 0.07;
    r.flotante.position.y = THREE.MathUtils.lerp(r.flotante.position.y, altura, Math.min(1, dt * 5));
    r.flotante.rotation.y = t * 0.9 + r.desfase;

    const entrada = THREE.MathUtils.smoothstep((t % RUNA_CAMBIO) / 0.3, 0, 1);
    r.flotante.scale.setScalar(1.7 * (0.4 + 0.6 * entrada));
  });
}

function levantarRuna(tipo) {
  if (RUNAS[tipo]) runaAnim = { indice: RUNAS[tipo].cristal, inicio: clock.elapsedTime };
}

function saltarMonedas() {
  oroAnim = { inicio: clock.elapsedTime };
  lanzarPorElMapa();
}

const TOTAL_VOLADORAS = 150;
const SALIDA = 0.3; // parte del vuelo que ocurre dentro de la cueva
const BOCA_Z = 1.7;  // distancia del centro de la cueva a la salida de la boca

function lanzarPorElMapa() {
  if (!monedas) return;
  if (!voladoras) {
    const mesh = new THREE.InstancedMesh(monedas.mesh.geometry, monedas.mesh.material, TOTAL_VOLADORAS);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    scene.add(mesh);
    voladoras = { mesh };
  }
  voladoras.inicio = clock.elapsedTime;
  voladoras.lista = Array.from({ length: TOTAL_VOLADORAS }, () => ({
    x: (Math.random() - 0.5) * 20,
    z: (Math.random() - 0.5) * 20,
    altura: 3 + Math.random() * 5,
    vuelo: 1.1 + Math.random() * 0.9,
    demora: Math.random() * 1.2,
    lado: (Math.random() - 0.5) * 0.8,
    giro: 4 + Math.random() * 10,
  }));
  voladoras.mesh.visible = true;
}

function animarVoladoras(t) {
  if (!voladoras || !voladoras.mesh.visible) return;
  const dt = t - voladoras.inicio;
  const dummy = new THREE.Object3D();
  const origen = DECK_CONFIGS.gold;
  let quedan = false;
  voladoras.lista.forEach((c, i) => {
    const edad = dt - c.demora;
    const p = THREE.MathUtils.clamp(edad / c.vuelo, 0, 1);
    const resto = 1 - THREE.MathUtils.clamp((edad - c.vuelo - 0.6) / 0.6, 0, 1);
    if (resto > 0) quedan = true;
    // primero salen por la boca de la cueva y luego vuelan por el mapa
    const frenteX = Math.sin(origen.rotY), frenteZ = Math.cos(origen.rotY);
    const dentro = Math.min(1, p / SALIDA); // del fondo a la boca
    const avance = THREE.MathUtils.lerp(-0.4, BOCA_Z, dentro);
    const bx = origen.x + frenteX * avance + frenteZ * c.lado;
    const bz = origen.z + frenteZ * avance - frenteX * c.lado;
    const q = Math.max(0, (p - SALIDA) / (1 - SALIDA));
    dummy.position.set(
      THREE.MathUtils.lerp(bx, c.x, q),
      THREE.MathUtils.lerp(0.65, 0.22, q) + Math.sin(q * Math.PI) * c.altura,
      THREE.MathUtils.lerp(bz, c.z, q)
    );
    const rodando = (1 - p) * c.giro;
    dummy.rotation.set(rodando, rodando * 0.5, 0);
    dummy.scale.set(0.4, 0.55, 0.4).multiplyScalar(edad < 0 ? 0 : resto);
    dummy.updateMatrix();
    voladoras.mesh.setMatrixAt(i, dummy.matrix);
  });
  voladoras.mesh.instanceMatrix.needsUpdate = true;
  voladoras.mesh.visible = quedan;
}

function animarMonedas(t) {
  if (!oroAnim || !monedas) return;
  const dt = t - oroAnim.inicio;
  const dummy = new THREE.Object3D();
  dummy.scale.set(0.26, 0.38, 0.26);
  monedas.lista.forEach((c, i) => {
    const p = THREE.MathUtils.clamp((dt - c.demora) / 1.1, 0, 1);
    const arco = Math.sin(p * Math.PI);
    dummy.position.set(c.x * (1 + arco * c.abrir), c.y + arco * c.fuerza, c.z * (1 + arco * c.abrir));
    dummy.rotation.set(c.rx + arco * c.giro, 0, c.rz + arco * c.giro * 0.5);
    dummy.updateMatrix();
    monedas.mesh.setMatrixAt(i, dummy.matrix);
  });
  monedas.mesh.instanceMatrix.needsUpdate = true;
  if (dt > 1.4) oroAnim = null;
}

function detectarRunas(logs) {
  if (logsPrevios) {
    let k = Math.min(logsPrevios.length, logs.length);
    while (k > 0 && logsPrevios.slice(-k).join("\n") !== logs.slice(0, k).join("\n")) k--;
    logs.slice(k).forEach((linea) => {
      if (linea.startsWith("🪙")) saltarMonedas();
      else if (linea.startsWith("✨")) {
        const tipo = Object.keys(RUNAS).find((r) => linea.includes(RUNAS[r].marca));
        if (tipo) levantarRuna(tipo);
      }
    });
  }
  logsPrevios = logs;
}

// ============================================================
// HEROES 3D
// ============================================================
const MODELOS_HEROE = {
  juggernaut: { archivo: "/static/juggernaut.glb", alto: 1.6, giro: 0 },
  lina:       { archivo: "/static/lina.glb",       alto: 1.65, giro: 0 },
  invoker:    { archivo: "/static/invoker.glb",    alto: 1.7, giro: 0 },
  pudge:      { archivo: "/static/pudge.glb",      alto: 1.5, giro: 0 },
};
const cargadorHeroes = new GLTFLoader();

function cargarModeloHeroe(group, cfg) {
  cargadorHeroes.load(
    cfg.archivo,
    (gltf) => {
      const modelo = gltf.scene;
      modelo.rotation.y = cfg.giro;
      modelo.updateMatrixWorld(true);

      const caja = new THREE.Box3().setFromObject(modelo);
      const escala = cfg.alto / (caja.max.y - caja.min.y);
      const centro = caja.getCenter(new THREE.Vector3());
      modelo.scale.setScalar(escala);
      modelo.position.set(-centro.x * escala, 0.15 - caja.min.y * escala, -centro.z * escala);

      modelo.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.frustumCulled = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => {
          if (!m) return;
          if ("metalness" in m) m.metalness = Math.min(Number.isFinite(m.metalness) ? m.metalness : 0, 0.15);
          if ("roughness" in m) m.roughness = Math.max(Number.isFinite(m.roughness) ? m.roughness : 1, 0.55);
        });
      });
      group.add(modelo);
    },
    undefined,
    (err) => console.error(`No se pudo cargar ${cfg.archivo}`, err)
  );
}

function agregarOrbes(group) {
  [0x00e5ff, 0xff2bd6, 0xffae00].forEach((c, idx) => {
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 12), new THREE.MeshBasicMaterial({ color: c }));
    const a = (idx / 3) * Math.PI * 2;
    orb.position.set(Math.cos(a) * 0.45, 1.35, Math.sin(a) * 0.45);
    orb.userData.isOrb = true; orb.userData.angle = a; group.add(orb);
  });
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

  const modelo = MODELOS_HEROE[hero.id];
  if (modelo) {
    cargarModeloHeroe(group, modelo);
    if (hero.id === "invoker") agregarOrbes(group);
    return group;
  }

  const body = new THREE.Mesh(
    new THREE.ConeGeometry(0.32, 0.95, 16),
    new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.3 })
  );
  body.position.y = 0.62; body.castShadow = true; group.add(body);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 18, 18),
    new THREE.MeshStandardMaterial({ color: 0xfff1dc, roughness: 0.4 })
  );
  head.position.y = 1.22; head.castShadow = true; group.add(head);

  return group;
}

// ============================================================
// CÁMARA
// ============================================================
const CAMARA = {
  inicio: new THREE.Vector3(0, 28, 28),
  cerca: 3,
  lejos: 52,
  zoom: 0.0012,
  suavidad: 10,
  limite: 14,
};
let zoomMeta = null;
let zoomFoco = null;
let vueloCamara = null;

function puntoBajoCursor(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  const rayo = new THREE.Raycaster();
  rayo.setFromCamera(new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  ), camera);
  const punto = rayo.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
  const l = CAMARA.limite;
  return punto && Math.abs(punto.x) <= l && Math.abs(punto.z) <= l ? punto : null;
}

function volarA(destino, posicion) {
  zoomMeta = null;
  vueloCamara = { destino, posicion };
}

function prepararCamara(container) {
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.6;
  controls.panSpeed = 0.8;
  controls.screenSpacePanning = false;
  controls.maxPolarAngle = Math.PI / 2.2;
  controls.minDistance = CAMARA.cerca;
  controls.maxDistance = CAMARA.lejos;

  container.addEventListener("wheel", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    const actual = zoomMeta ?? camera.position.distanceTo(controls.target);
    zoomMeta = THREE.MathUtils.clamp(actual * Math.exp(delta * CAMARA.zoom), CAMARA.cerca, CAMARA.lejos);
    zoomFoco = delta < 0 ? puntoBajoCursor(e) : null;
    vueloCamara = null;
  }, { capture: true, passive: false });

  renderer.domElement.addEventListener("pointerdown", () => { zoomMeta = null; vueloCamara = null; });

  renderer.domElement.addEventListener("dblclick", (e) => {
    const punto = puntoBajoCursor(e);
    if (!punto) return;
    const dir = camera.position.clone().sub(controls.target).normalize();
    volarA(punto, punto.clone().addScaledVector(dir, 8));
  });

  window.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() !== "r" || e.ctrlKey || e.metaKey || e.target.tagName === "INPUT") return;
    volarA(new THREE.Vector3(), CAMARA.inicio.clone());
  });
}

function animarCamara(dt) {
  const k = 1 - Math.exp(-dt * CAMARA.suavidad);
  if (vueloCamara) {
    controls.target.lerp(vueloCamara.destino, k);
    camera.position.lerp(vueloCamara.posicion, k);
    if (camera.position.distanceTo(vueloCamara.posicion) < 0.02) vueloCamara = null;
  } else if (zoomMeta !== null) {
    const actual = camera.position.distanceTo(controls.target);
    const nueva = actual + (zoomMeta - actual) * k;
    const centro = (zoomFoco ?? controls.target).clone();
    const factor = nueva / actual;
    camera.position.sub(centro).multiplyScalar(factor).add(centro);
    controls.target.sub(centro).multiplyScalar(factor).add(centro);
    if (Math.abs(zoomMeta - nueva) < 0.01) zoomMeta = null;
  }

  const t = controls.target;
  const fijo = t.clone();
  fijo.x = THREE.MathUtils.clamp(t.x, -CAMARA.limite, CAMARA.limite);
  fijo.y = THREE.MathUtils.clamp(t.y, 0, 2);
  fijo.z = THREE.MathUtils.clamp(t.z, -CAMARA.limite, CAMARA.limite);
  camera.position.add(fijo.clone().sub(t));
  t.copy(fijo);
}

function init3D(boardData) {
  if (scene) return;
  const container = document.getElementById("sceneContainer");
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x070b18);
  scene.fog = new THREE.Fog(0x070b18, 38, 82);

  camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 140);
  camera.position.copy(CAMARA.inicio);

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  container.appendChild(renderer.domElement);

  prepararCamara(container);

  const ambient = new THREE.AmbientLight(0x8aa8ff, 0.85);
  scene.add(ambient);
  const dirLight = new THREE.DirectionalLight(0xffffff, 1.3);
  dirLight.position.set(14, 26, 14);
  dirLight.castShadow = true;
  Object.assign(dirLight.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18 });
  dirLight.shadow.mapSize.set(2048, 2048);
  scene.add(dirLight);

  animarMapa = buildMapa(scene);

  buildCuevaGrande();
  buildCromlech();
  buildCoinPiles();
  buildRuneCrystals();
  buildRoshan();
  buildTorturador();
  buildTienda();
  cargarTorre();
  buildMarcoTablero();
  cargarDados();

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
        if (deckKey === "gold") saltarMonedas();
        else {
          const tipos = Object.keys(RUNAS);
          levantarRuna(tipos[Math.floor(Math.random() * tipos.length)]);
        }
        showToast(`${cfg.title}: se activa al caer en su casilla`);
      }
    }
  });

  tileMeshes = [];
  const cantoComun = new THREE.MeshStandardMaterial({ color: 0x2e241f, roughness: 0.6, metalness: 0.4 });
  boardData.forEach((tile) => {
    const pos = getTileWorldPos(tile.id);
    const [ancho, fondo] = medidasCasilla(tile.id);
    const cara = new THREE.MeshStandardMaterial({
      map: makeTileTexture(tile, imagenDeCasilla(tile)), roughness: 0.55, metalness: 0.15,
    });
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(ancho, 0.35, fondo),
      [cantoComun, cantoComun, cara, cantoComun, cantoComun, cantoComun]
    );
    mesh.position.set(pos.x, 0, pos.z);
    mesh.rotation.y = giroCasilla(tile.id);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    scene.add(mesh);
    tileMeshes.push(mesh);
    if (tile.type === "gold_rune") buildCuevaDeCasilla(tile, pos);

    // Filete luminoso según el bando (Radiant / Dire) o el tipo de casilla
    const borde = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry),
      new THREE.LineBasicMaterial({ color: new THREE.Color(acentoCasilla(tile)), transparent: true, opacity: 0.7 })
    );
    borde.position.copy(mesh.position);
    borde.rotation.copy(mesh.rotation);
    scene.add(borde);
    if (tile.type === "random_rune") buildRunaDeCasilla(tile, pos);

    const tg = new THREE.Group();
    tg.position.set(pos.x, 0.2, pos.z);
    tg.rotation.y = giroCasilla(tile.id);
    scene.add(tg);
    towerGroups[tile.id] = tg;
  });

  construirLecho();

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

  animarMonedas(t);
  animarVoladoras(t);
  animarDados(t);

  Object.entries(heroMeshes).forEach(([pid, mesh], idx) => {
    const targetTile = animQueue[pid] ?? 0;
    const current = heroVisualPos[pid] ?? 0;
    let hopY = 0;
    if (Math.abs(targetTile - current) > 0.02) {
      const next = current + Math.sign(targetTile - current) * Math.min(Math.abs(targetTile - current), dt * 5.0);
      heroVisualPos[pid] = next;
      const frac = next - Math.floor(next);
      hopY = Math.sin(frac * Math.PI) * 1.15;
    } else heroVisualPos[pid] = targetTile;

    const tileIdx = ((Math.round(heroVisualPos[pid]) % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
    const basePos = getTileWorldPos(tileIdx);
    const offsetAngle = (idx / 4) * Math.PI * 2;
    const destinoX = basePos.x + Math.cos(offsetAngle) * 0.4;
    const destinoZ = basePos.z + Math.sin(offsetAngle) * 0.4;
    // En "Runa de Oro" el héroe se para delante de la cueva
    const frenteCueva = currentState?.board?.[tileIdx]?.type === "gold_rune" ? 0.7 : 0;
    const haciaCentro = new THREE.Vector3(-basePos.x, 0, -basePos.z).normalize();
    const finalX = destinoX + haciaCentro.x * frenteCueva;
    const finalZ = destinoZ + haciaCentro.z * frenteCueva;
    mesh.position.x = THREE.MathUtils.lerp(mesh.position.x, finalX, 0.2);
    mesh.position.z = THREE.MathUtils.lerp(mesh.position.z, finalZ, 0.2);
    mesh.position.y = 0.18 + hopY + Math.sin(t * 3.5 + idx) * 0.04;
    mesh.rotation.y = t * 0.8 + idx;

    mesh.children.forEach((child) => {
      if (child.userData.isOrb) {
        const a = child.userData.angle + t * 3.2;
        child.position.set(Math.cos(a) * 0.48, 1.35 + Math.sin(t * 4) * 0.06, Math.sin(a) * 0.48);
      }
    });
  });

  runeCrystals.forEach((g, i) => {
    g.position.y = RUNA_ALTURA + Math.sin(t * 1.8 + i * 0.9) * 0.04;
    g.rotation.y = t * 0.6 + i * 0.9;

    let subida = 0;
    if (runaAnim && runaAnim.indice === i) {
      const p = (t - runaAnim.inicio) / 2.4;
      if (p >= 1) runaAnim = null;
      else subida = THREE.MathUtils.smoothstep(Math.min(p, 1 - p), 0, 0.25);
    }
    g.position.y += subida * 1.5;
    g.rotation.y += subida * t * 3;
    g.scale.setScalar(RUNA_ESCALA + subida * 1.4);
  });

  if (cromlechNucleo) {
    // reservado por si se usa un núcleo flotante; la base del monolito queda fija en el suelo
    cromlechNucleo.rotation.y = t * 0.25;
  }

  const anyTrapped = currentState?.players?.some((p) => p.in_roshan && !p.bankrupt) ?? false;
  animateRoshan(t, anyTrapped);

  if (animarMapa) animarMapa(t);

  animarTienda(t);
  animarRunasCasilla(t, dt);
  braseros.forEach((g, i) => {
    g.rotation.y = t * 0.9 + i;
    g.position.y = 0.46 + Math.sin(t * 2 + i) * 0.05;
  });

  animarCamara(dt);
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
    const destino = p.in_roshan ? ROSHAN_VISUAL_POS : p.position;
    // Al salir del pozo, el héroe reaparece en la casilla 10 en lugar de
    // retroceder animado desde la casilla 30 donde estaba con Roshan.
    if (!p.in_roshan && animQueue[p.pid] === ROSHAN_VISUAL_POS && heroMeshes[p.pid].userData.atrapado) {
      heroVisualPos[p.pid] = ROSHAN_POS;
    }
    heroMeshes[p.pid].userData.atrapado = p.in_roshan;
    animQueue[p.pid] = destino;
    heroMeshes[p.pid].visible = !p.bankrupt;
  });

  Object.keys(heroMeshes).forEach((pid) => {
    if (!activeIds.has(pid)) {
      scene.remove(heroMeshes[pid]);
      delete heroMeshes[pid];
    }
  });

  pintarTorres();
  refrescarCasillas();

  detectarRunas(state.logs || []);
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
    d.className = "log-line"; d.textContent = line; logPanel.appendChild(d);
  });

  const btnStart = document.getElementById("btnStart");
  const btnRoll = document.getElementById("btnRoll");
  const btnPayRoshan = document.getElementById("btnPayRoshan");
  const btnBuy = document.getElementById("btnBuy");
  const btnUpgrade = document.getElementById("btnUpgrade");
  const btnEndTurn = document.getElementById("btnEndTurn");
  const diceBadge = document.getElementById("diceBadge");

  [btnStart, btnRoll, btnPayRoshan, btnBuy, btnUpgrade, btnEndTurn, diceBadge].forEach((el) => el.classList.add("hidden"));

  if (state.status === "lobby" && state.players.length >= 2) btnStart.classList.remove("hidden");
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
      if (myPlayer.in_roshan && myPlayer.gold >= 1500) btnPayRoshan.classList.remove("hidden");
    } else {
      btnEndTurn.classList.remove("hidden");
      if (tile.type === "property" && !owner && myPlayer.gold >= tile.price) {
        btnBuy.classList.remove("hidden");
        btnBuy.textContent = `Comprar ${tile.name} (${tile.price}g)`;
      }
      if (owner === myPlayer.pid && towerLv < 3) {
        const upCost = Math.max(600, Math.floor(tile.price * 0.5));
        if (myPlayer.gold >= upCost) {
          btnUpgrade.classList.remove("hidden");
          btnUpgrade.textContent = `Mejorar Torre Nv.${towerLv + 1} (${upCost}g)`;
        }
      }
    }
  }

  if (state.last_event?.text && state.status === "playing") showToast(state.last_event.text);
}

// ============================================================
// DADOS 3D
// ============================================================
const DADO_TAM = 1.4;
const DADO_DURACION = 1.8;
const CARAS_DADO = {
  1: [0, 0, 1], 2: [1, 0, 0], 3: [0, -1, 0],
  4: [0, 1, 0], 5: [-1, 0, 0], 6: [0, 0, -1],
};
let dados = [];
let tirada = null;
let yaHabiaTirado = null;

function cargarDados() {
  new GLTFLoader().load(
    "/static/dado.glb",
    (gltf) => {
      dados = [0, 1].map(() => {
        const dado = gltf.scene.clone();
        dado.scale.setScalar(DADO_TAM);
        dado.traverse((o) => { o.castShadow = true; });
        dado.visible = false;
        scene.add(dado);
        return dado;
      });
    },
    undefined,
    (err) => console.error("No se pudo cargar dado.glb", err)
  );
}

function tirarDados3D(valores, alTerminar) {
  const frente = new THREE.Vector3(camera.position.x, 0, camera.position.z).normalize();
  const costado = new THREE.Vector3(frente.z, 0, -frente.x);
  const arriba = new THREE.Vector3(0, 1, 0);
  tirada = {
    inicio: clock.elapsedTime,
    alTerminar,
    dados: valores.map((valor, i) => {
      const lado = i === 0 ? -1 : 1;
      const final = new THREE.Quaternion()
        .setFromAxisAngle(arriba, (Math.random() - 0.5) * 0.8)
        .multiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...CARAS_DADO[valor]), arriba));
      return {
        final,
        desde: frente.clone().multiplyScalar(9).addScaledVector(costado, lado * 2.5),
        hasta: costado.clone().multiplyScalar(lado * 1.1),
        eje: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
        vueltas: Math.PI * (6 + Math.random() * 4),
      };
    }),
  };
  dados.forEach((d) => { d.visible = true; });
}

function animarDados(t) {
  if (!tirada) return;
  const dt = t - tirada.inicio;
  const p = THREE.MathUtils.clamp(dt / DADO_DURACION, 0, 1);
  const reposo = DADO_TAM / 2 - 0.04;
  let y;
  if (p < 0.5) y = THREE.MathUtils.lerp(6, reposo, (p / 0.5) ** 2);
  else if (p < 0.8) y = reposo + Math.sin(((p - 0.5) / 0.3) * Math.PI) * 1.6;
  else y = reposo + Math.sin(((p - 0.8) / 0.2) * Math.PI) * 0.45;
  const avance = 1 - (1 - p) ** 2;

  tirada.dados.forEach((c, i) => {
    const dado = dados[i];
    dado.position.lerpVectors(c.desde, c.hasta, avance);
    dado.position.y = y;
    dado.quaternion.setFromAxisAngle(c.eje, c.vueltas * (1 - p) ** 2).multiply(c.final);
  });

  if (p === 1 && tirada.alTerminar) {
    const avisar = tirada.alTerminar;
    tirada.alTerminar = null;
    avisar();
  }
  if (tirada && dt > DADO_DURACION + 2.5) {
    dados.forEach((d) => { d.visible = false; });
    tirada = null;
  }
}

function mostrarResultado(valores, nombre) {
  let cartel = document.getElementById("resultadoDados");
  if (!cartel) {
    cartel = document.createElement("div");
    cartel.id = "resultadoDados";
    cartel.style.cssText = "position:fixed;top:62px;left:50%;transform:translateX(-50%);z-index:30;" +
      "pointer-events:none;text-align:center;white-space:nowrap;padding:8px 28px;border-radius:14px;" +
      "background:rgba(10,14,28,0.94);border:2px solid #ffd700;box-shadow:0 0 24px rgba(255,215,0,0.55)";
    document.getElementById("gameView").appendChild(cartel);
  }
  const [a, b] = valores;
  const numero = document.createElement("div");
  numero.style.cssText = "font-size:2rem;font-weight:bold;color:#ffd700";
  numero.textContent = `🎲 ${a} + ${b} = ${a + b}`;
  const detalle = document.createElement("div");
  detalle.style.fontSize = "0.9rem";
  detalle.textContent = `${nombre}${a === b ? " · ¡Dobles!" : ""}`;
  cartel.replaceChildren(numero, detalle);
  cartel.classList.remove("hidden");
  clearTimeout(window._resultadoTimer);
  window._resultadoTimer = setTimeout(() => cartel.classList.add("hidden"), 3500);
}

function aplicarEstado(msg) {
  currentState = msg;
  sync3DState(msg);
  renderHUD(msg);
}

function recibirEstado(msg) {
  if (estadosEnEspera.length > 0) { estadosEnEspera.push(msg); return; }
  const nueva = msg.status === "playing" && msg.has_rolled && yaHabiaTirado === false;
  yaHabiaTirado = msg.has_rolled;
  if (!nueva || dados.length < 2) { aplicarEstado(msg); return; }

  estadosEnEspera.push(msg);
  ["btnRoll", "btnPayRoshan", "diceBadge"].forEach((id) => document.getElementById(id).classList.add("hidden"));
  document.getElementById("resultadoDados")?.classList.add("hidden");
  const quien = msg.players.find((p) => p.pid === msg.current_turn)?.username ?? "";
  tirarDados3D(msg.last_dice, () => {
    const ultimo = estadosEnEspera[estadosEnEspera.length - 1] || msg;
    estadosEnEspera = [];
    yaHabiaTirado = true;
    mostrarResultado(msg.last_dice, quien);
    aplicarEstado(ultimo);
  });
}

function sendMsg(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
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
    if (msg.type === "state") recibirEstado(msg);
  };
  ws.onclose = () => { if (pingTimer) { clearInterval(pingTimer); pingTimer = null; } };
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
  const enlace = `${location.origin}/?sala=${roomCode}`;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(enlace)
      .then(() => showToast("Enlace copiado al portapapeles"))
      .catch(() => showToast(`Enlace: ${enlace}`));
  } else {
    showToast(`Enlace: ${enlace}`);
  }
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