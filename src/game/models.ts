import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { rnd } from "./world";

/* ---------- geometry helpers ---------- */
/** [z, y, halfWidth, halfHeight, squareness] */
type Section = [number, number, number, number, number?];
function loft(sec: Section[], seg = 20, us = 2, vs = 0.09) {
  const P: number[] = [], U: number[] = [], I: number[] = [];
  sec.forEach(([z, y, w, h, e = 2]) => {
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      P.push(Math.sign(c) * Math.abs(c) ** (2 / e) * w, y + Math.sign(s) * Math.abs(s) ** (2 / e) * h, z);
      U.push((i / seg) * us, z * vs);
    }
  });
  const n = seg + 1;
  for (let j = 0; j < sec.length - 1; j++) for (let i = 0; i < seg; i++) {
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
    I.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}
/** [x, y, zLeading, zTrailing, thickness] */
type Rib = [number, number, number, number, number];
function wing(...ribs: Rib[]) {
  const P: number[] = [], U: number[] = [];
  const ring = ([x, y, l, t, k]: Rib) => [[x, y, l], [x, y + k / 2, l + (t - l) * 0.35], [x, y, t], [x, y - k / 2, l + (t - l) * 0.35]];
  const tri = (a: number[], b: number[], c: number[]) => { P.push(...a, ...b, ...c); for (const v of [a, b, c]) U.push(v[0] * 0.13 + v[1] * 0.1, v[2] * 0.13); };
  for (let r = 0; r < ribs.length - 1; r++) {
    const A = ring(ribs[r]), B = ring(ribs[r + 1]);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      tri(A[i], A[j], B[i]); tri(A[j], B[j], B[i]);
    }
  }
  const T = ring(ribs[ribs.length - 1]);
  tri(T[0], T[1], T[2]); tri(T[0], T[2], T[3]);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
  g.computeVertexNormals();
  // ensure outward winding
  g.computeBoundingBox();
  const n = g.getAttribute("normal"), top = P[1 * 3 + 1] >= P[1] ? 1 : 1;
  if (n.getY(0) * top < 0 && Math.abs(n.getY(0)) > 0.3) flip(g);
  return g;
}
function flip(g: THREE.BufferGeometry) {
  for (const k of Object.keys(g.attributes)) {
    const a = g.getAttribute(k) as THREE.BufferAttribute, s = a.itemSize, r = a.array;
    for (let i = 0; i < a.count; i += 3) for (let c = 0; c < s; c++) {
      const t = r[(i + 1) * s + c]; r[(i + 1) * s + c] = r[(i + 2) * s + c]; r[(i + 2) * s + c] = t;
    }
  }
  g.computeVertexNormals();
}

/** Collects parts and merges them into one mesh per material. */
class Kit {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(mat: THREE.Material, geo: THREE.BufferGeometry, pos = [0, 0, 0], rot = [0, 0, 0], mirror = false) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(new THREE.Matrix4().compose(
      new THREE.Vector3(...(pos as [number, number, number])),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot as [number, number, number]))),
      new THREE.Vector3(1, 1, 1)));
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat)!.push(g);
    if (mirror) {
      const m = g.clone(), nrm = (g.getAttribute("normal") as THREE.BufferAttribute).clone();
      m.applyMatrix4(new THREE.Matrix4().makeScale(-1, 1, 1));
      // reverse winding, keep smooth normals
      for (let i = 0; i < nrm.count; i++) nrm.setX(i, -nrm.getX(i));
      m.setAttribute("normal", nrm);
      for (const k of ["position", "normal", "uv"]) {
        const a = m.getAttribute(k) as THREE.BufferAttribute, s = a.itemSize, r = a.array;
        for (let i = 0; i < a.count; i += 3) for (let c = 0; c < s; c++) {
          const t = r[(i + 1) * s + c]; r[(i + 1) * s + c] = r[(i + 2) * s + c]; r[(i + 2) * s + c] = t;
        }
      }
      this.parts.get(mat)!.push(m);
    }
    return this;
  }
  build() {
    const o = new THREE.Group();
    for (const [mat, gs] of this.parts) {
      const m = new THREE.Mesh(mergeGeometries(gs)!, mat);
      m.castShadow = m.receiveShadow = !(mat instanceof THREE.MeshBasicMaterial);
      o.add(m);
    }
    return o;
  }
}

/* ---------- surfaces ---------- */
function panelTexture(base: string, line: string, wear: string, stripes?: string) {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const x = c.getContext("2d")!;
  x.fillStyle = base; x.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 46; i++) {
    x.fillStyle = i % 2 ? "rgba(0,0,0,.055)" : "rgba(255,255,255,.055)";
    const w = 40 + rnd() * 130, h = 30 + rnd() * 90;
    x.fillRect(Math.round(rnd() * 8) * 64, Math.round(rnd() * 16) * 32, w, h);
  }
  if (stripes) { x.fillStyle = stripes; x.fillRect(0, 218, 512, 26); x.fillRect(0, 252, 512, 7); }
  x.strokeStyle = line; x.lineWidth = 1.6;
  for (let i = 0; i <= 8; i++) { x.beginPath(); x.moveTo(0, i * 64); x.lineTo(512, i * 64); x.stroke(); }
  for (let r = 0; r < 8; r++) for (let i = 0; i < 5; i++) {
    const px = Math.round(rnd() * 16) * 32;
    x.beginPath(); x.moveTo(px, r * 64); x.lineTo(px, r * 64 + 64); x.stroke();
  }
  x.fillStyle = line;
  for (let r = 0; r < 8; r++) for (let i = 0; i < 32; i++) x.fillRect(i * 16 + 7, r * 64 + 5, 1.6, 1.6);
  x.fillStyle = wear;
  for (let i = 0; i < 260; i++) { x.globalAlpha = rnd() * 0.35; x.fillRect(rnd() * 512, rnd() * 512, 1 + rnd() * 3, 2 + rnd() * 26); }
  x.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
