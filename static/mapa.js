import * as THREE from "three";

// Mapa 3D procedural para el centro del tablero (sin invadir casillas ni tapar precios).
// Uso: const animarMapa = buildMapa(scene);  y en cada cuadro: animarMapa(t)
export function buildMapa(scene) {
  const LADO = 18.45;       // hueco central exacto: 9 casillas de 2.05
  const MITAD = LADO / 2;
  const BARAJAS = [[-4.6, -4.6], [4.6, 4.6]];

  let semilla = 7;
  const rnd = () => (semilla = (semilla * 16807) % 2147483647) / 2147483647;

  const centroRio = (u) => 1.1 * Math.sin(u * 0.55) + 0.45 * Math.sin(u * 1.4 + 1);
  const distRio = (x, z) => {
    const u = (x - z) / Math.SQRT2;
    const v = (x + z) / Math.SQRT2;
    return v - centroRio(u);
  };

  const sendero = (x, z) => {
    const d = Math.abs(distRio(x, z));
    return Math.abs(d - 3.3) < 0.3 || Math.abs(x - z - 1.5 * Math.sin(d)) < 0.28;
  };
  const enBaraja = (x, z, r) => BARAJAS.some(([bx, bz]) => Math.hypot(x - bx, z - bz) < r);

  // Terreno con colores por vértice (contraste marcado frente a #e9e4cf)
  const geo = new THREE.PlaneGeometry(LADO, LADO, 150, 150);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colores = [];
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const d = distRio(x, z);
    const ruido = Math.sin(x * 3.1 + z * 1.7) * Math.cos(z * 2.6 - x * 1.3);
    let y = 0.04 + ruido * 0.025;

    if (Math.abs(d) < 0.95) {
      y = -0.16;
      c.set(0x092429);
    } else if (Math.abs(d) < 1.25) {
      y = -0.04;
      c.set(d < 0 ? 0x4b5632 : 0x47261f);
    } else if (sendero(x, z)) {
      c.set(d < 0 ? 0x8f6b32 : 0x6b3a2c);
    } else {
      c.set(d < 0 ? 0x2f6b24 : 0x5c221d);
    }
    c.offsetHSL(0, 0.04, ruido * 0.035);
    pos.setY(i, y);
    colores.push(c.r, c.g, c.b);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colores, 3));
  geo.computeVertexNormals();
  const suelo = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }));
  suelo.receiveShadow = true;
  scene.add(suelo);

  // Base compacta bajo el tablero
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(25.2, 0.7, 25.2),
    new THREE.MeshStandardMaterial({ color: 0x1b1615, roughness: 0.98 })
  );
  base.position.y = -0.68;
  scene.add(base);

  // Agua
  const aguaMat = new THREE.MeshStandardMaterial({
    color: 0x18e0db, emissive: 0x0a707a, transparent: true, opacity: 0.8,
    roughness: 0.12, metalness: 0.35,
  });
  const agua = new THREE.Mesh(new THREE.PlaneGeometry(LADO, LADO), aguaMat);
  agua.rotation.x = -Math.PI / 2;
  agua.position.y = -0.07;
  scene.add(agua);

  function texturaRoca() {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#6a5a52";
    ctx.fillRect(0, 0, 256, 256);
    const img = ctx.getImageData(0, 0, 256, 256);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 60;
      img.data[i] = Math.max(0, Math.min(255, img.data[i] + n));
      img.data[i + 1] = Math.max(0, Math.min(255, img.data[i + 1] + n * 0.92));
      img.data[i + 2] = Math.max(0, Math.min(255, img.data[i + 2] + n * 0.82));
    }
    ctx.putImageData(img, 0, 0);
    ctx.strokeStyle = "rgba(25,18,14,0.35)";
    ctx.lineWidth = 2;
    for (let i = 0; i < 18; i++) {
      ctx.beginPath();
      let x = Math.random() * 256, y = Math.random() * 256;
      ctx.moveTo(x, y);
      for (let k = 0; k < 4; k++) { x += (Math.random() - 0.5) * 70; y += (Math.random() - 0.2) * 55; ctx.lineTo(x, y); }
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(185,165,135,0.16)";
    ctx.lineWidth = 3;
    for (let i = 0; i < 10; i++) {
      const y = i * 26 + Math.random() * 10;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y + (Math.random() - 0.5) * 18); ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  const dummy = new THREE.Object3D();
  const sembrar = (geometria, materialOrColor, lista) => {
    if (!lista.length) return;
    const material = materialOrColor?.isMaterial
      ? materialOrColor
      : new THREE.MeshStandardMaterial({ color: materialOrColor, roughness: 0.82, flatShading: true });
    const mesh = new THREE.InstancedMesh(geometria, material, lista.length);
    lista.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.giro, 0);
      dummy.scale.set(p.s, p.s * (p.alto ?? 1), p.s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  };

  // Pinos, árboles secos y rocas
  const troncos = [], pinosA = [], pinosB = [], secos = [], rocas = [];
  for (let x = -MITAD + 0.3; x < MITAD - 0.2; x += 0.48) {
    for (let z = -MITAD + 0.3; z < MITAD - 0.2; z += 0.48) {
      const px = x + (rnd() - 0.5) * 0.3;
      const pz = z + (rnd() - 0.5) * 0.3;
      const d = distRio(px, pz);
      if (
        Math.abs(d) < 1.35 ||
        enBaraja(px, pz, 0) ||
        (Math.hypot(Math.abs(px) - 6.6, Math.abs(pz) - 6.6) < 1.4 && px * pz < 0) ||
        sendero(px, pz) ||
        enBaraja(px, pz, 2.7)
      ) continue;
      if (Math.sin(px * 1.3) + Math.cos(pz * 1.6) < -0.35) continue;
      const item = { x: px, z: pz, s: 0.7 + rnd() * 0.6, giro: rnd() * 6 };
      if (rnd() < 0.1) {
        rocas.push({ ...item, y: 0.1 });
      } else if (d < 0) {
        troncos.push({ ...item, y: 0.12 });
        (rnd() < 0.5 ? pinosA : pinosB).push({ ...item, y: 0.2 + 0.2 * item.s });
      } else {
        secos.push({ ...item, y: 0.25 * item.s });
      }
    }
  }
  const pino = new THREE.ConeGeometry(0.22, 0.55, 7);
  sembrar(new THREE.CylinderGeometry(0.04, 0.06, 0.24, 5), 0x3b2416, troncos);
  sembrar(pino, 0x1c5920, pinosA);
  sembrar(pino, 0x3f8f2c, pinosB);
  sembrar(new THREE.ConeGeometry(0.11, 0.55, 4), 0x241010, secos);
  sembrar(new THREE.DodecahedronGeometry(0.17), 0x4f4a48, rocas);

  // Montañas estrictamente por FUERA del anillo de casillas (limite ~12.2)
  const picos = [], picosRojos = [];
  const LIMITE_TABLERO = 13.4;
  for (let i = 0; i < 240; i++) {
    const lado = i % 4;
    const a = (rnd() - 0.5) * 28;
    const b = LIMITE_TABLERO + 0.9 + rnd() * 2.4;
    let x = lado < 2 ? a : (lado === 2 ? -b : b);
    let z = lado < 2 ? (lado === 0 ? -b : b) : a;

    // Evita tapar esquinas de casillas
    if (Math.abs(x) > LIMITE_TABLERO && Math.abs(z) > LIMITE_TABLERO) {
      if (rnd() < 0.7) continue;
    }
    const alto = z > 12 ? 0.18 + rnd() * 0.2 : 0.45 + rnd() * 0.75;
    const s = 0.65 + rnd() * 0.55;
    const item = { x, z, y: -0.45 + 0.55 * alto, s, alto, giro: rnd() * 6 };
    (x + z > 0 ? picosRojos : picos).push(item);
  }
  const pico = new THREE.ConeGeometry(0.75, 1.2, 5);
  const rocaTex = texturaRoca();
  const rocaMat = new THREE.MeshStandardMaterial({
    map: rocaTex, color: 0xb8a79a, roughness: 0.96, metalness: 0.04, flatShading: true,
  });
  const rocaMatDire = new THREE.MeshStandardMaterial({
    map: rocaTex, color: 0xb07a68, roughness: 0.96, metalness: 0.04, flatShading: true,
  });
  sembrar(pico, rocaMat, picos);
  sembrar(pico, rocaMatDire, picosRojos);

  // Cristales de base
  [[-6.6, 6.6, 0x4be3ff], [6.6, -6.6, 0xff3b24]].forEach(([bx, bz, color]) => {
    const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.9, flatShading: true });
    [[0, 0, 1.6], [0.6, 0.2, 1], [-0.5, 0.3, 0.9], [0.1, -0.6, 1.1], [-0.3, -0.4, 0.7]].forEach(([dx, dz, s]) => {
      const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.22), mat);
      m.position.set(bx + dx, 0.3 * s, bz + dz);
      m.scale.set(s * 0.8, s * 1.8, s * 0.8);
      m.castShadow = true;
      scene.add(m);
    });
  });

  // Nubes
  const nubeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, transparent: true, opacity: 0.38, depthWrite: false, roughness: 1,
  });
  const bola = new THREE.IcosahedronGeometry(0.6, 2);
  const nubes = [[-15, 3], [15, -6]].map(([x, z]) => {
    const g = new THREE.Group();
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(bola, nubeMat);
      m.position.set((rnd() - 0.5) * 2.4, rnd() * 0.3, (rnd() - 0.5) * 1.2);
      m.scale.set(0.6 + rnd() * 0.6, 0.45, 0.6 + rnd() * 0.5);
      g.add(m);
    }
    g.position.set(x, 2.6, z);
    scene.add(g);
    return g;
  });

  return (t) => {
    agua.position.y = -0.07 + Math.sin(t * 1.5) * 0.012;
    aguaMat.emissiveIntensity = 1.0 + Math.sin(t * 2.2) * 0.2;
    nubes.forEach((n, i) => { n.position.y = 2.6 + Math.sin(t * 0.5 + i * 2) * 0.15; });
  };
}