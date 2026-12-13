import * as THREE from "three";

/**
 * Park features built to the landscape presentation (one park at a time).
 * Positions are read from the final layout drawing in drawing points and converted to site feet.
 */
const FT = 1.914, CX = 300.65, CY = 365.55;
export const ft = (x: number, y: number): [number, number] => [(x - CX) * FT, (y - CY) * FT];

/** Parks with their own detailed model: the generic plants / courts / decks from the drawing are left out inside these. */
export const CUSTOM_ZONES: Record<string, [number, number][]> = {
  "Park A": [[58, 197], [87, 194], [87, 238], [96, 252], [101, 262], [101, 268], [92, 268], [60, 205]].map(([x, y]) => ft(x, y)),
};

export function inZone(x: number, z: number) {
  return Object.values(CUSTOM_ZONES).some((r) => {
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, zi] = r[i], [xj, zj] = r[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
  });
}

export interface Kit {
  root: THREE.Group;
  mat(p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial;
  track<T extends { dispose(): void }>(o: T): T;
}

// ------------------------------------------------------------------ helpers
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function canvasTex(k: Kit, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = false) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d")!);
  const t = k.track(new THREE.CanvasTexture(c));
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function add(k: Kit, g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, cast = true) {
  const o = new THREE.Mesh(k.track(g), m); o.position.set(x, y, z); o.castShadow = cast; o.receiveShadow = true; k.root.add(o); return o;
}

/** Annular sector (from a0 to a1, radians, 0 = +x, counter-clockwise seen from above) raised from y0 by h. */
function arcSlab(k: Kit, cx: number, cz: number, r0: number, r1: number, a0: number, a1: number, y0: number, h: number, m: THREE.Material) {
  const s = new THREE.Shape(), n = 40;
  // shape y becomes world z, so plan angles (north = −z) use −sin
  for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; const p = [Math.cos(a) * r1, -Math.sin(a) * r1]; if (i) s.lineTo(p[0], p[1]); else s.moveTo(p[0], p[1]); }
  for (let i = n; i >= 0; i--) { const a = a0 + (a1 - a0) * i / n; s.lineTo(Math.cos(a) * r0, -Math.sin(a) * r0); }
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 4 });
  g.rotateX(Math.PI / 2);                     // shape (x, y) → (x, z); depth downwards
  return add(k, g, m, cx, y0 + h, cz);
}

/** plan angle (0 = east, 90° = north / −z) → point */
const polar = (cx: number, cz: number, r: number, a: number) => [cx + Math.cos(a) * r, cz - Math.sin(a) * r] as const;

function disc(k: Kit, cx: number, cz: number, r: number, y: number, h: number, m: THREE.Material, cast = false) {
  return add(k, new THREE.CylinderGeometry(r, r, h, 48), m, cx, y + h / 2, cz, cast);
}

// ------------------------------------------------------------------ plants
function blob(k: Kit, r: number, detail = 1) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) { const f = 0.85 + rnd() * 0.3; p.setXYZ(i, p.getX(i) * f, p.getY(i) * f, p.getZ(i) * f); }
  g.computeVertexNormals();
  return k.track(g);
}

export function tree(k: Kit, x: number, z: number, h: number, r: number, leaf: number, bloom?: number) {
  const trunk = k.mat({ color: 0x5e4330, roughness: 1 });
  add(k, new THREE.CylinderGeometry(r * 0.06 + 0.2, r * 0.09 + 0.3, h * 0.6, 7), trunk, x, h * 0.3, z);
  const lm = k.mat({ color: leaf, roughness: 0.95, flatShading: true });
  const bm = bloom !== undefined ? k.mat({ color: bloom, roughness: 0.9, flatShading: true }) : lm;
  for (let i = 0; i < 6; i++) {
    const a = rnd() * Math.PI * 2, d = r * (i ? 0.45 : 0), s = r * (i ? 0.55 + rnd() * 0.2 : 0.75);
    const m = new THREE.Mesh(blob(k, s), i % 2 ? bm : lm);
    m.position.set(x + Math.cos(a) * d, h * 0.68 + (rnd() - 0.3) * r * 0.5, z + Math.sin(a) * d);
    m.scale.y = 0.75; m.castShadow = true; k.root.add(m);
  }
}

