import * as THREE from "three";

// Mapa 3D procedural para el centro del tablero.
// Uso: const animarMapa = buildMapa(scene);  y en cada cuadro: animarMapa(t)
export function buildMapa(scene) {
  const LADO = 16.5;        // hueco central del tablero
  const MITAD = LADO / 2;
  const BARAJAS = [[-4.6, -4.6], [4.6, 4.6]]; // zonas que quedan despejadas

  // Azar con semilla: el mapa es igual para todos los jugadores
  let semilla = 7;
  const rnd = () => (semilla = (semilla * 16807) % 2147483647) / 2147483647;

  // Río propio: va de la esquina inferior izquierda a la superior derecha
  const centroRio = (u) => 1.1 * Math.sin(u * 0.55) + 0.45 * Math.sin(u * 1.4 + 1);
  const distRio = (x, z) => {
    const u = (x - z) / Math.SQRT2; // a lo largo del río
    const v = (x + z) / Math.SQRT2; // a través del río
    return v - centroRio(u);        // <0 bosque, >0 tierra roja
  };

  // Senderos de cada bando
  const sendero = (x, z) => {
    const d = Math.abs(distRio(x, z));
    return Math.abs(d - 3.3) < 0.3 || Math.abs(x - z - 1.5 * Math.sin(d)) < 0.28;
  };
  const enBaraja = (x, z, r) => BARAJAS.some(([bx, bz]) => Math.hypot(x - bx, z - bz) < r);

  // Terreno con colores por vértice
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

    if (Math.abs(d) < 0.95) {              // cauce
      y = -0.16;
      c.set(0x123f45);
    } else if (Math.abs(d) < 1.25) {       // orilla
      y = -0.04;
      c.set(d < 0 ? 0x8a8a5a : 0x6e4a3c);
    } else if (sendero(x, z)) {
      c.set(d < 0 ? 0xc9a862 : 0x9a6a50);
    } else {
      c.set(d < 0 ? 0x67a83c : 0x9a4636);
    }
    c.offsetHSL(0, 0, ruido * 0.04);
    pos.setY(i, y);
    colores.push(c.r, c.g, c.b);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colores, 3));
  geo.computeVertexNormals();
  const suelo = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
  suelo.receiveShadow = true;
  scene.add(suelo);

  // Base de roca bajo el terreno
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(27, 0.8, 27),
    new THREE.MeshStandardMaterial({ color: 0x3a2e2a, roughness: 1 })
  );
  base.position.y = -0.76;
  scene.add(base);

  // Agua
  const aguaMat = new THREE.MeshStandardMaterial({
    color: 0x2fc4c0, emissive: 0x0b5560, transparent: true, opacity: 0.75,
    roughness: 0.15, metalness: 0.3,
  });
  const agua = new THREE.Mesh(new THREE.PlaneGeometry(LADO, LADO), aguaMat);
  agua.rotation.x = -Math.PI / 2;
  agua.position.y = -0.07;
  scene.add(agua);

  // Dibuja muchas copias de una forma en una sola llamada
  const dummy = new THREE.Object3D();
  const sembrar = (geometria, color, lista) => {
    const mesh = new THREE.InstancedMesh(
      geometria,
      new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true }),
      lista.length
    );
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
      if (Math.abs(d) < 1.35 || enBaraja(px, pz, 0) || Math.hypot(Math.abs(px) - 6.6, Math.abs(pz) - 6.6) < 1.4 && px * pz < 0 || sendero(px, pz) || enBaraja(px, pz, 2.7)) continue;
      // Claros naturales entre arboledas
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
  sembrar(new THREE.CylinderGeometry(0.04, 0.06, 0.24, 5), 0x5a3d28, troncos);
  sembrar(pino, 0x3a8233, pinosA);
  sembrar(pino, 0x79bd3f, pinosB);
  sembrar(new THREE.ConeGeometry(0.11, 0.55, 4), 0x3d1c1a, secos);
  sembrar(new THREE.DodecahedronGeometry(0.17), 0x77706c, rocas);

  // Montañas alrededor, por fuera de las casillas
  const picos = [], picosRojos = [];
  for (let i = 0; i < 260; i++) {
    const lado = i % 4;
    const a = (rnd() - 0.5) * 25;
    const b = 11.5 + rnd() * 1.8;
    const x = lado < 2 ? a : (lado === 2 ? -b : b);
    const z = lado < 2 ? (lado === 0 ? -b : b) : a;
    // Bajas al frente para no tapar el tablero
    const alto = z > 9 ? 0.2 + rnd() * 0.25 : 0.6 + rnd() * 1.1;
    const item = { x, z, y: -0.36 + 0.7 * alto, s: 0.8 + rnd() * 0.7, alto, giro: rnd() * 6 };
    (x + z > 0 ? picosRojos : picos).push(item);
  }
  const pico = new THREE.ConeGeometry(0.9, 1.4, 5);
  sembrar(pico, 0x5b4a40, picos);
  sembrar(pico, 0x6e2f28, picosRojos);

  // Cristales de base: azules en el bosque, rojos en la tierra roja
  [[-6.6, 6.6, 0x6fd8ff], [6.6, -6.6, 0xff4a30]].forEach(([bx, bz, color]) => {
    const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.6, flatShading: true });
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
    color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false, roughness: 1,
  });
  const bola = new THREE.IcosahedronGeometry(0.6, 2);
  const nubes = [[-11.5, 3], [11, -6]].map(([x, z]) => {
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
    aguaMat.emissiveIntensity = 0.85 + Math.sin(t * 2.2) * 0.15;
    nubes.forEach((n, i) => { n.position.y = 2.6 + Math.sin(t * 0.5 + i * 2) * 0.15; });
  };
}