export const glow = (r: number, g: number, b: number) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b) });

import type { AircraftId } from "./aircraft";

export function makeMaterials() {
  return {
    red: std({ map: panelTexture("#d2411f", "rgba(50,10,4,.6)", "#f3d9c4", "#efe6d5"), roughness: 0.36, metalness: 0.25 }),
    ivory: std({ map: panelTexture("#e8dfcd", "rgba(60,50,40,.55)", "#7a6a58"), roughness: 0.42, metalness: 0.2 }),
    metal: std({ map: panelTexture("#5b5f62", "rgba(10,10,12,.7)", "#a9a59a"), roughness: 0.34, metalness: 0.85 }),
    glass: std({ color: 0x10202a, roughness: 0.06, metalness: 0.9, envMapIntensity: 1.6 }),
    slate: std({ map: panelTexture("#37424a", "rgba(5,8,12,.8)", "#8d9896", "#c9a42e"), roughness: 0.45, metalness: 0.55 }),
    hull: std({ map: panelTexture("#56636a", "rgba(8,12,16,.75)", "#9a7f63"), roughness: 0.55, metalness: 0.45 }),
    plate: std({ map: panelTexture("#a9a28f", "rgba(30,28,24,.7)", "#6a4c33"), roughness: 0.6, metalness: 0.3 }),
    // Fleet aircraft liveries
    obsidian: std({ map: panelTexture("#121a28", "rgba(0,220,255,.32)", "#283952", "#0d3948"), roughness: 0.32, metalness: 0.7 }),
    cobalt: std({ map: panelTexture("#1e4d92", "rgba(8,22,46,.65)", "#9fd0ff", "#e2ebf5"), roughness: 0.34, metalness: 0.4 }),
    silver: std({ map: panelTexture("#cdd7e3", "rgba(42,56,74,.55)", "#7c8d9e"), roughness: 0.26, metalness: 0.72 }),
    olive: std({ map: panelTexture("#4b5a3c", "rgba(20,24,14,.7)", "#8e8868", "#e3a524"), roughness: 0.58, metalness: 0.32 }),
    gold: std({ map: panelTexture("#d69122", "rgba(62,32,6,.6)", "#fff2c2", "#f6efe0"), roughness: 0.28, metalness: 0.65 }),
    amber: glow(5.4, 3.0, 0.4),
    neonCyan: glow(0.25, 4.4, 5.2),
    neonPink: glow(4.8, 0.5, 2.8),
    blueFlame: glow(0.8, 2.8, 6.2),
    solarFlame: glow(6.5, 4.2, 0.8),
    flame: glow(7, 3.2, 1.1),
    acid: glow(4.2, 4.6, 0.7),
    window: glow(3, 2.1, 1),
  };
}
export type Mats = ReturnType<typeof makeMaterials>;
export interface PlayerCraft {
  group: THREE.Group;
  plumes: THREE.Mesh[];
  plumeMat: THREE.ShaderMaterial;
  tipOffsets: [number, number, number][];
  gunOffsets: [number, number, number][];
  railOffset: [number, number, number];
}

const cyl = (a: number, b: number, h: number, s = 16) => new THREE.CylinderGeometry(a, b, h, s);
const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);
const HALF = Math.PI / 2;

function makePlumeMat(outer: [number, number, number], core: [number, number, number]) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { p: { value: 0.4 }, t: { value: 0 } },
    vertexShader: `varying vec2 u;varying float f;void main(){u=uv;vec3 n=normalize(normalMatrix*normal);vec4 mv=modelViewMatrix*vec4(position,1.);f=abs(dot(n,normalize(-mv.xyz)));gl_Position=projectionMatrix*mv;}`,
    fragmentShader: `varying vec2 u;varying float f;uniform float p,t;void main(){float x=1.-u.y;float d=.75+.25*sin(x*34.-t*50.);float a=pow(u.y,1.8)*f*f*d;gl_FragColor=vec4(mix(vec3(${outer[0].toFixed(2)},${outer[1].toFixed(2)},${outer[2].toFixed(2)}),vec3(${core[0].toFixed(2)},${core[1].toFixed(2)},${core[2].toFixed(2)}),pow(u.y,3.))*a*(.4+p*2.2),1.);}`,
  });
}

