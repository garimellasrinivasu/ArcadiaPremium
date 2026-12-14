import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * A car driving from the 100' main road, through the entrance arch, along the clubhouse road.
 * Route in site feet (x → east, z → south); the car keeps to the left of the road.
 */
const ROUTE: [number, number][] = [
  [-394, 60], [-410, 10], [-428, -50], [-444, -105], [-452, -140],   // north on the main road (left lane)
  [-449, -163], [-432, -175], [-408, -177],                           // turn right into the entrance
  [-388, -177], [-360, -177], [-330, -177], [-300, -176],             // through the arch, along the clubhouse road
  [-283, -174],                                                        // stop in front of the clubhouse
];

export type DriveView = "chase" | "driver";

export interface Kit { track<T extends { dispose(): void }>(o: T): T; envMap?: THREE.Texture }

/**
 * Black luxury SUV (~16.6 ft long, 6.9 ft wide), front towards +x.
 * Boxy body with a floating gloss-black roof, slatted chrome grille, slim LED lights,
 * silver fender vents and 22" multi-spoke alloys. No brand badges.
 */
export function buildCar(k: Kit) {
  const car = new THREE.Group();
  const env = k.envMap;
  const phys = (p: THREE.MeshPhysicalMaterialParameters) => k.track(new THREE.MeshPhysicalMaterial({ envMap: env, envMapIntensity: 1, ...p }));
  const paint = phys({ color: 0x020203, metalness: 0.15, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 0.45 });
  const roofM = phys({ color: 0x010101, metalness: 0.1, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 0.4 });
  const glass = phys({ color: 0x06080b, metalness: 0.1, roughness: 0.25, envMapIntensity: 0.12 });
  const chrome = phys({ color: 0xeef0f2, metalness: 1, roughness: 0.12 });
  const silver = phys({ color: 0xb8bcc0, metalness: 0.9, roughness: 0.3 });
  const darkAlloy = phys({ color: 0x2a2c2f, metalness: 0.8, roughness: 0.35 });
  const trim = phys({ color: 0x111214, metalness: 0.2, roughness: 0.6 });
  const rubber = k.track(new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9 }));
  const led = k.track(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xf4f8ff, emissiveIntensity: 1.6 }));
  const lamp = phys({ color: 0x1a1d22, metalness: 0.6, roughness: 0.1 });
  const tail = k.track(new THREE.MeshStandardMaterial({ color: 0x8a0c0c, emissive: 0xc01010, emissiveIntensity: 0.9 }));

  const add = (g: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) => {
    const o = new THREE.Mesh(k.track(g), mat); o.position.set(x, y, z); o.castShadow = true; car.add(o); return o;
  };
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => add(new THREE.BoxGeometry(w, h, d), mat, x, y, z);
  const extrude = (shape: THREE.Shape, depth: number, bevel: number) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 16 });
    g.translate(0, 0, -depth / 2); return g;
  };

  const WB = 4.95, R = 1.4;                       // half wheelbase, wheel radius (ft)
  // ── body side profile with wheel arches ──
  const body = new THREE.Shape();
  const arch = (cx: number) => { const a = Math.asin(0.4 / 1.62); body.absarc(cx, 1.4, 1.62, Math.PI + a, -a, true); };
  body.moveTo(-8.2, 1.0);
  body.lineTo(-WB - 1.57, 1.0); arch(-WB);
  body.lineTo(WB - 1.57, 1.0); arch(WB);
  body.lineTo(8.1, 1.0);
  body.quadraticCurveTo(8.35, 1.05, 8.35, 1.6);
  body.lineTo(8.35, 3.05);
  body.quadraticCurveTo(8.3, 3.5, 7.7, 3.55);      // rounded nose into the long flat bonnet
  body.lineTo(3.3, 3.8);
  body.lineTo(-7.8, 3.85);                          // straight, rising-free waistline
  body.quadraticCurveTo(-8.35, 3.85, -8.35, 3.3);
  body.lineTo(-8.35, 1.5);
  body.quadraticCurveTo(-8.35, 1.0, -8.2, 1.0);
  add(extrude(body, 6.5, 0.22), paint);

  // ── glasshouse (dark tinted glass) ──
  const gh = new THREE.Shape();
  gh.moveTo(3.3, 3.78); gh.lineTo(0.85, 5.55); gh.lineTo(-7.15, 5.6); gh.lineTo(-7.75, 3.86); gh.lineTo(3.3, 3.78);
  add(extrude(gh, 5.8, 0.12), glass);
  // floating roof: gloss black slab slightly proud of the glass
  const roof = new THREE.Shape();
  roof.moveTo(1.0, 5.55); roof.lineTo(-7.25, 5.6); roof.lineTo(-7.25, 5.85); roof.lineTo(0.7, 5.82); roof.lineTo(1.0, 5.55);
  add(extrude(roof, 6.0, 0.1), roofM);
  // pillars (black) and a thin chrome waist strip each side
  for (const s of [-1, 1]) {
    const z = s * 3.0;
    const a = box(0.3, 2.1, 0.18, 2.05, 4.68, z, roofM); a.rotation.z = 0.63;      // A-pillar along the raked screen
    box(0.4, 1.75, 0.18, -2.6, 4.7, z, roofM);                                      // B-pillar
    box(0.35, 1.75, 0.18, -5.2, 4.7, z, roofM);                                     // C-pillar
    box(10.8, 0.06, 0.06, -2.2, 3.9, s * 3.0, chrome);                              // window-line chrome
    // fender vents: two silver blades behind the front wheel
    for (const dx of [0, 0.28]) box(0.12, 1.35, 0.06, 2.75 + dx, 2.55, s * 3.47, silver);
    // mirrors
    box(0.6, 0.45, 0.75, 2.7, 4.1, s * 3.65, roofM);
    // door shut lines
    box(0.03, 2.3, 0.02, -0.1, 2.5, s * 3.47, trim);
    box(0.03, 2.3, 0.02, -4.9 + 2.25, 2.5, s * 3.47, trim);
    // lower sill blade
    box(5.6, 0.22, 0.05, -0.1, 1.25, s * 3.46, silver);
  }

  // ── front ──
  box(0.1, 1.05, 3.7, 8.66, 2.72, 0, trim);                       // grille backing
  for (const y of [2.22, 3.24]) box(0.12, 0.06, 3.8, 8.68, y, 0, chrome);   // grille frame top/bottom
  for (const s of [-1, 1]) box(0.12, 1.08, 0.06, 8.68, 2.73, s * 1.9, chrome);
  for (let r = 0; r < 5; r++) {                                   // staggered horizontal slats
    const y = 2.36 + r * 0.19, off = r % 2 ? 0.32 : 0;
    for (let c = -3; c <= 3; c++) { const z = c * 0.55 + off; if (Math.abs(z) < 1.75) box(0.1, 0.05, 0.42, 8.71, y, z, chrome); }
  }
  for (const s of [-1, 1]) {
    box(0.1, 0.42, 1.0, 8.61, 3.0, s * 2.5, lamp);               // slim headlamp unit
    box(0.12, 0.06, 1.0, 8.66, 2.86, s * 2.5, led);               // LED signature
    box(0.12, 0.26, 0.06, 8.66, 3.0, s * 2.02, led);
    box(0.1, 0.06, 1.2, 8.63, 1.7, s * 2.55, chrome);             // bumper chrome blades
  }
  box(0.1, 0.06, 4.0, 8.63, 1.92, 0, chrome);
  box(0.1, 0.06, 3.4, 8.63, 1.62, 0, chrome);
  box(0.4, 0.25, 4.2, 8.46, 1.08, 0, silver);                     // skid plate
  box(0.05, 0.45, 1.7, 8.74, 1.35, 0, k.track(new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.6 })));  // blank plate

  // ── rear ──
  box(0.08, 0.32, 6.2, -8.72, 3.38, 0, trim);                    // black tail panel
  for (const s of [-1, 1]) { box(0.1, 0.7, 0.18, -8.64, 3.1, s * 3.1, tail); box(0.1, 0.08, 2.4, -8.74, 3.38, s * 1.8, tail); }
  box(0.4, 0.25, 4.0, -8.44, 1.1, 0, silver);
  box(0.05, 0.45, 1.7, -8.74, 2.0, 0, k.track(new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.6 })));

  // ── 22" multi-spoke alloys ──
  const tyreG = k.track(new THREE.CylinderGeometry(R, R, 1.0, 28)); tyreG.rotateX(Math.PI / 2);
  const rimG = k.track(new THREE.CylinderGeometry(0.98, 0.98, 1.02, 24)); rimG.rotateX(Math.PI / 2);
  const hubG = k.track(new THREE.CylinderGeometry(0.2, 0.2, 1.08, 12)); hubG.rotateX(Math.PI / 2);
  const spokeG = k.track(new THREE.BoxGeometry(0.11, 0.82, 0.06));
  const lipG = k.track(new THREE.TorusGeometry(0.98, 0.045, 6, 32));
  const wheels: THREE.Object3D[] = [];
  for (const x of [-WB, WB]) for (const s of [-1, 1]) {
    const w = new THREE.Group(); w.position.set(x, R, s * 3.05);
    const t = new THREE.Mesh(tyreG, rubber); t.castShadow = true; w.add(t);
    w.add(new THREE.Mesh(rimG, darkAlloy), new THREE.Mesh(hubG, chrome));
    const lip = new THREE.Mesh(lipG, silver); lip.position.z = s * 0.5; w.add(lip);
    for (let i = 0; i < 10; i++) {                                // twin spokes, 10 pairs
      const a = (i / 10) * Math.PI * 2;
      for (const da of [-0.07, 0.07]) {
        const sp = new THREE.Mesh(spokeG, silver);
        sp.rotation.z = a + da; sp.position.set(-Math.sin(a + da) * 0.52, Math.cos(a + da) * 0.52, s * 0.5); w.add(sp);
      }
    }
    car.add(w); wheels.push(w);
  }
  mergeByMaterial(car, k); for (const w of wheels) mergeByMaterial(w as THREE.Group, k);
  car.userData.wheels = wheels;
  car.userData.wheelR = R;
  return car;
}

