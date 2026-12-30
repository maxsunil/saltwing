import * as THREE from "three";
import { FOG, SKY_GLSL } from "./world";

const R = Math.random;
const spread = () => R() * 2 - 1;

/** Fire, smoke, spray and sparks in one draw call. `add`=1 is pure light, 0 is opaque smoke. */
export class Particles {
  readonly points: THREE.Points;
  private head = 0;
  private pos: Float32Array; private vel: Float32Array; private col: Float32Array; private dat: Float32Array;
  private life: Float32Array; private max: Float32Array; private size0: Float32Array; private size1: Float32Array;
  private drag: Float32Array; private grav: Float32Array; private alpha: Float32Array;
  readonly mat: THREE.ShaderMaterial;
  constructor(private n: number) {
    const f = (k: number) => new Float32Array(n * k);
    this.pos = f(3); this.vel = f(3); this.col = f(3); this.dat = f(4);
    this.life = f(1); this.max = f(1); this.size0 = f(1); this.size1 = f(1); this.drag = f(1); this.grav = f(1); this.alpha = f(1);
    const g = new THREE.BufferGeometry();
    const at = (a: Float32Array, s: number) => new THREE.BufferAttribute(a, s).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", at(this.pos, 3)); g.setAttribute("c", at(this.col, 3)); g.setAttribute("d", at(this.dat, 4));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { vh: { value: 900 }, fog: { value: FOG } },
      vertexShader: `attribute vec3 c;attribute vec4 d;varying vec3 vc,w;varying vec4 vd;uniform float vh;
      void main(){vc=c;vd=d;w=position;vec4 m=viewMatrix*vec4(position,1.);
        vd.y*=smoothstep(4.,22.,-m.z);
        gl_PointSize=d.y<=0.?0.:min(d.x*vh*projectionMatrix[1][1]*.5/max(-m.z,.1),900.);gl_Position=d.y<=0.?vec4(2.,2.,2.,1.):projectionMatrix*m;}`,
      fragmentShader: `varying vec3 vc,w;varying vec4 vd;uniform float fog;${SKY_GLSL}
      void main(){vec2 u=gl_PointCoord*2.-1.;float r=length(u);if(r>1.)discard;
        float n=vn(u*2.2+vd.w)*.65+vn(u*5.+vd.w*2.)*.35;
        float s=smoothstep(.0,.7,(1.-r)+(n-.5)*.9);
        float l=pow(1.-r,1.6);
        float a=mix(s,l,vd.z)*vd.y;
        vec3 c=vc*mix(.55+.75*n-u.y*.22,1.,vd.z);
        c=mix(aerial(c,w,cameraPosition,fog),c,vd.z);
        gl_FragColor=vec4(c*a,a*(1.-vd.z));}`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }
  emit(p: THREE.Vector3, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, r: number, g: number, b: number, a: number, add: number, drag = 1, grav = 0) {
    const i = this.head; this.head = (i + 1) % this.n;
    const k = i * 3;
    this.pos[k] = p.x; this.pos[k + 1] = p.y; this.pos[k + 2] = p.z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.col[k] = r; this.col[k + 1] = g; this.col[k + 2] = b;
    this.life[i] = this.max[i] = life; this.size0[i] = s0; this.size1[i] = s1; this.drag[i] = drag; this.grav[i] = grav; this.alpha[i] = a;
    this.dat[i * 4 + 2] = add; this.dat[i * 4 + 3] = R() * 90;
  }
  update(dt: number) {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) { this.dat[i * 4 + 1] = 0; continue; }
      this.life[i] -= dt;
      const k = i * 3, d = Math.exp(-this.drag[i] * dt), t = 1 - Math.max(0, this.life[i]) / this.max[i];
      this.vel[k] *= d; this.vel[k + 1] = this.vel[k + 1] * d - this.grav[i] * dt; this.vel[k + 2] *= d;
      for (let j = 0; j < 3; j++) this.pos[k + j] += this.vel[k + j] * dt;
      this.dat[i * 4] = this.size0[i] + (this.size1[i] - this.size0[i]) * Math.sqrt(t);
      this.dat[i * 4 + 1] = this.alpha[i] * (1 - t) * Math.min(1, t * 14 + 0.25);
    }
    const g = this.points.geometry;
    for (const a of ["position", "c", "d"]) g.getAttribute(a).needsUpdate = true;
  }
  clear() { this.life.fill(0); }

  explode(p: THREE.Vector3, s: number, v?: THREE.Vector3) {
    const vx = (v?.x ?? 0) * 0.35, vy = (v?.y ?? 0) * 0.35, vz = (v?.z ?? 0) * 0.35;
    this.emit(p, vx, vy, vz, 0.22, s * 9, s * 13, 5, 3.6, 2, 1, 1);
    for (let i = 0; i < 16; i++) {
      const k = s * (5 + R() * 13);
      this.emit(p, vx + spread() * k, vy + spread() * k, vz + spread() * k, 0.45 + R() * 0.55, s * 2, s * 5.5, 3.4, 1.15 + R() * 0.5, 0.25, 0.85, 0.85, 2.2);
    }
    for (let i = 0; i < 14; i++) {
      const k = s * (3 + R() * 9), c = 0.05 + R() * 0.07;
      this.emit(p, vx + spread() * k, vy + spread() * k + s * 2, vz + spread() * k, 1.6 + R() * 1.8, s * 2.4, s * 8, c * 1.1, c, c * 0.95, 0.75, 0, 1.5, -s * 0.6);
    }
    for (let i = 0; i < 16; i++) {
      const k = s * (22 + R() * 34);
      this.emit(p, vx + spread() * k, vy + spread() * k, vz + spread() * k, 0.5 + R() * 0.8, s * 0.5, s * 0.1, 6, 3, 0.9, 1, 1, 0.9, 30);
    }
  }
  sparks(p: THREE.Vector3, acid = false) {
    this.emit(p, 0, 0, 0, 0.12, 5, 8, acid ? 2 : 3, acid ? 2.2 : 1.6, 0.6, 0.9, 1);
    for (let i = 0; i < 6; i++) this.emit(p, spread() * 60, spread() * 60, spread() * 60, 0.2 + R() * 0.3, 1.1, 0.2, 5, 3, 1.2, 1, 1, 2, 30);
  }
  dust(p: THREE.Vector3) {
    for (let i = 0; i < 4; i++) this.emit(p, spread() * 9, 8 + R() * 14, spread() * 9, 0.9 + R() * 0.7, 2, 11, 0.6, 0.52, 0.4, 0.5, 0, 1.6, 6);
  }
  splash(p: THREE.Vector3, s = 1) {
    for (let i = 0; i < 6 * Math.min(6, s); i++)
      this.emit(p, spread() * 7 * s, (12 + R() * 24) * Math.sqrt(s) * 1.3, spread() * 7 * s, 0.8 + R() * 0.8 * Math.sqrt(s), 1.5 * s, 7 * s, 0.92, 0.95, 0.95, 0.6, 0, 1, 34);
  }
}

