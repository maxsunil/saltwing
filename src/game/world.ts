import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export const SUN = new THREE.Vector3(0.52, 0.36, -0.78).normalize();
export const WORLD_SIZE = 9000;
export const RELAY_SITES: [number, number][] = [
  [-1700, 300],
  [1500, -600],
  [-300, -2100],
];

/* ---------- noise ---------- */
const perm = new Uint8Array(512);
let seed = 7331;
export const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
{
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
}
const grad = (h: number, x: number, y: number) => {
  const a = (h & 15) * 0.3927;
  return GX[h & 15] * x + GY[h & 15] * y + a * 0;
};
const GX = Array.from({ length: 16 }, (_, i) => Math.cos(i * 0.3927) * 1.5);
const GY = Array.from({ length: 16 }, (_, i) => Math.sin(i * 0.3927) * 1.5);
export function noise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi, X = xi & 255, Y = yi & 255;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
  const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const a = perm[perm[X] + Y], b = perm[perm[X + 1] + Y];
  const c = perm[perm[X] + Y + 1], d = perm[perm[X + 1] + Y + 1];
  const l = grad(a, xf, yf) + u * (grad(b, xf - 1, yf) - grad(a, xf, yf));
  const m = grad(c, xf, yf - 1) + u * (grad(d, xf - 1, yf - 1) - grad(c, xf, yf - 1));
  return l + v * (m - l);
}
const fbm = (x: number, y: number, o: number) => {
  let s = 0, a = 0.5;
  for (let i = 0; i < o; i++) {
    s += a * noise(x, y);
    x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; a *= 0.5;
  }
  return s;
};
const ss = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const cellRand = (x: number, y: number, k: number) =>
  perm[(perm[(perm[(x + 512) & 255] + y + 512) & 255] + k * 37) & 255] / 255;

/** Centreline of the canyon the opening gate run follows. */
export const canyonX = (z: number) => 165 * Math.sin((3300 - z) / 370);

function rawHeight(px: number, pz: number) {
  const x = px + noise(px / 180, pz / 180) * 45, z = pz + noise(pz / 170 + 40, px / 170) * 45;
  let n = fbm(x / 1500 + 3.3, z / 1500 + 1.7, 4);
  n += (0.5 - Math.abs(noise(px / 130, pz / 130))) * 0.045;
  const land = ss(0.03, 0.09, n);
  let h = -45 + 58 * land + ss(0.1, 0.16, n) * 125 + ss(0.22, 0.28, n) * 115 + ss(0.35, 0.41, n) * 95;
  h += fbm(px / 240, pz / 240, 3) * 46 * ss(0.05, 0.2, n);
  // limestone sea stacks
  const C = 400, cx = Math.floor(px / C), cz = Math.floor(pz / C);
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++) {
      const a = cx + i, b = cz + j;
      if (cellRand(a, b, 1) > 0.52) continue;
      const sx = (a + 0.2 + cellRand(a, b, 2) * 0.6) * C, sz = (b + 0.2 + cellRand(a, b, 3) * 0.6) * C;
      const r = 42 + cellRand(a, b, 4) * 62, top = 110 + cellRand(a, b, 5) * 210;
      const d = Math.hypot(x - sx, z - sz) + noise(px / 48, pz / 48) * 20;
      if (d < r * 1.5) h = Math.max(h, -45 + (top + 45) * ss(r * 1.12, r * 0.66, d) + noise(px / 40, pz / 40) * 14);
    }
  let clear = ss(4300, 3700, Math.hypot(px, pz));
  for (const [rx, rz] of RELAY_SITES) clear *= ss(210, 380, Math.hypot(px - rx, pz - rz));
  clear *= ss(170, 320, Math.hypot(px, pz - 3600));
  if (pz > 900 && pz < 3500) clear *= Math.max(ss(66, 118, Math.abs(px - canyonX(pz)) + noise(px / 45, pz / 45) * 14), ss(1150, 950, pz), ss(3300, 3500, pz));
  return -45 + (h + 45) * clear;
}