/** Merge a group's direct mesh children that share a material into one mesh each (fewer draw calls). */
function mergeByMaterial(g: THREE.Group, k: Kit) {
  const by = new Map<THREE.Material, THREE.Mesh[]>();
  for (const o of g.children) if (o instanceof THREE.Mesh && !Array.isArray(o.material)) {
    const l = by.get(o.material) ?? []; l.push(o); by.set(o.material, l);
  }
  for (const [mat, list] of by) {
    if (list.length < 2) continue;
    const geos = list.map((m) => { m.updateMatrix(); const q = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone(); q.applyMatrix4(m.matrix); q.deleteAttribute("uv"); return q; });
    const merged = mergeGeometries(geos); geos.forEach((q) => q.dispose());
    if (!merged) continue;
    for (const m of list) g.remove(m);
    const one = new THREE.Mesh(k.track(merged), mat); one.castShadow = list.some((m) => m.castShadow); g.add(one);
  }
}

export class Drive {
  readonly curve = new THREE.CatmullRomCurve3(ROUTE.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, "centripetal");
  readonly length = this.curve.getLength();
  dist = 0;
  paused = false;
  view: DriveView = "chase";
  done = false;
  private camPos?: THREE.Vector3;
  private camLook?: THREE.Vector3;

  constructor(readonly car: THREE.Group) { this.place(); }