function attachPlumes(g: THREE.Group, pm: THREE.ShaderMaterial, positions: [number, number, number][], r = 0.5, len = 6) {
  const pg = cyl(r, 0.06, len, 16).translate(0, -len / 2, 0).rotateX(-HALF);
  return positions.map(([x, y, z]) => {
    const p = new THREE.Mesh(pg, pm);
    p.position.set(x, y, z);
    g.add(p);
    return p;
  });
}

/* ---------- playable aircraft fleet ---------- */
export function makePlayer(m: Mats, id: AircraftId = "saltwing"): PlayerCraft {
  if (id === "gemini-neon") return makeGeminiNeon(m);
  if (id === "valkyrie") return makeValkyrie(m);
  if (id === "ironclad") return makeIronclad(m);
  if (id === "solaris") return makeSolaris(m);
  return makeSaltwing(m);
}

function makeSaltwing(m: Mats): PlayerCraft {
  const k = new Kit();
  k.add(m.ivory, loft([[-10.5, -0.1, 0.02, 0.02], [-9.2, -0.08, 0.32, 0.24], [-6.4, 0, 0.78, 0.58], [-3, 0.12, 1.1, 0.88, 2.3], [0, 0.15, 1.3, 0.98, 2.6], [3.6, 0.1, 1.2, 0.82, 2.6], [6.2, 0.05, 0.7, 0.5], [7.2, 0.05, 0.05, 0.05]], 28));
  k.add(m.red, loft([[-7.4, 0.36, 0.1, 0.05], [-5, 0.56, 0.72, 0.2], [0, 1.06, 0.62, 0.22], [4, 0.86, 0.42, 0.2], [6.6, 0.4, 0.08, 0.06]], 18));
  k.add(m.glass, loft([[-5.3, 0.55, 0.05, 0.03], [-4.3, 0.72, 0.5, 0.36], [-2.9, 0.92, 0.6, 0.52], [-1.3, 1.06, 0.5, 0.36], [0.2, 1.12, 0.05, 0.04]], 20));
  // forward-swept main wings with cranked tips
  k.add(m.red, wing([1, 0.05, -0.6, 5.2, 0.5], [4.6, 0.3, -1.7, 2.7, 0.3], [8.8, 0.85, -4.2, -1.3, 0.12]), [0, 0, 0], [0, 0, 0], true);
  k.add(m.ivory, wing([8.8, 0.85, -4.4, -1.1, 0.16], [9.5, 0.1, -3.4, -0.9, 0.08]), [0, 0, 0], [0, 0, 0], true);
  k.add(m.red, wing([0.7, 0.05, -6.4, -4.6, 0.18], [2.9, -0.15, -5.2, -4.2, 0.05]), [0, 0, 0], [0, 0, 0], true);
  // twin tails
  const fin = wing([0, 0, 2.4, 6, 0.26], [3.3, 0, 5.2, 7.2, 0.08]);
  k.add(m.red, fin, [1.6, 0.5, 0], [0, 0, 1.12], true);
  // nacelles
  k.add(m.metal, loft([[-1.8, 0, 0.62, 0.55, 3], [-1.4, 0, 0.8, 0.7, 3], [2, 0, 0.88, 0.78], [5.2, 0, 0.72, 0.68], [6.6, 0, 0.52, 0.52]], 20), [1.95, -0.28, 0], [0, 0, 0], true);
  k.add(m.glass, new THREE.CircleGeometry(0.56, 16), [1.95, -0.28, -1.78], [0, Math.PI, 0], true);
  k.add(m.flame, new THREE.SphereGeometry(0.44, 14, 10), [1.95, -0.28, 6.5], [0, 0, 0], true);
  // cannons and missile rails
  k.add(m.metal, cyl(0.09, 0.13, 3.6, 8), [3.3, -0.12, -2.6], [HALF, 0, 0], true);
  k.add(m.metal, box(0.16, 0.34, 2.2), [5.2, -0.02, -0.7], [0, 0, 0], true);
  k.add(m.ivory, cyl(0.15, 0.15, 2.8, 10), [5.2, -0.3, -0.9], [HALF, 0, 0], true);
  const g = k.build();
  const pm = makePlumeMat([1.2, 0.28, 0.06], [3.2, 2.2, 1.4]);
  const plumes = attachPlumes(g, pm, [[-1.95, -0.28, 6.4], [1.95, -0.28, 6.4]], 0.5, 6);
  return { group: g, plumes, plumeMat: pm, tipOffsets: [[-9.4, 0.2, -1], [9.4, 0.2, -1]], gunOffsets: [[-3.3, -0.12, -4.6], [3.3, -0.12, -4.6]], railOffset: [5.2, -0.8, -2] };
}