/* ---------- shared GLSL ---------- */
const v3 = (v: THREE.Vector3) => `vec3(${v.x.toFixed(5)},${v.y.toFixed(5)},${v.z.toFixed(5)})`;
export const SKY_GLSL = /* glsl */ `
const vec3 SUND=${v3(SUN)};
vec3 skyBase(vec3 d){
  float y=max(d.y,0.);
  float s=max(dot(d,SUND),0.);
  float az=dot(normalize(d.xz+1e-5),normalize(SUND.xz))*.5+.5;
  vec3 hor=mix(vec3(.46,.62,.70),vec3(1.12,.80,.52),pow(az,3.));
  vec3 zen=vec3(.075,.235,.42);
  vec3 c=mix(hor,zen,1.-exp(-y*3.4));
  c+=vec3(1.,.62,.32)*(pow(s,7.)*.22+pow(s,70.)*.5);
  return c;
}
vec3 aerial(vec3 col,vec3 wp,vec3 cam,float dens){
  vec3 fd=wp-cam; float dist=length(fd);
  float low=exp(-max(wp.y,0.)*.0022)*.55+.45;
  float f=1.-exp(-pow(dist*dens,1.35)*low);
  vec3 dir=fd/max(dist,.001);
  dir.y=max(dir.y,0.)*.35+.015;
  return mix(col,skyBase(normalize(dir)),f);
}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p+7.3;a*=.5;}return s;}
`;

/** Replaces the flat three.js fog with sun-aware aerial perspective on every lit material. */
export function installAerialFog() {
  const c = THREE.ShaderChunk as Record<string, string>;
  c.fog_pars_vertex = `#ifdef USE_FOG\nvarying vec3 vFogW;\n#endif`;
  c.fog_vertex = `#ifdef USE_FOG\nvFogW=(inverse(viewMatrix)*mvPosition).xyz;\n#endif`;
  c.fog_pars_fragment = `#ifdef USE_FOG\nuniform float fogDensity;\nvarying vec3 vFogW;\n${SKY_GLSL}\n#endif`;
  c.fog_fragment = `#ifdef USE_FOG\ngl_FragColor.rgb=aerial(gl_FragColor.rgb,vFogW,cameraPosition,fogDensity);\n#endif`;
}
export const FOG = 0.00021;

export function makeSky(time: { value: number }, warmth: { value: number } = { value: 0 }) {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(9000, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false,
      uniforms: { t: time, warmth },
      vertexShader: `varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 d;uniform float t,warmth;${SKY_GLSL}
      void main(){vec3 n=normalize(d);vec3 c=skyBase(n);float s=max(dot(n,SUND),0.);
        float dusk=max(warmth,0.);float noon=max(-warmth,0.);
        c=mix(c,c*vec3(1.06,1.10,1.18)+vec3(.02,.05,.08),noon*.7);
        c=mix(c,c*vec3(1.24,.76,.58)+vec3(.24,.06,.02)*exp(-max(n.y,0.)*4.),dusk*.72);
        if(n.y>.015){
          vec2 p=n.xz/(n.y+.12);
          float a=fb(p*1.1+t*.004);float w=fb(p*vec2(1.2,3.6)+a*1.4-t*.003);
          float cl=smoothstep(.46,.86,w*.72+a*.4)*smoothstep(.015,.2,n.y);
          vec3 lit=mix(vec3(.74,.80,.84),vec3(1.5,1.18,.86),pow(s,3.));
          lit=mix(lit,lit*vec3(1.28,.74,.52),dusk*.75);
          c=mix(c,lit,cl*.72);
        }
        c+=vec3(14.,10.-dusk*3.,6.-dusk*2.5)*smoothstep(.99945,.99975,s);
        gl_FragColor=vec4(c,1.);}`,
    })
  );
  m.renderOrder = -10;
  m.frustumCulled = false;
  return m;
}

export interface World {
  group: THREE.Group;
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3;
  water: THREE.Mesh;
  clouds: THREE.Mesh;
  mapCanvas: HTMLCanvasElement;
}

const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

