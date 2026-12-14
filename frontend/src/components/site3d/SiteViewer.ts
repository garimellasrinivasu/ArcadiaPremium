import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { VillaViewer, type VillaModel } from "../villa3d/VillaViewer";
import { buildLandscape, type LandscapeMeta } from "./landscape";
import { featureName, parkAt, PARKS } from "./names";
import { buildCar, Drive, type DriveView } from "./drive";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/** Plan point in feet: x → east, z → south (origin = centre of the site). */
type Pt = [number, number];
type Ring = Pt[];
export interface SiteModel {
  groundRect: [number, number, number, number];
  site: Ring;
  villas: { p: Ring; n: string; a: string; f?: "E" | "W" | "N" | "S"; gen?: number }[];
  plots: [string, string, number, number][];
  club: Ring;
  trees: [number, number, number, string][];
  shrubs: [number, number, number, string][];
  avenue: Pt[];
  seats: Ring[]; pwalls: Ring[]; play: Ring[]; decks: Ring[]; courts: Ring[]; water: Ring[];
  arch: { a: Pt; b: Pt };
  pwalls2?: [number, number, number, number][];
  parks: [string, number, number][];
}

const FLOOR = 10.5;          // ft floor to floor
const FLOORS = 3;            // G + 2
const PARAPET = 3.2;
const BAY = 12;              // ft per window bay on the facade texture

/** Geometry collector: quads and flat caps for one material, merged into a single mesh. */
class Bucket {
  pos: number[] = []; nor: number[] = []; uv: number[] = [];
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, ua: number[], ub: number[], uc: number[], ud: number[]) {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a)).normalize();
    for (const [p, t] of [[a, ua], [b, ub], [c, uc], [a, ua], [c, uc], [d, ud]] as [THREE.Vector3, number[]][]) {
      this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.uv.push(t[0], t[1]);
    }
  }
  cap(ring: Ring, y: number, up = true, holes: Ring[] = []) {
    const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
    const hs = holes.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
    const all = contour.concat(...hs);
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, hs)) {
      // triangle winding must face up (+y) or down; in x/z with y up, (x, z) ccw seen from above means normal −y
      let tri = [all[i], all[j], all[k]];
      const cross = (tri[1].x - tri[0].x) * (tri[2].y - tri[0].y) - (tri[1].y - tri[0].y) * (tri[2].x - tri[0].x);
      if ((cross > 0) === up) tri = [tri[0], tri[2], tri[1]];
      for (const p of tri) { this.pos.push(p.x, y, p.y); this.nor.push(0, up ? 1 : -1, 0); this.uv.push(p.x / 8, p.y / 8); }
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    return g;
  }
}