/** Gemini Neon (GN-02): sleek stealth obsidian twin-boom fighter with glowing cyan & magenta plasma rails. */
function makeGeminiNeon(m: Mats): PlayerCraft {
  const k = new Kit();
  // Razor central fuselage pod
  k.add(m.obsidian, loft([[-10.2, 0, 0.04, 0.02, 3], [-8.0, 0.05, 0.65, 0.26, 3.4], [-4.5, 0.12, 1.25, 0.56, 3.8], [0, 0.16, 1.55, 0.72, 3.6], [3.2, 0.12, 1.1, 0.54, 3.2], [5.4, 0.06, 0.1, 0.08]], 20));
  // Neon cyan nose spine & magenta flank rails
  k.add(m.neonCyan, box(0.16, 0.11, 9.2), [0, 0.56, -2.5]);
  k.add(m.neonPink, box(0.12, 0.12, 6.8), [1.38, 0.22, -0.3], [0, 0, 0], true);
  // Wide stealth bubble canopy
  k.add(m.glass, loft([[-5.4, 0.48, 0.05, 0.03], [-4.1, 0.72, 0.64, 0.44], [-2.2, 0.96, 0.74, 0.52], [-0.4, 0.78, 0.46, 0.3], [1.0, 0.52, 0.05, 0.04]], 20));
  // Wide gull-angled stealth wings
  k.add(m.obsidian, wing([1.1, 0.08, -2.8, 3.8, 0.48], [4.4, 0.04, -1.6, 4.6, 0.34], [9.4, 0.42, 0.6, 4.2, 0.12]), [0, 0, 0], [0, 0, 0], true);
  // Glowing cyan leading-edge strips & magenta wingtip rails
  k.add(m.neonCyan, box(7.8, 0.12, 0.18), [5.2, 0.28, -0.9], [0, -0.36, 0.05], true);
  k.add(m.neonPink, box(0.22, 0.22, 4.2), [9.45, 0.44, 2.3], [0, 0, 0], true);
  // Twin booms extending rear from inner wings
  k.add(m.obsidian, loft([[-4.0, 0, 0.55, 0.42, 3.5], [-2.0, 0, 0.85, 0.64, 3.4], [3.5, 0, 0.88, 0.68, 3.2], [7.2, 0, 0.68, 0.62, 2.8], [8.1, 0, 0.52, 0.52, 2]], 18), [3.15, -0.1, 0], [0, 0, 0], true);
  k.add(m.neonCyan, box(0.14, 0.12, 6.2), [3.15, 0.66, 2.8], [0, 0, 0], true);
  // Crossbar tail bridge connecting the twin booms + canted fins
  k.add(m.obsidian, box(6.3, 0.22, 1.8), [0, 1.8, 6.7]);
  k.add(m.neonPink, box(6.4, 0.12, 0.2), [0, 1.85, 7.62]);
  const fin = wing([0, 0, 4.2, 7.4, 0.24], [2.4, 0, 5.4, 7.8, 0.1]);
  k.add(m.obsidian, fin, [3.15, 0.3, 0], [0, 0, 0.45], true);
  // Twin glowing cyan plasma exhaust rings
  k.add(m.neonCyan, new THREE.SphereGeometry(0.46, 14, 10), [3.15, -0.1, 8.0], [0, 0, 0], true);
  // Forward plasma cannons on booms
  k.add(m.metal, cyl(0.09, 0.12, 3.8, 8), [3.15, -0.18, -5.0], [HALF, 0, 0], true);
  k.add(m.neonPink, new THREE.SphereGeometry(0.11, 8, 6), [3.15, -0.18, -6.9], [0, 0, 0], true);
  const g = k.build();
  const pm = makePlumeMat([1.8, 0.25, 2.2], [0.4, 3.2, 3.8]);
  const plumes = attachPlumes(g, pm, [[-3.15, -0.1, 8.1], [3.15, -0.1, 8.1]], 0.56, 7.2);
  return { group: g, plumes, plumeMat: pm, tipOffsets: [[-9.5, 0.45, 2.5], [9.5, 0.45, 2.5]], gunOffsets: [[-3.15, -0.18, -6.9], [3.15, -0.18, -6.9]], railOffset: [4.8, -0.5, -1.2] };
}