/** Camera-facing ribbon for wingtip vapour and engine trails. */
export class Ribbon {
  readonly mesh: THREE.Mesh;
  private pts: Float32Array; private P: Float32Array; private A: Float32Array; private fresh = true;
  constructor(private n: number, private width: number, color: [number, number, number], add: boolean) {
    this.pts = new Float32Array(n * 4); this.P = new Float32Array(n * 6); this.A = new Float32Array(n * 2);
    const g = new THREE.BufferGeometry(), idx: number[] = [];
    g.setAttribute("position", new THREE.BufferAttribute(this.P, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("a", new THREE.BufferAttribute(this.A, 1).setUsage(THREE.DynamicDrawUsage));
    for (let i = 0; i < n - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { c: { value: new THREE.Color(...color) } },
      vertexShader: `attribute float a;varying float v;void main(){v=a;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying float v;uniform vec3 c;void main(){gl_FragColor=vec4(c,v);}`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
  reset() { this.fresh = true; }
  private step = 0;
  push(p: THREE.Vector3, strength: number, dt: number, cam: THREE.Vector3) {
    const { pts, n } = this;
    if (this.fresh) { for (let i = 0; i < n; i++) pts.set([p.x, p.y, p.z, 0], i * 4); this.fresh = false; }
    this.step += dt;
    if (this.step > 0.022) { this.step = 0; pts.copyWithin(4, 0, (n - 1) * 4); }
    pts.set([p.x, p.y, p.z, strength], 0);
    for (let i = 0; i < n; i++) {
      const k = i * 4, a = Math.max(0, i - 1) * 4, b = Math.min(n - 1, i + 1) * 4;
      const tx = pts[a] - pts[b], ty = pts[a + 1] - pts[b + 1], tz = pts[a + 2] - pts[b + 2];
      const cx = cam.x - pts[k], cy = cam.y - pts[k + 1], cz = cam.z - pts[k + 2];
      let x = ty * cz - tz * cy, y = tz * cx - tx * cz, z = tx * cy - ty * cx;
      const f = i / (n - 1), l = (this.width * (0.35 + f)) / (Math.hypot(x, y, z) || 1);
      x *= l; y *= l; z *= l;
      this.P.set([pts[k] + x, pts[k + 1] + y, pts[k + 2] + z, pts[k] - x, pts[k + 1] - y, pts[k + 2] - z], i * 6);
      this.A[i * 2] = this.A[i * 2 + 1] = pts[k + 3] * (1 - f) ** 1.6;
    }
    this.mesh.geometry.getAttribute("position").needsUpdate = true;
    this.mesh.geometry.getAttribute("a").needsUpdate = true;
  }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

export interface Bolt { on: boolean; p: THREE.Vector3; prev: THREE.Vector3; v: THREE.Vector3; life: number; dmg: number; mine: boolean; ghost: boolean }

export class Bolts {
  readonly mesh: THREE.InstancedMesh;
  readonly list: Bolt[] = [];
  private head = 0;
  constructor(n: number) {
    this.mesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ fog: false }), n);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < n; i++) {
      this.list.push({ on: false, p: new THREE.Vector3(), prev: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, dmg: 0, mine: false, ghost: false });
      this.mesh.setColorAt(i, new THREE.Color(1, 1, 1));
    }
  }
  fire(p: THREE.Vector3, v: THREE.Vector3, life: number, dmg: number, mine: boolean, ghost = false) {
    const b = this.list[this.head];
    this.mesh.setColorAt(this.head, C.setRGB(mine ? 8 : 4.6, mine ? 3 : 5.2, mine ? 1 : 0.6));
    this.mesh.instanceColor!.needsUpdate = true;
    this.head = (this.head + 1) % this.list.length;
    b.on = true; b.p.copy(p); b.prev.copy(p); b.v.copy(v); b.life = life; b.dmg = dmg; b.mine = mine; b.ghost = ghost;
  }
  sync() {
    this.list.forEach((b, i) => {
      if (!b.on) M.makeScale(0, 0, 0);
      else {
        Q.setFromUnitVectors(Z, D.copy(b.v).normalize());
        M.compose(b.p, Q, b.mine ? S1 : S2);
      }
      this.mesh.setMatrixAt(i, M);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  clear() { for (const b of this.list) b.on = false; }
}
const C = new THREE.Color(), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), D = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1);
const S1 = new THREE.Vector3(0.24, 0.24, 9), S2 = new THREE.Vector3(0.62, 0.62, 6);

/** Tumbling wreckage. */
export class Debris {
  readonly mesh: THREE.InstancedMesh;
  private d: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; w: number; s: THREE.Vector3; life: number }[] = [];
  private head = 0;
  constructor(mat: THREE.Material, private n = 90) {
    this.mesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1, 0), mat, n);
    this.mesh.frustumCulled = false; this.mesh.castShadow = true;
    for (let i = 0; i < n; i++) this.d.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: 0, s: new THREE.Vector3(), life: 0 });
  }
  burst(p: THREE.Vector3, v: THREE.Vector3, k: number, s: number) {
    for (let i = 0; i < k; i++) {
      const o = this.d[this.head]; this.head = (this.head + 1) % this.n;
      o.p.copy(p); o.v.set(spread(), spread() + 0.4, spread()).multiplyScalar(18 + R() * 40).addScaledVector(v, 0.6);
      o.w = 2 + R() * 9; o.s.set(s * (0.4 + R()), s * 0.25, s * (0.5 + R() * 1.4)); o.life = 3.5;
    }
  }
  update(dt: number, fx: Particles) {
    this.d.forEach((o, i) => {
      if (o.life <= 0) { M.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, M); return; }
      o.life -= dt; o.v.y -= 38 * dt; o.p.addScaledVector(o.v, dt); o.r.x += o.w * dt; o.r.z += o.w * 0.7 * dt;
      if (o.p.y < 0) { o.life = 0; fx.splash(o.p, 1); }
      if (R() < dt * 16) fx.emit(o.p, 0, 1, 0, 0.9, 1, 4, 0.08, 0.07, 0.07, 0.5, 0);
      M.compose(o.p, Q.setFromEuler(o.r), o.s); this.mesh.setMatrixAt(i, M);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
