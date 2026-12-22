import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

let ws = null;
let pingTimer = null;
let roomCode = "";
let currentState = null;

// Variables 3D
let scene, camera, renderer, controls;
let tileMeshes = [];
let towerGroups = {};
let heroMeshes = {};
let heroVisualPos = {}; // índice actual interpolado
let animQueue = {};
let centerCrystal = null;
let clock = new THREE.Clock();

const BOARD_SIDE = 7; // 24 casillas en perímetro de 7x7
const TILE_SIZE = 2.15;

function getTileWorldPos(index) {
  const half = ((BOARD_SIDE - 1) * TILE_SIZE) / 2;
  let col = 0, row = 0;
  if (index <= 6) {
    col = index; row = 0;
  } else if (index <= 12) {
    col = 6; row = index - 6;
  } else if (index <= 18) {
    col = 6 - (index - 12); row = 6;
  } else {
    col = 0; row = 6 - (index - 18);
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

  ctx.fillStyle = "#eef6ff";
  ctx.font = "bold 28px Segoe UI, sans-serif";
  ctx.textAlign = "center";
  const words = text.split(" ");
  let y = 110;
  let line = "";
  for (const w of words) {
    const test = line ? line + " " + w : w;
    if (ctx.measureText(test).width > 200) {
      ctx.fillText(line, 128, y);
      line = w;
      y += 34;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, 128, y);

  if (subtext) {
    ctx.fillStyle = "#ffd700";
    ctx.font = "bold 24px Segoe UI, sans-serif";
    ctx.fillText(subtext, 128, 210);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildHero3D(hero) {
  const group = new THREE.Group();
  const color = new THREE.Color(hero.color);

  // Base brillante
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.52, 0.14, 24),
    new THREE.MeshStandardMaterial({ color: 0x161c33, metalness: 0.7, roughness: 0.2 })
  );
  base.position.y = 0.07;
  group.add(base);

  // Anillo de aura
  const aura = new THREE.Mesh(
    new THREE.TorusGeometry(0.46, 0.04, 12, 32),
    new THREE.MeshBasicMaterial({ color })
  );
  aura.rotation.x = Math.PI / 2;
  aura.position.y = 0.15;
  group.add(aura);

  // Cuerpo estilizado
  const body = new THREE.Mesh(
    new THREE.ConeGeometry(0.32, 0.95, 16),
    new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.3 })
  );
  body.position.y = 0.62;
  body.castShadow = true;
  group.add(body);

  // Cabeza
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 18, 18),
    new THREE.MeshStandardMaterial({ color: 0xfff1dc, roughness: 0.4 })
  );
  head.position.y = 1.22;
  head.castShadow = true;
  group.add(head);

  // Accesorio distintivo por héroe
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
    const orbs = [0x00e5ff, 0xff2bd6, 0xffae00];
    orbs.forEach((c, idx) => {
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
    // Pudge hook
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
  scene.fog = new THREE.Fog(0x070b18, 22, 48);

  camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.set(0, 15, 16);

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  container.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI / 2.2;
  controls.minDistance = 8;
  controls.maxDistance = 30;

  // Iluminación
  const ambient = new THREE.AmbientLight(0x8aa8ff, 0.75);
  scene.add(ambient);

  const dirLight = new THREE.DirectionalLight(0xffffff, 1.3);
  dirLight.position.set(10, 20, 10);
  dirLight.castShadow = true;
  scene.add(dirLight);

  // Plataforma central
  const centerFloor = new THREE.Mesh(
    new THREE.BoxGeometry(10.8, 0.35, 10.8),
    new THREE.MeshStandardMaterial({ color: 0x0f162c, roughness: 0.7, metalness: 0.2 })
  );
  centerFloor.position.y = -0.2;
  centerFloor.receiveShadow = true;
  scene.add(centerFloor);

  // Ancient / Cristal central flotante
  centerCrystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(1.4, 0),
    new THREE.MeshStandardMaterial({ color: 0x00f5ff, emissive: 0x0066aa, emissiveIntensity: 0.7, roughness: 0.15, metalness: 0.5 })
  );
  centerCrystal.position.set(0, 2.2, 0);
  scene.add(centerCrystal);

  // Casillas
  tileMeshes = [];
  boardData.forEach((tile) => {
    const pos = getTileWorldPos(tile.id);
    const sub = tile.price > 0 ? `${tile.price}g` : "";
    const topTex = makeLabelTexture(tile.name, sub, tile.color);

    const materials = [
      new THREE.MeshStandardMaterial({ color: tile.color, roughness: 0.5 }),
      new THREE.MeshStandardMaterial({ color: tile.color, roughness: 0.5 }),
      new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ color: 0x0c1020 }),
      new THREE.MeshStandardMaterial({ color: tile.color, roughness: 0.5 }),
      new THREE.MeshStandardMaterial({ color: tile.color, roughness: 0.5 }),
    ];

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(TILE_SIZE - 0.1, 0.35, TILE_SIZE - 0.1), materials);
    mesh.position.set(pos.x, 0, pos.z);
    mesh.receiveShadow = true;
    scene.add(mesh);
    tileMeshes.push(mesh);

    // Marcador de dueño / torres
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

  if (centerCrystal) {
    centerCrystal.rotation.y += dt * 0.7;
    centerCrystal.position.y = 2.2 + Math.sin(t * 2) * 0.25;
  }

  // Animación de héroes (salto casilla a casilla + respiración + orbes)
  Object.entries(heroMeshes).forEach(([pid, mesh], idx) => {
    const targetTile = animQueue[pid] ?? 0;
    const current = heroVisualPos[pid] ?? 0;

    let hopY = 0;
    if (Math.abs(targetTile - current) > 0.02) {
      const next = current + Math.sign(targetTile - current) * Math.min(Math.abs(targetTile - current), dt * 4.5);
      heroVisualPos[pid] = next;
      const frac = next - Math.floor(next);
      hopY = Math.sin(frac * Math.PI) * 1.1;
    } else {
      heroVisualPos[pid] = targetTile;
    }

    const tileIdx = ((Math.round(heroVisualPos[pid]) % 24) + 24) % 24;
    const basePos = getTileWorldPos(tileIdx);
    const offsetAngle = (idx / 4) * Math.PI * 2;
    mesh.position.x = THREE.MathUtils.lerp(mesh.position.x, basePos.x + Math.cos(offsetAngle) * 0.42, 0.2);
    mesh.position.z = THREE.MathUtils.lerp(mesh.position.z, basePos.z + Math.sin(offsetAngle) * 0.42, 0.2);
    mesh.position.y = 0.18 + hopY + Math.sin(t * 3.5 + idx) * 0.04;
    mesh.rotation.y = t * 0.8 + idx;

    mesh.children.forEach((child) => {
      if (child.userData.isOrb) {
        const a = child.userData.angle + t * 3.2;
        child.position.set(Math.cos(a) * 0.48, 1.35 + Math.sin(t * 4) * 0.06, Math.sin(a) * 0.48);
      }
    });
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

  // Renderizar torres / dueños
  Object.values(towerGroups).forEach((g) => g.clear());
  Object.entries(state.owners || {}).forEach(([tid, ownerPid]) => {
    const owner = state.players.find((p) => p.pid === ownerPid);
    if (!owner) return;
    const g = towerGroups[Number(tid)];
    if (!g) return;
    const level = state.towers?.[tid] ?? 0;

    // Bandera de dueño
    const flag = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 0.25 + level * 0.28, 12),
      new THREE.MeshStandardMaterial({ color: owner.hero.color, emissive: owner.hero.color, emissiveIntensity: 0.3 })
    );
    flag.position.set(0.62, 0.15 + level * 0.14, -0.62);
    g.add(flag);
  });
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

  // Lista de jugadores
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

  // Logs
  const logPanel = document.getElementById("logPanel");
  logPanel.innerHTML = "";
  (state.logs || []).slice().reverse().forEach((line) => {
    const d = document.createElement("div");
    d.className = "log-line";
    d.textContent = line;
    logPanel.appendChild(d);
  });

  // Botones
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

// Funciones globales para botones HTML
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