/** Valkyrie (D-14): sleek cobalt-and-silver delta interceptor built for pure speed. */
function makeValkyrie(m: Mats): PlayerCraft {
  const k = new Kit();
  k.add(m.silver, loft([[-11.6, -0.05, 0.02, 0.02], [-9.4, -0.02, 0.34, 0.28], [-5.8, 0.08, 0.82, 0.58, 2.6], [-1.0, 0.12, 1.38, 0.82, 2.8], [4.2, 0.08, 1.24, 0.72, 2.8], [6.8, 0.05, 0.78, 0.54]], 24));
  k.add(m.cobalt, loft([[-8.5, 0.34, 0.1, 0.05], [-5.2, 0.56, 0.65, 0.2], [0, 0.96, 0.66, 0.2], [4.6, 0.82, 0.5, 0.18], [6.8, 0.44, 0.18, 0.1]], 18));
  k.add(m.glass, loft([[-6.2, 0.54, 0.04, 0.02], [-4.8, 0.78, 0.48, 0.38], [-3.0, 0.96, 0.54, 0.46], [-1.2, 0.92, 0.36, 0.28], [-0.1, 0.64, 0.04, 0.03]], 20));
  // Large razor delta wings
  k.add(m.cobalt, wing([0.9, 0.04, -3.4, 5.8, 0.48], [4.2, 0.0, 0.4, 5.8, 0.28], [8.8, -0.06, 4.0, 5.8, 0.08]), [0, 0, 0], [0, 0, 0], true);
  k.add(m.silver, wing([8.0, -0.05, 3.3, 5.8, 0.12], [9.1, -0.05, 4.2, 5.8, 0.07]), [0, 0, 0], [0, 0, 0], true);
  // Crisp nose canards
  k.add(m.silver, wing([0.65, 0.1, -7.8, -5.8, 0.16], [2.8, 0.18, -6.2, -5.2, 0.06]), [0, 0, 0], [0, 0, 0], true);
  // Tall single dorsal tail fin + twin angled ventral fins
  k.add(m.cobalt, wing([0, 0, 2.4, 6.2, 0.26], [3.6, 0, 5.0, 7.2, 0.08]), [0, 0.72, 0], [0, 0, HALF]);
  k.add(m.silver, wing([0, 0, 3.8, 6.0, 0.16], [1.6, 0, 5.0, 6.5, 0.06]), [1.1, -0.35, 0], [0, 0, -2.15], true);
  // Tight twin afterburner nozzles
  k.add(m.metal, cyl(0.54, 0.62, 2.2, 16), [0.68, 0.02, 6.4], [HALF, 0, 0], true);
  k.add(m.blueFlame, new THREE.SphereGeometry(0.46, 12, 8), [0.68, 0.02, 7.45], [0, 0, 0], true);
  k.add(m.metal, cyl(0.08, 0.11, 3.0, 8), [2.2, -0.22, -3.2], [HALF, 0, 0], true);
  const g = k.build();
  const pm = makePlumeMat([0.2, 0.75, 2.2], [1.8, 2.8, 3.8]);
  const plumes = attachPlumes(g, pm, [[-0.68, 0.02, 7.45], [0.68, 0.02, 7.45]], 0.48, 7.0);
  return { group: g, plumes, plumeMat: pm, tipOffsets: [[-9.0, -0.05, 5.6], [9.0, -0.05, 5.6]], gunOffsets: [[-2.2, -0.22, -4.7], [2.2, -0.22, -4.7]], railOffset: [4.2, -0.45, 0.8] };
}

/** Ironclad (A-09): armored olive-drab & amber-stripe twin-turbine gunship. */
function makeIronclad(m: Mats): PlayerCraft {
  const k = new Kit();
  k.add(m.olive, loft([[-9.0, -0.1, 0.2, 0.18, 3.5], [-7.4, -0.02, 0.95, 0.72, 4], [-3.8, 0.12, 1.55, 1.12, 4], [1.8, 0.15, 1.65, 1.15, 4], [5.8, 0.1, 1.25, 0.82, 3.6], [7.6, 0.06, 0.65, 0.42, 3]], 20));
  k.add(m.glass, loft([[-5.8, 0.62, 0.12, 0.06], [-4.5, 0.88, 0.72, 0.48, 3], [-2.2, 1.08, 0.8, 0.56, 3], [-0.4, 0.86, 0.52, 0.36, 3]], 16));
  // Wide straight heavy-lift armored wings
  k.add(m.olive, wing([1.4, 0.22, -2.0, 2.6, 0.68], [6.4, 0.16, -1.6, 2.4, 0.52], [10.6, 0.08, -1.0, 2.2, 0.28]), [0, 0, 0], [0, 0, 0], true);
  k.add(m.gold, box(1.2, 0.4, 3.4), [10.65, 0.08, 0.6], [0, 0, 0], true);
  // Straight horizontal stabilizer + upright armored twin fins
  k.add(m.olive, wing([0.6, 0.28, 4.8, 7.6, 0.3], [4.6, 0.28, 5.2, 7.5, 0.16]), [0, 0, 0], [0, 0, 0], true);
  k.add(m.olive, wing([0, 0, 4.6, 7.6, 0.26], [3.0, 0, 5.2, 7.6, 0.12]), [4.4, 0.2, 0], [0, 0, HALF], true);
  // Huge high-mounted twin turbine pods
  k.add(m.metal, loft([[-1.6, 0, 0.92, 0.92], [1.4, 0, 1.12, 1.12], [5.4, 0, 1.05, 1.05], [6.4, 0, 0.78, 0.78]], 20), [2.5, 1.0, 2.6], [0, 0, 0], true);
  k.add(m.glass, new THREE.CircleGeometry(0.84, 16), [2.5, 1.0, 1.02], [0, Math.PI, 0], true);
  k.add(m.amber, new THREE.SphereGeometry(0.68, 12, 8), [2.5, 1.0, 8.9], [0, 0, 0], true);
  // Heavy nose rotary cannon + twin wing pods
  k.add(m.metal, cyl(0.24, 0.26, 2.8, 10), [0, -0.58, -8.8], [HALF, 0, 0]);
  k.add(m.metal, box(0.65, 0.45, 2.8), [5.8, -0.35, -0.8], [0, 0, 0], true);
  k.add(m.metal, cyl(0.14, 0.18, 2.6, 8), [5.8, -0.35, -2.5], [HALF, 0, 0], true);
  k.add(m.gold, cyl(0.2, 0.2, 3.0, 10), [8.0, -0.35, 0.4], [HALF, 0, 0], true);
  const g = k.build();
  const pm = makePlumeMat([1.8, 0.65, 0.08], [3.6, 2.6, 1.1]);
  const plumes = attachPlumes(g, pm, [[-2.5, 1.0, 8.9], [2.5, 1.0, 8.9]], 0.72, 6.2);
  return { group: g, plumes, plumeMat: pm, tipOffsets: [[-10.6, 0.1, 0.8], [10.6, 0.1, 0.8]], gunOffsets: [[-5.8, -0.35, -3.8], [5.8, -0.35, -3.8]], railOffset: [8.0, -0.65, -0.8] };
}