export async function buildWorld(high: boolean, time: { value: number }, onProgress: (p: number) => void): Promise<World> {
  const group = new THREE.Group();
  const CH = 8, SEG = high ? 600 : 400, N = SEG + 1, cell = WORLD_SIZE / SEG, half = WORLD_SIZE / 2;
  const H = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) H[j * N + i] = rawHeight(i * cell - half, j * cell - half);
    if (j % 50 === 0) { onProgress(0.05 + (0.5 * j) / N); await breathe(); }
  }
  const heightAt = (x: number, z: number) => {
    const fx = (x + half) / cell, fz = (z + half) / cell;
    if (fx < 0 || fz < 0 || fx >= SEG || fz >= SEG) return -45;
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * N + i;
    return (H[k] * (1 - u) + H[k + 1] * u) * (1 - v) + (H[k + N] * (1 - u) + H[k + N + 1] * u) * v;
  };
  const normalAt = (x: number, z: number, out: THREE.Vector3) =>
    out.set(heightAt(x - cell, z) - heightAt(x + cell, z), 2 * cell, heightAt(x, z - cell) - heightAt(x, z + cell)).normalize();

  // Bake sun visibility by marching the heightfield: kilometre-long shadows for free.
  const L = new Float32Array(N * N);
  const flat = Math.hypot(SUN.x, SUN.z), dx = SUN.x / flat, dz = SUN.z / flat, rise = SUN.y / flat;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = i * cell - half, z = j * cell - half, h = Math.max(0, H[j * N + i]) + 2;
      let vis = 1;
      for (let s = 1, d = cell * 1.2; s < 36; s++, d += cell * (0.9 + s * 0.05)) {
        const ray = h + d * rise;
        if (ray > 420) break;
        const gap = (ray - heightAt(x + dx * d, z + dz * d)) / (d * 0.07 + 6);
        if (gap < vis) vis = gap;
        if (vis <= 0) { vis = 0; break; }
      }
      L[j * N + i] = Math.max(0, vis);
    }
    if (j % 60 === 0) { onProgress(0.55 + (0.25 * j) / N); await breathe(); }
  }

  /* terrain */
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.93, metalness: 0, envMapIntensity: 0.62 });
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aSun;varying float vSun;varying vec3 vP;varying vec3 vN;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSun=aSun;vP=position;vN=normal;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <fog_pars_fragment>", `#include <fog_pars_fragment>
      varying float vSun;varying vec3 vP;varying vec3 vN;
      float tri(vec3 p,vec3 n){vec3 b=n*n;return vn(p.zy)*b.x+vn(p.xz)*b.y+vn(p.xy)*b.z;}`)
      .replace("#include <color_fragment>", `
      vec3 gn=normalize(vN);float vd=length(vFogW-cameraPosition);
      float big=fb(vP.xz*.011);float det=tri(vP*.21,gn);float fine=tri(vP*.9,gn);
      float band=vn(vec2(vP.y*.085+big*3.,big*2.));float thin=vn(vec2(vP.y*.42+det*1.4,3.));
      vec3 rock=mix(vec3(.80,.72,.58),vec3(.52,.36,.235),smoothstep(.35,.75,band)*.75);
      rock*=mix(.72,1.08,thin)*mix(.72,1.12,det);
      rock=mix(rock,vec3(.30,.31,.27),smoothstep(.55,.8,vn(vP.xz*.09+vP.y*.006))*.45);
      vec3 grass=mix(vec3(.105,.185,.055),vec3(.29,.31,.10),smoothstep(.3,.7,big));
      grass*=mix(.7,1.15,det)*mix(.85,1.1,fine);
      vec3 sand=vec3(.80,.69,.49)*mix(.88,1.05,fine);
      float flatness=smoothstep(.70,.86,gn.y+(det-.5)*.22);
      vec3 col=mix(rock,grass,flatness);
      col=mix(sand,col,smoothstep(5.,13.,vP.y+(det-.5)*6.+(1.-gn.y)*14.));
      col*=mix(.42,1.,smoothstep(-.5,3.5,vP.y+det*2.));
      diffuseColor.rgb=col;`)
      .replace("#include <normal_fragment_maps>", `
      if(vd<3200.){float amp=(1.-smoothstep(300.,2600.,vd));
       vec3 q=vP*.13;float e=.35;float b0=tri(q,gn)+.4*tri(q*3.1,gn);
       vec3 g=vec3(tri(q+vec3(e,0,0),gn)+.4*tri((q+vec3(e*.4,0,0))*3.1,gn),
                   tri(q+vec3(0,e,0),gn)+.4*tri((q+vec3(0,e*.4,0))*3.1,gn),
                   tri(q+vec3(0,0,e),gn)+.4*tri((q+vec3(0,0,e*.4))*3.1,gn))-b0;
       normal=normalize(normal-(viewMatrix*vec4(g,0.)).xyz*(1.5*amp+.25*(1.-smoothstep(2400.,3200.,vd)))*mix(1.,.45,flatness));}`)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
      reflectedLight.directDiffuse*=vSun;reflectedLight.directSpecular*=vSun*.4;
      reflectedLight.indirectDiffuse*=mix(.82,1.,vSun)*mix(.7,1.,det);`);
  };
  const S = SEG / CH;
  const idx: number[] = [];
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const a = j * (S + 1) + i, b = a + 1, c = a + S + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const index = new THREE.BufferAttribute(new Uint16Array(idx), 1);
  const nv = new THREE.Vector3();
  for (let cj = 0; cj < CH; cj++) for (let ci = 0; ci < CH; ci++) {
    const n = (S + 1) ** 2, P = new Float32Array(n * 3), Nn = new Float32Array(n * 3), A = new Float32Array(n);
    let k = 0, top = -99;
    for (let j = 0; j <= S; j++) for (let i = 0; i <= S; i++, k++) {
      const gi = ci * S + i, gj = cj * S + j, x = gi * cell - half, z = gj * cell - half, h = H[gj * N + gi];
      top = Math.max(top, h);
      P[k * 3] = x; P[k * 3 + 1] = h; P[k * 3 + 2] = z;
      normalAt(x, z, nv);
      Nn[k * 3] = nv.x; Nn[k * 3 + 1] = nv.y; Nn[k * 3 + 2] = nv.z;
      A[k] = L[gj * N + gi];
    }
    if (top < -3) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(P, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(Nn, 3));
    g.setAttribute("aSun", new THREE.BufferAttribute(A, 1));
    g.setIndex(index);
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  onProgress(0.86); await breathe();

  /* pines */
  const cone = (r: number, h: number, y: number) => new THREE.ConeGeometry(r, h, 6, 1, true).translate(0, y, 0);
  const treeGeo = mergeGeometries([cone(4.6, 9, 5), cone(3.4, 8, 10), cone(2.1, 7, 15)])!;
  const spots: number[] = [];
  const want = high ? 9000 : 3500;
  for (let t = 0; t < want * 16 && spots.length < want * 2; t++) {
    const x = (rnd() - 0.5) * 8000, z = (rnd() - 0.5) * 8000, h = heightAt(x, z);
    if (h < 16 || normalAt(x, z, nv).y < 0.84 || noise(x / 150, z / 150) + rnd() * 0.5 < 0.18) continue;
    spots.push(x, z);
  }
  // split into quadrants so half the forest can be culled at any time
  const treeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, envMapIntensity: 0.5, side: THREE.DoubleSide });
  const buckets: number[][] = Array.from({ length: 16 }, () => []);
  for (let i = 0; i < spots.length; i += 2)
    buckets[Math.min(3, ((spots[i] + 4000) / 2000) | 0) + 4 * Math.min(3, ((spots[i + 1] + 4000) / 2000) | 0)].push(spots[i], spots[i + 1]);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  for (const b of buckets) {
    if (!b.length) continue;
    const im = new THREE.InstancedMesh(treeGeo, treeMat, b.length / 2);
    for (let i = 0; i < b.length; i += 2) {
      const s = 0.65 + rnd() * 0.75;
      q.setFromAxisAngle(up, rnd() * 6.28);
      m4.compose(new THREE.Vector3(b[i], heightAt(b[i], b[i + 1]) - 1.5, b[i + 1]), q, new THREE.Vector3(s, s * (0.85 + rnd() * 0.5), s));
      im.setMatrixAt(i / 2, m4);
      const gi = Math.round((b[i] + half) / cell), gj = Math.round((b[i + 1] + half) / cell);
      const li = 0.3 + 0.7 * L[gj * N + gi], v = rnd();
      im.setColorAt(i / 2, col.setRGB((0.09 + v * 0.07) * li, (0.17 + v * 0.06) * li, 0.055 * li));
    }
    im.computeBoundingSphere();
    group.add(im);
  }

  /* ocean */
  const data = new Float32Array(N * N * 4);
  for (let i = 0; i < N * N; i++) { data[i * 4] = H[i]; data[i * 4 + 1] = L[i]; data[i * 4 + 3] = 1; }
  const half16 = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++) half16[i] = THREE.DataUtils.toHalfFloat(data[i]);
  const hTex = new THREE.DataTexture(half16, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  hTex.minFilter = hTex.magFilter = THREE.LinearFilter;
  hTex.needsUpdate = true;
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(36000, 36000).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: { t: time, hm: { value: hTex }, fog: { value: FOG } },
      vertexShader: `varying vec3 w;void main(){vec4 p=modelMatrix*vec4(position,1.);w=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}`,
      fragmentShader: `varying vec3 w;uniform float t,fog;uniform sampler2D hm;${SKY_GLSL}
      vec2 dn(vec2 p){float e=.12;float a=vn(p);return vec2(vn(p+vec2(e,0))-a,vn(p+vec2(0,e))-a)/e;}
      void main(){
        vec3 V=cameraPosition-w;float dist=length(V);V/=dist;
        float near=1.-smoothstep(40.,520.,dist),mid=1.-smoothstep(500.,3200.,dist);
        vec2 p=w.xz;
        vec2 g=dn(p*.017+t*vec2(.10,.06))*.10*(.45+.55*mid);
        g+=dn(mat2(.8,.6,-.6,.8)*p*.052-t*vec2(.20,-.12))*.12*mid;
        g+=dn(mat2(.6,-.8,.8,.6)*p*.17+t*vec2(.3,.42))*.10*mix(near,1.,.18*mid);
        g+=dn(p*.55-t*vec2(.7,-.5))*.07*near;
        vec3 n=normalize(vec3(-g.x,1.,-g.y));
        vec2 uv=(p+${half.toFixed(1)})/${WORLD_SIZE.toFixed(1)};
        vec2 hs=(uv.x>0.&&uv.x<1.&&uv.y>0.&&uv.y<1.)?texture2D(hm,uv*${(SEG / N).toFixed(6)}+${(0.5 / N).toFixed(6)}).rg:vec2(-45.,1.);
        float depth=max(-hs.x,0.);float sun=hs.y;
        float fr=.02+.98*pow(1.-max(dot(n,V),0.),5.);fr=min(fr,.72);
        vec3 deep=vec3(.006,.070,.092),shallow=vec3(.05,.36,.34);
        float sh=exp(-depth*.085);
        vec3 body=mix(deep,shallow,sh)*(.38+.72*sun);
        body+=vec3(.0,.07,.055)*pow(max(dot(V,-SUND)*.5+.5,0.),2.)*sun*mid;
        vec3 R=reflect(-V,n);R.y=abs(R.y);
        vec3 c=mix(body,skyBase(R)*mix(.62,1.,sun),fr);
        vec3 Hh=normalize(V+SUND);float sp=max(dot(n,Hh),0.);
        c+=vec3(1.5,1.08,.66)*(pow(sp,420.)*5.+pow(sp,60.)*.20)*sun;
        float fm=vn(p*.10+t*.18)*.6+vn(p*.38-t*.22)*.4;
        float surf=smoothstep(11.,0.,depth+sin(depth*.8-t*1.1+fm*5.)*2.2)*smoothstep(.36,.62,fm+.16*sh);
        float caps=smoothstep(.70,.86,vn(p*.031+t*.05)*.45+vn(p*vec2(.24,.11)+t*.3)*.33+vn(p*.6-t*.3)*.22)*mid*.55;
        c=mix(c,vec3(.86,.90,.88)*(.45+.6*sun),clamp(surf*.85+caps,0.,1.));
        gl_FragColor=vec4(aerial(c,w,cameraPosition,fog),1.);}`,
    })
  );
  water.frustumCulled = false;
  group.add(water);

  /* cumulus banks the player can fly through */
  const count = high ? 230 : 110;
  const pg = new THREE.InstancedBufferGeometry();
  pg.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  pg.setIndex([0, 1, 2, 0, 2, 3]);
  const off = new Float32Array(count * 4);
  let bx = 0, bz = 0, by = 0;
  for (let i = 0; i < count; i++) {
    if (i % 9 === 0) { bx = (rnd() - 0.5) * 11000; bz = (rnd() - 0.5) * 11000; by = 620 + rnd() * 420; }
    const s = 110 + rnd() * 170;
    off.set([bx + (rnd() - 0.5) * 620, by + rnd() * 110 + s * 0.2, bz + (rnd() - 0.5) * 420, s], i * 4);
  }
  pg.setAttribute("o", new THREE.InstancedBufferAttribute(off, 4));
  pg.instanceCount = count;
  const clouds = new THREE.Mesh(pg, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { t: time, fog: { value: FOG * 0.8 } },
    vertexShader: `attribute vec4 o;varying vec2 u;varying vec3 w;varying float sd,nf;uniform float t;
    void main(){u=position.xy;sd=o.x*.013+o.w;vec3 c=o.xyz;
      vec4 mv=viewMatrix*vec4(c,1.);nf=smoothstep(30.,340.,-mv.z);
      mv.xy+=position.xy*o.w*vec2(1.5,.85);w=(inverse(viewMatrix)*mv).xyz;gl_Position=projectionMatrix*mv;}`,
    fragmentShader: `varying vec2 u;varying vec3 w;varying float sd,nf;uniform float t,fog;${SKY_GLSL}
    void main(){float r=length(u);if(r>1.)discard;
      float n=fb(u*2.1+sd+t*.012);float a=smoothstep(.10,.62,(1.-r)*1.15+(n-.5)*1.25-.12);
      float l=clamp(u.y*.5+.5+(n-.5)*.9,0.,1.);
      vec3 V=normalize(w-cameraPosition);float s=pow(max(dot(V,SUND),0.),4.);
      vec3 c=mix(vec3(.46,.55,.62),vec3(1.12,1.0,.86),l)+vec3(.7,.42,.2)*s*(1.-a*.5);
      gl_FragColor=vec4(aerial(c,w,cameraPosition,fog),a*.62*nf);}`,
  }));
  clouds.frustumCulled = false;
  clouds.renderOrder = 3;
  group.add(clouds);
  /* bake crisp tactical radar terrain map (neon bathymetry + elevation contours) */
  const MS = 512;
  const mapCanvas = document.createElement("canvas");
  mapCanvas.width = mapCanvas.height = MS;
  const mc = mapCanvas.getContext("2d")!;
  const img = mc.createImageData(MS, MS);
  const px = img.data;
  for (let j = 0; j < MS; j++) {
    const wz = (j / (MS - 1)) * WORLD_SIZE - half;
    for (let i = 0; i < MS; i++) {
      const wx = (i / (MS - 1)) * WORLD_SIZE - half;
      const h = heightAt(wx, wz);
      const k = (j * MS + i) * 4;
      let r: number, g: number, b: number;
      if (h <= -26) {
        r = 5; g = 18; b = 28;
      } else if (h <= -4) {
        const t = (h + 26) / 22;
        r = 6 + t * 8; g = 28 + t * 34; b = 42 + t * 34;
      } else if (h <= 4) {
        // Crisp glowing neon cyan shoreline contour
        r = 24; g = 212; b = 228;
      } else if (h <= 80) {
        const t = (h - 4) / 76;
        r = 18 + t * 24; g = 58 + t * 44; b = 68 + t * 28;
      } else if (h <= 200) {
        const t = (h - 80) / 120;
        const contour = Math.abs((h % 55) - 27.5) < 3.5 ? 24 : 0;
        r = 38 + t * 42 + contour * 0.4; g = 92 + t * 46 + contour; b = 90 + t * 30 + contour;
      } else {
        const t = Math.min(1, (h - 200) / 180);
        const contour = Math.abs((h % 55) - 27.5) < 3.5 ? 26 : 0;
        r = 76 + t * 64 + contour * 0.5; g = 132 + t * 52 + contour; b = 122 + t * 44 + contour;
      }
      px[k] = Math.min(255, r);
      px[k + 1] = Math.min(255, g);
      px[k + 2] = Math.min(255, b);
      px[k + 3] = 255;
    }
  }
  mc.putImageData(img, 0, 0);
  // Subtle tactical grid lines every 1000 m
  mc.strokeStyle = "rgba(0, 240, 255, 0.14)";
  mc.lineWidth = 1;
  for (let m = -4000; m <= 4000; m += 1000) {
    const p = ((m + half) / WORLD_SIZE) * MS;
    mc.beginPath(); mc.moveTo(p, 0); mc.lineTo(p, MS); mc.stroke();
    mc.beginPath(); mc.moveTo(0, p); mc.lineTo(MS, p); mc.stroke();
  }
  onProgress(0.94); await breathe();
  return { group, heightAt, normalAt, water, clouds, mapCanvas };
}