  /** feet per second: speeds up from the start, slows to a stop at the clubhouse */
  private speed() {
    const top = 24;                                    // ≈ 26 km/h inside the community
    const left = this.length - this.dist;
    return Math.max(2.5, Math.min(top, 4 + this.dist * 0.6, left * 0.45));
  }

  private place() {
    const t = Math.min(1, this.dist / this.length);
    const p = this.curve.getPointAt(t), d = this.curve.getTangentAt(t);
    this.car.position.set(p.x, 0, p.z);
    this.car.rotation.y = -Math.atan2(d.z, d.x);
  }

  step(dt: number, camera: THREE.PerspectiveCamera, target: THREE.Vector3) {
    if (!this.paused && !this.done) {
      const v = this.speed(), ds = v * Math.min(dt, 0.1);
      this.dist = Math.min(this.length, this.dist + ds);
      for (const w of this.car.userData.wheels as THREE.Object3D[]) w.rotation.z -= ds / (this.car.userData.wheelR as number);
      if (this.dist >= this.length - 0.05) this.done = true;
      this.place();
    }
    const dir = new THREE.Vector3(Math.cos(this.car.rotation.y), 0, -Math.sin(this.car.rotation.y));
    const right = new THREE.Vector3(-dir.z, 0, dir.x);
    const c = this.car.position;
    let pos: THREE.Vector3, look: THREE.Vector3;
    this.car.visible = this.view !== "driver";          // the camera sits in the driver's seat
    if (this.view === "driver") {
      // right-hand drive: driver sits on the right side of the car
      pos = c.clone().addScaledVector(dir, 0.2).addScaledVector(right, 1.5).setY(5.2);
      look = pos.clone().addScaledVector(dir, 60).setY(3.6);
    } else {
      pos = c.clone().addScaledVector(dir, -38).setY(14);
      look = c.clone().addScaledVector(dir, 22).setY(3);
    }
    // ease the camera so turns feel smooth
    const a = this.camPos ? 1 - Math.pow(0.002, Math.min(dt, 0.1)) : 1;
    this.camPos = (this.camPos ?? pos.clone()).lerp(pos, this.view === "driver" ? 1 : a);
    this.camLook = (this.camLook ?? look.clone()).lerp(look, this.view === "driver" ? 1 : a);
    camera.position.copy(this.camPos);
    target.copy(this.camLook);
    camera.lookAt(this.camLook);
  }
}