/** Solaris (X-11): gold-and-pearl swept gull-wing experimental tri-jet striker. */
function makeSolaris(m: Mats): PlayerCraft {
  const k = new Kit();
  k.add(m.ivory, loft([[-11.0, -0.05, 0.02, 0.02], [-9.2, 0, 0.36, 0.24], [-5.8, 0.08, 0.88, 0.56, 2.5], [-1.5, 0.12, 1.48, 0.85, 2.8], [4.0, 0.1, 1.35, 0.78, 2.8], [6.6, 0.06, 0.9, 0.6]], 24));
  k.add(m.gold, loft([[-7.8, 0.38, 0.1, 0.05], [-5.0, 0.58, 0.72, 0.2], [0, 1.02, 0.68, 0.22], [4.2, 0.88, 0.52, 0.2], [6.8, 0.48, 0.22, 0.1]], 18));
  k.add(m.glass, loft([[-5.6, 0.56, 0.05, 0.03], [-4.3, 0.76, 0.52, 0.4], [-2.5, 0.98, 0.58, 0.48], [-0.8, 0.92, 0.38, 0.3], [0.4, 0.68, 0.05, 0.04]], 20));
  // Dramatic cranked gull wings swept back with upturned tips
  k.add(m.gold, wing([1.1, 0.05, -2.0, 3.8, 0.5], [4.5, 0.82, -0.4, 3.6, 0.3], [9.4, 0.24, 2.2, 4.6, 0.12]), [0, 0, 0], [0, 0, 0], true);
  k.add(m.ivory, wing([9.4, 0.24, 2.2, 4.6, 0.14], [9.8, 1.35, 3.0, 5.0, 0.08]), [0, 0, 0], [0, 0, 0], true);
  // Swept V-tail stabilizers
  k.add(m.gold, wing([0, 0, 3.2, 6.4, 0.24], [3.2, 0, 5.2, 7.6, 0.08]), [1.05, 0.45, 0], [0, 0, 0.78], true);
  // Tri-engine cluster exhausts
  k.add(m.metal, cyl(0.55, 0.62, 2.0, 14), [0, 0.08, 6.2], [HALF, 0, 0]);
  k.add(m.metal, cyl(0.46, 0.52, 2.0, 14), [1.35, -0.18, 5.9], [HALF, 0, 0], true);
  k.add(m.solarFlame, new THREE.SphereGeometry(0.46, 12, 8), [0, 0.08, 7.2], [0, 0, 0]);
  k.add(m.solarFlame, new THREE.SphereGeometry(0.38, 12, 8), [1.35, -0.18, 6.9], [0, 0, 0], true);
  k.add(m.metal, cyl(0.09, 0.12, 3.4, 8), [3.1, 0.15, -2.1], [HALF, 0, 0], true);
  const g = k.build();
  const pm = makePlumeMat([2.4, 1.2, 0.15], [3.8, 3.2, 1.6]);
  const plumes = attachPlumes(g, pm, [[0, 0.08, 7.2], [-1.35, -0.18, 6.9], [1.35, -0.18, 6.9]], 0.46, 6.6);
  return { group: g, plumes, plumeMat: pm, tipOffsets: [[-9.7, 1.25, 4.0], [9.7, 1.25, 4.0]], gunOffsets: [[-3.1, 0.15, -3.8], [3.1, 0.15, -3.8]], railOffset: [4.5, 0.1, -0.8] };
}

export function makeFighter(m: Mats) {
  const k = new Kit();
  k.add(m.slate, loft([[-6, -0.2, 0.05, 0.05], [-4.8, -0.1, 0.7, 0.45, 2.6], [-1, 0.1, 1.5, 1.05, 3], [2.6, 0.1, 1.35, 1, 3], [4.6, 0, 0.8, 0.7]], 16));
  k.add(m.plate, wing([1.1, 0.1, -2.2, 3.4, 0.6], [4.6, 1.5, -1, 2.6, 0.32], [7.2, -1.2, -4.8, -1.2, 0.08]), [0, 0, 0], [0, 0, 0], true);
  k.add(m.slate, wing([0, 0, 1.4, 4.4, 0.3], [2.8, 0, 3.8, 5.6, 0.08]), [0, 0.7, 0], [0, 0, HALF]);
  k.add(m.acid, box(0.9, 0.14, 0.3), [0, 0.36, -4.4]);
  k.add(m.acid, new THREE.SphereGeometry(0.62, 12, 8), [0, 0, 4.5]);
  k.add(m.metal, cyl(0.12, 0.16, 3, 8), [2.2, -0.2, -2.6], [HALF, 0, 0], true);
  return k.build();
}

