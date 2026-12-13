import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

/** One polygon with holes, in plan feet (x → right, y → down the drawing). */
type Poly = number[][][];
interface Piece { p: Poly; h: number; c: string }
interface Label { t: string; s: string; x: number; y: number }
export interface FloorModel {
  name: string; tex: string; texRect: [number, number, number, number];
  walls: Poly[]; windows: Poly[]; lintels: Poly[]; rails: Poly[]; leaves: Poly[];
  furniture: Piece[]; car: Poly[]; slab: Poly[]; roof?: Poly[]; roofEdge?: Poly[]; roofSteps?: Poly[][]; slabOut?: Poly[]; labels: Label[];
}
export interface VillaModel { name: string; facing: string; floors: FloorModel[]; plot?: [number, number, number, number]; plotNo?: string }

const WALL_H = 10;       // ft, floor to ceiling
const LEVEL = 11;        // ft, floor to floor (incl. slab)
const LOW_CUT = 4.5;     // ft, walls cut low so rooms can be seen from above
const SILL = 3, HEAD = 7;

export type ViewName = "front" | "back" | "top" | "close";

/**
 * Interactive 3D model of a villa, built from the floor plan:
 * the finished 2D plan is laid on each floor, walls / windows / doors / furniture are raised from it.
 */
export class VillaViewer {
  private renderer!: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera!: THREE.PerspectiveCamera;
  private controls!: OrbitControls;
  private root = new THREE.Group();
  private levels: { full: THREE.Group; low: THREE.Group; common: THREE.Group; labels: THREE.Group }[] = [];
  private raf = 0;
  private ro?: ResizeObserver;
  private center = new THREE.Vector2();
  private span = 60;
  private facing = "East";
  private disposables: { dispose(): void }[] = [];
  floor: number | "all" = "all";
  evening = true;
  private hemi!: THREE.HemisphereLight;
  private sun!: THREE.DirectionalLight;
  private facade!: THREE.DirectionalLight;
  private skyDay!: THREE.Texture;
  private skyEve!: THREE.Texture;
  private glass!: THREE.MeshStandardMaterial;
  private facadeMats: THREE.MeshStandardMaterial[] = [];
  private lamps: THREE.PointLight[] = [];
  private lampGlass?: THREE.MeshStandardMaterial;

