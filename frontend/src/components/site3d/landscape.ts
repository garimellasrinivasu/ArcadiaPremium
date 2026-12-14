import * as THREE from "three";

/**
 * The landscape architect's SketchUp model (all parks), converted to a compact binary:
 * per material, Int16 positions (feet × 32, site coordinates) and 16/32-bit triangle indices.
 */
export interface LandscapeMeta {
  scale: number;
  materials: { name: string; color: string; tex?: string; scale?: [number, number]; opacity?: number; alpha?: boolean }[];
  meshes: { m: number; vo: number; vc: number; io: number; ic: number; i32: boolean }[];
}

export interface Kit {
  root: THREE.Group;
  track<T extends { dispose(): void }>(o: T): T;
}

const textures = import.meta.glob("../../assets/site3d/tex/*.{jpg,png}", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const texUrl = (key: string) => Object.entries(textures).find(([p]) => p.endsWith(`/${key}.jpg`) || p.endsWith(`/${key}.png`))?.[1];

/** Surfaces that look better slightly glossy / metallic */
const METAL = /FINS|FRAME|PIPES|RAIL|Metal|Steel|Alumin|COLUMN|Cromado|pole|fence|Fencing/i;

async function gunzip(url: string) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`landscape ${res.status}`);
  const ds = res.body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(ds).arrayBuffer();
}

/** Texture coordinates by projecting each vertex on the plane its normal faces most (box mapping), in feet / repeat size. */
function boxUv(g: THREE.BufferGeometry, sx: number, sz: number) {
  const p = g.attributes.position as THREE.BufferAttribute, n = g.attributes.normal as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u: number, v: number;
    if (ay >= ax && ay >= az) { u = p.getX(i); v = p.getZ(i); }
    else if (ax >= az) { u = p.getZ(i); v = p.getY(i); }
    else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u / sx; uv[i * 2 + 1] = v / sz;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

export async function buildLandscape(k: Kit, meta: LandscapeMeta, binUrl: string, maxAniso: number) {
  const buf = await gunzip(binUrl);
  const loader = new THREE.TextureLoader();
  const texCache = new Map<string, Promise<THREE.Texture | null>>();
  const getTex = (key: string) => {
    if (!texCache.has(key)) {
      const url = texUrl(key);
      texCache.set(key, url ? loader.loadAsync(url).then((t) => {
        t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = maxAniso; return k.track(t);
      }).catch(() => null) : Promise.resolve(null));
    }
    return texCache.get(key)!;
  };
  const meshes: THREE.Mesh[] = [];
  await Promise.all(meta.meshes.map(async (e) => {
    const md = meta.materials[e.m];
    const q = new Int16Array(buf, e.vo, e.vc * 3);
    const pos = new Float32Array(e.vc * 3);
    for (let i = 0; i < pos.length; i++) pos[i] = q[i] * meta.scale;
    const g = k.track(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(e.i32 ? new Uint32Array(buf, e.io, e.ic) : new Uint16Array(buf, e.io, e.ic), 1));
    g.computeVertexNormals();
    const tex = md.tex ? await getTex(md.tex) : null;
    if (tex && md.scale) boxUv(g, md.scale[0], md.scale[1]);
    const metal = METAL.test(md.name);
    const mat = k.track(new THREE.MeshStandardMaterial({
      color: tex ? 0xffffff : md.color, map: tex ?? undefined, roughness: metal ? 0.45 : 0.85, metalness: metal ? 0.35 : 0,
      flatShading: true, side: THREE.DoubleSide,
      transparent: md.opacity !== undefined, opacity: md.opacity ?? 1, depthWrite: md.opacity === undefined,
      alphaTest: md.alpha && tex ? 0.4 : 0,
    }));
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = md.opacity === undefined && !md.alpha; mesh.receiveShadow = true;
    mesh.userData.material = md.name;
    k.root.add(mesh); meshes.push(mesh);
  }));
  return meshes;
}