export function palm(k: Kit, x: number, z: number, h: number) {
  const trunkM = k.mat({ color: 0x8a7458, roughness: 1 });
  const lean = rnd() * Math.PI * 2, lx = Math.cos(lean) * h * 0.08, lz = Math.sin(lean) * h * 0.08;
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(x, 0, z), new THREE.Vector3(x + lx * 0.3, h * 0.5, z + lz * 0.3), new THREE.Vector3(x + lx, h, z + lz));
  add(k, new THREE.TubeGeometry(curve, 10, 0.45, 7), trunkM, 0, 0, 0);
  const leafM = k.mat({ color: 0x4f8a2e, roughness: 0.85, side: THREE.DoubleSide });
  const fg = k.track(new THREE.PlaneGeometry(1.3, 7.5, 1, 4));
  const pos = fg.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) { const yy = pos.getY(i) + 3.75; pos.setZ(i, -0.04 * yy * yy); pos.setX(i, pos.getX(i) * (1 - yy / 9)); pos.setY(i, yy); }
  fg.computeVertexNormals();
  for (let i = 0; i < 11; i++) {
    const m = new THREE.Mesh(fg, leafM);
    m.position.set(x + lx, h, z + lz);
    m.rotation.set(0, (i / 11) * Math.PI * 2 + rnd() * 0.3, 0, "YXZ");
    m.rotateX(-Math.PI / 2 + 0.55 + rnd() * 0.35);
    m.castShadow = true; k.root.add(m);
  }
}

export function cypress(k: Kit, x: number, z: number, h: number) {
  const g = blob(k, 1, 2); g.scale(1.1, h / 2, 1.1);
  add(k, g, k.mat({ color: 0x2f5a2a, roughness: 0.95, flatShading: true }), x, h / 2 + 0.3, z);
}

/** layered "cloud pruned" specimen tree as in the plaza render */
export function specimen(k: Kit, x: number, z: number, h: number) {
  const trunk = k.mat({ color: 0x5a4636, roughness: 1 });
  const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(x, 0, z), new THREE.Vector3(x + 0.6, h * 0.35, z - 0.3), new THREE.Vector3(x - 0.4, h * 0.7, z + 0.3), new THREE.Vector3(x, h, z)]);
  add(k, new THREE.TubeGeometry(curve, 16, 0.35, 6), trunk, 0, 0, 0);
  const lm = k.mat({ color: 0x3d6b2d, roughness: 0.95, flatShading: true });
  const pads: [number, number, number, number][] = [[0, h * 1.02, 0, 2.2], [1.8, h * 0.78, 0.6, 1.8], [-1.9, h * 0.72, -0.5, 1.7], [0.5, h * 0.55, -1.8, 1.5], [-0.6, h * 0.5, 1.8, 1.5], [1.2, h * 0.38, 1.0, 1.2]];
  for (const [dx, y, dz, s] of pads) { const g = blob(k, s, 1); g.scale(1.2, 0.55, 1.2); add(k, g, lm, x + dx, y, z + dz); }
}

/** spiky foliage (dracaena / agave) */
function spiky(k: Kit, x: number, z: number, s: number, m: THREE.Material) {
  const g = k.track(new THREE.ConeGeometry(0.12 * s, 2.2 * s, 4)); g.translate(0, 1.1 * s, 0);
  for (let i = 0; i < 9; i++) {
    const o = new THREE.Mesh(g, m); o.position.set(x, 0, z);
    o.rotation.set((rnd() - 0.5) * 1.2, rnd() * 6.3, (rnd() - 0.5) * 1.2); k.root.add(o);
  }
}

/** bed of flowering shrubs inside a plan polygon (ft), colours mixed */
export function bed(k: Kit, poly: [number, number][], colors: number[], step = 2.6, h: [number, number] = [1.2, 2.2]) {
  const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
  const inside = (x: number, z: number) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, zi] = poly[i], [xj, zj] = poly[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
  };
  const pts: [number, number][] = [];
  for (let x = Math.min(...xs); x < Math.max(...xs); x += step)
    for (let z = Math.min(...zs); z < Math.max(...zs); z += step) {
      const px = x + (rnd() - 0.5) * step * 0.6, pz = z + (rnd() - 0.5) * step * 0.6;
      if (inside(px, pz)) pts.push([px, pz]);
    }
  if (!pts.length) return;
  const im = new THREE.InstancedMesh(blob(k, 1, 1), k.mat({ color: 0xffffff, roughness: 0.9, flatShading: true }), pts.length);
  const o = new THREE.Object3D(), c = new THREE.Color();
  pts.forEach(([x, z], i) => {
    const s = (h[0] + rnd() * (h[1] - h[0])) / 2;
    o.position.set(x, s * 0.8, z); o.scale.set(s * 1.25, s, s * 1.25); o.rotation.y = rnd() * 6; o.updateMatrix();
    im.setMatrixAt(i, o.matrix); im.setColorAt(i, c.set(colors[i % colors.length]).offsetHSL(0, 0, (rnd() - 0.5) * 0.08));
  });
  im.castShadow = true; im.receiveShadow = true; k.root.add(im);
}