  /** host = null: no canvas, only used to build villa geometry for other scenes (see buildExterior). */
  constructor(private host: HTMLElement | null) {
    if (!host) return;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.5, 1500);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 400;
    this.skyDay = this.sky(["#7fb0dc", "#bcd6ec", "#e9f1f6"]);
    this.skyEve = this.sky(["#06143f", "#0f2a6b", "#2c4c8e"]);
    this.scene.fog = new THREE.Fog(0xdfe7ee, 260, 700);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x8d8a7c, 1.2);
    this.scene.add(this.hemi);
    const sun = (this.sun = new THREE.DirectionalLight(0xfff3e2, 2.0));
    sun.position.set(-40, 90, 55);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 300 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);
    // warm facade lighting for the evening look (from the road side, set per villa)
    this.facade = new THREE.DirectionalLight(0xffe6c8, 0);
    this.scene.add(this.facade);
    this.scene.add(this.root);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    const loop = () => { this.controls.update(); this.renderer.render(this.scene, this.camera); this.raf = requestAnimationFrame(loop); };
    loop();
  }

  private sky(stops: string[]) {
    const c = document.createElement("canvas"); c.width = 4; c.height = 256;
    const g = c.getContext("2d")!, gr = g.createLinearGradient(0, 0, 0, 256);
    stops.forEach((col, i) => gr.addColorStop(i / (stops.length - 1), col));
    g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /** Evening (as the finalised elevation render) or daylight. Floor-by-floor views are always lit by day. */
  setEvening(on: boolean) {
    this.evening = on;
    this.applyMood();
  }

  private applyMood() {
    if (!this.hemi) return;   // headless (exterior builder): daylight materials as created
    const eve = this.evening && this.floor === "all";
    this.scene.background = eve ? this.skyEve : this.skyDay;
    (this.scene.fog as THREE.Fog).color.set(eve ? 0x1c2f63 : 0xdfe7ee);
    this.hemi.color.set(eve ? 0xb4c2e6 : 0xffffff);
    this.hemi.groundColor.set(eve ? 0x3a3326 : 0x8d8a7c);
    this.hemi.intensity = eve ? 0.75 : 1.2;
    this.sun.color.set(eve ? 0x9fb3e6 : 0xfff3e2);
    this.sun.intensity = eve ? 0.35 : 2.0;
    this.facade.intensity = eve ? 1.25 : 0;
    if (this.renderer) this.renderer.toneMappingExposure = eve ? 1.1 : 1.05;
    // facade up-lighting: warm glow on every side of the cream walls in the evening
    for (const m of this.facadeMats) { m.emissive.set(eve ? 0x6b5434 : 0x000000); m.emissiveIntensity = eve ? 0.55 : 0; }
    this.lamps.forEach((l) => (l.visible = eve));
    if (this.lampGlass) { this.lampGlass.emissiveIntensity = eve ? 2.2 : 0.2; }
    if (this.paneMats) {
      const pm = this.paneMats;
      pm.mat.map = eve ? pm.eve : pm.day; pm.mat.emissiveIntensity = eve ? 0.9 : 0; pm.mat.needsUpdate = true;
    }
    if (this.glass) {
      this.glass.color.set(eve ? 0xffd9a0 : 0x9fd3ea);
      this.glass.emissive.set(0x000000);
      this.glass.opacity = eve ? 0.12 : 0.18;
    }
  }

  private resize() {
    if (!this.host) return;
    const w = this.host.clientWidth || 800, h = this.host.clientHeight || 600;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private track<T extends { dispose(): void }>(o: T): T { this.disposables.push(o); return o; }

  private shape(poly: Poly) {
    const s = new THREE.Shape(poly[0].map(([x, y]) => new THREE.Vector2(x, y)));
    for (const h of poly.slice(1)) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
    return s;
  }

  /** Raise a plan polygon from `base` to `base + h`. Top face = material[0], sides = material[1]. */
  private extrude(poly: Poly, base: number, h: number, mats: THREE.Material | THREE.Material[], parent: THREE.Object3D, shadow = true) {
    if (h <= 0.001) return;
    const g = this.track(new THREE.ExtrudeGeometry(this.shape(poly), { depth: h, bevelEnabled: false, curveSegments: 4 }));
    const m = new THREE.Mesh(g, mats);
    m.rotation.x = Math.PI / 2;           // plan (x, y) → world (x, ·, z); extrusion goes downwards
    m.position.y = base + h;
    m.castShadow = shadow; m.receiveShadow = true;
    parent.add(m);
  }

  private mat(color: number | string, o: THREE.MeshStandardMaterialParameters = {}) {
    return this.track(new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...o }));
  }

  private labelMesh(l: Label, y: number) {
    const c = document.createElement("canvas"); c.width = 512; c.height = 128;
    const g = c.getContext("2d")!;
    g.textAlign = "center"; g.textBaseline = "middle";
    g.font = "bold 44px Arial"; g.fillStyle = "#1f2b24";
    g.fillText(l.t, 256, l.s ? 44 : 64);
    if (l.s) { g.font = "30px Arial"; g.fillStyle = "#3e4a43"; g.fillText(l.s, 256, 94); }
    const t = this.track(new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const w = Math.max(6, Math.min(11, l.t.length * 0.7));
    const m = new THREE.Mesh(this.track(new THREE.PlaneGeometry(w, w / 4)),
      this.track(new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false })));
    m.rotation.x = -Math.PI / 2;
    m.position.set(l.x, y, l.y);
    m.renderOrder = 5;
    return m;
  }

  async load(model: VillaModel, texUrl: (name: string) => string) {
    this.clear();
    this.facing = model.facing;
    const loader = new THREE.TextureLoader();
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    // colours of the finalised elevation: cream facade, lighter cornice bands, black metal, dark wood door
    const wallSide = this.mat(0xeee3cb, { roughness: 0.82 });
    const wallTop = this.mat(0x5b4636, { roughness: 0.9 });
    const band = this.mat(0xf6efe0, { roughness: 0.75 });
    const roofTop = this.mat(0xd9d2c4, { roughness: 0.95 });
    this.facadeMats = [wallSide, band];
    const glass = (this.glass = this.mat(0x9fd3ea, { transparent: true, opacity: 0.38, roughness: 0.1, metalness: 0.1, depthWrite: false }));
    const frame = this.mat(0x1d1b19, { metalness: 0.5, roughness: 0.4 });
    const wood = this.mat(0x4a2c1b, { roughness: 0.5 });
    const carSide = this.mat(0x2b2f33, { roughness: 0.35, metalness: 0.4 });
    const grille = this.mat(0x1a1817, { metalness: 0.5, roughness: 0.45, map: this.bars(), alphaTest: 0.5, side: THREE.DoubleSide });
    const leafM = this.mat(0x4f7d32, { roughness: 0.8, side: THREE.DoubleSide });
    const fluted = this.mat(0xf6efe0, { roughness: 0.75, map: this.flutes() });
    const trim = this.mat(0xf8f2e6, { roughness: 0.7 });                 // raised borders / surrounds
    const winWood = this.mat(0x4a2a17, { roughness: 0.45 });              // brown window frames
    const ornate = this.mat(0x1a1817, { metalness: 0.5, roughness: 0.45, map: this.ornament(), alphaTest: 0.5, side: THREE.DoubleSide });
    this.facadeMats = [wallSide, band, fluted, trim];

    // bounds from the ground floor walls
    const g0 = model.floors[0];
    const pts = g0.walls.flatMap((p) => p[0]);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    this.center.set((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2);
    this.span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    this.root.position.set(-this.center.x, 0, -this.center.y);

    const lawn = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1400, 1400)), this.mat(0x8fa86c, { roughness: 1 }));
    lawn.rotation.x = -Math.PI / 2; lawn.position.set(this.center.x, -0.08, this.center.y); lawn.receiveShadow = true;
    this.root.add(lawn);

    const texs = await Promise.all(model.floors.map((f) => loader.loadAsync(texUrl(f.tex))));
    model.floors.forEach((f, i) => {
      const base = i * LEVEL;
      const [x0, y0, x1, y1] = f.texRect;
      const t = texs[i];
      this.track(t);
      t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      // cap UVs are plan feet: map them onto this floor's drawing
      t.repeat.set(1 / (x1 - x0), -1 / (y1 - y0));
      t.offset.set(-x0 / (x1 - x0), 1 + y0 / (y1 - y0));
      const plan = this.mat(0xffffff, { map: t, roughness: 0.55, alphaTest: 0.5 });

      const common = new THREE.Group(), full = new THREE.Group(), low = new THREE.Group(), labels = new THREE.Group();
      // floor: ground = whole site sheet, upper floors = slab
      if (i === 0) this.extrude([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]], -0.06, 0.06, [plan, band], common, false);
      else {
        // floor slab = fluted cornice band, with a thin projecting moulding above and below
        f.slab.forEach((p) => this.extrude(p, base - 1.3, 1.3, [plan, fluted], common));
        (f.slabOut ?? []).forEach((p) => { this.extrude(p, base - 1.48, 0.2, trim, common); this.extrude(p, base - 0.3, 0.2, trim, common); });
      }
      for (const pc of f.furniture) this.extrude(pc.p, base, pc.h, [plan, this.mat(pc.c, { roughness: 0.6 })], common);
      f.car.forEach((p) => this.extrude(p, base, 4.3, [plan, carSide], common));
      f.leaves.forEach((p) => this.extrude(p, base, HEAD, wood, full));
      f.leaves.forEach((p) => this.extrude(p, base, LOW_CUT, wood, low));
      // balconies / terraces: cream parapet, black metal railing above
      f.rails.forEach((p) => {
        this.extrude(p, base, 2.1, [band, wallSide], common);
        this.extrude(p, base + 2.1, 1.25, [frame, i === model.floors.length - 1 ? ornate : grille], common, false);
        this.extrude(p, base + 3.35, 0.12, frame, common);
      });
      // roof over this floor's rooms: slab, projecting cornice; on the top floor a parapet with planters
      const isTop = i === model.floors.length - 1;
      (f.roof ?? []).forEach((p) => this.extrude(p, base + WALL_H, 0.4, [roofTop, wallSide], full));
      // stepped cornice moulding (as the elevation): small step, main band, projecting crown
      const st = f.roofSteps;
      if (st && st.length === 3) {
        st[0].forEach((p) => this.extrude(p, base + WALL_H - 0.95, 0.45, trim, full));
        st[1].forEach((p) => this.extrude(p, base + WALL_H - 0.5, 1.15, [band, band], full));
        st[2].forEach((p) => this.extrude(p, base + WALL_H + 0.65, 0.25, trim, full));
        if (isTop) {
          st[0].forEach((p) => this.extrude(p, base + WALL_H + 0.9, 1.7, [band, wallSide], full));
          st[1].forEach((p) => this.extrude(p, base + WALL_H + 2.6, 0.25, trim, full));
          st[2].forEach((p) => this.extrude(p, base + WALL_H + 2.85, 0.15, trim, full));
        }
      } else (f.roofEdge ?? []).forEach((p) => this.extrude(p, base + WALL_H - 0.5, 1.4, [band, band], full));
      // facade detailing: raised border frames on each wall face, window surrounds + brown frames
      const house = (f.roof ?? []).map((p) => p[0]);
      house.forEach((ring) => this.panelFrames(ring, base, trim, full));
      f.windows.forEach((p) => this.windowDetail(p[0], base, house, trim, winWood, full));
      if (i === 0) {
        house.forEach((ring) => this.wallLamps(ring, base, f.windows.map((w) => w[0]), full));
        this.siteDetails(model, f, house, trim, band, common);
      }
      if (isTop) (f.roof ?? []).forEach((p) => this.planters(p[0], base + WALL_H + 0.4, leafM, full));
      for (const [grp, H] of [[full, WALL_H], [low, LOW_CUT]] as const) {
        f.walls.forEach((p) => this.extrude(p, base, H, [wallTop, wallSide], grp));
        f.windows.forEach((p) => {
          this.extrude(p, base, SILL, [wallTop, wallSide], grp);
          this.extrude(p, base + SILL, Math.min(HEAD, H) - SILL, [frame, glass], grp, false);
          if (H > HEAD) this.extrude(p, base + HEAD, H - HEAD, [wallTop, wallSide], grp);
        });
        if (H > HEAD) f.lintels.forEach((p) => this.extrude(p, base + HEAD, H - HEAD, [wallTop, wallSide], grp));
      }
      f.labels.forEach((l) => labels.add(this.labelMesh(l, base + 0.12)));
      for (const g of [common, full, low, labels]) this.root.add(g);
      this.levels.push({ full, low, common, labels });
    });
    const sx = this.facing === "West" ? -1 : 1;
    this.facade.position.set(sx * 60, 25, 35);
    this.setFloor("all");
    this.setView("front");
  }

  // ---------------------------------------------------------------- facade details
  /** box in plan coordinates: centre (x, y), length along direction `a` (radians), depth across, from y0 up h */
  private pbox(x: number, y: number, a: number, len: number, dep: number, y0: number, h: number, mat: THREE.Material, parent: THREE.Object3D, shadow = true) {
    const m = new THREE.Mesh(this.track(new THREE.BoxGeometry(len, h, dep)), mat);
    m.position.set(x, y0 + h / 2, y); m.rotation.y = -a;
    m.castShadow = shadow; m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  private inside(px: number, py: number, rings: number[][][]) {
    return rings.some((r) => {
      let c = false;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xi, yi] = r[i], [xj, yj] = r[j];
        if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
      }
      return c;
    });
  }

  /** outward unit normal of edge a→b of ring */
  private outward(ring: number[][], ax: number, ay: number, bx: number, by: number) {
    const L = Math.hypot(bx - ax, by - ay); let nx = -(by - ay) / L, ny = (bx - ax) / L;
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    if (this.inside(mx + nx * 0.8, my + ny * 0.8, [ring])) { nx = -nx; ny = -ny; }
    return [nx, ny, L] as const;
  }

  /** raised border frames on the wall faces (two uprights + head), like the panels of the elevation */
  private panelFrames(ring: number[][], base: number, mat: THREE.Material, parent: THREE.Object3D) {
    for (let k = 0; k < ring.length; k++) {
      const [ax, ay] = ring[k], [bx, by] = ring[(k + 1) % ring.length];
      const [nx, ny, L] = this.outward(ring, ax, ay, bx, by);
      if (L < 7) continue;
      const a = Math.atan2(by - ay, bx - ax), ux = (bx - ax) / L, uy = (by - ay) / L;
      const off = 0.08, ins = 1.0, w = 0.32, y0 = base + 0.9, y1 = base + WALL_H - 1.5;
      for (const t of [ins + w / 2, L - ins - w / 2]) {
        this.pbox(ax + ux * t + nx * off, ay + uy * t + ny * off, a, w, 0.2, y0, y1 - y0, mat, parent, false);
      }
      const tm = L / 2;
      this.pbox(ax + ux * tm + nx * off, ay + uy * tm + ny * off, a, L - 2 * ins, 0.2, y1 - w, w, mat, parent, false);
    }
  }

  /** window: brown wooden frame with mullion + transom, cream moulded surround and sill on the outside */
  private windowDetail(ring: number[][], base: number, house: number[][][], trim: THREE.Material, wood: THREE.Material, parent: THREE.Object3D) {
    // oriented box of the window from its longest edge
    let best = 0, a = 0;
    for (let k = 0; k < ring.length; k++) {
      const [ax, ay] = ring[k], [bx, by] = ring[(k + 1) % ring.length], L = Math.hypot(bx - ax, by - ay);
      if (L > best) { best = L; a = Math.atan2(by - ay, bx - ax); }
    }
    const ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
    let mnU = Infinity, mxU = -Infinity, mnN = Infinity, mxN = -Infinity;
    for (const [x, y] of ring) { const u = x * ux + y * uy, n = x * nx + y * ny; mnU = Math.min(mnU, u); mxU = Math.max(mxU, u); mnN = Math.min(mnN, n); mxN = Math.max(mxN, n); }
    const L = mxU - mnU, T = mxN - mnN;
    if (L < 1.2) return;
    const cu = (mnU + mxU) / 2, cn = (mnN + mxN) / 2;
    const cx = cu * ux + cn * nx, cy = cu * uy + cn * ny;
    const h = HEAD - SILL, y0 = base + SILL;
    // which side is outside
    const pIn = this.inside(cx + nx * (T / 2 + 0.7), cy + ny * (T / 2 + 0.7), house);
    const qIn = this.inside(cx - nx * (T / 2 + 0.7), cy - ny * (T / 2 + 0.7), house);
    const sides = pIn === qIn ? [1, -1] : [pIn ? -1 : 1];
    for (const sgn of sides) {
      const ox = nx * sgn, oy = ny * sgn;
      const at = (d: number) => [cx + ox * d, cy + oy * d] as const;
      // lit pane with curtains, just behind the frame
      const [gx, gy] = at(T / 2 - 0.12);
      const pane = new THREE.Mesh(this.track(new THREE.PlaneGeometry(L, h)), this.paneMat());
      pane.position.set(gx, y0 + h / 2, gy); pane.rotation.y = Math.atan2(ox, oy);
      parent.add(pane);
      // thick dark-brown wooden frame with mullion and transom, in front of the glass
      const fw = 0.3, fd = 0.16, [fx, fy] = at(T / 2 - 0.02);
      for (const s of [-1, 1]) this.pbox(fx + ux * s * (L / 2 - fw / 2), fy + uy * s * (L / 2 - fw / 2), a, fw, fd, y0, h, wood, parent, false);
      this.pbox(fx, fy, a, L, fd, y0, fw, wood, parent, false);
      this.pbox(fx, fy, a, L, fd, y0 + h - fw, fw, wood, parent, false);
      if (L > 2.4) this.pbox(fx, fy, a, 0.18, fd, y0, h, wood, parent, false);              // mullion
      this.pbox(fx, fy, a, L, fd, y0 + h * 0.55, 0.18, wood, parent, false);                   // transom
      if (pIn === qIn) continue;
      // cream surround in two steps: a thin raised bead round the frame and a broad outer band, plus a sill
      const bw = 0.16, [bx, by] = at(T / 2 + 0.12);
      for (const s of [-1, 1]) this.pbox(bx + ux * s * (L / 2 + bw / 2), by + uy * s * (L / 2 + bw / 2), a, bw, 0.24, y0 - bw, h + 2 * bw, trim, parent, false);
      this.pbox(bx, by, a, L + 2 * bw, 0.24, y0 + h, bw, trim, parent, false);
      this.pbox(bx, by, a, L + 2 * bw, 0.24, y0 - bw, bw, trim, parent, false);
      const sw = 0.5, [sx2, sy2] = at(T / 2 + 0.06);
      for (const s of [-1, 1]) this.pbox(sx2 + ux * s * (L / 2 + bw + sw / 2), sy2 + uy * s * (L / 2 + bw + sw / 2), a, sw, 0.12, y0 - bw - sw, h + 2 * (bw + sw), trim, parent, false);
      this.pbox(sx2, sy2, a, L + 2 * (bw + sw), 0.12, y0 + h + bw, sw, trim, parent, false);
      const [lx, ly] = at(T / 2 + 0.2);
      this.pbox(lx, ly, a, L + 2 * (bw + sw) + 0.3, 0.42, y0 - bw - sw - 0.18, 0.22, trim, parent, false);   // projecting sill
    }
  }

  /** window pane: warm interior light with sheer curtains (evening) / soft reflection (day) */
  private paneMats?: { day: THREE.CanvasTexture; eve: THREE.CanvasTexture; mat: THREE.MeshStandardMaterial };
  private paneMat() {
    if (this.paneMats) return this.paneMats.mat;
    const draw = (eve: boolean) => {
      const c = document.createElement("canvas"); c.width = 256; c.height = 256;
      const g = c.getContext("2d")!;
      const gr = g.createLinearGradient(0, 0, 0, 256);
      if (eve) { gr.addColorStop(0, "#f3b25a"); gr.addColorStop(0.5, "#ffd38c"); gr.addColorStop(1, "#e99a45"); }
      else { gr.addColorStop(0, "#8fa9bd"); gr.addColorStop(0.6, "#5d7488"); gr.addColorStop(1, "#4a5d6e"); }
      g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
      // sheer curtains gathered at both sides, with folds
      for (const [x0, x1] of [[0, 70], [186, 256]]) {
        for (let x = x0; x < x1; x += 6) {
          g.fillStyle = eve ? `rgba(250,236,214,${0.55 + 0.25 * Math.sin(x * 0.9)})` : `rgba(235,232,226,${0.55 + 0.2 * Math.sin(x * 0.9)})`;
          g.fillRect(x, 0, 4, 256);
        }
      }
      const t = this.track(new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const day = draw(false), eve = draw(true);
    const mat = this.mat(0xffffff, { map: day, roughness: 0.15, metalness: 0.1, emissive: 0xffffff, emissiveMap: eve, emissiveIntensity: 0 });
    this.paneMats = { day, eve, mat };
    this.applyMood();
    return mat;
  }

  /** black wall lanterns on the ground floor facade, lit in the evening */
  private wallLamps(ring: number[][], base: number, wins: number[][][], parent: THREE.Object3D) {
    const body = this.mat(0x141414, { metalness: 0.6, roughness: 0.4 });
    this.lampGlass = this.mat(0xffd08a, { emissive: 0xffa640, emissiveIntensity: 2.2 });
    const winC = wins.map((w) => [w.reduce((s, p) => s + p[0], 0) / w.length, w.reduce((s, p) => s + p[1], 0) / w.length]);
    for (let k = 0; k < ring.length; k++) {
      const [ax, ay] = ring[k], [bx, by] = ring[(k + 1) % ring.length];
      const [nx, ny, L] = this.outward(ring, ax, ay, bx, by);
      if (L < 9) continue;
      const a = Math.atan2(by - ay, bx - ax), ux = (bx - ax) / L, uy = (by - ay) / L;
      for (const t of [L * 0.3, L * 0.7]) {
        let px = ax + ux * t, py = ay + uy * t;
        if (winC.some(([wx, wy]) => Math.hypot(wx - px, wy - py) < 3.6)) continue;
        px += nx * 0.35; py += ny * 0.35;
        this.pbox(px, py, a, 0.35, 0.45, base + 6.1, 0.15, body, parent, false);
        this.pbox(px + nx * 0.15, py + ny * 0.15, a, 0.42, 0.42, base + 6.25, 0.6, this.lampGlass, parent, false);
        this.pbox(px + nx * 0.15, py + ny * 0.15, a, 0.55, 0.55, base + 6.85, 0.12, body, parent, false);
        if (this.lamps.length < 6) {
          const pl = new THREE.PointLight(0xffb565, 14, 14, 1.6);
          pl.position.set(px + nx * 0.7, base + 6.4, py + ny * 0.7);
          parent.add(pl); this.lamps.push(pl);
        }
      }
    }
  }

  /** plot-number pillar at the gate and clipped shrubs in front of the house, as in the elevation */
  private siteDetails(model: VillaModel, f: FloorModel, house: number[][][], trim: THREE.Material, band: THREE.Material, parent: THREE.Object3D) {
    const P = model.plot; if (!P || !house.length) return;
    const east = model.facing !== "West";
    const ex = east ? P[2] : P[0], sx = east ? -1 : 1;              // road edge of the plot, inward direction
    const carPts = f.car.flatMap((p) => p[0]);
    const cy0 = carPts.length ? Math.min(...carPts.map((p) => p[1])) : P[1], cy1 = carPts.length ? Math.max(...carPts.map((p) => p[1])) : P[1];
    const midY = (P[1] + P[3]) / 2;
    const py = (cy0 + cy1) / 2 < midY ? Math.min(P[3] - 1.5, cy1 + 2.0) : Math.max(P[1] + 1.5, cy0 - 2.0);
    const px = ex + sx * 1.2;
    this.pbox(px, py, 0, 1.7, 1.7, 0, 4.0, band, parent);
    this.pbox(px, py, 0, 2.0, 2.0, 4.0, 0.3, trim, parent);
    this.pbox(px, py, 0, 1.8, 1.8, 0, 0.5, trim, parent);
    // number plaque on the road face
    const c = document.createElement("canvas"); c.width = 256; c.height = 256;
    const g = c.getContext("2d")!; g.fillStyle = "#efe6d2"; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = "#cbbd9f"; g.lineWidth = 10; g.strokeRect(14, 14, 228, 228);
    g.fillStyle = "#3a3632"; g.font = "bold 92px Arial"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(model.plotNo ?? model.name.split(" ")[0], 128, 132);
    const tx = this.track(new THREE.CanvasTexture(c)); tx.colorSpace = THREE.SRGBColorSpace;
    const pl = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1.15, 1.15)), this.mat(0xffffff, { map: tx, roughness: 0.6 }));
    pl.position.set(px - sx * 0.86, 2.6, py); pl.rotation.y = east ? Math.PI / 2 : -Math.PI / 2;
    parent.add(pl);
    // shrubs between the house and the road, clear of the car / driveway
    const hp = house.flatMap((r) => r);
    const hx = east ? Math.max(...hp.map((p) => p[0])) : Math.min(...hp.map((p) => p[0]));
    const gap = Math.abs(ex - hx);
    if (gap < 3) return;
    const bush = this.mat(0x3f7a2c, { roughness: 0.9, flatShading: true });
    const geo = this.track(new THREE.IcosahedronGeometry(1, 2));
    const pos = geo.attributes.position as THREE.BufferAttribute;
    let r = 11; const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < pos.count; k++) pos.setXYZ(k, pos.getX(k) * (0.9 + rnd() * 0.2), pos.getY(k) * (0.9 + rnd() * 0.2), pos.getZ(k) * (0.9 + rnd() * 0.2));
    geo.computeVertexNormals();
    const hy = hp.map((p) => p[1]), y0 = Math.min(...hy), y1 = Math.max(...hy);
    const bx = hx - sx * 1.6;
    for (let y = y0 + 1.5; y < y1 - 1; y += 2.9) {
      if (y > cy0 - 3 && y < cy1 + 3) continue;
      if (Math.abs(y - py) < 2.5) continue;
      const sc = 0.95 + rnd() * 0.35;
      const m = new THREE.Mesh(geo, bush); m.scale.set(sc, sc * 0.9, sc); m.position.set(bx, sc * 0.85, y);
      m.castShadow = true; parent.add(m);
    }
  }

  /** fine vertical flutes for the cornice / balcony bands */
  private flutes() {
    const c = document.createElement("canvas"); c.width = 16; c.height = 4;
    const g = c.getContext("2d")!;
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, 16, 4);
    g.fillStyle = "#d9cfbd"; g.fillRect(0, 0, 3, 4); g.fillStyle = "#ece4d4"; g.fillRect(3, 0, 2, 4);
    const t = this.track(new THREE.CanvasTexture(c));
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 1);
    return t;
  }

  /** ornamental railing: top and bottom rails, posts and a row of arches (terrace, as in the elevation) */
  private ornament() {
    const c = document.createElement("canvas"); c.width = 256; c.height = 128;
    const g = c.getContext("2d")!; g.clearRect(0, 0, 256, 128);
    g.strokeStyle = "#fff"; g.fillStyle = "#fff";
    g.fillRect(0, 0, 256, 12); g.fillRect(0, 116, 256, 12); g.fillRect(0, 0, 10, 128); g.fillRect(246, 0, 10, 128);
    g.lineWidth = 6;
    for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(32 + k * 64, 116, 30, Math.PI, 0); g.stroke(); }
    for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(32 + k * 64, 12, 18, 0, Math.PI); g.stroke(); }
    const t = this.track(new THREE.CanvasTexture(c));
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 2.2, 1 / 1.25); t.offset.set(0, 0.25 / 1.25);
    return t;
  }

  /** vertical bars (alpha) for the black metal railings */
  private bars() {
    const c = document.createElement("canvas"); c.width = 32; c.height = 32;
    const g = c.getContext("2d")!;
    g.clearRect(0, 0, 32, 32); g.fillStyle = "#fff"; g.fillRect(12, 0, 8, 32);
    const t = this.track(new THREE.CanvasTexture(c));
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2.4, 1);
    return t;
  }

  /** ornamental grass along the inside of the roof parapet, as in the elevation */
  private planters(ring: number[][], y: number, mat: THREE.Material, parent: THREE.Object3D) {
    const cx = ring.reduce((a, p) => a + p[0], 0) / ring.length, cy = ring.reduce((a, p) => a + p[1], 0) / ring.length;
    const spots: [number, number][] = [];
    for (let k = 0; k < ring.length; k++) {
      const [ax, ay] = ring[k], [bx, by] = ring[(k + 1) % ring.length];
      const L = Math.hypot(bx - ax, by - ay);
      if (L < 6) continue;
      const n = Math.max(1, Math.floor(L / 5));
      for (let j = 0; j < n; j++) {
        const t = (j + 0.5) / n; let px = ax + (bx - ax) * t, py = ay + (by - ay) * t;
        const dx = cx - px, dy = cy - py, dl = Math.hypot(dx, dy) || 1;
        px += (dx / dl) * 1.3; py += (dy / dl) * 1.3;
        spots.push([px, py]);
      }
    }
    const blade = this.track(new THREE.ConeGeometry(0.09, 1, 4, 1, true)); blade.translate(0, 0.5, 0);
    const per = 26, inst = new THREE.InstancedMesh(blade, mat, spots.length * per);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    let r = 7, idx = 0; const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
    for (const [px, py] of spots) for (let j = 0; j < per; j++) {
      const a = rnd() * Math.PI * 2, rr = rnd() * 0.9;
      v.set(px + Math.cos(a) * rr, y, py + Math.sin(a) * rr);
      e.set((rnd() - 0.5) * 0.9, rnd() * Math.PI, (rnd() - 0.5) * 0.9); q.setFromEuler(e);
      const h = 1.3 + rnd() * 1.6; sc.set(1, h, 1);
      inst.setMatrixAt(idx++, m.compose(v, q, sc));
    }
    inst.castShadow = true;
    parent.add(inst);
  }

  /** Textures, materials and geometries made so far, handed over to whoever shows the exterior. */
  takeResources() { const d = this.disposables; this.disposables = []; return d; }

  /**
   * Outside of the villa only (no rooms, furniture, labels or lights), for placing on the site layout.
   * base = walls, glass, slabs, roofs, cornices, railings, car; detail = window frames / surrounds and wall panel frames.
   * house = bounding box of the house in plan feet [x0, y0, x1, y1].
   */
  buildExterior(model: VillaModel) {
    this.clear();
    this.facing = model.facing;
    const wallSide = this.mat(0xeee3cb, { roughness: 0.82 });
    const band = this.mat(0xf6efe0, { roughness: 0.75 });
    const roofTop = this.mat(0xd9d2c4, { roughness: 0.95 });
    const floorTop = this.mat(0xcfc6b6, { roughness: 0.9 });
    const glass = this.mat(0x5d7488, { roughness: 0.15, metalness: 0.2 });
    const frame = this.mat(0x1d1b19, { metalness: 0.5, roughness: 0.4 });
    const wood = this.mat(0x4a2c1b, { roughness: 0.5 });
    const grille = this.mat(0x1a1817, { metalness: 0.5, roughness: 0.45, map: this.bars(), alphaTest: 0.5, side: THREE.DoubleSide });
    const fluted = this.mat(0xf6efe0, { roughness: 0.75, map: this.flutes() });
    const trim = this.mat(0xf8f2e6, { roughness: 0.7 });
    const winWood = this.mat(0x4a2a17, { roughness: 0.45 });
    const ornate = this.mat(0x1a1817, { metalness: 0.5, roughness: 0.45, map: this.ornament(), alphaTest: 0.5, side: THREE.DoubleSide });
    this.facadeMats = [];
    const base = new THREE.Group(), detail = new THREE.Group();
    const all = model.floors.flatMap((f) => (f.roof ?? f.walls).flatMap((p) => p[0]));
    const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
    const house: [number, number, number, number] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    model.floors.forEach((f, i) => {
      const lv = i * LEVEL, isTop = i === model.floors.length - 1;
      if (i > 0) {
        f.slab.forEach((p) => this.extrude(p, lv - 1.3, 1.3, [floorTop, fluted], base));
        (f.slabOut ?? []).forEach((p) => { this.extrude(p, lv - 1.48, 0.2, trim, base); this.extrude(p, lv - 0.3, 0.2, trim, base); });
      }
      f.leaves.forEach((p) => this.extrude(p, lv, HEAD, wood, base));
      f.rails.forEach((p) => {
        this.extrude(p, lv, 2.1, [band, wallSide], base);
        this.extrude(p, lv + 2.1, 1.25, [frame, isTop ? ornate : grille], base, false);
        this.extrude(p, lv + 3.35, 0.12, frame, base);
      });
      (f.roof ?? []).forEach((p) => this.extrude(p, lv + WALL_H, 0.4, [roofTop, wallSide], base));
      const st = f.roofSteps;
      if (st && st.length === 3) {
        st[0].forEach((p) => this.extrude(p, lv + WALL_H - 0.95, 0.45, trim, base));
        st[1].forEach((p) => this.extrude(p, lv + WALL_H - 0.5, 1.15, [band, band], base));
        st[2].forEach((p) => this.extrude(p, lv + WALL_H + 0.65, 0.25, trim, base));
        if (isTop) {
          st[0].forEach((p) => this.extrude(p, lv + WALL_H + 0.9, 1.7, [band, wallSide], base));
          st[1].forEach((p) => this.extrude(p, lv + WALL_H + 2.6, 0.25, trim, base));
          st[2].forEach((p) => this.extrude(p, lv + WALL_H + 2.85, 0.15, trim, base));
        }
      } else (f.roofEdge ?? []).forEach((p) => this.extrude(p, lv + WALL_H - 0.5, 1.4, [band, band], base));
      const ring = (f.roof ?? []).map((p) => p[0]);
      ring.forEach((r) => this.panelFrames(r, lv, trim, detail));
      f.windows.forEach((p) => this.windowDetail(p[0], lv, ring, trim, winWood, detail));
      f.walls.forEach((p) => this.extrude(p, lv, WALL_H, [roofTop, wallSide], base));
      f.windows.forEach((p) => {
        this.extrude(p, lv, SILL, [roofTop, wallSide], base);
        this.extrude(p, lv + SILL, HEAD - SILL, [frame, glass], base, false);
        this.extrude(p, lv + HEAD, WALL_H - HEAD, [roofTop, wallSide], base);
      });
      f.lintels.forEach((p) => this.extrude(p, lv + HEAD, WALL_H - HEAD, [roofTop, wallSide], base));
    });
    return { base, detail, house };
  }

  /** "all" = the whole villa with full-height walls; a number = that floor open from above (floors over it hidden). */
  setFloor(f: number | "all") {
    this.floor = f;
    this.levels.forEach((L, i) => {
      const shown = f === "all" || i <= f;
      const active = f !== "all" && i === f;
      L.common.visible = shown;
      L.full.visible = shown && !active;
      L.low.visible = active;
      L.labels.visible = active;
    });
    this.applyMood();
  }

  setView(v: ViewName) {
    const top = this.floor === "all" ? (this.levels.length - 1) * LEVEL : (this.floor as number) * LEVEL;
    const d = this.span * (this.floor === "all" ? 1.9 : 1.6);
    // look at the villa from the road side ("front"): East facing → road on the +x side
    const sx = this.facing === "West" ? -1 : 1;
    let pos: THREE.Vector3, tgt = new THREE.Vector3(0, top * 0.45, 0);
    if (v === "front") pos = this.floor === "all" ? new THREE.Vector3(sx * d * 0.95, top * 0.5 + d * 0.22, d * 0.4) : new THREE.Vector3(sx * d * 0.8, top + d * 0.75, d * 0.6);
    else if (v === "back") pos = new THREE.Vector3(-sx * d * 0.8, top + d * 0.75, -d * 0.6);
    else if (v === "top") { pos = new THREE.Vector3(0, top + d * 1.35, 0.01); tgt = new THREE.Vector3(0, top, 0); }
    else { tgt = new THREE.Vector3(0, top + 1, 0); pos = new THREE.Vector3(sx * d * 0.42, top + d * 0.5, d * 0.42); }
    const k = this.camera.aspect < 1 ? Math.min(2.2, 1.1 / this.camera.aspect) : 1;
    pos = tgt.clone().add(pos.clone().sub(tgt).multiplyScalar(k));
    this.camera.position.copy(pos);
    this.controls.target.copy(tgt);
    this.controls.update();
  }

  snapshot() { return this.renderer.domElement.toDataURL("image/png"); }

  private clear() {
    this.root.clear();
    this.lamps = [];
    this.paneMats = undefined;
    this.levels = [];
    this.disposables.forEach((d) => d.dispose());
    this.disposables = [];
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    this.clear();
    this.controls?.dispose();
    this.renderer?.dispose();
    this.renderer?.domElement.remove();
  }
}
