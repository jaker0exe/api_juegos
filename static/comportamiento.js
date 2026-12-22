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
let deckTopCards = {};
let runeCrystals = [];
let runaAnim = null;   // runa que se está levantando
let oroAnim = null;    // tiempo del salto de monedas
let monedas = null;
let voladoras = null;  // monedas que salen disparadas por el mapa
let logsPrevios = null;
let raycaster, pointer;
let clock = new THREE.Clock();

// Variables Roshan
let roshanGroup = null;
let roshanModel = null;
let animarMapa = null;
let roshanAura = null;

const BOARD_SIDE = 10;
const TILE_SIZE = 2.05;
const BOARD_SIZE = 36;
const SECRET_SHOP_POS = 18;  // casilla de la Tienda Secreta
const ROSHAN_POS = 9;        // casilla lógica de los atrapados (la usa el servidor)
const ROSHAN_VISUAL_POS = 27; // esquina donde se dibuja Roshan ("Ir a Roshan")

const TILE_IMAGES = {
  source: "/static/img/fuente.jpg",
  roshan: "/static/img/torturador.jpg",
  secret_shop: "/static/img/tienda_secreta.png",
  go_roshan: "/static/img/ir_roshan.jpeg",
  gold_rune: "/static/img/runa_oro.jpeg",
  random_rune: "/static/img/runas.jpeg",
};

const DECK_CONFIGS = {
  gold: { key: "gold", title: "RUNA DE ORO", subtitle: "Arca Comunal", color: "#ffd700", image: "/static/img/tipo_oro.jpeg", x: -4.6, z: -4.6, rotY: 0.22 },
  random: { key: "random", title: "RUNA ALEATORIA", subtitle: "Habilidades", color: "#ff2bd6", image: "/static/img/tipo_runa.png", x: 4.6, z: 4.6, rotY: -0.22 },
};

// Cristal que corresponde a cada runa (posición en runeCrystals) y texto que la identifica
const RUNAS = {
  haste:    { cristal: 2, marca: "(Haste)" },         // rojo
  regen:    { cristal: 0, marca: "Regeneración" },    // verde
  invis:    { cristal: 6, marca: "Invisibilidad (" }, // morado
  double:   { cristal: 4, marca: "Doble Daño (" },    // azul
  illusion: { cristal: 3, marca: "Ilusión" },         // amarillo
};

function getTileWorldPos(index) {
  const i = ((index % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
  const maxIdx = BOARD_SIDE - 1;
  const half = (maxIdx * TILE_SIZE) / 2;
  let col = 0, row = 0;
  if (i < maxIdx) { col = i; row = maxIdx; }
  else if (i < maxIdx * 2) { col = maxIdx; row = maxIdx - (i - 9); }
  else if (i < maxIdx * 3) { col = maxIdx - (i - 18); row = 0; }
  else { col = 0; row = i - 27; }
  return new THREE.Vector3(col * TILE_SIZE - half, 0, row * TILE_SIZE - half);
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
// ROSHAN — MALLAS PROCEDURALES
// ============================================================
// Cambia estos colores para recolorear a Roshan
const ROSHAN_COLORS = {
  cuerpo: 0x9a3b2c,  // parte baja y media
  lomo: 0x3b2438,    // parte alta: lomo y cuernos
  base: 0x4a4d55,    // peana del modelo
  rock: 0x3a3d44,
  aura: 0xff4500,
};
const ROSHAN_GIRO = Math.PI * 0.25; // hacia dónde mira en el tablero
const ROSHAN_ESCALA = 0.95;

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
    new THREE.CylinderGeometry(1.05, 1.15, 0.14, 8),
    _rosMat(ROSHAN_COLORS.rock, { roughness: 0.95 })
  );
  rock.position.y = 0.07;
  rock.receiveShadow = true;
  rock.castShadow = true;
  parent.add(rock);

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(1.12, 0.06, 8, 32),
    _rosMat(0x4a4d55, { metalness: 0.5, roughness: 0.6 })
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.16;
  parent.add(rim);

  const chainMat = _rosMat(0x6a6a70, { metalness: 0.85, roughness: 0.35 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.45, 6), chainMat);
    post.position.set(Math.cos(a) * 1.05, 0.38, Math.sin(a) * 1.05);
    post.castShadow = true;
    parent.add(post);
  }
}