const P = (pts: [number, number][]) => pts.map(([x, y]) => ft(x, y));

// ------------------------------------------------------------------ structures
function woodTex(k: Kit) {
  return canvasTex(k, 256, 256, (g) => {
    g.fillStyle = "#8a5a33"; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16) {
      g.fillStyle = `hsl(25, 45%, ${30 + rnd() * 10}%)`; g.fillRect(0, y, 256, 14);
      g.fillStyle = "rgba(0,0,0,0.35)"; g.fillRect(0, y + 14, 256, 2);
    }
  }, true);
}

function crazyPavingTex(k: Kit) {
  return canvasTex(k, 512, 512, (g) => {
    g.fillStyle = "#5d5a55"; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 140; i++) {
      const cx = rnd() * 512, cy = rnd() * 512, r = 18 + rnd() * 26;
      g.fillStyle = `hsl(${30 + rnd() * 20}, 6%, ${58 + rnd() * 18}%)`;
      g.beginPath();
      for (let j = 0; j < 6; j++) { const a = j / 6 * Math.PI * 2 + rnd() * 0.5, rr = r * (0.7 + rnd() * 0.4); const p = [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]; if (j) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); }
      g.closePath(); g.fill();
    }
  }, true);
}

/** badminton / pickleball court: green surface + white lines, net, grey border, tall chain-link fence */
function court(k: Kit, x0: number, z0: number, x1: number, z1: number, border: number) {
  const w = x1 - x0, l = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  add(k, new THREE.BoxGeometry(w + border * 2, 0.25, l + border * 2), k.mat({ color: 0xb9b6b0, roughness: 0.9 }), cx, 0.12, cz, false);
  const lines = canvasTex(k, 256, 512, (g) => {
    g.fillStyle = "#2fae47"; g.fillRect(0, 0, 256, 512);
    const sx = 256 / w, sz = 512 / l, lw = 3;
    g.strokeStyle = "#ffffff"; g.lineWidth = lw;
    const rect = (a: number, b: number, c: number, d: number) => g.strokeRect(a * sx, b * sz, (c - a) * sx, (d - b) * sz);
    rect(0.3, 0.3, w - 0.3, l - 0.3);                                         // outer (doubles)
    g.beginPath(); g.moveTo(1.5 * sx, 0); g.lineTo(1.5 * sx, 512); g.moveTo((w - 1.5) * sx, 0); g.lineTo((w - 1.5) * sx, 512); g.stroke();   // singles
    for (const d of [l / 2 - 6.5, l / 2 + 6.5, 2.5, l - 2.5]) { g.beginPath(); g.moveTo(0, d * sz); g.lineTo(256, d * sz); g.stroke(); }  // service lines
    g.beginPath(); g.moveTo(128, 0); g.lineTo(128, (l / 2 - 6.5) * sz); g.moveTo(128, (l / 2 + 6.5) * sz); g.lineTo(128, 512); g.stroke(); // centre lines
  });
  const surf = add(k, new THREE.PlaneGeometry(w, l), k.mat({ map: lines, roughness: 0.7 }), cx, 0.3, cz, false);
  surf.rotation.x = -Math.PI / 2;
  // net
  const post = k.mat({ color: 0xdedede, metalness: 0.6, roughness: 0.35 });
  for (const s of [-1, 1]) add(k, new THREE.CylinderGeometry(0.12, 0.12, 5.1, 8), post, cx + s * (w / 2 + 0.3), 2.85, cz);
  const netT = canvasTex(k, 64, 64, (g) => { g.clearRect(0, 0, 64, 64); g.strokeStyle = "#ffffff"; g.lineWidth = 2; for (let i = 0; i < 64; i += 8) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 64); g.moveTo(0, i); g.lineTo(64, i); g.stroke(); } }, true);
  netT.repeat.set(w / 1.2, 2.5);
  add(k, new THREE.PlaneGeometry(w + 0.6, 2.5), k.mat({ color: 0x222222, map: netT, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide }), cx, 3.9, cz, false);
  add(k, new THREE.BoxGeometry(w + 0.6, 0.18, 0.08), k.mat({ color: 0xffffff }), cx, 5.2, cz, false);
  // fence round the border
  const fx0 = x0 - border, fx1 = x1 + border, fz0 = z0 - border, fz1 = z1 + border, H = 12;
  const linkT = canvasTex(k, 64, 64, (g) => {
    g.clearRect(0, 0, 64, 64); g.strokeStyle = "#d9dde0"; g.lineWidth = 2.2;
    g.beginPath(); g.moveTo(0, 32); g.lineTo(32, 0); g.lineTo(64, 32); g.lineTo(32, 64); g.closePath(); g.stroke();
  }, true);
  const sides: [number, number, number, number][] = [[fx0, fz0, fx1, fz0], [fx1, fz0, fx1, fz1], [fx1, fz1, fx0, fz1], [fx0, fz1, fx0, fz0]];
  for (const [ax, az, bx, bz] of sides) {
    const len = Math.hypot(bx - ax, bz - az);
    const t = linkT.clone(); k.track(t); t.repeat.set(len / 0.5, H / 0.5); t.needsUpdate = true;
    const p = add(k, new THREE.PlaneGeometry(len, H), k.mat({ color: 0xffffff, map: t, transparent: true, alphaTest: 0.25, side: THREE.DoubleSide, metalness: 0.4, roughness: 0.5 }), (ax + bx) / 2, H / 2, (az + bz) / 2, false);
    p.rotation.y = -Math.atan2(bz - az, bx - ax);
    const n = Math.max(1, Math.round(len / 8));
    for (let i = 0; i <= n; i++) add(k, new THREE.CylinderGeometry(0.17, 0.17, H + 0.4, 8), post, ax + (bx - ax) * i / n, (H + 0.4) / 2, az + (bz - az) * i / n);
    const rail = add(k, new THREE.CylinderGeometry(0.1, 0.1, len, 6), post, (ax + bx) / 2, H, (az + bz) / 2, false);
    rail.rotation.z = Math.PI / 2; rail.rotation.y = -Math.atan2(bz - az, bx - ax);
  }
}