const area = (r: Ring) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
/** Grow (d > 0) or shrink (d < 0) a simple polygon by d feet (mitred). */
function offset(r: Ring, d: number): Ring {
  const s = area(r) > 0 ? 1 : -1, n = r.length;
  return r.map((p, i) => {
    const a = r[(i - 1 + n) % n], b = r[(i + 1) % n];
    const e1 = [p[0] - a[0], p[1] - a[1]], e2 = [b[0] - p[0], b[1] - p[1]];
    const l1 = Math.hypot(e1[0], e1[1]) || 1, l2 = Math.hypot(e2[0], e2[1]) || 1;
    const n1 = [s * e1[1] / l1, -s * e1[0] / l1], n2 = [s * e2[1] / l2, -s * e2[0] / l2];
    const k = Math.max(0.35, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [p[0] + d * (n1[0] + n2[0]) / k, p[1] + d * (n1[1] + n2[1]) / k] as Pt;
  });
}
const clean = (r: Ring) => r.filter((p, i) => { const q = r[(i + 1) % r.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.2; });

export interface Place { name: string; x: number; z: number }

export class SiteViewer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private root = new THREE.Group();
  private labels = new THREE.Group();
  private ray = new THREE.Raycaster();
  private marker = new THREE.Group();
  private sun!: THREE.DirectionalLight;
  private raf = 0;
  private ro: ResizeObserver;
  private disposables: { dispose(): void }[] = [];
  private fly?: { t0: number; dur: number; fromP: THREE.Vector3; toP: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3 };
  model?: SiteModel;
  private lod: { centers: THREE.Vector3[]; mats: THREE.Matrix4[]; detail: THREE.InstancedMesh[] }[] = [];
  private frame = 0;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.camera = new THREE.PerspectiveCamera(40, 1, 2, 9000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.minDistance = 25;
    this.controls.maxDistance = 2600;
    this.controls.screenSpacePanning = false;
    this.scene.background = this.sky(["#78a9d6", "#b7d3ea", "#eef3f4"]);
    this.scene.fog = new THREE.Fog(0xdde8ef, 1800, 5200);
    this.scene.add(new THREE.HemisphereLight(0xfff8ee, 0x8f8b70, 1.0));
    const sun = (this.sun = new THREE.DirectionalLight(0xffeccc, 1.9));
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    Object.assign(sun.shadow.camera, { left: -320, right: 320, top: 320, bottom: -320, near: 10, far: 1600 });
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.4;
    this.scene.add(sun, sun.target);
    this.scene.add(this.root, this.labels, this.marker);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    // clicking / tapping a name label in the scene zooms in to that place (a drag to rotate does not count)
    const el = this.renderer.domElement;
    let down: [number, number] | null = null;
    el.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; this.hoverEv = null; if (e.pointerType === "mouse") this.onFeature?.(null, 0, 0); });
    el.addEventListener("pointerup", (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
      down = null;
      if (this.drive) return;
      const name = this.labelAt(e);
      if (name) this.view(name);
      else { const f = this.featureAt(e); this.onFeature?.(f, e.clientX, e.clientY, true); }
    });
    el.addEventListener("pointermove", (e) => {
      if (e.buttons !== 0) return;
      const lab = this.labelAt(e);
      el.style.cursor = lab ? "pointer" : "";
      this.hoverEv = lab ? null : e;
    });
    el.addEventListener("pointerleave", () => { this.hoverEv = null; this.onFeature?.(null, 0, 0); });
    this.resize();
    const loop = () => {
      this.animate();
      if (this.frame++ % 8 === 0) this.updateLod();
      const now = performance.now();
      if (this.hoverEv && now - this.lastHover > 80) {
        const e = this.hoverEv; this.hoverEv = null; this.lastHover = now;
        this.onFeature?.(this.featureAt(e), e.clientX, e.clientY);
      }
      const dt = (now - this.lastFrame) / 1000; this.lastFrame = now;
      if (this.drive) {
        this.drive.step(dt, this.camera, this.controls.target);
        if (this.drive.done && !this.driveEnded) { this.driveEnded = true; this.onDriveEnd?.(); }
      } else this.controls.update();
      // keep the (limited) shadow area around what the camera is looking at
      const t = this.controls.target;
      this.sun.position.set(t.x - 420, 700, t.z + 360);
      this.sun.target.position.copy(t);
      this.renderer.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  private sky(stops: string[]) {
    const c = document.createElement("canvas"); c.width = 4; c.height = 256;
    const g = c.getContext("2d")!, gr = g.createLinearGradient(0, 0, 0, 256);
    stops.forEach((col, i) => gr.addColorStop(i / (stops.length - 1), col));
    g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
    const t = this.track(new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private resize() {
    const w = this.host.clientWidth || 800, h = this.host.clientHeight || 600;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private track<T extends { dispose(): void }>(o: T): T { this.disposables.push(o); return o; }
  private mat(p: THREE.MeshStandardMaterialParameters) { return this.track(new THREE.MeshStandardMaterial(p)); }
  private mesh(g: THREE.BufferGeometry, m: THREE.Material, cast = true) {
    const o = new THREE.Mesh(this.track(g), m); o.castShadow = cast; o.receiveShadow = true; this.root.add(o); return o;
  }

  /** Cream facade with brown-framed windows, one bay × one floor per texture repeat. */
  private facadeTex(kind: "villa" | "club") {
    const c = document.createElement("canvas"); c.width = 256; c.height = 224;
    const g = c.getContext("2d")!;
    const px = 256 / BAY, py = 224 / FLOOR;   // px per ft
    g.fillStyle = kind === "villa" ? "#efe3c9" : "#e6e1d6"; g.fillRect(0, 0, 256, 224);
    // floor band at slab level (bottom) and thin cornice line
    g.fillStyle = kind === "villa" ? "#cdb68e" : "#9aa1a8"; g.fillRect(0, 224 - 0.9 * py, 256, 0.9 * py);
    g.fillStyle = "rgba(0,0,0,0.08)"; g.fillRect(0, 224 - 0.95 * py, 256, 2);
    if (kind === "villa") {
      const ww = 5 * px, wh = 4.8 * py, x = (256 - ww) / 2, y = 224 - (3 + 4.8) * py;
      g.fillStyle = "#f8f1e2"; g.fillRect(x - 0.55 * px, y - 0.55 * py, ww + 1.1 * px, wh + 1.1 * py);   // surround
      g.fillStyle = "#4a2a17"; g.fillRect(x, y, ww, wh);                                                   // brown frame
      const gr = g.createLinearGradient(0, y, 0, y + wh); gr.addColorStop(0, "#7f97aa"); gr.addColorStop(1, "#3c4f60");
      g.fillStyle = gr; g.fillRect(x + 0.3 * px, y + 0.3 * py, ww - 0.6 * px, wh - 0.6 * py);
      g.fillStyle = "#4a2a17"; g.fillRect(x + ww / 2 - 0.15 * px, y, 0.3 * px, wh); g.fillRect(x, y + wh * 0.32, ww, 0.25 * py);
      g.fillStyle = "#d9c7a4"; g.fillRect(x - 0.8 * px, y + wh + 0.4 * py, ww + 1.6 * px, 0.45 * py);   // sill
    } else {
      const y = 224 - 9.2 * py, h = 7.6 * py;
      const gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, "#9fb9cc"); gr.addColorStop(1, "#4d6678");
      g.fillStyle = gr; g.fillRect(0, y, 256, h);
      g.fillStyle = "#3b3f44"; for (let i = 0; i < 4; i++) g.fillRect(i * 64, y, 4, h);
    }
    const t = this.track(new THREE.CanvasTexture(c));
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    return t;
  }

  /** Walls around a ring from y0 to y1; u counts whole window bays along each wall, v counts floors from the top. */
  private walls(b: Bucket, r: Ring, y0: number, y1: number, bays = true, plain?: Bucket, inward = false) {
    const out = (area(r) > 0) !== inward;
    for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 0.05) continue;
      const target = bays && len >= 6 ? b : (plain ?? b);
      const nb = bays && len >= 6 ? Math.max(1, Math.round(len / BAY)) : len / BAY;
      const v0 = (y1 - y0) / FLOOR;
      const A = new THREE.Vector3(p[0], y0, p[1]), B = new THREE.Vector3(q[0], y0, q[1]);
      const C = new THREE.Vector3(q[0], y1, q[1]), D = new THREE.Vector3(p[0], y1, p[1]);
      if (out) target.quad(B, A, D, C, [nb, 0], [0, 0], [0, v0], [nb, v0]);
      else target.quad(A, B, C, D, [0, 0], [nb, 0], [nb, v0], [0, v0]);
    }
  }

  /** Meshes of the landscape architect's model (for hover / click names) */
  private landMeshes: THREE.Mesh[] = [];
  private drive?: Drive;
  private driveEnded = false;
  private labelsBeforeDrive = true;
  private carEnv?: THREE.Texture;
  private car?: THREE.Group;
  private lastFrame = performance.now();
  /** called when the car reaches the clubhouse */
  onDriveEnd?: () => void;

  /** Drive a car from the main road through the entrance arch to the clubhouse, camera following it. */
  startDrive(view: DriveView = "chase") {
    this.stopDrive();
    if (!this.carEnv) {
      // studio reflections for the car paint and chrome (the rest of the scene is unchanged)
      const pm = new THREE.PMREMGenerator(this.renderer);
      this.carEnv = this.track(pm.fromScene(new RoomEnvironment(), 0.04).texture); pm.dispose();
    }
    const car = this.car ??= buildCar({ track: (o) => this.track(o), envMap: this.carEnv });
    car.visible = true;
    this.scene.add(car);
    this.drive = new Drive(car); this.drive.view = view; this.driveEnded = false;
    this.fly = undefined; this.controls.enabled = false;
    this.labelsBeforeDrive = this.labels.visible; this.labels.visible = false;   // clean view while driving
  }
  setDriveView(view: DriveView) { if (this.drive) this.drive.view = view; }
  pauseDrive(p: boolean) { if (this.drive) this.drive.paused = p; }
  restartDrive() { if (this.drive) { this.drive.dist = 0; this.drive.done = false; this.drive.paused = false; this.driveEnded = false; } }
  stopDrive() {
    const d = this.drive; if (!d) return;
    this.scene.remove(d.car); this.drive = undefined; this.labels.visible = this.labelsBeforeDrive;
    // stay where the drive was, with the mouse controls back on
    this.controls.enabled = true;
    const c = d.car.position;
    // look across the road at the clubhouse front
    this.goto(new THREE.Vector3(c.x - 20, 55, c.z - 95), new THREE.Vector3(c.x + 15, 6, c.z + 45), true);
  }
  private plantMeshes: THREE.Mesh[] = [];

  async load(m: SiteModel, groundUrl: string, villaModels?: { east: VillaModel; west: VillaModel }, land?: { meta: LandscapeMeta; bin: string }) {
    this.model = m; if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__site = this;
    const tex = await new THREE.TextureLoader().loadAsync(groundUrl);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.track(tex);
    const [x0, z0, x1, z1] = m.groundRect;
    const field = new THREE.Mesh(this.track(new THREE.PlaneGeometry(14000, 14000)), this.mat({ color: 0xa3a776, roughness: 1 }));
    field.rotation.x = -Math.PI / 2; field.position.y = -0.3; this.root.add(field);
    const gp = new THREE.Mesh(this.track(new THREE.PlaneGeometry(x1 - x0, z1 - z0)), this.mat({ map: tex, roughness: 0.95 }));
    gp.rotation.x = -Math.PI / 2; gp.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2); gp.receiveShadow = true;
    this.root.add(gp);

    if (villaModels) this.placeVillas(m, villaModels); else this.buildVillas(m);
    this.buildClub(m.club);
    this.buildPlotWalls(m.pwalls2 ?? []);
    this.buildArch(m.arch);
    this.buildPlants(m);
    if (land) {
      // the landscape architect's model has every park, the compound wall and all hard landscape
      const kit = { root: this.root, track: <T extends { dispose(): void }>(o: T) => this.track(o) };
      this.landMeshes = await buildLandscape(kit, land.meta, land.bin, this.renderer.capabilities.getMaxAnisotropy());
    } else {
      this.buildWall(m);
      this.buildPark(m);
    }
    this.buildLabels(m);
    this.view("overview", false);
  }

  private buildVillas(m: SiteModel) {
    const tex = this.facadeTex("villa");
    tex.offset.set(0, 0);
    const facade = this.mat({ map: tex, roughness: 0.85 });
    const plainB = new Bucket(), faB = new Bucket(), bandB = new Bucket(), roofB = new Bucket(), capB = new Bucket(), plinthB = new Bucket();
    const H = FLOOR * FLOORS;
    for (const v of m.villas) {
      let r = clean(v.p);
      if (r.length < 3 || Math.abs(area(r)) < 80) continue;
      if (area(r) < 0) r = r.slice().reverse() as Ring;
      // plinth, facade, slab bands, terrace + parapet with brown coping, stair head room
      const pl = offset(r, 0.35);
      this.walls(plinthB, pl, 0, 1.6, false); plinthB.cap(pl, 1.6);
      this.walls(faB, r, 0, H, true, plainB);
      for (const lv of [FLOOR, FLOOR * 2]) {
        const o = offset(r, 0.55);
        this.walls(bandB, o, lv - 0.45, lv + 0.45, false); bandB.cap(o, lv + 0.45); bandB.cap(o, lv - 0.45, false);
      }
      const top = offset(r, 0.7);
      this.walls(bandB, top, H - 0.2, H + 0.7, false); bandB.cap(top, H - 0.2, false);
      const inner = offset(r, -0.75);
      roofB.cap(r, H + 0.7, true, [inner.slice().reverse() as Ring]);
      roofB.cap(inner, H + 0.05);
      this.walls(plainB, inner, H + 0.05, H + 0.7 + PARAPET, false, undefined, true);
      this.walls(plainB, r, H + 0.7, H + 0.7 + PARAPET, false);
      const cp = offset(r, 0.25), cpi = offset(r, -0.95);
      this.walls(capB, cp, H + 0.7 + PARAPET, H + 1.15 + PARAPET, false);
      capB.cap(cp, H + 1.15 + PARAPET, true, [cpi.slice().reverse() as Ring]);
      // stair head room near the centre of the terrace
      const cx = r.reduce((s, p) => s + p[0], 0) / r.length, cz = r.reduce((s, p) => s + p[1], 0) / r.length;
      const hr: Ring = [[cx - 6, cz - 5], [cx + 6, cz - 5], [cx + 6, cz + 5], [cx - 6, cz + 5]];
      this.walls(plainB, hr, H, H + 9.5, false); capB.cap(offset(hr, 0.4), H + 9.9);
      this.walls(capB, offset(hr, 0.4), H + 9.5, H + 9.9, false);
    }
    this.mesh(faB.geometry(), facade);
    this.mesh(plainB.geometry(), this.mat({ color: 0xefe3c9, roughness: 0.9 }));
    this.mesh(bandB.geometry(), this.mat({ color: 0xf6eedd, roughness: 0.8 }));
    this.mesh(roofB.geometry(), this.mat({ color: 0xcdbfa4, roughness: 0.95 }), false);
    this.mesh(capB.geometry(), this.mat({ color: 0x6b4a2e, roughness: 0.7 }));
    this.mesh(plinthB.geometry(), this.mat({ color: 0x8f7f68, roughness: 0.9 }));
  }

  /** Flatten a group into one geometry per material (positions in the group's frame). */
  private bake(g: THREE.Object3D) {
    g.updateMatrixWorld(true);
    const by = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const add = (m: THREE.Material, geo: THREE.BufferGeometry) => { if (!by.has(m)) by.set(m, []); by.get(m)!.push(geo); };
    g.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (o as THREE.InstancedMesh).isInstancedMesh) return;
      const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      src.applyMatrix4(mesh.matrixWorld);
      for (const k of Object.keys(src.attributes)) if (!["position", "normal", "uv"].includes(k)) src.deleteAttribute(k);
      if (!src.getAttribute("uv")) src.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(src.getAttribute("position").count * 2), 2));
      const total = src.getAttribute("position").count;
      if (Array.isArray(mesh.material)) {
        const groups = src.groups.length ? src.groups : [{ start: 0, count: total, materialIndex: 0 }];
        for (const gr of groups) {
          const start = gr.start, count = Math.min(gr.count, total - start);
          if (count <= 0) continue;
          const part = new THREE.BufferGeometry();
          for (const k of ["position", "normal", "uv"]) {
            const a = src.getAttribute(k) as THREE.BufferAttribute;
            part.setAttribute(k, new THREE.Float32BufferAttribute((a.array as Float32Array).slice(start * a.itemSize, (start + count) * a.itemSize), a.itemSize));
          }
          add(mesh.material[gr.materialIndex ?? 0], part);
        }
        src.dispose();
      } else { src.clearGroups(); add(mesh.material, src); }
    });
    const out: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
    by.forEach((list, mat) => {
      const geo = mergeGeometries(list, false); list.forEach((q) => q.dispose());
      if (geo) out.push({ geo: this.track(geo), mat });
    });
    return out;
  }

  /** The detailed villa model (from the Villa 3D Viewer) on every plot, facing its road and fitted to the plot's footprint. */
  private placeVillas(m: SiteModel, models: { east: VillaModel; west: VillaModel }) {
    const kinds = [models.east, models.west].map((vm) => {
      const vv = new VillaViewer(null);
      const ex = vv.buildExterior(vm);
      const base = this.bake(ex.base), detail = this.bake(ex.detail);
      vv.takeResources().forEach((d) => this.disposables.push(d));
      return { base, detail, house: ex.house };
    });
    const per: { mats: THREE.Matrix4[]; centers: THREE.Vector3[] }[] = [{ mats: [], centers: [] }, { mats: [], centers: [] }];
    for (const v of m.villas) {
      const f = v.f ?? "E";
      const k = f === "W" || f === "S" ? 1 : 0;
      const [hx0, hy0, hx1, hy1] = kinds[k].house;
      const xs = v.p.map((p) => p[0]), zs = v.p.map((p) => p[1]);
      const tx0 = Math.min(...xs), tx1 = Math.max(...xs), tz0 = Math.min(...zs), tz1 = Math.max(...zs);
      const ns = f === "N" || f === "S";
      const depth = ns ? tz1 - tz0 : tx1 - tx0, width = ns ? tx1 - tx0 : tz1 - tz0;
      const clamp = (q: number) => Math.max(0.75, Math.min(1.6, q));
      const sd = clamp(depth / (hx1 - hx0)), sw = clamp(width / (hy1 - hy0));
      // east model: road on +x; turn it so that +x points at the road (N: −z, S: +z with the west model)
      const ang = f === "N" ? Math.PI / 2 : f === "S" ? Math.PI / 2 : 0;
      const mx = new THREE.Matrix4().makeTranslation((tx0 + tx1) / 2, 0, (tz0 + tz1) / 2)
        .multiply(new THREE.Matrix4().makeRotationY(ang))
        .multiply(new THREE.Matrix4().makeScale(sd, 1, sw))
        .multiply(new THREE.Matrix4().makeTranslation(-(hx0 + hx1) / 2, 0, -(hy0 + hy1) / 2));
      per[k].mats.push(mx); per[k].centers.push(new THREE.Vector3((tx0 + tx1) / 2, 0, (tz0 + tz1) / 2));
    }
    kinds.forEach((kd, k) => {
      const list = per[k]; if (!list.mats.length) return;
      for (const { geo, mat } of kd.base) {
        const im = new THREE.InstancedMesh(geo, mat, list.mats.length);
        list.mats.forEach((mx, i) => im.setMatrixAt(i, mx));
        im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); im.frustumCulled = false;
        this.root.add(im);
      }
      const detail = kd.detail.map(({ geo, mat }) => {
        const im = new THREE.InstancedMesh(geo, mat, list.mats.length);
        im.count = 0; im.frustumCulled = false; im.receiveShadow = true;
        this.root.add(im); return im;
      });
      this.lod.push({ centers: list.centers, mats: list.mats, detail });
    });
  }

  /** Window frames and surrounds only on the villas around the point the camera looks at. */
  private updateLod() {
    if (!this.lod.length) return;
    const t = this.controls.target, camD = this.camera.position.distanceTo(t);
    const R = camD > 1400 ? 0 : 420;
    for (const L of this.lod) {
      let n = 0;
      L.centers.forEach((c, i) => {
        if (Math.hypot(c.x - t.x, c.z - t.z) > R) return;
        for (const im of L.detail) im.setMatrixAt(n, L.mats[i]);
        n++;
      });
      for (const im of L.detail) { if (im.count !== n || n) { im.count = n; im.instanceMatrix.needsUpdate = true; } }
    }
  }

  private buildClub(r0: Ring) {
    let r = clean(r0); if (area(r) < 0) r = r.slice().reverse() as Ring;
    const tex = this.facadeTex("club");
    const fa = new Bucket(), band = new Bucket(), roof = new Bucket();
    const H = FLOOR * 2 + 3;
    this.walls(fa, r, 0, H, true);
    const o = offset(r, 1.2);
    this.walls(band, o, H, H + 2.2, false); band.cap(o, H + 2.2); band.cap(o, H, false);
    roof.cap(r, H + 0.01);
    const o2 = offset(r, 0.8);
    this.walls(band, o2, FLOOR + 1.1, FLOOR + 2.1, false); band.cap(o2, FLOOR + 2.1); band.cap(o2, FLOOR + 1.1, false);
    this.mesh(fa.geometry(), this.mat({ map: tex, roughness: 0.4, metalness: 0.1 }));
    this.mesh(band.geometry(), this.mat({ color: 0xf2ece0, roughness: 0.8 }));
    this.mesh(roof.geometry(), this.mat({ color: 0xbdb6aa, roughness: 0.95 }), false);
  }

  /** Compound wall along the site boundary, open where the entrance road meets it. */
  private buildWall(m: SiteModel) {
    const w = new Bucket(), cap = new Bucket();
    const gate = new THREE.Vector2((m.arch.a[0] + m.arch.b[0]) / 2, (m.arch.a[1] + m.arch.b[1]) / 2);
    const s = m.site;
    for (let i = 0; i < s.length; i++) {
      const p = s[i], q = s[(i + 1) % s.length];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 0.5) continue;
      const n = Math.max(1, Math.ceil(len / 10));
      for (let k = 0; k < n; k++) {
        const a: Pt = [p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n];
        const b: Pt = [p[0] + (q[0] - p[0]) * (k + 1) / n, p[1] + (q[1] - p[1]) * (k + 1) / n];
        const mid = new THREE.Vector2((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        if (mid.distanceTo(gate) < 30) continue;
        const dx = (b[0] - a[0]), dz = (b[1] - a[1]), l = Math.hypot(dx, dz), nx = -dz / l * 0.45, nz = dx / l * 0.45;
        const seg: Ring = [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]];
        const sg = area(seg) < 0 ? seg.slice().reverse() as Ring : seg;
        this.walls(w, sg, 0, 7, false);
        const c = offset(sg, 0.2);
        this.walls(cap, c, 7, 7.5, false); cap.cap(c, 7.5);
      }
    }
    this.mesh(w.geometry(), this.mat({ color: 0xe9dcc0, roughness: 0.9 }));
    this.mesh(cap.geometry(), this.mat({ color: 0x7a5a3a, roughness: 0.8 }));
  }

  /** Low compound walls between plots (the road front is left open for the gates). */
  private buildPlotWalls(segs: [number, number, number, number][]) {
    if (!segs.length) return;
    const w = new Bucket(), cap = new Bucket();
    for (const [ax, az, bx, bz] of segs) {
      const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz); if (l < 0.5) continue;
      const nx = -dz / l * 0.3, nz = dx / l * 0.3;
      let r: Ring = [[ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz], [ax - nx, az - nz]];
      if (area(r) < 0) r = r.slice().reverse() as Ring;
      this.walls(w, r, 0, 4, false);
      const c = offset(r, 0.12); this.walls(cap, c, 4, 4.35, false); cap.cap(c, 4.35);
    }
    this.mesh(w.geometry(), this.mat({ color: 0xe9dcc0, roughness: 0.9 }));
    this.mesh(cap.geometry(), this.mat({ color: 0x7a5a3a, roughness: 0.8 }));
  }

  private textTex(lines: string[], w = 1024, h = 256, bg = "rgba(0,0,0,0)", fg = "#163B2A", font = "bold 96px Georgia, serif") {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d")!;
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = fg; g.font = font; g.textAlign = "center"; g.textBaseline = "middle";
    lines.forEach((t, i) => g.fillText(t, w / 2, h / 2 + (i - (lines.length - 1) / 2) * (h / (lines.length + 0.4))));
    const t = this.track(new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  }

  /** Entrance arch across the road where it enters from the 100' road. */
  private buildArch(a: SiteModel["arch"]) {
    const A = new THREE.Vector2(...a.a), B = new THREE.Vector2(...a.b);
    const mid = A.clone().add(B).multiplyScalar(0.5);
    const along = B.clone().sub(A); const span = along.length() + 8; along.normalize();
    const ang = Math.atan2(along.y, along.x);
    const g = new THREE.Group(); g.position.set(mid.x, 0, mid.y); g.rotation.y = -ang;
    const cream = this.mat({ color: 0xf1e6cc, roughness: 0.85 }), brown = this.mat({ color: 0x5a3a22, roughness: 0.7 });
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => {
      const o = new THREE.Mesh(this.track(new THREE.BoxGeometry(w, h, d)), m);
      o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; g.add(o);
    };
    for (const s of [-1, 1]) {
      box(5.5, 24, 5.5, s * span / 2, 12, 0, cream);
      box(6.6, 1.2, 6.6, s * span / 2, 24.6, 0, brown);
      box(6.4, 2.2, 6.4, s * span / 2, 1.1, 0, this.mat({ color: 0x8f7f68, roughness: 0.9 }));
    }
    box(span + 6, 4.2, 4.5, 0, 22, 0, cream);
    box(span + 7, 0.9, 5.2, 0, 24.5, 0, brown);
    box(span + 6.2, 0.6, 4.8, 0, 19.7, 0, brown);
    const sign = this.mat({ map: this.textTex(["ARCADIA PREMIUM"], 1024, 128, "#f1e6cc", "#5a3a22", "bold 84px Georgia, serif"), roughness: 0.8 });
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(this.track(new THREE.PlaneGeometry(Math.min(span - 4, 34), 3.6)), sign);
      p.position.set(0, 22, s * 2.27); p.rotation.y = s > 0 ? 0 : Math.PI; g.add(p);
    }
    this.root.add(g);
  }

  private buildPlants(m: SiteModel) {
    const col = new THREE.Color(), green = new THREE.Color(0x3f7a2e), tmp = new THREE.Object3D();
    const trunkG = this.track(new THREE.CylinderGeometry(0.35, 0.5, 1, 6)); trunkG.translate(0, 0.5, 0);
    const crownG = this.track(new THREE.IcosahedronGeometry(1, 1));
    const trees: [number, number, number, string][] = [
      ...m.trees,
      ...m.avenue.map(([x, z], i) => [x, z, 5.5 + ((i * 37) % 10) / 10 * 1.5, "#4c8a35"] as [number, number, number, string]),
    ];
    const trunks = new THREE.InstancedMesh(trunkG, this.mat({ color: 0x6b4c33, roughness: 1 }), trees.length);
    const crowns = new THREE.InstancedMesh(crownG, this.mat({ color: 0xffffff, roughness: 0.95, flatShading: true }), trees.length * 2);
    trees.forEach(([x, z, r, c], i) => {
      const h = Math.min(30, 7 + r * 1.6), rr = Math.max(3, Math.min(r, 12));
      tmp.position.set(x, 0, z); tmp.rotation.set(0, 0, 0); tmp.scale.set(rr * 0.12 + 0.6, h * 0.6, rr * 0.12 + 0.6); tmp.updateMatrix();
      trunks.setMatrixAt(i, tmp.matrix);
      col.set(c).lerp(green, 0.45).offsetHSL(0, 0, ((i * 13) % 7 - 3) / 100);
      tmp.position.set(x, h * 0.62, z); tmp.rotation.set(0, i, 0); tmp.scale.set(rr, rr * 0.8, rr); tmp.updateMatrix();
      crowns.setMatrixAt(i * 2, tmp.matrix); crowns.setColorAt(i * 2, col);
      tmp.position.set(x + rr * 0.25, h * 0.62 + rr * 0.55, z - rr * 0.2); tmp.scale.set(rr * 0.7, rr * 0.6, rr * 0.7); tmp.updateMatrix();
      crowns.setMatrixAt(i * 2 + 1, tmp.matrix); crowns.setColorAt(i * 2 + 1, col.clone().offsetHSL(0, 0, 0.04));
    });
    for (const o of [trunks, crowns]) { o.castShadow = true; o.receiveShadow = true; o.userData.material = "PLANTATION"; this.root.add(o); this.plantMeshes.push(o); }

    const shrubG = this.track(new THREE.IcosahedronGeometry(1, 0));
    const sh = new THREE.InstancedMesh(shrubG, this.mat({ color: 0xffffff, roughness: 0.95, flatShading: true }), m.shrubs.length);
    m.shrubs.forEach(([x, z, s, c], i) => {
      tmp.position.set(x, s * 0.55, z); tmp.rotation.set(0, i * 1.7, 0); tmp.scale.set(s * 1.1, s * 0.75, s * 1.1); tmp.updateMatrix();
      sh.setMatrixAt(i, tmp.matrix);
      col.set(c); const hsl = { h: 0, s: 0, l: 0 }; col.getHSL(hsl);
      if (hsl.s < 0.15 || hsl.l < 0.12) col.lerp(green, hsl.l < 0.12 ? 0.85 : 0.6);   // greys / black symbols → foliage
      col.offsetHSL(0, -0.08, -0.04);
      sh.setColorAt(i, col);
    });
    sh.castShadow = true; sh.receiveShadow = true; sh.userData.material = "PLANTATION"; this.root.add(sh); this.plantMeshes.push(sh);
  }

  private flat(rings: Ring[], h: number, m: THREE.Material, base = 0) {
    if (!rings.length) return;
    const b = new Bucket();
    for (let r of rings) {
      r = clean(r); if (r.length < 3) continue;
      if (area(r) < 0) r = r.slice().reverse() as Ring;
      this.walls(b, r, base, base + h, false); b.cap(r, base + h);
    }
    this.mesh(b.geometry(), m);
  }

  private buildPark(m: SiteModel) {
    this.flat(m.seats, 1.5, this.mat({ color: 0x8a6b4e, roughness: 0.8 }));
    this.flat(m.pwalls, 2.0, this.mat({ color: 0xbcb3a4, roughness: 0.9 }));
    this.flat(m.play, 3.5, this.mat({ color: 0xe0782e, roughness: 0.6 }));
    this.flat(m.decks, 0.6, this.mat({ color: 0xa06f42, roughness: 0.75 }));
    // water
    const wb = new Bucket();
    for (let r of m.water) { r = clean(r); if (r.length > 2) wb.cap(area(r) < 0 ? r.slice().reverse() as Ring : r, 0.12); }
    const water = this.mesh(wb.geometry(), this.mat({ color: 0x3eb2d8, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.88 }), false);
    water.receiveShadow = false;
    // pergolas over the larger decks
    const wood = this.mat({ color: 0x6e4a2c, roughness: 0.8 });
    const posts: THREE.Matrix4[] = [], slats: THREE.Matrix4[] = [];
    for (const r of m.decks) {
      const xs = r.map((p) => p[0]), zs = r.map((p) => p[1]);
      const ax = Math.min(...xs), bx = Math.max(...xs), az = Math.min(...zs), bz = Math.max(...zs);
      const w = bx - ax, d = bz - az;
      if (Math.min(w, d) < 8 || Math.max(w, d) > 70) continue;
      const ix = 1.2, Hh = 9;
      for (const [x, z] of [[ax + ix, az + ix], [bx - ix, az + ix], [ax + ix, bz - ix], [bx - ix, bz - ix]])
        posts.push(new THREE.Matrix4().compose(new THREE.Vector3(x, Hh / 2, z), new THREE.Quaternion(), new THREE.Vector3(0.6, Hh, 0.6)));
      const alongX = w >= d, n = Math.floor((alongX ? w : d) / 1.6);
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const pos = alongX ? new THREE.Vector3(ax + ix + (w - 2 * ix) * t, Hh + 0.3, (az + bz) / 2) : new THREE.Vector3((ax + bx) / 2, Hh + 0.3, az + ix + (d - 2 * ix) * t);
        slats.push(new THREE.Matrix4().compose(pos, new THREE.Quaternion(), alongX ? new THREE.Vector3(0.35, 0.6, d - 1) : new THREE.Vector3(w - 1, 0.6, 0.35)));
      }
    }
    const boxG = this.track(new THREE.BoxGeometry(1, 1, 1));
    for (const list of [posts, slats]) {
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(boxG, wood, list.length);
      list.forEach((mx, i) => im.setMatrixAt(i, mx));
      im.castShadow = im.receiveShadow = true; this.root.add(im);
    }
    // court fences
    const fence = this.mat({ color: 0x24402e, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });
    const fb = new Bucket(), pb: THREE.Matrix4[] = [];
    for (const r of m.courts) {
      const xs = r.map((p) => p[0]), zs = r.map((p) => p[1]);
      const ax = Math.min(...xs), bx = Math.max(...xs), az = Math.min(...zs), bz = Math.max(...zs);
      const rect: Ring = [[ax, az], [bx, az], [bx, bz], [ax, bz]];
      this.walls(fb, rect, 0, 10, false);
      for (let i = 0; i < 4; i++) {
        const p = rect[i], q = rect[(i + 1) % 4], len = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.round(len / 10));
        for (let k = 0; k < n; k++) pb.push(new THREE.Matrix4().compose(new THREE.Vector3(p[0] + (q[0] - p[0]) * k / n, 5, p[1] + (q[1] - p[1]) * k / n), new THREE.Quaternion(), new THREE.Vector3(0.3, 10, 0.3)));
      }
    }
    if (fb.pos.length) { const f = this.mesh(fb.geometry(), fence, false); f.receiveShadow = false; f.renderOrder = 2; }
    if (pb.length) {
      const im = new THREE.InstancedMesh(boxG, this.mat({ color: 0x2b3a30, roughness: 0.6 }), pb.length);
      pb.forEach((mx, i) => im.setMatrixAt(i, mx)); im.castShadow = true; this.root.add(im);
    }
  }

  private buildLabels(m: SiteModel) {
    for (const [name, x, z] of m.parks) {
      const t = this.textTex([name], 512, 128, "rgba(255,255,255,0.88)", "#163B2A", "bold 64px system-ui, sans-serif");
      const s = new THREE.Sprite(this.track(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, sizeAttenuation: false })));
      s.scale.set(0.11, 0.0275, 1); s.position.set(x, 45, z); s.renderOrder = 10; s.userData.place = name;
      this.labels.add(s);
    }
  }

  showLabels(on: boolean) { if (this.drive) this.labelsBeforeDrive = on; else this.labels.visible = on; }

  /** Called with the landscape feature under the pointer (null when none); `pinned` for a click / tap. */
  onFeature?: (f: { name: string; park?: string; material: string; x: number; z: number } | null, sx: number, sy: number, pinned?: boolean) => void;
  private hoverEv: PointerEvent | null = null;
  private lastHover = 0;

  /** Landscape feature under the pointer, if any. */
  featureAt(e: { clientX: number; clientY: number }) {
    if (!this.landMeshes.length) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = this.ray.intersectObjects([...this.landMeshes, ...this.plantMeshes], false)[0];
    if (!hit) return null;
    const material = hit.object.userData.material as string;
    const { x, z } = hit.point;
    return { name: featureName(material, x, z), park: parkAt(x, z), material, x, z };
  }

  /** Name of the label under the pointer, if any. */
  private labelAt(e: PointerEvent): string | null {
    if (!this.labels.visible) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = this.ray.intersectObjects(this.labels.children, false)[0];
    return (hit?.object.userData.place as string) ?? null;
  }

  places(): Place[] {
    const m = this.model; if (!m) return [];
    return m.parks.map(([name, x, z]) => ({ name, x, z }));
  }

  /** Fly to a park / clubhouse / the entrance, or to the whole-site overview. */
  view(name: string, animate = true) {
    const m = this.model; if (!m) return;
    if (name === "overview") return this.goto(new THREE.Vector3(-620, 980, 1150), new THREE.Vector3(30, 0, 60), animate);
    if (name === "top") return this.goto(new THREE.Vector3(0, 2000, 1), new THREE.Vector3(0, 0, 0), animate);
    if (name === "entrance") {
      const a = m.arch.a, b = m.arch.b, mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      return this.goto(new THREE.Vector3(mx - 120, 32, mz + 18), new THREE.Vector3(mx + 60, 12, mz), animate);
    }
    const box = PARKS[name];
    if (box) {
      // zoom so the whole park fills the screen, looking in from the outside of the layout where possible
      const [x0, z0, x1, z1] = box, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, W = x1 - x0, D = z1 - z0;
      const HEAD: Record<string, number> = { "Park A": 0, "Park B": 0, "Central Park": -Math.PI / 2 };
      const h = HEAD[name] ?? Math.atan2(-cz, -cx);
      const across = Math.abs(W * Math.sin(h)) + Math.abs(D * Math.cos(h)), deep = Math.abs(W * Math.cos(h)) + Math.abs(D * Math.sin(h));
      return this.frameArea(cx, cz, Math.max(110, across * 1.1), Math.max(60, deep), h, name === "Central Park" ? 1.1 : 0.9, animate);
    }
    const p = m.parks.find((q) => q[0] === name); if (!p) return;
    const [, x, z] = p;
    // parks on the edge are viewed from outside the layout, so the villas do not hide them
    let dx = x - 30, dz = z - 60; const d = Math.hypot(dx, dz);
    if (d > 260 && name !== "Clubhouse") { dx /= d; dz /= d; } else { dx = -0.6; dz = 0.8; }
    this.goto(new THREE.Vector3(x + dx * 300, 250, z + dz * 300), new THREE.Vector3(x, 0, z), animate);
  }

  /** Fly to a plot and drop a marker on it. Returns false if the plot number is not on the layout. */
  findPlot(no: string) {
    const m = this.model; if (!m) return false;
    const key = no.trim().replace(/^0+/, "");
    const v = m.villas.find((q) => q.n.replace(/^0+/, "") === key && key !== "");
    let x: number, z: number;
    if (v) { x = v.p.reduce((s, p) => s + p[0], 0) / v.p.length; z = v.p.reduce((s, p) => s + p[1], 0) / v.p.length; }
    else {
      const p = m.plots.find((q) => q[0].replace(/^0+/, "") === key && key !== ""); if (!p) return false;
      x = p[2]; z = p[3];
    }
    this.marker.clear();
    const pin = new THREE.Mesh(this.track(new THREE.ConeGeometry(3.2, 9, 16)), this.mat({ color: 0xe0452b, emissive: 0x7a1b0c, roughness: 0.4 }));
    pin.rotation.x = Math.PI; pin.position.set(x, FLOOR * FLOORS + 22, z);
    const t = this.textTex([`Plot ${no.trim()}`], 512, 128, "rgba(224,69,43,0.95)", "#ffffff", "bold 70px system-ui, sans-serif");
    const s = new THREE.Sprite(this.track(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true })));
    s.scale.set(40, 10, 1); s.position.set(x, FLOOR * FLOORS + 36, z); s.renderOrder = 11;
    this.marker.add(pin, s);
    this.goto(new THREE.Vector3(x - 110, 120, z + 140), new THREE.Vector3(x, 10, z), true);
    return true;
  }

  /**
   * Zoom in on an area so it fills the screen: centre (x, z), size along the screen width / depth (ft),
   * looking towards `heading` (radians, 0 = looking east, π = looking west), `tilt` = angle above the ground.
   */
  private frameArea(x: number, z: number, across: number, deep: number, heading: number, tilt: number, animate: boolean) {
    const vf = THREE.MathUtils.degToRad(this.camera.fov), hf = 2 * Math.atan(Math.tan(vf / 2) * this.camera.aspect);
    // distance so that the width fits horizontally and the (foreshortened) depth fits vertically, with a margin for the panel
    const d = Math.max((across / 2) / Math.tan(hf / 2), (deep * Math.sin(tilt) / 2 + 12) / Math.tan(vf / 2)) * 1.12;
    const dir = new THREE.Vector3(-Math.cos(heading) * Math.cos(tilt), Math.sin(tilt), -Math.sin(heading) * Math.cos(tilt));
    const target = new THREE.Vector3(x, 2, z);
    this.goto(target.clone().add(dir.multiplyScalar(d)), target, animate);
  }

  private goto(pos: THREE.Vector3, target: THREE.Vector3, animate: boolean) {
    if (!animate) { this.camera.position.copy(pos); this.controls.target.copy(target); this.fly = undefined; return; }
    this.fly = { t0: performance.now(), dur: 1400, fromP: this.camera.position.clone(), toP: pos, fromT: this.controls.target.clone(), toT: target };
  }

  private animate() {
    const f = this.fly; if (!f) return;
    const k = Math.min(1, (performance.now() - f.t0) / f.dur), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    this.camera.position.lerpVectors(f.fromP, f.toP, e);
    this.controls.target.lerpVectors(f.fromT, f.toT, e);
    if (k >= 1) this.fly = undefined;
  }

  snapshot() { return this.renderer.domElement.toDataURL("image/png"); }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.disposables.forEach((d) => d.dispose());
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