function buildRoshanAura(parent) {
  roshanAura = new THREE.Mesh(
    new THREE.TorusGeometry(1.3, 0.035, 8, 48),
    new THREE.MeshBasicMaterial({ color: ROSHAN_COLORS.aura, transparent: true, opacity: 0.45 })
  );
  roshanAura.rotation.x = Math.PI / 2;
  roshanAura.position.y = 0.22;
  parent.add(roshanAura);
}

// Pinta el modelo por altura (no trae texturas, solo geometría)
function pintarRoshan(geo) {
  const pos = geo.attributes.position;
  const colores = new Float32Array(pos.count * 3);
  const cuerpo = new THREE.Color(ROSHAN_COLORS.cuerpo);
  const lomo = new THREE.Color(ROSHAN_COLORS.lomo);
  const base = new THREE.Color(ROSHAN_COLORS.base);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i); // el modelo mide de 0 a 2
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
  roshanGroup.position.set(pos.x, 0, pos.z);
  roshanGroup.rotation.y = ROSHAN_GIRO;
  scene.add(roshanGroup);

  buildRoshanPit(roshanGroup);
  buildRoshanAura(roshanGroup);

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
      });
      roshanModel = gltf.scene;
      roshanModel.rotation.y = Math.PI / 4; // alinea el frente del modelo
      roshanModel.scale.setScalar(ROSHAN_ESCALA);
      roshanModel.position.y = 0.14;        // encima de la roca
      roshanGroup.add(roshanModel);
    },
    undefined,
    (err) => console.error("No se pudo cargar roshan.glb", err)
  );
}

function animateRoshan(t, anyTrapped) {
  if (!roshanGroup) return;
  if (roshanAura) {
    roshanAura.scale.setScalar(1 + Math.sin(t * 2.5) * 0.05);
    roshanAura.material.opacity = anyTrapped ? 0.85 : 0.45;
  }
  if (roshanModel) {
    const respiro = Math.sin(t * (anyTrapped ? 3.5 : 1)) * (anyTrapped ? 0.04 : 0.015);
    roshanModel.scale.y = ROSHAN_ESCALA * (1 + respiro);
  }
  roshanGroup.rotation.y = ROSHAN_GIRO + (anyTrapped ? Math.sin(t * 0.9) * 0.25 : 0);
}
// ============================================================
// TIENDA SECRETA — CARRETA DEL MERCADER (static/carreta_mercader.glb)
// ============================================================
const TIENDA_ESCALA = 0.66; // tamaño en el tablero
const TIENDA_ATRAS = 0.55;  // cuánto se corre hacia la esquina exterior
let tiendaLuz = null;

function buildTienda() {
  const pos = getTileWorldPos(SECRET_SHOP_POS);
  // El frente mira al centro del tablero
  const haciaCentro = new THREE.Vector3(-pos.x, 0, -pos.z).normalize();
  const grupo = new THREE.Group();
  grupo.position.copy(pos).addScaledVector(haciaCentro, -TIENDA_ATRAS);
  grupo.position.y = 0.18;
  grupo.rotation.y = Math.atan2(haciaCentro.x, haciaCentro.z);
  grupo.scale.setScalar(TIENDA_ESCALA);
  scene.add(grupo);

  tiendaLuz = new THREE.PointLight(0xffb45a, 1.8, 4);
  tiendaLuz.position.set(0, 1.55, 1.0);
  grupo.add(tiendaLuz);

  new GLTFLoader().load(
    "/static/carreta_mercader.glb",
    (gltf) => {
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        o.material.flatShading = true; // aspecto low poly
      });
      grupo.add(gltf.scene);
    },
    undefined,
    (err) => console.error("No se pudo cargar carreta_mercader.glb", err)
  );
}

// Los faroles parpadean y brillan más si hay un héroe en la casilla
function animarTienda(t) {
  if (!tiendaLuz) return;
  const hayCliente = currentState?.players?.some(
    (p) => p.position === SECRET_SHOP_POS && !p.in_roshan && !p.bankrupt
  ) ?? false;
  tiendaLuz.intensity = (hayCliente ? 3 : 1.8) + Math.sin(t * 7) * 0.15;
}