/** Senior citizen seating plaza: crazy-paved circle, curved granite bench, Γ-shaped MS fin pergola, specimen tree */
function circularPergola(k: Kit, cx: number, cz: number, R: number, openAt: number) {
  const pave = crazyPavingTex(k); pave.repeat.set(R / 6, R / 6);
  disc(k, cx, cz, R, 0, 0.35, k.mat({ map: pave, roughness: 0.85 }));
  const granite = k.mat({ color: 0x1d1d20, roughness: 0.35, metalness: 0.1 }), top = k.mat({ color: 0xc9c7c2, roughness: 0.5 });
  const gap = 0.55;            // opening (radians, half width) towards the road
  arcSlab(k, cx, cz, R - 2.2, R - 0.6, openAt + gap, openAt + Math.PI * 2 - gap, 0.35, 1.3, granite);
  arcSlab(k, cx, cz, R - 2.3, R - 0.5, openAt + gap, openAt + Math.PI * 2 - gap, 1.65, 0.18, top);
  // centre planter + specimen tree, yellow / white flowers round it
  disc(k, cx, cz, 2.3, 0.35, 1.3, granite, true);
  disc(k, cx, cz, 2.1, 1.66, 0.05, k.mat({ color: 0x4b3a2a, roughness: 1 }));
  specimen(k, cx, cz, 10);
  // Γ fins: vertical blade outside the bench, arm leaning in over the seat
  const fin = k.mat({ color: 0xd8d9db, roughness: 0.45, metalness: 0.35 });
  const nF = 12;
  for (let i = 0; i < nF; i++) {
    const a = openAt + gap + (Math.PI * 2 - 2 * gap) * (i + 0.5) / nF;
    const [px, pz] = polar(cx, cz, R + 0.2, a);
    const g = new THREE.Group(); g.position.set(px, 0, pz); g.rotation.y = a;   // local +x = outward
    const blade = new THREE.Mesh(k.track(new THREE.BoxGeometry(0.35, 11.5, 1.3)), fin); blade.position.set(0, 5.75, 0);
    const arm = new THREE.Mesh(k.track(new THREE.BoxGeometry(3.6, 0.35, 1.3)), fin); arm.position.set(-1.6, 11.3, 0);
    const lip = new THREE.Mesh(k.track(new THREE.BoxGeometry(0.35, 1.6, 1.3)), fin); lip.position.set(-3.25, 10.6, 0);
    for (const m of [blade, arm, lip]) { m.castShadow = true; g.add(m); }
    k.root.add(g);
  }
  // thin ring rods linking the fins
  for (const [r, y] of [[R + 0.2, 11.5], [R - 1.6, 11.6], [R + 0.2, 8.5]] as const) {
    const t = add(k, new THREE.TorusGeometry(r, 0.09, 6, 80, Math.PI * 2 - 2 * gap), fin, cx, y, cz, false);
    t.rotation.x = -Math.PI / 2; t.rotation.z = openAt + gap;
  }
}