export function makeTurret(m: Mats, s = 1) {
  const g = new THREE.Group();
  const base = new Kit().add(m.hull, cyl(4.2, 5, 2.4, 10), [0, 1.2, 0]).build();
  const head = new Kit()
    .add(m.plate, loft([[-3.2, 0, 1.6, 1.1, 3], [-1, 0.2, 2.7, 1.8, 3], [2.4, 0.2, 2.4, 1.6, 3], [3.6, 0, 1.2, 0.9, 3]], 12))
    .add(m.metal, cyl(0.32, 0.42, 7, 8), [1.1, 0, -5.4], [HALF, 0, 0], true)
    .add(m.acid, box(1.4, 0.3, 0.3), [0, 1.35, -2])
    .build();
  head.position.y = 3.6;
  g.add(base, head);
  g.scale.setScalar(s);
  return { group: g, head };
}

export function makeRelay(m: Mats) {
  const g = new THREE.Group();
  const k = new Kit();
  k.add(m.hull, cyl(44, 50, 7, 8), [0, 17, 0]).add(m.plate, cyl(33, 36, 5, 8), [0, 23, 0]);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    k.add(m.metal, cyl(4, 5.5, 70, 10), [Math.cos(a) * 34, -18, Math.sin(a) * 34]);
    k.add(m.hull, box(9, 9 + i * 4, 12), [Math.cos(a) * 24, 29, Math.sin(a) * 24], [0, -a, 0]);
  }
  k.add(m.hull, cyl(7, 14, 70, 8), [0, 58, 0]).add(m.plate, cyl(9.5, 11, 6, 8), [0, 74, 0]);
  for (let i = 0; i < 6; i++) k.add(m.metal, cyl(8.8 - i * 0.4, 9.2 - i * 0.4, 1.4, 12), [0, 36 + i * 6, 0]);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    k.add(m.plate, box(50, 3.4, 5), [Math.cos(a) * 28, 74, Math.sin(a) * 28], [0, -a, 0]);
    k.add(m.metal, box(46, 1.6, 2), [Math.cos(a) * 26, 63, Math.sin(a) * 26], [0, -a, 0.42]);
    // claws that cradle the core
    k.add(m.hull, box(5, 46, 6), [Math.cos(a + 1) * 19, 116, Math.sin(a + 1) * 19], [0, -a - 1, 0.12]);
    k.add(m.hull, box(17, 5, 6), [Math.cos(a + 1) * 12, 94, Math.sin(a + 1) * 12], [0, -a - 1, 0]);
  }
  k.add(m.plate, cyl(9, 7, 6, 8), [0, 92, 0]);
  k.add(m.acid, cyl(7.4, 7.4, 1.2, 8), [0, 88, 0]);
  for (let i = 0; i < 8; i++) k.add(m.window, box(1, 1.2, 4), [Math.cos(i * 0.785) * 36, 24, Math.sin(i * 0.785) * 36], [0, -i * 0.785, 0]);
  g.add(k.build());
  const rings = [30, 24].map((r, i) => {
    const t = new THREE.Mesh(new THREE.TorusGeometry(r, 1.1, 6, 40), i ? m.metal : m.plate);
    t.position.y = 122; t.castShadow = true; g.add(t); return t;
  });
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(9, 2), m.acid);
  core.position.y = 122;
  g.add(core);
  const nodes = [0, 1, 2].map((i) => {
    const a = (i / 3) * Math.PI * 2, n = new Kit()
      .add(m.hull, cyl(4.6, 3, 9, 8), [0, 0, 0]).add(m.acid, new THREE.OctahedronGeometry(4.4, 0), [0, 8.5, 0]).add(m.plate, cyl(5.4, 5.4, 1.6, 8), [0, 3.6, 0]).build();
    n.position.set(Math.cos(a) * 54, 79, Math.sin(a) * 54);
    g.add(n); return n;
  });
  return { group: g, rings, core, nodes };
}

export function shieldMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { t: { value: 0 }, hit: { value: 0 }, op: { value: 1 } },
    vertexShader: `varying vec3 n,v,p;void main(){p=position;vec4 m=modelViewMatrix*vec4(position,1.);n=normalize(normalMatrix*normal);v=normalize(-m.xyz);gl_Position=projectionMatrix*m;}`,
    fragmentShader: `varying vec3 n,v,p;uniform float t,hit,op;void main(){float f=pow(1.-abs(dot(n,v)),2.6);float l=.6+.4*sin(p.y*.9+t*4.);gl_FragColor=vec4(vec3(.85,.95,.18)*(f*1.1*l+hit*.7*f+.035+hit*.1)*op,1.);}`,
  });
}