// ============================================================
// RESTO DEL ARCHIVO ORIGINAL + INTEGRACIÓN
// ============================================================
// Estilo del camino según la mitad del mapa
const CAMINOS = {
  radiant: { suelo: "#3f6b2a", camino: "#c9a862", borde: "#7d6436", piedra: "#e3cb8e" },
  dire:    { suelo: "#5e2a22", camino: "#9a6a50", borde: "#3d1c1a", piedra: "#b98a6c" },
  rio:     { suelo: "#123f45", camino: "#8a6a45", borde: "#4a3424", piedra: "#a98a60" },
};

// Misma fórmula del río que usa mapa.js
function zonaDelMapa(x, z) {
  const u = (x - z) / Math.SQRT2;
  const d = (x + z) / Math.SQRT2 - (1.1 * Math.sin(u * 0.55) + 0.45 * Math.sin(u * 1.4 + 1));
  if (Math.abs(d) < 1.5) return "rio";
  return d < 0 ? "radiant" : "dire";
}

// Suelo, camino empedrado y decoración de una casilla (lienzo de 256 x 256)
function pintarCamino(ctx, zona, desde, hasta, ancho, semillaBase) {
  const estilo = CAMINOS[zona];
  let semilla = (semillaBase + 3) * 7919;
  const rnd = () => (semilla = (semilla * 16807) % 2147483647) / 2147483647;
  const punto = (x, y, r, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };

  // Suelo con manchas
  ctx.fillStyle = estilo.suelo;
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 260; i++) {
    const tono = rnd() < 0.5 ? "rgba(0,0,0,0.14)" : "rgba(255,255,255,0.07)";
    punto(rnd() * 256, rnd() * 256, 2 + rnd() * 9, tono);
  }

  // Trazado curvo del camino, como lista de puntos
  const N = 60;
  const ruta = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, u = 1 - t;
    const x = u * u * desde[0] + 2 * u * t * 128 + t * t * hasta[0];
    const y = u * u * desde[1] + 2 * u * t * 128 + t * t * hasta[1];
    const dx = u * (128 - desde[0]) + t * (hasta[0] - 128);
    const dy = u * (128 - desde[1]) + t * (hasta[1] - 128);
    const largo = Math.hypot(dx, dy) || 1;
    ruta.push({ x, y, nx: -dy / largo, ny: dx / largo, t });
  }
  const trazar = (grosor, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = grosor;
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.beginPath();
    ruta.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
  };

  if (zona === "rio") {
    // Ondas en el agua y puente de tablones
    ctx.strokeStyle = "rgba(120,240,230,0.35)";
    ctx.lineWidth = 3;
    for (let i = 0; i < 22; i++) {
      const x = rnd() * 256, y = rnd() * 256;
      ctx.beginPath();
      ctx.arc(x, y, 10 + rnd() * 12, 0.2 * Math.PI, 0.8 * Math.PI);
      ctx.stroke();
    }
    trazar(ancho + 10, "rgba(0,0,0,0.45)");
    trazar(ancho, estilo.borde);
    for (let i = 1; i < N; i += 4) {
      const p = ruta[i], m = ancho / 2 - 6;
      ctx.strokeStyle = i % 8 === 1 ? estilo.camino : estilo.piedra;
      ctx.lineCap = "butt";
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.moveTo(p.x - p.nx * m, p.y - p.ny * m);
      ctx.lineTo(p.x + p.nx * m, p.y + p.ny * m);
      ctx.stroke();
      [-1, 1].forEach((l) => punto(p.x + p.nx * l * (m - 6), p.y + p.ny * l * (m - 6), 2.5, "#2a1c12"));
    }
    return;
  }

  // Sombra, orilla y tierra del camino
  trazar(ancho + 16, "rgba(0,0,0,0.3)");
  trazar(ancho, estilo.borde);
  trazar(ancho - 14, estilo.camino);
  ruta.forEach((p) => {
    [-1, 1].forEach((l) => { // orillas irregulares
      const d = l * (ancho / 2 - 2 + rnd() * 6);
      punto(p.x + p.nx * d, p.y + p.ny * d, 3 + rnd() * 5, estilo.borde);
    });
  });

  // Decoración a los costados: vegetación en Radiant, restos y brasas en Dire
  ruta.filter((_, i) => i % 6 === 3).forEach((p) => {
    [-1, 1].forEach((l) => {
      const d = l * (ancho / 2 + 22 + rnd() * 34);
      const x = p.x + p.nx * d, y = p.y + p.ny * d;
      if (zona === "radiant") {
        punto(x + 3, y + 4, 11, "rgba(0,0,0,0.3)");
        ["#2f6b28", "#4f9a33", "#86c648"].forEach((c, k) => punto(x - k * 2, y - k * 3, 11 - k * 3, c));
        if (rnd() < 0.3) punto(x + 14, y + 6, 3.5, "#fff2a8");
      } else {
        ctx.strokeStyle = "#1f0e0d";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(x, y + 12); ctx.lineTo(x, y - 14);
        ctx.moveTo(x, y - 2); ctx.lineTo(x - 9, y - 11);
        ctx.moveTo(x, y + 3); ctx.lineTo(x + 9, y - 7);
        ctx.stroke();
        if (rnd() < 0.5) {
          punto(x + 14, y + 8, 6, "rgba(255,90,30,0.3)");
          punto(x + 14, y + 8, 2.5, "#ffb03a");
        }
      }
    });
  });
}