/** Seating deck with ring canopy: round wooden deck, curved bench, curved MS fins up to a ring with hanging creepers */
function ringCanopy(k: Kit, cx: number, cz: number, R: number, openAt: number) {
  const wood = woodTex(k); wood.repeat.set(R / 4, R / 4);
  disc(k, cx, cz, R + 0.5, 0, 0.5, k.mat({ map: wood, roughness: 0.7 }));
  const granite = k.mat({ color: 0x1d1d20, roughness: 0.35, metalness: 0.1 }), top = k.mat({ color: 0xc9c7c2, roughness: 0.5 });
  const gap = 0.5;
  arcSlab(k, cx, cz, R - 1.8, R - 0.4, openAt + gap, openAt + Math.PI * 2 - gap, 0.5, 1.2, granite);
  arcSlab(k, cx, cz, R - 1.9, R - 0.3, openAt + gap, openAt + Math.PI * 2 - gap, 1.7, 0.15, top);
  const fin = k.mat({ color: 0xe3e4e6, roughness: 0.4, metalness: 0.4 });
  const ringR = R * 0.62, H = 11.5, nF = 14;
  for (let i = 0; i < nF; i++) {
    const a = (i / nF) * Math.PI * 2;
    const [bx, bz] = polar(cx, cz, R + 0.2, a), [tx, tz] = polar(cx, cz, ringR, a), [mx, mz] = polar(cx, cz, R + 0.9, a);
    const [qx, qz] = polar(cx, cz, R * 0.92, a);
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(bx, 0.4, bz), new THREE.Vector3(mx, H * 0.55, mz), new THREE.Vector3(qx, H * 0.93, qz), new THREE.Vector3(tx, H, tz)]);
    add(k, new THREE.TubeGeometry(curve, 24, 0.22, 5), fin, 0, 0, 0);
  }
  const ring = add(k, new THREE.TorusGeometry(ringR, 0.3, 8, 64), fin, cx, H, cz); ring.rotation.x = Math.PI / 2;
  // creepers: green mat on the ring, purple flowers hanging down
  const leaf = add(k, new THREE.TorusGeometry(ringR, 0.75, 6, 48), k.mat({ color: 0x4f7d32, roughness: 0.95, flatShading: true }), cx, H + 0.4, cz);
  leaf.rotation.x = Math.PI / 2; leaf.scale.z = 0.6;
  const n = 150, hang = new THREE.InstancedMesh(k.track(new THREE.ConeGeometry(0.28, 1, 5)), k.mat({ color: 0x9b7fd8, roughness: 0.8, flatShading: true }), n);
  const o = new THREE.Object3D(), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2, r = ringR + (rnd() - 0.5) * 1.3, len = 1.5 + rnd() * 3;
    const [px, pz] = polar(cx, cz, r, a);
    o.position.set(px, H - len / 2, pz); o.scale.set(1, len, 1); o.rotation.set(Math.PI, 0, 0); o.updateMatrix();
    hang.setMatrixAt(i, o.matrix); hang.setColorAt(i, c.set(rnd() < 0.5 ? 0x9b7fd8 : 0xb79be6));
  }
  hang.castShadow = true; k.root.add(hang);
}