export function makeDreadnought(m: Mats) {
  const g = new THREE.Group();
  const k = new Kit();
  k.add(m.hull, loft([[-320, -4, 1, 1], [-306, -2, 10, 9, 3], [-240, 0, 27, 22, 3.4], [-120, 2, 42, 32, 3.8], [40, 4, 50, 36, 4], [190, 4, 46, 34, 4], [270, 2, 36, 28, 4], [296, 2, 26, 20, 4], [300, 2, 1, 1, 4]], 32, 6, 0.021));
  k.add(m.plate, loft([[-290, 10, 4, 2, 3], [-220, 21, 18, 6, 4], [-60, 33, 32, 8, 4], [150, 39, 34, 8, 4], [262, 30, 20, 6, 4], [268, 28, 1, 1, 4]], 20, 3, 0.021));
  k.add(m.plate, loft([[-250, -20, 6, 4, 3], [-100, -34, 24, 9, 4], [120, -38, 28, 12, 4], [250, -26, 18, 6, 4], [256, -24, 1, 1]], 20, 3, 0.021));
  // command tower
  k.add(m.hull, box(34, 22, 74), [0, 52, 120]).add(m.plate, box(27, 18, 52), [0, 70, 126]).add(m.hull, box(42, 11, 26), [0, 84, 118]);
  k.add(m.window, box(38, 2, 1), [0, 85, 104.6]).add(m.window, box(24, 1.4, 1), [0, 71, 99.6]);
  k.add(m.metal, cyl(1, 1.8, 46, 6), [8, 108, 126]).add(m.metal, cyl(0.7, 1.4, 34, 6), [-9, 103, 122]).add(m.metal, box(22, 1, 1.4), [0, 112, 125]);
  // outriggers and engines
  k.add(m.plate, wing([40, 0, 30, 220, 18], [104, -22, 120, 236, 9]), [0, 0, 0], [0, 0, 0], true);
  k.add(m.plate, wing([26, -10, -210, -140, 9], [66, -20, -168, -132, 3]), [0, 0, 0], [0, 0, 0], true);
  k.add(m.hull, loft([[70, 0, 3, 3], [92, 0, 13, 13, 3], [220, 0, 15, 15, 3], [272, 0, 11, 11]], 18, 2, 0.022), [104, -22, 0], [0, 0, 0], true);
  k.add(m.acid, new THREE.CircleGeometry(9, 20), [104, -22, 272.3], [0, 0, 0], true);
  k.add(m.acid, new THREE.CircleGeometry(11, 20), [13, 2, 300.6], [0, 0, 0], true);
  k.add(m.hull, wing([0, 0, 160, 262, 9], [76, 0, 232, 290, 3]), [0, -36, 0], [0, 0, -HALF]);
  // plating, vents, running lights
  for (let i = 0; i < 190; i++) {
    const z = -210 + rnd() * 440, side = rnd() < 0.5 ? -1 : 1, w = 27 + Math.min(1, (z + 240) / 280) * 22;
    const s = 3 + rnd() * 9;
    if (rnd() < 0.62) k.add(rnd() < 0.4 ? m.plate : m.hull, box(2.5 + rnd() * 3, s, s * (1 + rnd() * 3)), [side * w * 0.985, -17 + rnd() * 36, z]);
    else k.add(rnd() < 0.5 ? m.metal : m.hull, box(s, 3 + rnd() * 6, s * 1.6), [side * rnd() * w * 0.55, 38 + rnd() * 4, Math.min(z, 70)]);
  }
  for (let i = 0; i < 46; i++) k.add(m.window, box(0.8, 1.2, 3.2), [51.4, i % 2 ? 8 : 13, -20 + i * 4.6], [0, 0, 0], true);
  g.add(k.build());
  const turretSpots: [number, number, number, number][] = [
    [0, 28, -205, 0], [0, 40, -110, 0], [22, 43, -20, 0], [-22, 43, -20, 0], [0, 47, 215, 0], [0, -44, -40, 1], [70, -4, 150, 0], [-70, -4, 150, 0],
  ];
  const reactors: [number, number, number][] = [[0, -53, 90], [58, 6, -70], [-58, 6, -70]];
  return { group: g, turretSpots, reactors };
}

export function makeReactor(m: Mats) {
  const g = new Kit().add(m.metal, new THREE.TorusGeometry(12, 2.4, 8, 28)).add(m.metal, new THREE.TorusGeometry(12, 2.4, 8, 28), [0, 0, 0], [HALF, 0, 0]).build();
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(8.5, 2), m.acid);
  g.add(core);
  return g;
}

export function makeGate(m: Mats) {
  const k = new Kit();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    if (i % 3 === 0) k.add(m.metal, box(5, 10, 6), [Math.cos(a) * 44, Math.sin(a) * 44, 0], [0, 0, a]);
    else k.add(i % 2 ? m.red : m.ivory, box(3, 20, 3), [Math.cos(a) * 44, Math.sin(a) * 44, 0], [0, 0, a]);
  }
  const lamp = glow(5, 1.5, 0.4);
  k.add(lamp, new THREE.TorusGeometry(41, 0.45, 6, 48));
  return { group: k.build(), lamp };
}

export function makeMissile(m: Mats) {
  return new Kit().add(m.ivory, cyl(0.2, 0.2, 3, 8), [0, 0, 0], [HALF, 0, 0]).add(m.red, new THREE.ConeGeometry(0.2, 0.7, 8), [0, 0, -1.8], [-HALF, 0, 0]).add(m.flame, new THREE.SphereGeometry(0.34, 8, 6), [0, 0, 1.6]).build();
}