// Nombre y precio en una capa transparente, por encima de las baldosas
function crearRotulo(tile, pos) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d");
  ctx.scale(2, 2);
  const texto = (t, y, color) => {
    ctx.font = "bold 34px Segoe UI, sans-serif";
    ctx.textAlign = "center";
    ctx.lineWidth = 8;
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#000000";
    ctx.strokeText(t, 128, y, 232);
    ctx.fillStyle = color;
    ctx.fillText(t, 128, y, 232);
  };
  const corte = tile.name.lastIndexOf(" ");
  texto(tile.name.slice(0, corte), 120, "#ffffff");
  texto(tile.name.slice(corte + 1), 158, "#ffffff");
  if (tile.price > 0) texto(`${tile.price}g`, 232, "#ffd700");

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const lado = TILE_SIZE - 0.08;
  const rotulo = new THREE.Mesh(
    new THREE.PlaneGeometry(lado, lado),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
  );
  rotulo.rotation.x = -Math.PI / 2;
  rotulo.position.set(pos.x, 0.215, pos.z);
  return rotulo;
}

// Color de las baldosas según el lado del mapa
const TONO_BALDOSA = { radiant: 0xe8e0b0, dire: 0xb0705c };

function colocarBaldosas(board) {
  const lado = TILE_SIZE - 0.08;
  const limite = ((BOARD_SIDE - 1) * TILE_SIZE) / 2 - 0.1;
  const ancho = lado * 0.38; // ancho del camino de baldosas
  const sitios = { radiant: [], dire: [] };

  board.forEach((tile) => {
    const pos = getTileWorldPos(tile.id);
    const zona = zonaDelMapa(pos.x, pos.z);
    if (!sitios[zona]) return; // en el río queda el puente de madera

    const enFila = Math.abs(pos.z) > limite;
    const enColumna = Math.abs(pos.x) > limite;
    const hueco = TILE_IMAGES[tile.type] ? lado * 0.33 : 0; // no tapar la imagen

    // Direcciones en las que sale el camino desde el centro
    let brazos = enFila ? [[1, 0], [-1, 0]] : [[0, 1], [0, -1]];
    if (enFila && enColumna) brazos = [[-Math.sign(pos.x), 0], [0, -Math.sign(pos.z)]];

    brazos.forEach(([dx, dz]) => {
      const largo = lado / 2 - hueco;
      const tramos = hueco ? 1 : 2;
      for (let i = 0; i < tramos; i++) {
        const d = hueco + (largo / tramos) * (i + 0.5);
        sitios[zona].push({
          x: pos.x + dx * d, z: pos.z + dz * d,
          giro: dx ? Math.PI / 2 : 0,
          largo: largo / tramos,
        });
      }
    });
  });

  cargadorHeroes.load("/static/piedras.glb", (gltf) => {
    gltf.scene.updateMatrixWorld(true);
    let original = null;
    gltf.scene.traverse((o) => { if (o.isMesh) original = o; });

    // Deja el bloque con medidas 1 x 1 y apoyado en el suelo
    const geo = original.geometry.clone().applyMatrix4(original.matrixWorld);
    geo.computeBoundingBox();
    const caja = geo.boundingBox;
    const centro = caja.getCenter(new THREE.Vector3());
    const tam = caja.getSize(new THREE.Vector3());
    geo.translate(-centro.x, -caja.min.y, -centro.z);
    geo.scale(1 / tam.x, 1 / tam.y, 1 / tam.z);

    Object.entries(sitios).forEach(([zona, lista]) => {
      const mat = original.material.clone();
      mat.color.set(TONO_BALDOSA[zona]);
      const mesh = new THREE.InstancedMesh(geo, mat, lista.length);
      const dummy = new THREE.Object3D();
      lista.forEach((p, i) => {
        dummy.position.set(p.x, 0.175, p.z);
        dummy.rotation.y = p.giro;
        dummy.scale.set(ancho, 0.035, p.largo);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
    });
  }, undefined, (err) => console.error("No se pudo cargar piedras.glb", err));
}

function makeTileTexture(tile, pos, imagen) {
  const S = 512, A = 104; // A = ancho del camino (en una casilla de 256)
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext("2d");
  ctx.scale(S / 256, S / 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 8;

  const limite = ((BOARD_SIDE - 1) * TILE_SIZE) / 2 - 0.1;
  const enFila = Math.abs(pos.z) > limite;
  const enColumna = Math.abs(pos.x) > limite;
  const zona = zonaDelMapa(pos.x, pos.z);

  // Puntos (en el borde de la casilla) por donde el camino entra y sale
  let desde, hasta;
  if (enFila && enColumna) { // esquina: gira hacia las dos casillas vecinas
    desde = [pos.x > 0 ? 0 : 256, 128];
    hasta = [128, pos.z > 0 ? 0 : 256];
  } else if (enFila) {
    desde = [0, 128]; hasta = [256, 128];
  } else {
    desde = [128, 0]; hasta = [128, 256];
  }

  const dibujar = (img) => {
    pintarCamino(ctx, zona, desde, hasta, A, tile.id);

    if (img) {
      // Imagen circular en medio del camino
      ctx.save();
      ctx.beginPath();
      ctx.arc(128, 128, 82, 0, Math.PI * 2);
      ctx.clip();
      const lado = Math.min(img.width, img.height);
      ctx.drawImage(img, (img.width - lado) / 2, (img.height - lado) / 2, lado, lado, 46, 46, 164, 164);
      ctx.restore();
      ctx.strokeStyle = tile.color;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(128, 128, 82, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = tile.color;
      ctx.fillRect(0, 0, 256, 22);
    }
    ctx.strokeStyle = tile.color;
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, 248, 248);
    tex.needsUpdate = true;
  };

  dibujar(null);
  if (imagen) {
    const img = new Image();
    img.onload = () => dibujar(img);
    img.src = imagen;
  }
  return tex;
}

function makeDeckFallbackTexture(title, subtitle, borderColor) {
  const canvas = document.createElement("canvas");
  canvas.width = 512; canvas.height = 360;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#131b33"; ctx.fillRect(0, 0, 512, 360);
  ctx.strokeStyle = borderColor; ctx.lineWidth = 14; ctx.strokeRect(14, 14, 484, 332);
  ctx.fillStyle = borderColor; ctx.font = "bold 42px Segoe UI, sans-serif";
  ctx.textAlign = "center"; ctx.fillText(title, 256, 155);
  ctx.fillStyle = "#eef6ff"; ctx.font = "600 28px Segoe UI, sans-serif";
  ctx.fillText(subtitle, 256, 215);
  ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.lineWidth = 4;
  ctx.strokeRect(48, 48, 416, 264);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildDeck3D(cfg, loader) {
  const group = new THREE.Group();
  group.position.set(cfg.x, 0.05, cfg.z);
  group.rotation.y = cfg.rotY;
  group.scale.setScalar(1.6);
  const fallbackTex = makeDeckFallbackTexture(cfg.title, cfg.subtitle, cfg.color);
  const topMat = new THREE.MeshStandardMaterial({ map: fallbackTex, roughness: 0.35, metalness: 0.2 });
  loader.load(cfg.image, (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    topMat.map = tex; topMat.needsUpdate = true;
  });
  const sideMat = new THREE.MeshStandardMaterial({ color: 0xf4efe2, roughness: 0.7 });
  const borderColor = new THREE.Color(cfg.color);
  for (let i = 0; i < 5; i++) {
    const isTop = i === 4;
    const cardGeo = new THREE.BoxGeometry(2.5, 0.09, 1.75);
    const cardMats = isTop
      ? [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]
      : [sideMat, sideMat, sideMat, sideMat, sideMat, sideMat];
    const card = new THREE.Mesh(cardGeo, cardMats);
    card.position.set((i % 2) * 0.02, i * 0.095, 0);
    card.castShadow = true; card.receiveShadow = true;
    card.userData.deckKey = cfg.key;
    group.add(card);
    if (isTop) deckTopCards[cfg.key] = card;
  }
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
    envMap: pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture,
  });
  pmrem.dispose();
  const rnd = (n) => { const v = Math.sin(n * 12.9898) * 43758.5453; return v - Math.floor(v); };
  const coins = [];
  const paso = 0.23, alto = 0.042;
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
  mesh.position.y = 0.045;
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.userData.deckKey = "gold";
  mesh.frustumCulled = false;
  deckTopCards.gold.add(mesh);

  // Cada moneda recibe su propio impulso
  monedas = {
    mesh,
    lista: coins.map((c, i) => ({
      ...c,
      demora: rnd(i + 0.3) * 0.25,
      fuerza: 0.3 + rnd(i + 0.7) * 1.1,
      abrir: 0.15 + rnd(i + 1.1) * 0.5,
      giro: (rnd(i + 1.9) - 0.5) * 14,
    })),
  };
}

// Borde negro: copia un poco más grande que solo muestra sus caras traseras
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

function buildRuneCrystals() {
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
  const builders = [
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
  runeCrystals = builders.map((build, i) => {
    const g = new THREE.Group();
    build(g); ponerBorde(g); g.scale.setScalar(1.2);
    const back = i < 4;
    g.position.set(back ? (i - 1.5) * 0.6 : (i - 5) * 0.6, 0.46, back ? -0.35 : 0.4);
    g.traverse((o) => { o.castShadow = true; o.userData.deckKey = "random"; });
    deckTopCards.random.add(g);
    return g;
  });
}

function levantarRuna(tipo) {
  if (RUNAS[tipo]) runaAnim = { indice: RUNAS[tipo].cristal, inicio: clock.elapsedTime };
}

function saltarMonedas() {
  oroAnim = { inicio: clock.elapsedTime };
  lanzarPorElMapa();
}

const TOTAL_VOLADORAS = 90;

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
    x: (Math.random() - 0.5) * 18, // destino en cualquier parte del tablero
    z: (Math.random() - 0.5) * 18,
    altura: 3 + Math.random() * 5,
    vuelo: 1.1 + Math.random() * 0.9,
    demora: Math.random() * 0.4,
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
    // Tras aterrizar espera 0.6 s y se encoge hasta desaparecer
    const resto = 1 - THREE.MathUtils.clamp((edad - c.vuelo - 0.6) / 0.6, 0, 1);
    if (resto > 0) quedan = true;
    dummy.position.set(
      THREE.MathUtils.lerp(origen.x, c.x, p),
      THREE.MathUtils.lerp(1.1, 0.22, p) + Math.sin(p * Math.PI) * c.altura,
      THREE.MathUtils.lerp(origen.z, c.z, p)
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

// p va de 0 a 1 para cada moneda: sube, se abre y cae a su sitio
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

// Lee las líneas nuevas del registro para saber qué runa salió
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
// HEROES 3D (JUGGERNAUT USA MALLAS + OTROS SIMPLES)
// ============================================================
// Modelos de los héroes jugables: archivo, altura y giro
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

      // Escala a la altura deseada y apoya los pies sobre la base
      const caja = new THREE.Box3().setFromObject(modelo);
      const escala = cfg.alto / (caja.max.y - caja.min.y);
      const centro = caja.getCenter(new THREE.Vector3());
      modelo.scale.setScalar(escala);
      modelo.position.set(-centro.x * escala, 0.15 - caja.min.y * escala, -centro.z * escala);

      modelo.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.frustumCulled = false;
        o.material.metalness = Math.min(o.material.metalness, 0.15);
        o.material.roughness = Math.max(o.material.roughness, 0.55);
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
// CÁMARA — zoom suave hacia el cursor, enfoque y reinicio
// ============================================================
const CAMARA = {
  inicio: new THREE.Vector3(0, 22, 22),
  cerca: 3,          // distancia mínima (más chico = acerca más)
  lejos: 42,         // distancia máxima
  zoom: 0.0012,      // fuerza de la rueda
  suavidad: 10,      // más alto = responde más rápido
  limite: 10,        // hasta dónde se puede desplazar el centro
};
let zoomMeta = null;   // distancia a la que se quiere llegar
let zoomFoco = null;   // punto del tablero bajo el cursor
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
  controls.screenSpacePanning = false; // desplazar sobre el suelo
  controls.maxPolarAngle = Math.PI / 2.2;
  controls.minDistance = CAMARA.cerca;
  controls.maxDistance = CAMARA.lejos;

  // Rueda: reemplaza el zoom a saltos de OrbitControls (el pellizco táctil sigue igual)
  container.addEventListener("wheel", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    const actual = zoomMeta ?? camera.position.distanceTo(controls.target);
    zoomMeta = THREE.MathUtils.clamp(actual * Math.exp(delta * CAMARA.zoom), CAMARA.cerca, CAMARA.lejos);
    zoomFoco = delta < 0 ? puntoBajoCursor(e) : null;
    vueloCamara = null;
  }, { capture: true, passive: false });

  // Si el jugador arrastra, manda él
  renderer.domElement.addEventListener("pointerdown", () => { zoomMeta = null; vueloCamara = null; });

  // Doble clic: acercarse a ese punto
  renderer.domElement.addEventListener("dblclick", (e) => {
    const punto = puntoBajoCursor(e);
    if (!punto) return;
    const dir = camera.position.clone().sub(controls.target).normalize();
    volarA(punto, punto.clone().addScaledVector(dir, 8));
  });

  // Tecla R: volver a la vista inicial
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

  // Que el centro nunca se salga del tablero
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
  scene.fog = new THREE.Fog(0x070b18, 28, 60);

  camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 120);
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
  Object.assign(dirLight.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14 });
  dirLight.shadow.mapSize.set(2048, 2048);
  scene.add(dirLight);

  const loader = new THREE.TextureLoader();
  animarMapa = buildMapa(scene); // mapa 3D del centro

  buildDeck3D(DECK_CONFIGS.gold, loader);
  buildDeck3D(DECK_CONFIGS.random, loader);
  buildCoinPiles();
  buildRuneCrystals();
  buildRoshan(); // <--- ROSHAN 3D AQUÍ
  buildTienda(); // carreta del mercader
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
        showToast(`Mazo ${cfg.title}: se activa al caer en su casilla`);
      }
    }
  });

  tileMeshes = [];
  boardData.forEach((tile) => {
    const pos = getTileWorldPos(tile.id);
    const topTex = makeTileTexture(tile, pos, TILE_IMAGES[tile.type]);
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
    if (!TILE_IMAGES[tile.type]) scene.add(crearRotulo(tile, pos));

    const tg = new THREE.Group();
    tg.position.set(pos.x, 0.2, pos.z);
    scene.add(tg);
    towerGroups[tile.id] = tg;
  });

  colocarBaldosas(boardData);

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
    // En la Tienda Secreta los héroes se paran delante del puesto
    const corre = tileIdx === SECRET_SHOP_POS ? 0.55 : 0;
    const destinoX = basePos.x - Math.sign(basePos.x) * corre + Math.cos(offsetAngle) * 0.4;
    const destinoZ = basePos.z - Math.sign(basePos.z) * corre + Math.sin(offsetAngle) * 0.4;
    mesh.position.x = THREE.MathUtils.lerp(mesh.position.x, destinoX, 0.2);
    mesh.position.z = THREE.MathUtils.lerp(mesh.position.z, destinoZ, 0.2);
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
    g.position.y = 0.46 + Math.sin(t * 1.8 + i * 0.9) * 0.04;
    g.rotation.y = t * 0.6 + i * 0.9;

    let subida = 0;
    if (runaAnim && runaAnim.indice === i) {
      const p = (t - runaAnim.inicio) / 2.4;
      if (p >= 1) runaAnim = null;
      else subida = THREE.MathUtils.smoothstep(Math.min(p, 1 - p), 0, 0.25); // sube, espera, baja
    }
    g.position.y += subida * 1.5;
    g.rotation.y += subida * t * 3;
    g.scale.setScalar(1.2 + subida * 1.2);
  });

  // ANIMACIÓN ROSHAN
  const anyTrapped = currentState?.players?.some((p) => p.in_roshan && !p.bankrupt) ?? false;
  animateRoshan(t, anyTrapped);

  if (animarMapa) animarMapa(t);

  animarTienda(t);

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
    // Los atrapados se dibujan junto a Roshan; al salir, parten de su casilla real
    const destino = p.in_roshan ? ROSHAN_VISUAL_POS : p.position;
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
      if (myPlayer.in_roshan && myPlayer.gold >= 150) btnPayRoshan.classList.remove("hidden");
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

  if (state.last_event?.text && state.status === "playing") showToast(state.last_event.text);
}