// ------------------------------------------------------------------ PARK A
export function buildParkA(k: Kit) {
  seed = 11;
  // pickleball / badminton court: lines 72.4–82.8 × 204.2–226.2 pt, grey border round it
  const [c0x, c0z] = ft(72.4, 204.2), [c1x, c1z] = ft(82.8, 226.2);
  court(k, c0x, c0z, c1x, c1z, 1.3);
  // seating deck with ring canopy (north end, by the boundary)
  const [rx, rz] = ft(68.4, 209.6);
  ringCanopy(k, rx - 0.6, rz, 6.2, 0);
  // senior citizen seating plaza with circular pergola, open towards the court / road side
  const [px, pz] = ft(79.4, 234.2);
  circularPergola(k, px, pz, 8.6, Math.PI * 0.15);
  // cypress at the plaza entrance, yellow and red flowering shrubs round it
  for (const [x, y] of [[85.5, 229.5], [85.8, 239.5], [74.5, 229]] as const) { const [a, b] = ft(x, y); cypress(k, a, b, 13); }
  bed(k, P([[75, 228.6], [86, 228.6], [86, 231], [75, 231]]), [0xf2c230, 0xe8b020, 0x4f8a2e]);
  bed(k, P([[73.5, 236], [76, 236], [80, 242.5], [86.5, 242.5], [86.5, 237], [84.5, 237]]), [0xd8402a, 0xe25a2a, 0x3f7a2c]);
  // flower beds along the boundary wall beside the court: pink / magenta with a few shrubs and small trees
  bed(k, P([[63.5, 214], [71.2, 214], [71.2, 228], [69.5, 228]]), [0xe05aa0, 0xc8379b, 0xf08cc0, 0x4f8a2e, 0x9b59c9]);
  bed(k, P([[62.5, 205.5], [66, 204], [72, 203.5], [72, 205], [64, 206.5]]), [0xe05aa0, 0xf2c230, 0x4f8a2e]);
  for (const [x, y] of [[69.8, 218], [70.3, 224]] as const) { const [a, b] = ft(x, y); tree(k, a, b, 11, 3.5, 0x7fa64a); }
  // palms at the north end of the court
  for (const [x, y] of [[80, 200.8], [82.5, 199.8], [84.6, 201.5], [85.3, 205.5], [85.5, 211]] as const) { const [a, b] = ft(x, y); palm(k, a, b, 15 + rnd() * 5); }
  bed(k, P([[78.5, 199], [85.5, 198.3], [85.5, 203], [78.5, 203]]), [0xe04a6a, 0x3f7a2c, 0xf2c230]);
  // entrance plantation: orange-red flowering trees along the curve, spiky foliage, boulder with bougainvillea
  const curve: [number, number][] = [[80.5, 245], [83.5, 250.5], [86.6, 255.5], [90, 260], [94, 263.8]];
  for (const [x, y] of curve) { const [a, b] = ft(x, y); tree(k, a, b, 16 + rnd() * 3, 5.5, 0x4d7a2e, 0xd9532b); }
  const spikeM = k.mat({ color: 0x8fae4a, roughness: 0.9 });
  for (let i = 0; i < 14; i++) {
    const t = i / 13, j = Math.min(3, Math.floor(t * 4)), f = t * 4 - j;
    const [x, y] = [curve[j][0] + (curve[j + 1][0] - curve[j][0]) * f + 2.2, curve[j][1] + (curve[j + 1][1] - curve[j][1]) * f - 0.6];
    const [a, b] = ft(x, y); spiky(k, a, b, 0.9 + rnd() * 0.5, spikeM);
  }
  bed(k, P([[79, 243], [82, 243], [96, 262], [96, 266], [93, 266]]), [0xd8402a, 0x3f7a2c, 0xe8742a], 2.4, [1.0, 1.8]);
  const [bx, bz] = ft(95.2, 265.2);
  const rock = new THREE.DodecahedronGeometry(2.4, 0); rock.scale(1.2, 1.5, 0.9);
  add(k, rock, k.mat({ color: 0x8d8579, roughness: 1, flatShading: true }), bx, 2.4, bz);
  bed(k, [[bx - 3, bz - 2.5], [bx - 0.5, bz - 3], [bx - 0.5, bz - 1], [bx - 3, bz - 0.5]], [0xb2459e, 0xc95bb3, 0x3f7a2c], 1.2, [1.6, 2.4]);
}