// ============================================================
// DADOS 3D (static/dado.glb)
// Modelo "Dado - Dice" de blanco.ger, licencia CC-BY-4.0
// https://sketchfab.com/3d-models/dado-dice-97c9143a092b4ef5af551305bf2e1c51
// ============================================================
const DADO_TAM = 1.4;      // tamaño en el tablero
const DADO_DURACION = 1.8; // segundos que tarda en caer
// Hacia dónde apunta cada número dentro del modelo
const CARAS_DADO = {
  1: [0, 0, 1], 2: [1, 0, 0], 3: [0, -1, 0],
  4: [0, 1, 0], 5: [-1, 0, 0], 6: [0, 0, -1],
};
let dados = [];
let tirada = null;           // animación en curso
let estadoEnEspera = null;   // estado que llega mientras ruedan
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

// Lanza los dos dados desde el lado de la cámara hacia el centro del mapa
function tirarDados3D(valores, alTerminar) {
  const frente = new THREE.Vector3(camera.position.x, 0, camera.position.z).normalize();
  const costado = new THREE.Vector3(frente.z, 0, -frente.x);
  const arriba = new THREE.Vector3(0, 1, 0);
  tirada = {
    inicio: clock.elapsedTime,
    alTerminar,
    dados: valores.map((valor, i) => {
      const lado = i === 0 ? -1 : 1;
      // Orientación final: la cara con el número queda arriba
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
  // Caída y dos rebotes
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

  // Se quedan un momento quietos, avisan el resultado y luego se ocultan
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

// Cartel con el resultado en la parte superior de la pantalla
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

// Si hay una tirada nueva, primero ruedan los dados y después se mueve el héroe
function recibirEstado(msg) {
  if (estadoEnEspera !== null) { estadoEnEspera = msg; return; }
  const nueva = msg.status === "playing" && msg.has_rolled && yaHabiaTirado === false;
  yaHabiaTirado = msg.has_rolled;
  if (!nueva || dados.length < 2) { aplicarEstado(msg); return; }

  estadoEnEspera = msg;
  ["btnRoll", "btnPayRoshan", "diceBadge"].forEach((id) => document.getElementById(id).classList.add("hidden"));
  document.getElementById("resultadoDados")?.classList.add("hidden");
  const quien = msg.players.find((p) => p.pid === msg.current_turn)?.username ?? "";
  tirarDados3D(msg.last_dice, () => {
    const ultimo = estadoEnEspera;
    estadoEnEspera = null;
    mostrarResultado(msg.last_dice, quien);
    aplicarEstado(msg);
    if (ultimo !== msg) recibirEstado(ultimo);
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