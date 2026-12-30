import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { FOG, RELAY_SITES, SUN, buildWorld, canyonX, installAerialFog, makeSky, type World } from "./world";
import { makeDreadnought, makeFighter, makeGate, makeMaterials, makeMissile, makePlayer, makeReactor, makeRelay, makeTurret, shieldMaterial, type Mats } from "./models";
import { Bolts, Debris, Particles, Ribbon } from "./effects";
import { Sound } from "./audio";
import { drawHud } from "./hud";
import { MISSIONS, loadCampaign, saveMissionResult, type CampaignSave } from "./story";
import { getAircraft, loadSelectedAircraft, saveSelectedAircraft, type AircraftId, type AircraftSpec } from "./aircraft";
import type { PlayerCraft } from "./models";
import { Multiplayer, emptyMp, type MpState } from "./multiplayer";

export type Screen = "loading" | "menu" | "briefing" | "playing" | "paused" | "dead" | "results" | "error" | "lobby";
export type Difficulty = "cadet" | "pilot" | "ace";
export interface Settings { sensitivity: number; invert: boolean; volume: number; music: number; shake: boolean; quality: "high" | "low" }
export interface UiState {
  screen: Screen; progress: number; hull: number; maxHull: number; shield: number; maxShield: number;
  missiles: number; maxMissiles: number; boost: number;
  aircraftId: AircraftId;
  missionId: number; step: number; totalSteps: number;
  objective: string; detail: string; radio: { who: string; text: string } | null; boss: number | null; bossLabel: string;
  cine: string | null; score: number; kills: number; time: number; accuracy: number; rank: string; best: number; phase: number; speed: number; alt: number;
  boosting: boolean; terrainWarn: boolean; mapOpen: boolean; deathTitle: string; deathReason: string;
  campaign: CampaignSave; mp: MpState; incoming: boolean;
}
type Kind = "fighter" | "node" | "core" | "turret" | "reactor" | "rival";
export interface Unit {
  kind: Kind; label: string; obj: THREE.Object3D; pos: THREE.Vector3; vel: THREE.Vector3; r: number; hp: number; max: number; alive: boolean; shielded: boolean;
  head?: THREE.Object3D; cd: number; burst: number; fwd: THREE.Vector3; mode: number; modeT: number; away: THREE.Vector3; trail?: Ribbon; relay?: Relay; flash: number; speed: number;
}
interface Relay { group: THREE.Group; rings: THREE.Mesh[]; core: Unit; nodes: Unit[]; turrets: Unit[]; shield: THREE.Mesh; dead: boolean; woke: boolean; fall: number; pos: THREE.Vector3; name: string }
interface Missile { on: boolean; obj: THREE.Object3D; p: THREE.Vector3; v: THREE.Vector3; target: Unit | null; life: number; ghost: boolean }

const V = () => new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const t1 = V(), t2 = V(), t3 = V(), t4 = V(), q1 = new THREE.Quaternion(), e1 = new THREE.Euler(), mat1 = new THREE.Matrix4();
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
const DIFF = { cadet: { dmg: 0.5, hp: 0.8, n: 2, spread: 1.55 }, pilot: { dmg: 1, hp: 1, n: 3, spread: 1 }, ace: { dmg: 1.55, hp: 1.25, n: 4, spread: 0.65 } };
const KEYS_CAPTURED = new Set(["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab"]);
const BEST = "saltwing-best";

// Base cruise constant kept for initial camera reference
const SPEED_CRUISE = 64;

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    sun: { value: new THREE.Vector3() },
    speed: { value: 0 },
    hurt: { value: 0 },
    asp: { value: 1.7 },
    rays: { value: 1 },
    t: { value: 0 },
    tint: { value: new THREE.Vector3(0.015, 0.005, -0.01) },
  },
  vertexShader: `varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}`,
  fragmentShader: `varying vec2 u;uniform sampler2D tDiffuse;uniform vec3 sun,tint;uniform float speed,hurt,asp,rays,t;
  void main(){vec2 c=u-.5;float r=length(c*vec2(asp,1.))/length(vec2(asp,1.)*.5);
    vec3 col=texture2D(tDiffuse,u).rgb;
    if(speed>.01){vec3 s=vec3(0.);for(int i=0;i<7;i++)s+=texture2D(tDiffuse,.5+c*(1.-float(i)*.011*speed*r)).rgb;col=mix(col,s/7.,smoothstep(.25,.7,r));}
    if(rays>.5&&sun.z>0.){vec2 d=(sun.xy-u)*.075;vec2 p=u;float a=0.,w=1.;for(int i=0;i<12;i++){p+=d;vec3 k=texture2D(tDiffuse,clamp(p,0.,1.)).rgb;a+=smoothstep(.80,1.,min(k.r,k.g*1.12))*w;w*=.9;}
      col+=vec3(1.,.78,.52)*a*.026*sun.z*smoothstep(1.3,.1,length((sun.xy-u)*vec2(asp,1.)));}
    float l=dot(col,vec3(.3,.59,.11));
    col=mix(vec3(l),col,1.1);
    col+=mix(vec3(-.012,.006,.018),tint,smoothstep(.15,.8,l));
    col*=1.-.34*pow(r,2.6);
    col=mix(col,vec3(.75,.09,.03),hurt*.5*smoothstep(.35,1.05,r));
    col+=(fract(sin(dot(u+fract(t),vec2(12.9898,78.233)))*43758.5453)-.5)*.018;
    gl_FragColor=vec4(col,1.);}`,
};

export class Engine {
  aircraft: AircraftSpec = getAircraft(loadSelectedAircraft());
  ui: UiState = {
    screen: "loading", progress: 0,
    hull: this.aircraft.stats.hull, maxHull: this.aircraft.stats.hull,
    shield: this.aircraft.stats.shield, maxShield: this.aircraft.stats.shield,
    missiles: this.aircraft.stats.missiles, maxMissiles: this.aircraft.stats.missiles,
    boost: 100, aircraftId: this.aircraft.id,
    missionId: 0, step: 1, totalSteps: 3,
    objective: "", detail: "", radio: null, boss: null, bossLabel: "",
    cine: null, score: 0, kills: 0, time: 0, accuracy: 0, rank: "", best: Number(readStore(BEST) ?? 0),
    phase: 0, speed: this.aircraft.stats.cruiseSpeed, alt: 120, boosting: false, terrainWarn: false, mapOpen: false,
    deathTitle: "Shot down", deathReason: "Destroyed by hostile fire",
    campaign: loadCampaign(), mp: emptyMp(), incoming: false,
  };
  readonly mp = new Multiplayer(this);
  private listeners = new Set<() => void>();
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  snapshot = () => this.ui;
  set(p: Partial<UiState>) { this.ui = { ...this.ui, ...p }; this.listeners.forEach((f) => f()); }

  renderer!: THREE.WebGLRenderer; scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(62, 1, 1.5, 22000);
  private composer!: EffectComposer; private bloom!: UnrealBloomPass; private grade!: ShaderPass;
  private sun = new THREE.DirectionalLight(0xffdcae, 4.3);
  world!: World; mats!: Mats; private time = { value: 0 }; private skyWarmth = { value: 0 }; private sky!: THREE.Mesh;
  private fx = new Particles(3200); private bolts = new Bolts(260); private debris!: Debris;
  readonly sound = new Sound();

  /* player */
  pos = V(); vel = V(); fwd = new THREE.Vector3(0, 0, -1); speed = SPEED_CRUISE;
  yaw = 0; private pitch = 0; private bank = 0; private yawRate = 0; private pitchRate = 0;
  private ship!: PlayerCraft;
  private hull = this.aircraft.stats.hull; private shield = this.aircraft.stats.shield;
  private boost = 100; private missiles = this.aircraft.stats.missiles; private reload = 0;
  private sinceHit = 9; private gunCd = 0; private side = 1; private roll = 0; private rollDir = 0; private rollCd = 0; private inv = 0; private boosting = false; private boostLock = false;
  private tips: Ribbon[] = []; private camQ = new THREE.Quaternion(); private shake = 0; private hurt = 0; private fov = 62;
  stick = { x: 0, y: 0 }; rawMouse = { x: 0, y: 0 }; usingKeyboardPitch = false;
  hitMark = 0; killMark = 0; aim = V(); hurtDir: number | null = null; hurtT = 0; terrainWarn = false;
  mapOpen = false; hangarOpen = false;
  private shots = 0; private hits = 0; private damage = 0;

  /* world actors & story mission state */
  units: Unit[] = []; private relays: Relay[] = []; private gates: { group: THREE.Group; pos: THREE.Vector3; lamp: THREE.MeshBasicMaterial }[] = []; gate = 0;
  private boss: { group: THREE.Group; pos: THREE.Vector3; turrets: Unit[]; reactors: Unit[]; angle: number; shield: THREE.Mesh; stage: number; dying: number; wave: number } | null = null;
  private shots3: Missile[] = [];
  lockTarget: Unit | null = null; lockT = 0; focus: Unit | null = null;
  missionId = 0; step = 1; phase = 0; private phaseT = 0; private queue: { at: number; who: string; text: string }[] = []; private radioT = 0;
  private cine: { t: number; dur: number; run: (t: number, dt: number) => void; done: () => void } | null = null;
  private slow = 1; private deadT = 0; private difficulty: Difficulty = "pilot"; private runTime = 0;
  private weaponsHot = false;
  settings: Settings; input = { fire: false, missile: false, boost: false, brake: false, touch: false, sx: 0, sy: 0 };
  private keys = new Set<string>(); private mouse = { x: 0, y: 0 }; private last = 0; private uiT = 0; private frameAvg = 16; private scale = 1; private slowT = 0; private padPrev = 0;
  private hctx: CanvasRenderingContext2D;

  constructor(private canvas: HTMLCanvasElement, private hudCanvas: HTMLCanvasElement, settings: Settings) {
    this.settings = settings;
    this.hctx = hudCanvas.getContext("2d")!;
    void this.init().catch((e) => { console.error(e); this.set({ screen: "error" }); });
  }

  private async init() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: "high-performance" });
    const r = this.renderer, high = this.settings.quality === "high";
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.82;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
    installAerialFog();
    this.scene.fog = new THREE.FogExp2(0xaabbcc, FOG);
    this.sky = makeSky(this.time, this.skyWarmth); this.scene.add(this.sky);
    this.world = await buildWorld(high, this.time, (progress) => this.set({ progress }));
    this.scene.add(this.world.group);
    const envScene = new THREE.Scene(); envScene.add(makeSky({ value: 0 }));
    const ground = new THREE.Mesh(new THREE.CircleGeometry(8000, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x35606a, fog: false }));
    ground.position.y = -160; envScene.add(ground);
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(envScene, 0.01, 1, 20000).texture; this.scene.environmentIntensity = 0.75;
    const s = this.sun; s.castShadow = true; s.shadow.mapSize.setScalar(high ? 2048 : 1024);
    Object.assign(s.shadow.camera, { left: -340, right: 340, top: 340, bottom: -340, near: 10, far: 1600 });
    s.shadow.bias = -0.0006; s.shadow.normalBias = 0.6;
    this.scene.add(s, s.target);
    this.mats = makeMaterials();
    this.buildPlayerCraft();
    this.debris = new Debris(this.mats.metal); this.scene.add(this.debris.mesh, this.fx.points, this.bolts.mesh);
    for (let i = 0; i < 18; i++) { const obj = makeMissile(this.mats); obj.visible = false; this.scene.add(obj); this.shots3.push({ on: false, obj, p: V(), v: V(), target: null, life: 0, ghost: false }); }

    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: high ? 4 : 0 });
    this.composer = new EffectComposer(r, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.34, 0.6, 1.15);
    this.composer.addPass(this.bloom); this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader); this.grade.uniforms.rays.value = high ? 1 : 0; this.composer.addPass(this.grade);
    this.resize(); addEventListener("resize", this.resize);
    this.bindInput(); this.placeMenu();
    this.set({ progress: 1, screen: "menu" });
    this.last = performance.now();
    r.setAnimationLoop(this.frame);
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).game = this;
  }

  private buildPlayerCraft() {
    if (this.ship) this.ship.group.removeFromParent();
    for (const t of this.tips) t.dispose();
    this.ship = makePlayer(this.mats, this.aircraft.id);
    this.ship.group.position.copy(this.pos);
    this.ship.group.quaternion.setFromEuler(e1.set(this.pitch, this.yaw, this.bank, "YXZ"));
    this.scene.add(this.ship.group);
    const tc = this.aircraft.tipColor;
    const isNeon = this.aircraft.id === "gemini-neon";
    this.tips = [0, 1].map(() => {
      const t = new Ribbon(46, isNeon ? 0.34 : 0.24, tc, isNeon);
      this.scene.add(t.mesh);
      return t;
    });
  }

  selectAircraft(id: AircraftId) {
    this.sound.click();
    this.aircraft = getAircraft(id);
    saveSelectedAircraft(id);
    this.hull = this.aircraft.stats.hull;
    this.shield = this.aircraft.stats.shield;
    this.missiles = this.aircraft.stats.missiles;
    this.speed = this.aircraft.stats.cruiseSpeed;
    if (this.mats) this.buildPlayerCraft();
    this.set({
      aircraftId: id,
      hull: this.hull,
      maxHull: this.aircraft.stats.hull,
      shield: this.shield,
      maxShield: this.aircraft.stats.shield,
      missiles: this.missiles,
      maxMissiles: this.aircraft.stats.missiles,
    });
  }

  setHangarOpen(open: boolean) {
    this.hangarOpen = open;
  }

  toggleMap() {
    if (this.ui.screen !== "playing" || this.hull <= 0 || this.cine) return;
    this.mapOpen = !this.mapOpen;
    this.sound.click();
    this.keys.clear();
    this.input.fire = false;
    this.last = performance.now();
    this.set({ mapOpen: this.mapOpen });
  }

  getMapData() {
    return {
      gates: this.gates.map((g, i) => ({ x: g.pos.x, z: g.pos.z, cleared: i < this.gate, active: i === this.gate })),
      relays: this.relays.map((r) => ({ x: r.pos.x, z: r.pos.z, name: r.name, dead: r.dead, shielded: r.core.shielded })),
      boss: this.boss && !this.boss.dying ? { x: this.boss.pos.x, z: this.boss.pos.z, angle: this.boss.angle } : null,
      fighters: this.units.filter((u) => (u.kind === "fighter" || u.kind === "rival") && u.alive).map((u) => ({ x: u.pos.x, z: u.pos.z, ace: u.label === "Ace Guard" })),
    };
  }

  private applyMood(missionId: number) {
    const m = MISSIONS[missionId] ?? MISSIONS[0];
    this.sun.color.setHex(m.mood.sunColor);
    this.sun.intensity = m.mood.sunIntensity;
    if (this.renderer) this.renderer.toneMappingExposure = m.mood.exposure;
    this.skyWarmth.value = m.mood.skyWarmth;
    if (this.grade) this.grade.uniforms.tint.value.set(...m.mood.gradeTint);
  }

  /* ================= input ================= */
  private resetControls() {
    this.mouse.x = 0; this.mouse.y = 0;
    this.rawMouse.x = 0; this.rawMouse.y = 0;
    this.stick.x = 0; this.stick.y = 0;
    this.input.fire = false; this.input.boost = false; this.input.brake = false;
  }

  private bindInput() {
    addEventListener("keydown", (e) => {
      const el = e.target as HTMLElement | null;
      if (this.ui.screen !== "playing") {
        if (e.code === "Escape" && this.ui.screen === "paused") this.resume();
        if (e.code === "Escape" && this.ui.screen === "briefing") this.toMenu();
        return;
      }
      if (el?.tagName === "INPUT" && e.code !== "Escape") return;
      if (this.mp.state.menu) { if (e.code === "Escape" && !e.repeat) this.pause(); return; }
      if (KEYS_CAPTURED.has(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === "KeyM") return this.toggleMap();
      if (e.code === "Escape") { if (this.mapOpen) return this.toggleMap(); return this.pause(); }
      if (e.code === "KeyP") return this.pause();
      if (this.mapOpen) return;
      if (this.cine && ["Space", "Enter"].includes(e.code)) return this.skip();
      if (e.code === "KeyA") this.dodge(1);
      if (e.code === "KeyD") this.dodge(-1);
      if (e.code === "KeyF") this.launch();
    });
    addEventListener("keyup", (e) => this.keys.delete(e.code));
    addEventListener("blur", () => { this.keys.clear(); this.input.fire = false; if (this.ui.screen === "playing" && !this.mapOpen && !this.mp.state.menu) this.pause(); });
    const c = this.hudCanvas;
    c.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") return;
      this.input.touch = false;
      // Wider mouse steering circle for calm, precise, low-sensitivity control
      const k = Math.min(innerWidth, innerHeight) * 0.56;
      this.mouse.x = clamp((e.clientX - innerWidth / 2) / k, -1, 1);
      this.mouse.y = clamp((e.clientY - innerHeight / 2) / k, -1, 1);
      this.rawMouse.x = this.mouse.x;
      this.rawMouse.y = this.mouse.y;
    });
    c.addEventListener("pointerdown", (e) => {
      if (this.mapOpen) return this.toggleMap();
      if (this.cine) return this.skip();
      if (e.pointerType === "touch") { this.input.touch = true; return; }
      if (this.flying && innerWidth >= 640 && e.button === 0) {
        const r = 74, cx = innerWidth - 36 - r, cy = 76 + r;
        if (Math.hypot(e.clientX - cx, e.clientY - cy) <= r + 14) {
          this.toggleMap();
          return;
        }
      }
      if (e.button === 0) this.input.fire = true;
      if (e.button === 2) this.launch();
    });
    addEventListener("pointerup", (e) => { if (e.pointerType !== "touch" && e.button === 0) this.input.fire = false; });
    c.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  private readStick() {
    const k = this.keys;
    const kx = (k.has("ArrowRight") ? 1 : 0) - (k.has("ArrowLeft") ? 1 : 0);
    const ky = (k.has("ArrowDown") ? 1 : 0) - (k.has("ArrowUp") ? 1 : 0);
    let x = kx, y = ky;
    this.usingKeyboardPitch = ky !== 0;
    let boost = k.has("ShiftLeft") || k.has("ShiftRight") || k.has("KeyW") || this.input.boost;
    let fire = this.input.fire || k.has("Space");
    if (!x && !y) {
      if (this.input.touch) { x = this.input.sx; y = this.input.sy; this.usingKeyboardPitch = true; }
      else { x = this.mouse.x; y = this.mouse.y; }
    }
    let brake = k.has("KeyS") || this.input.brake;
    const pad = navigator.getGamepads?.()[0];
    if (pad) {
      const [px, py] = pad.axes, b = (i: number) => !!pad.buttons[i]?.pressed;
      if (Math.hypot(px, py) > 0.14) { x = px; y = py; this.usingKeyboardPitch = true; }
      fire ||= b(7); boost ||= b(0); brake ||= b(6);
      const now = (b(2) ? 1 : 0) | (b(4) ? 2 : 0) | (b(5) ? 4 : 0) | (b(9) ? 8 : 0), edge = now & ~this.padPrev; this.padPrev = now;
      if (edge & 1) this.launch(); if (edge & 2) this.dodge(1); if (edge & 4) this.dodge(-1); if (edge & 8) this.pause();
    }
    // Generous center deadzone (0.13) keeps aircraft rock-steady during small cursor drift
    const dead = (v: number) => Math.sign(v) * Math.max(0, Math.abs(v) - 0.13) / 0.87;
    this.stick.x = clamp(dead(x), -1, 1);
    this.stick.y = clamp(dead(y), -1, 1);
    return { fire, boost, brake };
  }

  dodge(dir: number) {
    if (this.roll > 0 || this.rollCd > 0 || this.cine || this.hull <= 0 || this.mapOpen) return;
    this.roll = 0.62; this.rollDir = dir; this.rollCd = 1.15; this.inv = Math.max(this.inv, 0.55); this.sound.whoosh();
  }
  launch() {
    if (this.cine || this.hull <= 0 || !this.weaponsHot || this.missiles < 1 || this.mapOpen) return;
    const m = this.shots3.find((s) => !s.on); if (!m) return;
    this.missiles--; this.side *= -1;
    const [rx, ry, rz] = this.ship.railOffset;
    m.on = true; m.ghost = false; m.life = 6; m.target = this.lockT >= 1 ? this.lockTarget : null; m.obj.visible = true;
    m.p.copy(this.local(rx * this.side, ry, rz)); m.v.copy(this.vel).addScaledVector(UP, -14).addScaledVector(this.fwd, 60);
    this.mp.onMissile(m.p, m.v, m.target); this.sound.missile();
  }

  /* ================= screens ================= */
  private placeMenu() {
    this.clearActors(); this.phase = 0; this.hull = this.aircraft.stats.hull; this.shield = this.aircraft.stats.shield;
    this.sound.intensity = 0; this.terrainWarn = false; this.mapOpen = false;
    this.applyMood(0);
    this.pos.set(900, 190, 2700); this.yaw = 0.5; this.pitch = 0; this.bank = 0; this.speed = this.aircraft.stats.cruiseSpeed;
    this.tips.forEach((t) => t.reset());
    this.ship.group.visible = true;
  }
  toMenu() {
    this.mp.leave(); this.cine = null; this.hangarOpen = false; this.mapOpen = false; this.placeMenu(); this.sound.suspend(false);
    this.set({ screen: "menu", radio: null, cine: null, boss: null, terrainWarn: false, mapOpen: false, campaign: loadCampaign() });
  }
  /* ================= online dogfight ================= */
  /** Unit standing in for the local ship, so rivals' missiles can home on it. */
  private self: Unit | null = null;
  get untouchable() { return this.inv > 0 || this.hull <= 0; }
  showLobby() {
    this.cine = null; this.hangarOpen = false; this.mapOpen = false; this.placeMenu(); this.resetControls();
    this.set({ screen: "lobby", radio: null, cine: null, boss: null, terrainWarn: false, mapOpen: false, incoming: false });
  }
  enterDogfight() {
    this.cine = null; this.hangarOpen = false; this.mapOpen = false; this.difficulty = "pilot"; this.weaponsHot = true;
    this.sound.start(); this.sound.volumes(this.settings.volume, this.settings.music); this.sound.intensity = 2;
    this.clearActors(); this.applyMood(1); this.shots = this.hits = this.damage = this.runTime = 0;
    this.self = { kind: "rival", label: "", obj: this.ship.group, pos: this.pos, vel: this.vel, r: 6, hp: 1, max: 1, alive: true, shielded: false, cd: 0, burst: 0, fwd: this.fwd, mode: 0, modeT: 0, away: V(), flash: 0, speed: 0 };
    const st = this.aircraft.stats;
    this.set({ screen: "playing", radio: null, cine: null, boss: null, score: 0, kills: 0, mapOpen: false, maxHull: st.hull, maxShield: st.shield, maxMissiles: st.missiles });
  }
  leaveDogfight() { this.sound.kill(); this.showLobby(); }
  spawnAt(x: number, z: number, yaw: number) {
    const st = this.aircraft.stats;
    this.yaw = yaw; this.pitch = this.bank = this.roll = this.yawRate = this.pitchRate = 0; this.speed = st.cruiseSpeed;
    // clear the terrain here and along the first few seconds of flight
    let y = 240; for (let d = 0; d <= 600; d += 150) y = Math.max(y, this.ground(x - Math.sin(yaw) * d, z - Math.cos(yaw) * d, 120) + 60);
    this.pos.set(x, y, z); this.hull = st.hull; this.shield = st.shield; this.missiles = st.missiles; this.boost = 100;
    this.inv = 2.5; this.deadT = 0; this.slow = 1; this.hurt = 0; this.lockTarget = this.focus = null; this.lockT = 0;
    this.ship.group.visible = true; this.tips.forEach((t) => t.reset()); this.camQ.setFromEuler(e1.set(0, yaw, 0, "YXZ"));
  }
  addRival(name: string, obj: THREE.Object3D) { const u = this.unit("rival", name, obj, 9, 100); u.alive = false; return u; }
  flightState() {
    const q = this.ship.group.quaternion, st = this.aircraft.stats;
    return [this.pos.x, this.pos.y, this.pos.z, q.x, q.y, q.z, q.w, this.vel.x, this.vel.y, this.vel.z, this.hull + this.shield, st.hull + st.shield, (this.hull > 0 ? 1 : 0) | (this.boosting ? 2 : 0)];
  }
  rivalShot(p: THREE.Vector3, v: THREE.Vector3) { this.bolts.fire(p, v, 1.4, 0, false, true); this.sound.enemyGun(p.distanceTo(this.pos)); }
  rivalMissile(p: THREE.Vector3, v: THREE.Vector3, target: Unit | "me" | null) {
    const m = this.shots3.find((s) => !s.on); if (!m) return;
    m.on = true; m.ghost = true; m.life = 6; m.p.copy(p); m.v.copy(v); m.target = target === "me" ? this.self : target; m.obj.visible = true;
    if (target === "me") this.sound.lock();
  }
  takeRivalHit(d: number, from?: THREE.Vector3) { this.hurtPlayer(d, from); }
  blowUp(u: Unit) {
    this.fx.explode(u.pos, 3, u.vel); this.debris.burst(u.pos, u.vel, 14, 1.6); this.sound.boom(1.1, u.pos.distanceTo(this.pos));
    if (this.lockTarget === u) { this.lockTarget = null; this.lockT = 0; }
  }
  confirmKill() { this.killMark = 1; this.sound.kill(); this.hull = this.hull > 0 ? Math.min(this.aircraft.stats.hull, this.hull + 25) : 0; }

  openBriefing(missionId: number) {
    this.sound.click(); this.hangarOpen = false; this.mapOpen = false;
    this.missionId = clamp(missionId, 0, MISSIONS.length - 1);
    this.applyMood(this.missionId);
    this.set({ screen: "briefing", missionId: this.missionId, radio: null, cine: null, boss: null, mapOpen: false });
  }
  startMission(d: Difficulty, missionId = this.missionId) {
    this.missionId = clamp(missionId, 0, MISSIONS.length - 1);
    this.difficulty = d; this.hangarOpen = false; this.mapOpen = false;
    this.sound.start(); this.sound.volumes(this.settings.volume, this.settings.music);
    this.clearActors(); this.resetControls();
    this.applyMood(this.missionId);
    this.shots = this.hits = this.damage = this.runTime = 0;
    this.ui.score = 0; this.ui.kills = 0;
    this.setupMissionWorld(this.missionId);
    this.enterStep(1, false);
    this.set({
      screen: "playing", missionId: this.missionId, mapOpen: false,
      totalSteps: MISSIONS[this.missionId].objectives.length,
      maxHull: this.aircraft.stats.hull, maxShield: this.aircraft.stats.shield, maxMissiles: this.aircraft.stats.missiles,
    });
  }
  nextMission() {
    const next = this.missionId + 1;
    if (next < MISSIONS.length) this.openBriefing(next);
    else this.toMenu();
  }
  retry() {
    this.sound.suspend(false); this.mapOpen = false;
    this.resetControls();
    this.enterStep(this.step, true);
    this.set({ screen: "playing", mapOpen: false });
  }
  pause() {
    if (this.mp.active) { this.keys.clear(); this.input.fire = false; if (this.mapOpen) this.toggleMap(); this.mp.setMenu(!this.mp.state.menu); return; }
    if (this.ui.screen !== "playing" || this.hull <= 0) return; this.mapOpen = false; this.keys.clear(); this.input.fire = false; this.sound.suspend(true); this.set({ screen: "paused", mapOpen: false });
  }
  resume() { this.sound.suspend(false); this.mapOpen = false; this.resetControls(); this.last = performance.now(); this.set({ screen: "playing", mapOpen: false }); }
  skip() { if (this.cine && this.cine.t > 0.5) this.cine.t = this.cine.dur; }
  apply(s: Settings) { this.settings = s; this.sound.volumes(s.volume, s.music); }

  /* ================= story mission builder ================= */
  private clearActors() {
    for (const u of this.units) if (u.kind === "fighter") { u.obj.removeFromParent(); u.trail?.dispose(); }
    this.units = []; for (const r of this.relays) r.group.removeFromParent(); this.relays = [];
    for (const g of this.gates) g.group.removeFromParent(); this.gates = [];
    this.boss?.group.removeFromParent(); this.boss = null;
    this.bolts.clear(); this.fx.clear(); for (const m of this.shots3) { m.on = false; m.obj.visible = false; }
    this.lockTarget = this.focus = null; this.queue = []; this.slow = 1; this.cine = null; this.terrainWarn = false;
  }
  private say(at: number, who: string, text: string) { this.queue.push({ at: this.phaseT + at, who, text }); }

  private setupMissionWorld(id: number) {
    if (id === 0) {
      // Chapter I: single Listening Relay Alpha
      this.addRelay(RELAY_SITES[0][0], RELAY_SITES[0][1], "Listening Relay Alpha", 2);
    } else if (id === 1) {
      // Chapter II: all 3 Storm Relays
      this.addRelay(RELAY_SITES[0][0], RELAY_SITES[0][1], "Relay Alpha", 2);
      this.addRelay(RELAY_SITES[1][0], RELAY_SITES[1][1], "Relay Bravo", 2);
      this.addRelay(RELAY_SITES[2][0], RELAY_SITES[2][1], "Relay Charlie", 2);
    } else if (id === 2) {
      // Chapter III: heavy 4-turret Flak Spire at North Reef
      this.addRelay(RELAY_SITES[2][0], RELAY_SITES[2][1], "Flak Spire", 4);
    } else if (id === 3) {
      // Chapter IV: Dreadnought Colossus immediately overhead
      this.buildBoss();
    }
  }

  private enterStep(step: number, retry: boolean) {
    this.step = step; this.phase = step; this.phaseT = 0; this.queue = []; this.slow = 1; this.deadT = 0; this.cine = null; this.terrainWarn = false;
    for (const u of this.units) if (u.kind === "fighter") { u.obj.removeFromParent(); u.trail?.dispose(); }
    this.units = this.units.filter((u) => u.kind !== "fighter");
    this.bolts.clear(); this.hurt = 0;
    const st = this.aircraft.stats;
    this.ship.group.visible = true; this.missiles = st.missiles; this.boost = 100; this.shield = st.shield;
    this.lockTarget = this.focus = null; this.lockT = 0;
    this.hull = retry ? st.hull : step === 1 ? st.hull : Math.min(st.hull, this.hull + Math.round(st.hull * 0.35));
    this.resetControls();

    const id = this.missionId;
    const m = MISSIONS[id];
    const placeShip = (x: number, y: number, z: number, yaw: number) => {
      this.pos.set(x, Math.max(y, this.ground(x, z, 120) + 65), z);
      this.yaw = yaw; this.pitch = 0; this.speed = st.cruiseSpeed; this.bank = 0; this.roll = 0;
      this.tips.forEach((t) => t.reset());
      this.camQ.setFromEuler(e1.set(0, this.yaw, 0, "YXZ"));
    };

    /* ---- CHAPTER I: FIRST LIGHT ---- */
    if (id === 0) {
      if (step === 1) {
        this.weaponsHot = false;
        placeShip(-60, 108, 3950, -0.02);
        this.buildGates(6, 2980, 345);
        this.sound.intensity = 1;
        this.set({ step, objective: "Fly the radar corridor", detail: "Pass through 6 red canyon beacon gates" });
        if (!retry) this.introCine(m.cineTitle);
        this.say(retry ? 0.5 : 5.4, "Maren", "Saltwing, you're over the Southern Shoals. Keep it steady through the red beacons and stay under their radar.");
        this.say(retry ? 6.5 : 12.5, "Maren", "Cruise slow through tight turns—hold Shift or W when you want to boost. Watch the cliff walls.");
      } else if (step === 2) {
        this.weaponsHot = true;
        this.gates.forEach((g) => g.group.removeFromParent()); this.gates = [];
        if (retry) placeShip(0, 190, 1300, 0);
        this.sound.intensity = 2;
        this.set({ step, objective: "Scatter the scout patrol", detail: "Shoot down the coastal interceptors" });
        this.say(0.4, "Ives", "Scout wing spotted us exiting the canyon! Weapons hot, Saltwing.");
        this.say(6, "Maren", "Hold your sight near an interceptor to lock a missile, then right-click or press F.");
        for (let i = 0; i < DIFF[this.difficulty].n + 1; i++)
          this.spawnFighter(this.ahead(860 + i * 95, (i - 1.5) * 155, 60 + i * 22));
      } else if (step === 3) {
        this.weaponsHot = true;
        if (retry) { placeShip(-950, 190, 950, 0.7); for (const r of this.relays) r.woke = r.dead; }
        this.sound.intensity = 2;
        this.set({ step, objective: "Destroy Listening Relay Alpha", detail: "Break the 3 shield pylons, then shatter the core" });
        this.say(0.8, "Maren", "Listening Relay Alpha is due west. Break all three glowing pylons around the mast to drop its core shield.");
      }
    }

    /* ---- CHAPTER II: BROKEN SIGNAL ---- */
    if (id === 1) {
      this.weaponsHot = true;
      if (step === 1) {
        if (retry || step === 1) {
          placeShip(0, 230, 1350, 0.15);
          for (const r of this.relays) r.woke = r.dead;
        }
        this.sound.intensity = 2;
        const left = this.relays.filter((r) => !r.dead).length;
        this.set({ step, objective: "Silence the three storm relays", detail: `${3 - left} of 3 relays destroyed` });
        if (!retry) this.introCine(m.cineTitle);
        this.say(retry ? 0.5 : 5.4, "Maren", "Three storm relays are jamming the entire strait. Strike Alpha, Bravo, and Charlie in any order.");
        this.say(retry ? 6.5 : 12.2, "Ives", "Each fortress scrambles fighters when you get close. Strip the 3 pylons first, then hit the core.");
      } else if (step === 2) {
        if (retry) placeShip(0, 260, -600, 0);
        this.sound.intensity = 3;
        this.set({ step, objective: "Clear the QRF wing", detail: "Eliminate the remaining interceptors" });
        this.say(0.4, "Ives", "All three towers are down! Enemy quick-reaction interceptors are converging on your tail!");
        const cur = this.units.filter((u) => u.kind === "fighter" && u.alive).length;
        const need = Math.max(0, DIFF[this.difficulty].n + 1 - cur);
        for (let i = 0; i < need; i++) this.spawnFighter(this.ahead(850 + i * 90, (i - 1) * 160, 80 + i * 20));
      }
    }

    /* ---- CHAPTER III: IRON CURTAIN ---- */
    if (id === 2) {
      if (step === 1) {
        this.weaponsHot = false;
        placeShip(-40, 115, 3650, -0.02);
        this.buildGates(4, 2850, 380);
        this.sound.intensity = 1;
        this.set({ step, objective: "Dusk approach corridor", detail: "Thread 4 canyon beacons to ambush the vanguard" });
        if (!retry) this.introCine(m.cineTitle);
        this.say(retry ? 0.5 : 5.4, "Maren", "Sun's dropping fast over Red Cliff Narrows. Thread the four approach beacons so we hit their vanguard blind.");
      } else if (step === 2) {
        this.weaponsHot = true;
        this.gates.forEach((g) => g.group.removeFromParent()); this.gates = [];
        if (retry) placeShip(0, 220, 950, 0);
        this.sound.intensity = 2;
        this.set({ step, objective: "Break the vanguard", detail: "Destroy the heavy interceptor squadron" });
        this.say(0.4, "Ives", "Ambush sprung! Five heavy interceptors breaking formation right in front of you!");
        for (let i = 0; i < DIFF[this.difficulty].n + 2; i++)
          this.spawnFighter(this.ahead(860 + i * 85, (i - 2) * 145, 55 + i * 22), 1.15);
      } else if (step === 3) {
        this.weaponsHot = true;
        if (retry) { placeShip(-150, 240, -1100, 0.12); for (const r of this.relays) r.woke = r.dead; }
        this.sound.intensity = 3;
        this.set({ step, objective: "Crack the Flak Spire & Ace Guard", detail: "Destroy the spire core and all Ace interceptors" });
        this.say(0.6, "Maren", "North Reef's Flak Spire is blocking the bay. It's loaded with four flak turrets and an Ace flight—stay sharp!");
        for (let i = 0; i < DIFF[this.difficulty].n + 1; i++)
          this.spawnFighter(V().set(RELAY_SITES[2][0] + (i - 1.5) * 180, 270 + i * 25, RELAY_SITES[2][1] + 320), 1.25);
      }
    }

    /* ---- CHAPTER IV: FALL OF THE COLOSSUS ---- */
    if (id === 3) {
      this.weaponsHot = true;
      if (step === 1) {
        placeShip(520, 440, 2100, 0.25);
        this.sound.intensity = 2;
        this.set({ step, objective: "Break the escort screen", detail: "Shoot down the Colossus escort interceptors", boss: null });
        if (!retry) this.bossCine(m.cineTitle);
        this.say(retry ? 0.5 : 6.8, "Maren", "There she is—the Colossus. Her escort flight is moving to intercept. Clear the sky first!");
        for (let i = 0; i < DIFF[this.difficulty].n + 1; i++)
          this.spawnFighter(V().set(250 + (i - 1.5) * 180, 480 + i * 25, 1100 + i * 80));
      } else if (step === 2) {
        if (retry) {
          placeShip(480, 460, 1200, 0.35);
          if (!this.boss) this.buildBoss();
        }
        this.sound.intensity = 3;
        this.set({ step, objective: "Strip the Colossus guns", detail: "Destroy all 8 gun batteries", boss: 1, bossLabel: "Colossus · Gun Batteries" });
        this.say(0.4, "Ives", "Escort's gone! Move in on the Colossus and knock out all eight deck and belly gun turrets!");
      } else if (step === 3) {
        if (retry) placeShip(480, 520, 900, 0.35);
        this.sound.intensity = 3;
        if (this.boss) {
          this.boss.stage = 2;
          this.boss.turrets.forEach((t) => { t.alive = false; t.head!.visible = false; });
          this.boss.reactors.forEach((r) => (r.shielded = false));
        }
        this.set({ step, objective: "Destroy the three reactors", detail: "3 reactors remaining", boss: 1, bossLabel: "Colossus · Exposed Reactors" });
        this.say(0.3, "Ives", "All guns are dark and the reactor shields just collapsed! Hit the belly core and both flank cores!");
      }
    }
  }

  private introCine(title: string) {
    this.set({ cine: title });
    this.cine = {
      t: 0, dur: 5.0,
      run: (t) => {
        const k = t / 5.0, e = k * k * (3 - 2 * k);
        const from = t1.set(lerp(34, 0, e), lerp(-3, 8.8, e), lerp(-46, 27, e));
        from.x += Math.sin(k * Math.PI) * 22;
        this.camera.position.copy(this.pos).add(from);
        this.camera.up.set(0, 1, 0);
        this.camera.lookAt(t2.copy(this.pos).add(t3.set(0, 1.5 * e, -90 * e * e)));
        this.camera.fov = lerp(38, 62, e);
      },
      done: () => { this.resetControls(); this.camQ.copy(this.camera.quaternion); },
    };
  }

  private bossCine(title: string) {
    const b = this.boss!;
    this.set({ cine: title });
    this.cine = {
      t: 0, dur: 6.2,
      run: (t) => {
        const k = t / 6.2;
        b.group.localToWorld(t1.set(lerp(-250, -120, k), lerp(-70, 30, k), lerp(-520, -330, k)));
        this.camera.position.copy(t1);
        this.camera.position.y = Math.max(this.camera.position.y, this.world.heightAt(t1.x, t1.z) + 15);
        this.camera.up.set(0, 1, 0);
        this.camera.lookAt(b.group.localToWorld(t2.set(0, 20, lerp(-160, -40, k))));
        this.camera.fov = lerp(40, 58, k);
        this.shake = Math.max(this.shake, 0.15);
      },
      done: () => {
        this.resetControls();
        this.yaw = Math.atan2(-(b.pos.x - this.pos.x), -(b.pos.z - this.pos.z));
        this.pitch = 0.04; this.inv = 2;
        this.camQ.setFromEuler(e1.set(this.pitch, this.yaw, 0, "YXZ"));
      },
    };
    this.sound.boom(1, 200);
  }

  private ground(x: number, z: number, r: number) { let m = 0; for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) m = Math.max(m, this.world.heightAt(x + (i * r) / 2, z + (j * r) / 2)); return m; }
  private ahead(d: number, side: number, up: number) {
    const p = V().copy(this.pos).addScaledVector(this.fwd, d); p.x += -this.fwd.z * side; p.z += this.fwd.x * side; p.y = Math.max(this.pos.y + up, this.ground(p.x, p.z, 160) + 95); return p;
  }

  private buildGates(count: number, startZ: number, spacing: number) {
    this.gates.forEach((g) => g.group.removeFromParent()); this.gates = []; this.gate = 0;
    for (let i = 0; i < count; i++) {
      const z = startZ - i * spacing, best = canyonX(z);
      const { group, lamp } = makeGate(this.mats), pos = V().set(best, 68 + (i % 3) * 18, z);
      group.position.copy(pos); const pv = i ? this.gates[i - 1].pos : t1.set(0, 120, startZ + 600); group.lookAt(t2.set(pv.x, pos.y, pv.z));
      this.scene.add(group); this.gates.push({ group, pos, lamp });
    }
  }

  private unit(kind: Kind, label: string, obj: THREE.Object3D, r: number, hp: number, extra: Partial<Unit> = {}): Unit {
    const h = hp * DIFF[this.difficulty].hp;
    const u: Unit = { kind, label, obj, pos: V(), vel: V(), r, hp: h, max: h, alive: true, shielded: false, cd: 1.1 + Math.random() * 2, burst: 0, fwd: new THREE.Vector3(0, 0, 1), mode: 0, modeT: 0, away: V(), flash: 0, speed: 74, ...extra };
    obj.getWorldPosition(u.pos); this.units.push(u); return u;
  }

  private fighterProto?: THREE.Group;
  private spawnFighter(p: THREE.Vector3, hpScale = 1) {
    this.fighterProto ??= makeFighter(this.mats);
    const o = this.fighterProto.clone(); o.position.copy(p); this.scene.add(o);
    const u = this.unit("fighter", hpScale > 1.2 ? "Ace Guard" : "Interceptor", o, 9.5, 44 * hpScale, { speed: 68 + Math.random() * 18 });
    u.fwd.copy(this.pos).sub(p).normalize(); u.trail = new Ribbon(30, 0.3, [0.95, 1.05, 0.3], true); this.scene.add(u.trail.mesh);
  }

  private addRelay(x: number, z: number, name: string, turretCount: number) {
    const m = makeRelay(this.mats); m.group.position.set(x, 0, z); this.scene.add(m.group); m.group.updateMatrixWorld(true);
    const shield = new THREE.Mesh(new THREE.SphereGeometry(21, 32, 20), shieldMaterial()); shield.position.y = 122; m.group.add(shield);
    const r: Relay = { group: m.group, rings: m.rings, shield, dead: false, woke: false, fall: 0, pos: V().set(x, 122, z), nodes: [], turrets: [], core: null!, name };
    r.core = this.unit("core", `${name} core`, m.core, 14, 300, { shielded: true, relay: r });
    r.nodes = m.nodes.map((n) => this.unit("node", "Shield pylon", n, 10.5, 80, { relay: r }));
    const angles = turretCount === 4 ? [0.4, 1.97, 3.54, 5.11] : [0.4, 3.54];
    r.turrets = angles.map((a) => {
      const t = makeTurret(this.mats, 1.25); t.group.position.set(Math.cos(a) * 36, 21, Math.sin(a) * 36); m.group.add(t.group); t.group.updateMatrixWorld(true);
      return this.unit("turret", "Flak turret", t.group, 9.5, 85, { head: t.head, relay: r });
    });
    this.relays.push(r);
  }

  private buildBoss() {
    const d = makeDreadnought(this.mats), pos = V().set(0, 580, -850); d.group.position.copy(pos); this.scene.add(d.group);
    const shield = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), shieldMaterial()); shield.visible = false; d.group.add(shield);
    d.group.updateMatrixWorld(true);
    const turrets = d.turretSpots.map(([x, y, z, under]) => {
      const t = makeTurret(this.mats, 1.9); t.group.position.set(x, y, z); if (under) t.group.rotation.z = Math.PI; d.group.add(t.group); t.group.updateMatrixWorld(true);
      return this.unit("turret", "Colossus gun", t.group, 14.5, 115, { head: t.head });
    });
    const reactors = d.reactors.map(([x, y, z]) => {
      const o = makeReactor(this.mats); o.position.set(x, y, z); const sh = new THREE.Mesh(new THREE.SphereGeometry(19, 28, 18), shieldMaterial()); sh.name = "shield"; o.add(sh); d.group.add(o); o.updateMatrixWorld(true);
      return this.unit("reactor", "Reactor", o, 17, 390, { shielded: true });
    });
    this.boss = { group: d.group, pos, turrets, reactors, angle: Math.PI, shield, stage: 1, dying: 0, wave: 18 };
  }

  /** Objective positions for the HUD. */
  markers(): { p: THREE.Vector3; label: string }[] {
    if (this.gates.length && this.gates[this.gate]) {
      return [{ p: this.gates[this.gate].pos, label: `Gate ${this.gate + 1}/${this.gates.length}` }];
    }
    const relayMarkers = this.relays.flatMap((r) => (r.dead || r.pos.distanceTo(this.pos) < 750 ? [] : [{ p: r.pos, label: r.name }]));
    if (relayMarkers.length && (this.missionId === 1 || (this.missionId === 0 && this.step === 3) || (this.missionId === 2 && this.step === 3))) {
      return relayMarkers;
    }
    if (this.missionId === 3 && this.boss && !this.boss.dying && this.step >= 2 && this.boss.pos.distanceTo(this.pos) > 850) {
      return [{ p: this.boss.pos, label: "Colossus" }];
    }
    return [];
  }

  private direct(dt: number) {
    this.phaseT += dt; this.runTime += dt;
    if (this.queue.length && this.phaseT >= this.queue[0].at && !this.cine) {
      const m = this.queue.shift()!; this.sound.radio(); this.radioT = 2.6 + m.text.length * 0.045; this.set({ radio: { who: m.who, text: m.text } });
    } else if (this.radioT > 0 && (this.radioT -= dt) <= 0) this.set({ radio: null });

    const fighters = this.units.filter((u) => u.kind === "fighter" && u.alive).length;
    const id = this.missionId;

    // Gate progress helper
    if (this.gates.length) {
      const g = this.gates[this.gate];
      if (g) {
        this.gates.forEach((x, i) => {
          const on = i === this.gate;
          x.lamp.color.setRGB(on ? 7 : 0.5, on ? 1.7 + Math.sin(this.time.value * 6) * 0.6 : 0.4, on ? 0.4 : 0.35);
        });
        const d = this.pos.distanceTo(g.pos);
        if (d < 52 || (this.pos.z < g.pos.z - 65 && Math.abs(this.pos.x - g.pos.x) < 900)) {
          if (d < 52) { this.sound.gate(); this.ui.score += 150; this.boost = Math.min(100, this.boost + 30); g.lamp.color.setRGB(0.6, 3, 2); }
          this.gate++;
          this.ui.detail = `${Math.min(this.gate, this.gates.length)} of ${this.gates.length} gates cleared`;
        }
      } else {
        this.enterStep(2, false);
      }
    }

    // Chapter-specific step logic
    if (id === 0) {
      if (this.step === 2) {
        this.ui.detail = `${fighters} scout interceptor${fighters === 1 ? "" : "s"} left`;
        if (!fighters && this.phaseT > 1.8) this.enterStep(3, false);
      } else if (this.step === 3) {
        const r = this.relays[0];
        if (r && !r.woke && r.pos.distanceTo(this.pos) < 1300) {
          r.woke = true;
          this.spawnFighter(V().set(r.pos.x - 160, 260, r.pos.z - 220));
          this.spawnFighter(V().set(r.pos.x + 160, 290, r.pos.z - 220));
        }
        const pylons = r ? r.nodes.filter((n) => n.alive).length : 0;
        this.ui.detail = r?.dead ? "Relay collapsing..." : pylons > 0 ? `${pylons} shield pylon${pylons === 1 ? "" : "s"} left` : "Shield down — destroy the core!";
        if (r?.dead && r.fall > 3.2) this.completeMission();
      }
    } else if (id === 1) {
      if (this.step === 1) {
        const left = this.relays.filter((r) => !r.dead).length;
        this.ui.detail = `${3 - left} of 3 storm relays destroyed`;
        for (const r of this.relays) {
          if (!r.woke && r.pos.distanceTo(this.pos) < 1350) {
            r.woke = true;
            for (let i = 0; i < DIFF[this.difficulty].n - 1; i++) {
              this.spawnFighter(V().set(r.pos.x + (i - 1) * 160, 260 + i * 30, r.pos.z - 260));
            }
          }
        }
        if (!left && !this.relays.some((r) => r.fall > 0 && r.fall < 3.2)) this.enterStep(2, false);
      } else if (this.step === 2) {
        this.ui.detail = `${fighters} QRF interceptor${fighters === 1 ? "" : "s"} left`;
        if (!fighters && this.phaseT > 1.8) this.completeMission();
      }
    } else if (id === 2) {
      if (this.step === 2) {
        this.ui.detail = `${fighters} vanguard interceptor${fighters === 1 ? "" : "s"} left`;
        if (!fighters && this.phaseT > 1.8) this.enterStep(3, false);
      } else if (this.step === 3) {
        const r = this.relays[0];
        const spireUp = r && !r.dead;
        const parts: string[] = [];
        if (spireUp) parts.push(r.core.shielded ? `${r.nodes.filter((n) => n.alive).length} pylons` : "Spire core exposed");
        if (fighters > 0) parts.push(`${fighters} Ace${fighters === 1 ? "" : "s"}`);
        this.ui.detail = parts.length ? parts.join(" · ") : "Harbor approach clear!";
        if (!spireUp && fighters === 0 && r && r.fall > 2.8) this.completeMission();
      }
    } else if (id === 3 && this.boss) {
      this.runBoss(dt, fighters);
    }

    // Relay animations and collapse
    for (const r of this.relays) {
      const t = this.time.value;
      r.rings[0].rotation.set(Math.PI / 2 + Math.sin(t * 0.7) * 0.5, t * 0.9, 0);
      r.rings[1].rotation.set(t * 1.3, 0.6, t * 0.5);
      const sm = r.shield.material as THREE.ShaderMaterial; sm.uniforms.t.value = t; sm.uniforms.hit.value = r.core.flash;
      if (r.core.shielded && !r.nodes.some((n) => n.alive)) {
        r.core.shielded = false;
        this.say(0, "Ives", "Shield's down! Put everything into the core.");
        this.sound.boom(0.6, 100);
      }
      r.shield.visible = r.core.shielded && !r.dead;
      if (r.dead) {
        r.fall += dt; const g = r.group;
        g.rotation.z = Math.min(1.2, r.fall ** 2 * 0.045);
        g.position.y = -(r.fall ** 2) * 2.4;
        if (g.position.y < -260) g.visible = false;
        else if (Math.random() < dt * 9) {
          t1.set((Math.random() - 0.5) * 60, 20 + Math.random() * 90, (Math.random() - 0.5) * 60);
          g.localToWorld(t1);
          if (t1.y > 0) this.fx.explode(t1, 2.6); else this.fx.splash(t1.setY(0), 5);
        }
      }
    }
  }

  private runBoss(dt: number, fighters: number) {
    const b = this.boss!, g = b.group;
    if (!b.dying) {
      b.angle += dt * 0.022; const R = 950;
      b.pos.set(Math.sin(b.angle) * R, 580 + Math.sin(this.phaseT * 0.15) * 22, Math.cos(b.angle) * R + 100);
      g.position.copy(b.pos); g.rotation.set(0, b.angle - Math.PI / 2, Math.sin(this.phaseT * 0.2) * 0.02);
      const tl = b.turrets.filter((t) => t.alive), rl = b.reactors.filter((t) => t.alive);
      const sum = (a: Unit[], full: Unit[]) => a.reduce((s, u) => s + u.hp, 0) / full.reduce((s, u) => s + u.max, 0);
      for (const u of b.reactors) {
        const s = u.obj.getObjectByName("shield") as THREE.Mesh;
        s.visible = u.shielded && u.alive;
        (s.material as THREE.ShaderMaterial).uniforms.t.value = this.time.value;
        (s.material as THREE.ShaderMaterial).uniforms.hit.value = u.flash;
      }

      if (this.step === 1) {
        this.ui.detail = `${fighters} escort interceptor${fighters === 1 ? "" : "s"} left`;
        if (!fighters && this.phaseT > 2) this.enterStep(2, false);
      } else if (this.step === 2) {
        this.ui.detail = `${tl.length} gun batter${tl.length === 1 ? "y" : "ies"} left`;
        this.ui.boss = sum(tl, b.turrets);
        if (!tl.length) this.enterStep(3, false);
      } else if (this.step === 3) {
        this.ui.detail = `${rl.length} reactor${rl.length === 1 ? "" : "s"} left`;
        this.ui.boss = sum(rl, b.reactors);
        if (!rl.length) this.killBoss();
      }

      if (this.step >= 2) {
        b.wave -= dt;
        if (b.wave <= 0 && fighters < 2) {
          b.wave = 26;
          for (let i = 0; i < DIFF[this.difficulty].n - 1; i++)
            this.spawnFighter(g.localToWorld(V().set((i - 0.5) * 90, -80, 120)));
        }
      }

      // Dreadnought hull collision -> dramatic blast instead of bounce!
      const p = g.worldToLocal(t1.copy(this.pos)), e = Math.hypot(p.x / 52, (p.y - 5) / 46, p.z / 314);
      if (e < 1 && !this.cine && this.hull > 0) {
        this.crash("Crashed", "Hull collision with Dreadnought Colossus");
      }
    } else {
      b.dying += dt; const k = b.dying;
      g.rotation.x = -Math.min(0.42, k * k * 0.008); g.rotation.z = Math.min(0.5, k * k * 0.009);
      g.position.y -= dt * (6 + k * k * 2.1);
      g.position.addScaledVector(t1.set(0, 0, -1).applyQuaternion(g.quaternion), dt * 38);
      if (Math.random() < dt * 11) {
        t1.set((Math.random() - 0.5) * 90, (Math.random() - 0.4) * 60, (Math.random() - 0.5) * 560);
        g.localToWorld(t1);
        if (t1.y > 0) { this.fx.explode(t1, 4 + Math.random() * 6); this.sound.boom(1.5, 300); this.shake = Math.max(this.shake, 0.4); }
      }
      if (g.position.y < 60 && Math.random() < dt * 14) {
        t1.set((Math.random() - 0.5) * 120, 0, (Math.random() - 0.5) * 600);
        g.localToWorld(t1); t1.y = 0; this.fx.splash(t1, 16);
      }
      if (g.position.y < -160) g.visible = false;
    }
  }

  private killBoss() {
    const b = this.boss!; b.dying = 0.01; this.sound.intensity = 1; this.queue = []; this.ui.boss = null;
    for (const u of this.units) if (u.kind === "fighter" && u.alive) this.kill(u, false);
    const m = MISSIONS[this.missionId];
    this.set({ cine: "", boss: null, radio: { who: m.epilogueWho, text: m.epilogue } }); this.radioT = 9;
    const side = V().copy(this.pos).sub(b.pos).setY(0).normalize(), at = V().copy(b.pos).addScaledVector(side, 620); at.y = 330;
    this.inv = 99;
    this.cine = {
      t: 0, dur: 11.5,
      run: (t) => {
        this.camera.position.copy(at);
        this.camera.position.y = Math.max(at.y - t * 13, this.world.heightAt(at.x, at.z) + 25);
        this.camera.up.set(0, 1, 0);
        this.camera.lookAt(t2.copy(b.group.position).setY(Math.max(30, b.group.position.y)));
        this.camera.fov = lerp(52, 64, t / 11.5);
        this.slow = t < 2.2 ? 0.45 : 1;
      },
      done: () => this.completeMission(),
    };
  }

  private completeMission() {
    this.inv = 0;
    const acc = this.shots ? this.hits / this.shots : 0;
    const total = Math.round(this.ui.score + Math.max(0, 600 - this.runTime) * 5 + acc * 1800 + Math.max(0, 260 - this.damage) * 8);
    const rank = this.damage < 100 && this.runTime < 360 ? "S" : this.damage < 200 ? "A" : this.damage < 350 ? "B" : "C";
    const best = Math.max(total, this.ui.best); writeStore(BEST, String(best));
    const campaign = saveMissionResult(this.missionId, total, rank);
    this.sound.intensity = 1;
    this.set({ screen: "results", cine: null, score: total, time: this.runTime, accuracy: acc, rank, best, radio: null, boss: null, campaign });
  }

  /* ================= combat & crash ================= */
  local(x: number, y: number, z: number) { return t4.set(x, y, z).applyQuaternion(this.ship.group.quaternion).add(this.pos); }

  private crash(title: string, reason: string, isWater = false) {
    if (this.hull <= 0 || this.cine || this.ui.screen !== "playing") return;
    this.hull = 0; this.shield = 0; this.deadT = 0.001; this.slow = 0.32;
    this.hurt = 1; this.shake = 1.4; this.terrainWarn = false;
    this.fx.explode(this.pos, 4.8, this.vel);
    this.fx.explode(t1.copy(this.pos).addScaledVector(this.fwd, 5), 3.4);
    if (isWater) this.fx.splash(t1.copy(this.pos).setY(0), 12);
    else this.fx.dust(this.pos);
    this.debris.burst(this.pos, this.vel, 26, 2.0);
    this.ship.group.visible = false;
    this.sound.boom(2.0, 0);
    this.sound.hurt();
    this.set({ hull: 0, shield: 0, deathTitle: title, deathReason: reason, terrainWarn: false });
    if (this.mp.active) { this.slow = 1; this.mp.onDeath(); }
  }

  private hurtPlayer(d: number, from?: THREE.Vector3) {
    if (this.inv > 0 || this.cine || this.hull <= 0 || this.ui.screen !== "playing") return;
    d *= DIFF[this.difficulty].dmg; this.damage += d; this.sinceHit = 0; this.hurt = 1; this.shake = Math.max(this.shake, 0.5); this.sound.hurt();
    if (from) { const l = t3.copy(from).sub(this.pos).applyQuaternion(q1.copy(this.camera.quaternion).invert()); this.hurtDir = Math.atan2(l.x, l.y - l.z * 0.6); this.hurtT = 1; }
    const s = Math.min(this.shield, d); this.shield -= s; this.hull -= (d - s);
    if (this.hull <= 0) {
      this.hull = 0; this.deadT = 0.001; this.fx.explode(this.pos, 3.4, this.vel); this.debris.burst(this.pos, this.vel, 18, 1.7); this.ship.group.visible = false; this.sound.boom(1.5, 0); this.slow = 0.35;
      this.set({ hull: 0, deathTitle: "Shot down", deathReason: "Destroyed by hostile fire" });
      if (this.mp.active) { this.slow = 1; this.mp.onDeath(); }
    }
  }

  private damageUnit(u: Unit, d: number) {
    u.flash = 1;
    // Rivals track their own hull, so tell them about the hit. Scaled down: these fights should last.
    if (u.kind === "rival") { this.mp.onHit(u, d > 50 ? 62 : d * 0.42); this.hitMark = 1; this.sound.hit(); return; }
    if (u.shielded) return;
    u.hp -= d; this.hitMark = 1; this.sound.hit(); if (u.hp <= 0) this.kill(u);
  }
  private kill(u: Unit, credit = true) {
    if (!u.alive) return; u.alive = false; u.hp = 0;
    const big = u.kind === "core" || u.kind === "reactor", s = big ? 7 : u.kind === "fighter" ? 2.4 : 3.2, dist = u.pos.distanceTo(this.pos);
    this.fx.explode(u.pos, s, u.vel); this.debris.burst(u.pos, u.vel, big ? 24 : 9, big ? 3 : 1.5); this.sound.boom(big ? 1.8 : 0.8, dist); this.shake = Math.max(this.shake, (big ? 1 : 0.5) / (1 + dist / 260));
    if (credit) { this.killMark = 1; this.sound.kill(); this.ui.kills++; this.ui.score += { fighter: 250, turret: 200, node: 150, core: 1000, reactor: 1500, rival: 0 }[u.kind]; this.hull = Math.min(this.aircraft.stats.hull, this.hull + 5); }
    if (u.kind === "fighter") { u.obj.removeFromParent(); }
    else if (u.kind === "turret") { u.head!.visible = false; } else u.obj.visible = false;
    if (u.kind === "core" && u.relay) {
      u.relay.dead = true; [...u.relay.nodes, ...u.relay.turrets].forEach((x) => (x.alive = false));
      const left = this.relays.filter((r) => !r.dead).length;
      if (this.missionId === 1) {
        if (left === 2) this.say(0.6, "Maren", "First storm relay down! Signal's clearing up—two more to go.");
        else if (left === 1) this.say(0.6, "Maren", "Two down, one left. Finish the last tower, Saltwing.");
      } else if (this.missionId === 0) {
        this.say(0.4, "Maren", "Listening Relay Alpha is breaking apart! Great flying, Saltwing!");
      } else if (this.missionId === 2) {
        this.say(0.5, "Maren", "Flak Spire's collapsing! Clean up any remaining Aces!");
      }
    }
    if (this.lockTarget === u) { this.lockTarget = null; this.lockT = 0; }
  }

  private player(dt: number) {
    const inp = this.readStick();
    const auto = !!this.cine || this.ui.screen === "menu" || this.ui.screen === "briefing" || this.ui.screen === "results" || this.ui.screen === "lobby";
    const sens = this.settings.sensitivity;
    const st = this.aircraft.stats;
    if (this.mp.handsOff) {
      inp.fire = inp.boost = inp.brake = false; this.usingKeyboardPitch = false;
      this.stick.x = 0; this.stick.y = this.terrainWarn || this.pos.y < 60 ? (this.settings.invert ? 1 : -1) : 0;
    }

    if (auto) {
      const look = Math.max(0, this.ground(this.pos.x + this.fwd.x * 260, this.pos.z + this.fwd.z * 260, 150));
      const h0 = this.ground(this.pos.x + this.fwd.x * 90, this.pos.z + this.fwd.z * 90, 25);
      let ty = 0;
      if (this.ui.screen !== "playing") {
        const c = Math.atan2(this.pos.x, this.pos.z), want = c + Math.PI / 2 + clamp((Math.hypot(this.pos.x, this.pos.z) - 2650) / 900, -0.7, 0.7);
        ty = clamp(Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw)), -1, 1) * 0.35;
      }
      this.yawRate = lerp(this.yawRate, ty, 1 - Math.exp(-dt * 1.2));
      this.pitch = lerp(this.pitch, clamp((this.ui.screen === "playing" ? Math.max(this.pos.y, h0 + 48) - this.pos.y : Math.max(150, look + 75) - this.pos.y) / 320, -0.3, 0.55), 1 - Math.exp(-dt * 1.4));
      this.pitchRate = 0;
    } else {
      const inv = this.settings.invert ? -1 : 1;
      // Reduced cursor sensitivity with silky, forgiving curve near center
      const yawCurve = (v: number) => Math.sign(v) * Math.abs(v) ** 2.05;
      this.yawRate = lerp(this.yawRate, -yawCurve(this.stick.x) * 0.62 * sens * st.agility, 1 - Math.exp(-dt * 3.8));

      if (this.usingKeyboardPitch) {
        // Keyboard / gamepad / touch uses smooth rate control
        const pr = -Math.sign(this.stick.y) * Math.abs(this.stick.y) ** 1.65 * 0.5 * sens * st.agility * inv;
        this.pitchRate = lerp(this.pitchRate, pr, 1 - Math.exp(-dt * 4.5));
        this.pitch = clamp(this.pitch + this.pitchRate * dt, -0.78, 0.78);
      } else {
        // Proportional attitude pitch: very calm climb/dive response to cursor height
        const pitchCurve = Math.sign(this.stick.y) * Math.abs(this.stick.y) ** 1.65;
        const maxPitch = clamp(0.6 * clamp(sens, 0.45, 1.2), 0.32, 0.72);
        const targetPitch = -pitchCurve * maxPitch * inv;
        const prevPitch = this.pitch;
        this.pitch = lerp(this.pitch, targetPitch, 1 - Math.exp(-dt * 3.1));
        this.pitchRate = (this.pitch - prevPitch) / Math.max(dt, 0.001);
      }
    }

    this.yaw += (this.yawRate / Math.max(0.65, Math.cos(this.pitch))) * dt;
    // world edge and ceiling steer the ship back gently
    const far = Math.hypot(this.pos.x, this.pos.z);
    if (far > 4500 && !auto) { const w = Math.atan2(this.pos.x, this.pos.z); this.yaw += clamp(Math.atan2(Math.sin(w - this.yaw), Math.cos(w - this.yaw)), -1, 1) * dt * 1.4; }
    if (this.pos.y > 1250 && this.pitch > 0) this.pitch -= dt * 1.4;

    if (!inp.boost) this.boostLock = false;
    this.boosting = inp.boost && !auto && !this.boostLock && this.boost > 0;
    this.boost = clamp(this.boost + (this.boosting ? -22 : 16) * dt, 0, 100); if (this.boost <= 0) this.boostLock = true;
    const wantSpeed = this.boosting ? st.boostSpeed : inp.brake && !auto ? st.brakeSpeed : st.cruiseSpeed;
    this.speed = lerp(this.speed, wantSpeed, 1 - Math.exp(-dt * (this.boosting ? 2.5 : 1.9)));

    this.bank = lerp(this.bank, clamp(this.yawRate * 0.95, -1.05, 1.05), 1 - Math.exp(-dt * 4.8));
    let spin = 0; this.rollCd -= dt; this.inv -= dt;
    if (this.roll > 0) { this.roll -= dt; const k = 1 - Math.max(0, this.roll) / 0.62; spin = (1 - (1 - k) ** 2) * Math.PI * 2 * this.rollDir; }
    this.fwd.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    if (this.roll > 0) this.vel.add(t1.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw)).multiplyScalar(this.rollDir * 85 * Math.sin((this.roll / 0.62) * Math.PI)));
    this.pos.addScaledVector(this.vel, dt);
    this.ship.group.position.copy(this.pos);
    this.ship.group.quaternion.setFromEuler(e1.set(this.pitch + clamp(this.pitchRate * 0.08, -0.15, 0.15), this.yaw + this.yawRate * 0.09, this.bank + spin, "YXZ"));
    this.ship.group.updateMatrixWorld(true);

    // Terrain & mountain collision -> BLAST instead of bounce!
    const h = this.world.heightAt(this.pos.x, this.pos.z);
    const noseX = this.pos.x + this.fwd.x * 7.5, noseY = this.pos.y + this.fwd.y * 7.5, noseZ = this.pos.z + this.fwd.z * 7.5;
    const hNose = this.world.heightAt(noseX, noseZ);

    if (!auto) {
      if ((h > 0 && this.pos.y < h + 3.5) || (hNose > 0 && noseY < hNose + 2.5)) {
        this.crash("Crashed", "Direct impact with mountain terrain");
        return;
      }
      if (this.pos.y < 1.8 && this.pitch < -0.18) {
        this.crash("Crashed", "High-speed ocean impact", true);
        return;
      }
      // Relay tower impact -> BLAST!
      for (const r of this.relays) {
        if (!r.dead) {
          const dx = this.pos.x - r.pos.x, dz = this.pos.z - r.pos.z, d = Math.hypot(dx, dz);
          const rad = this.pos.y < 32 ? 48 : this.pos.y < 92 ? 15 : this.pos.y < 142 ? 21 : 0;
          if (d < rad) {
            this.crash("Crashed", `Collision with ${r.name}`);
            return;
          }
        }
      }
      // Lookahead terrain warning for HUD
      let warn = false;
      for (const lookDist of [95, 175, 250]) {
        const px = this.pos.x + this.fwd.x * lookDist, py = this.pos.y + this.fwd.y * lookDist, pz = this.pos.z + this.fwd.z * lookDist;
        const gh = this.world.heightAt(px, pz);
        if (gh > 4 && py < gh + 16) { warn = true; break; }
      }
      this.terrainWarn = warn;
    } else {
      // Keep autopilot safely above terrain
      if (h > 0 && this.pos.y < h + 28) this.pos.y = h + 28;
      this.terrainWarn = false;
    }

    if (this.pos.y < 4) { this.pos.y = 4; this.pitch = Math.max(this.pitch, 0.02); }
    if (this.pos.y < 24 && h < 0) {
      for (const s of [-1, 1]) {
        t1.copy(this.pos).setY(0.5); t1.x += Math.cos(this.yaw) * s * 4; t1.z -= Math.sin(this.yaw) * s * 4;
        const k = 1 - this.pos.y / 24;
        if (Math.random() < dt * 55) this.fx.emit(t1, Math.cos(this.yaw) * s * 14, 8 + 20 * k, -Math.sin(this.yaw) * s * 14, 0.9, 1.4, 9, 0.93, 0.96, 0.96, 0.5 * k + 0.1, 0, 1, 26);
      }
    }

    // visuals
    const thr = this.boosting ? 1.55 : inp.brake && !auto ? 0.25 : 0.55;
    this.ship.plumes.forEach((p) => p.scale.set(1, 1, lerp(p.scale.z, thr * (0.94 + Math.random() * 0.12), 0.2)));
    this.ship.plumeMat.uniforms.p.value = lerp(this.ship.plumeMat.uniforms.p.value, thr * 0.7, 0.1);
    this.ship.plumeMat.uniforms.t.value = this.time.value;
    const load = clamp(Math.abs(this.yawRate) * 0.45 + Math.abs(this.pitchRate) * 0.35 + (this.boosting ? 0.22 : 0) + (this.roll > 0 ? 0.5 : 0) + 0.02, 0, 0.5);
    this.tips.forEach((t, i) => {
      const [ox, oy, oz] = this.ship.tipOffsets[i];
      t.push(this.local(ox, oy, oz), this.ship.group.visible ? load : 0, dt, this.camera.position);
    });
    this.sound.engine(this.speed * 1.45, this.boosting, this.ui.screen === "playing");
    if (auto) return;

    // recharge
    this.sinceHit += dt; if (this.sinceHit > 3.5) this.shield = Math.min(st.shield, this.shield + 22 * dt);
    if (this.missiles < st.missiles && (this.reload += dt) > 3.8) { this.reload = 0; this.missiles++; }

    // targeting
    let best: Unit | null = null, bs = 1e9, gun: Unit | null = null, gs = 0.085;
    for (const u of this.units) {
      if (!u.alive || u.shielded || !this.weaponsHot) continue;
      const d = u.pos.distanceTo(this.pos); if (d > 1500) continue;
      const a = this.fwd.angleTo(t1.copy(u.pos).sub(this.pos));
      if (a < 0.45) { const s = a * 1400 + d * 0.5 + (u === this.lockTarget ? -160 : 0); if (s < bs) { bs = s; best = u; } }
      this.lead(u, 860, t2); const g = this.fwd.angleTo(t2.sub(this.pos)) - (u.r / d) * 0.7;
      if (g < gs && d < 1100) { gs = g; gun = u; }
    }
    if (best !== this.lockTarget) { this.lockTarget = best; this.lockT = 0; }
    if (best) { const p = this.lockT; this.lockT = Math.min(1, this.lockT + dt * 1.6); if (p < 1 && this.lockT >= 1) this.sound.lock(); }
    this.focus = gun; this.aim.copy(this.pos).addScaledVector(this.fwd, 620);

    this.gunCd -= dt;
    if (inp.fire && this.gunCd <= 0) {
      this.gunCd = st.gunCooldown; this.side *= -1; this.shots++;
      const [gx, gy, gz] = this.ship.gunOffsets[this.side > 0 ? 1 : 0];
      const m = V().copy(this.local(gx, gy, gz));
      if (gun) this.lead(gun, 860, t2); else t2.copy(this.aim);
      const v = t2.sub(m).normalize().multiplyScalar(860);
      v.x += (Math.random() - 0.5) * 6; v.y += (Math.random() - 0.5) * 6;
      this.bolts.fire(m, v, 1.4, st.gunDamage, true); this.mp.onShot(m, v);
      const isNeon = this.aircraft.id === "gemini-neon";
      this.fx.emit(m, this.vel.x, this.vel.y, this.vel.z, 0.05, 1.6, 2.4, isNeon ? 0.6 : 5, isNeon ? 4.2 : 2.4, isNeon ? 5 : 1, 0.9, 1, 0);
      this.sound.gun(); this.shake = Math.max(this.shake, 0.06);
    }
  }
  private lead(u: Unit, speed: number, out: THREE.Vector3) { return out.copy(u.pos).addScaledVector(u.vel, u.pos.distanceTo(this.pos) / speed); }

  private shoot(u: Unit, from: THREE.Vector3, speed: number, dmg: number, err: number) {
    const d = from.distanceTo(this.pos), k = err * DIFF[this.difficulty].spread * d * 0.055;
    t2.copy(this.pos).addScaledVector(this.vel, (d / speed) * (0.55 + Math.random() * 0.5)); t2.x += (Math.random() - 0.5) * k; t2.y += (Math.random() - 0.5) * k; t2.z += (Math.random() - 0.5) * k;
    this.bolts.fire(from, t2.sub(from).normalize().multiplyScalar(speed), 3.4, dmg, false); this.sound.enemyGun(d); void u;
  }

  private enemies(dt: number) {
    const live = this.hull > 0 && !this.cine; let attackers = 0;
    for (const u of this.units) {
      u.flash = Math.max(0, u.flash - dt * 5);
      if (u.kind === "rival") continue; // flown by Multiplayer
      if (!u.alive) {
        if (u.trail) { u.trail.push(u.pos, 0, dt, this.camera.position); if ((u.modeT += dt) > 2 && u.mode === 9) { u.trail.dispose(); u.trail = undefined; } if (u.mode !== 9) { u.mode = 9; u.modeT = 0; } }
        continue;
      }
      if (u.kind !== "fighter") {
        if (this.boss?.dying) { u.alive = false; continue; }
        const old = t1.copy(u.pos); u.obj.getWorldPosition(u.pos);
        if (u.kind === "reactor" || u.kind === "core") u.obj.rotation.y += dt * 1.5;
        if (dt > 0) u.vel.copy(u.pos).sub(old).divideScalar(dt);
        if (u.vel.lengthSq() > 9000) u.vel.set(0, 0, 0);
        if (u.kind === "node") u.pos.y += 5;
        if (u.kind === "turret") {
          u.pos.y += u.relay ? 5 : 0; const d = u.pos.distanceTo(this.pos);
          if (d < 1100 && live && u.head && this.weaponsHot) {
            u.head.parent!.worldToLocal(t2.copy(this.pos)); t2.sub(u.head.position);
            mat1.lookAt(t3.set(0, 0, 0), t2, UP); u.head.quaternion.slerp(q1.setFromRotationMatrix(mat1), 1 - Math.exp(-dt * 3));
            u.cd -= dt;
            if (u.cd <= 0 && t2.y > -9) {
              if (u.burst <= 0) u.burst = 3; u.burst--;
              u.cd = u.burst > 0 ? 0.18 : 2.3 + Math.random() * 2;
              u.head.localToWorld(t3.set(u.burst % 2 ? 1.1 : -1.1, 0, -9));
              this.shoot(u, t3.clone(), 290, u.relay ? 8 : 9, 1);
            }
          }
        }
        continue;
      }
      // interceptor brain: attack run, break off, re-engage
      const d = u.pos.distanceTo(this.pos), to = t1.copy(this.pos).addScaledVector(this.vel, 0.5).sub(u.pos).normalize(); u.modeT -= dt;
      if (u.mode === 0 && d < 160) { u.mode = 1; u.modeT = 2.2 + Math.random() * 1.6; u.away.set(Math.random() - 0.5, 0.1 + Math.random() * 0.45, Math.random() - 0.5).normalize().addScaledVector(u.fwd, 0.7).normalize(); }
      if (u.mode === 0 && u.flash > 0.9 && Math.random() < 0.07) { u.mode = 1; u.modeT = 1.2; u.away.copy(u.fwd).applyAxisAngle(UP, (Math.random() < 0.5 ? 1 : -1) * 1.2); u.away.y += 0.35; }
      if (u.mode === 1 && u.modeT <= 0) u.mode = 0;
      const want = u.mode === 1 ? t2.copy(u.away) : t2.copy(to); if (d > 1600) want.copy(to);
      const gnd = Math.max(0, this.world.heightAt(u.pos.x + u.fwd.x * 180, u.pos.z + u.fwd.z * 180), this.world.heightAt(u.pos.x + u.fwd.x * 80, u.pos.z + u.fwd.z * 80));
      if (u.pos.y < gnd + 60) { want.y = 1.1; } else if (u.pos.y > 1050) want.y = -0.5;
      for (const o of this.units) if (o !== u && o.kind === "fighter" && o.alive && o.pos.distanceToSquared(u.pos) < 2500) want.addScaledVector(t3.copy(u.pos).sub(o.pos).normalize(), 0.5);
      if (this.boss && !this.boss.dying) { const l = this.boss.group.worldToLocal(t3.copy(u.pos)); if (Math.hypot(l.x / 90, l.y / 85, l.z / 370) < 1) want.addScaledVector(t3.copy(u.pos).sub(this.boss.pos).normalize(), 1.4); }
      want.normalize(); const old = t3.copy(u.fwd), ang = u.fwd.angleTo(want), max = 0.95 * dt; u.fwd.lerp(want, ang > 0.001 ? Math.min(1, max / ang) : 0).normalize();
      const turn = old.sub(u.fwd).multiplyScalar(-1 / Math.max(dt, 0.001));
      const sp = d > 950 ? u.speed * 1.45 : u.speed;
      u.vel.copy(u.fwd).multiplyScalar(sp); u.pos.addScaledVector(u.vel, dt); u.pos.y = Math.max(u.pos.y, this.world.heightAt(u.pos.x, u.pos.z) + 14, 12); u.obj.position.copy(u.pos);
      mat1.lookAt(u.pos, t2.copy(u.pos).add(u.fwd), turn.multiplyScalar(1.3).add(UP).normalize()); u.obj.quaternion.slerp(q1.setFromRotationMatrix(mat1), 1 - Math.exp(-dt * 6));
      u.trail?.push(t2.copy(u.pos).addScaledVector(u.fwd, -5), 0.32, dt, this.camera.position);
      if (u.hp < u.max * 0.5 && Math.random() < dt * 28) this.fx.emit(u.pos, 0, 2, 0, 1.3, 2, 8, 0.07, 0.06, 0.06, 0.55, 0);
      const facing = u.fwd.dot(to) > 0.97 && d < 850 && u.mode === 0; if (facing) attackers++;
      u.cd -= dt;
      if (facing && live && attackers <= 2 && u.cd <= 0) {
        if (u.burst <= 0) u.burst = 3; u.burst--;
        u.cd = u.burst > 0 ? 0.16 : 1.5 + Math.random() * 1.4;
        this.shoot(u, V().copy(u.pos).addScaledVector(u.fwd, 8), 360, 7, 0.95);
      }
    }
    this.units = this.units.filter((u) => u.alive || u.kind !== "fighter" || u.trail);
  }

  private projectiles(dt: number) {
    for (const b of this.bolts.list) {
      if (!b.on) continue; b.life -= dt; if (b.life <= 0) { b.on = false; continue; }
      b.prev.copy(b.p); b.p.addScaledVector(b.v, dt);
      const near = (c: THREE.Vector3, r: number) => { t1.copy(b.p).sub(b.prev); const k = clamp(t2.copy(c).sub(b.prev).dot(t1) / t1.lengthSq(), 0, 1); return t2.copy(b.prev).addScaledVector(t1, k).distanceToSquared(c) < r * r; };
      if (b.mine) { for (const u of this.units) if (u.alive && near(u.pos, u.shielded && u.kind !== "fighter" ? u.r + 6 : u.r)) { b.on = false; this.hits++; this.fx.sparks(t2, u.shielded); this.damageUnit(u, b.dmg); break; } }
      else if (b.ghost) { if (this.hull > 0 && near(this.pos, 5.2)) { b.on = false; this.fx.sparks(t2); } }
      else if (near(this.pos, 5.2)) { if (this.roll > 0) { b.v.multiplyScalar(-1); b.mine = true; continue; } b.on = false; this.fx.sparks(t2, true); this.hurtPlayer(b.dmg, t3.copy(b.p).addScaledVector(b.v, -0.5)); }
      if (!b.on) continue;
      if (this.boss && b.mine && !this.boss.dying) { const l = this.boss.group.worldToLocal(t1.copy(b.p)); if (Math.hypot(l.x / 46, (l.y - 4) / 38, l.z / 305) < 1) { b.on = false; this.fx.sparks(b.p); continue; } }
      const h = this.world.heightAt(b.p.x, b.p.z); if (b.p.y < Math.max(0, h)) { b.on = false; if (h > 0) this.fx.dust(b.p); else this.fx.splash(t1.copy(b.p).setY(0), 0.8); }
    }
    this.bolts.sync();
    for (const m of this.shots3) {
      if (!m.on) continue; m.life -= dt; const age = 6 - m.life, sp = Math.min(410, 140 + age * 400);
      if (m.target && !m.target.alive) m.target = null;
      const dir = m.target ? this.steer(m, dt) : t1.copy(m.v).normalize().lerp(this.fwd, age < 0.3 ? 0.2 : 0).normalize(); m.v.copy(dir).multiplyScalar(sp); m.p.addScaledVector(m.v, dt);
      m.obj.position.copy(m.p); m.obj.quaternion.setFromUnitVectors(t2.set(0, 0, -1), dir);
      for (let i = 0; i < 2; i++) this.fx.emit(t2.copy(m.p).addScaledVector(m.v, -dt * i * 0.5), 0, 0, 0, 1.2, 0.9, 4.2, 0.85, 0.83, 0.8, 0.5, 0, 1);
      this.fx.emit(m.p, 0, 0, 0, 0.1, 2.2, 1, 5, 2.4, 0.8, 0.9, 1);
      let hit = m.life <= 0 || m.p.y < Math.max(0, this.world.heightAt(m.p.x, m.p.z));
      if (m.ghost) { if (m.target && m.target.pos.distanceTo(m.p) < 16) hit = true; }
      else for (const u of this.units) if (u.alive && u.pos.distanceTo(m.p) < u.r + 9.5) { this.damageUnit(u, 95); hit = true; break; }
      if (hit) { m.on = false; m.obj.visible = false; this.fx.explode(m.p, 1.7); this.sound.boom(0.7, m.p.distanceTo(this.pos)); }
    }
  }
  private steer(m: Missile, dt: number) { const w = t2.copy(m.target!.pos).addScaledVector(m.target!.vel, m.p.distanceTo(m.target!.pos) / 410).sub(m.p).normalize(), c = t1.copy(m.v).normalize(), a = c.angleTo(w); return c.lerp(w, a > 0.001 ? Math.min(1, (3.8 * dt) / a) : 1).normalize(); }

  /* ================= camera and frame ================= */
  private cam(dt: number) {
    const c = this.camera; let fov = 62;
    if (this.cine) {
      this.cine.t += dt / Math.max(this.slow, 0.01) * this.slow;
      this.cine.run(Math.min(this.cine.t, this.cine.dur), dt);
      fov = c.fov;
      if (this.cine.t >= this.cine.dur) { const d = this.cine.done; this.cine = null; this.slow = 1; this.set({ cine: null }); d(); }
    } else if (this.ui.screen === "menu" || this.ui.screen === "briefing" || this.ui.screen === "results" || this.ui.screen === "lobby") {
      const showcase = this.hangarOpen && this.ui.screen === "menu";
      const dist = showcase ? 24 : 27;
      const a = showcase
        ? this.yaw + this.time.value * 0.36
        : this.yaw + 2.55 + Math.sin(this.time.value * 0.09) * 0.45;
      const narrow = c.aspect < 1;
      c.position.set(
        this.pos.x - Math.sin(a) * dist,
        this.pos.y + (showcase ? 5.8 + Math.sin(this.time.value * 0.35) * 1.4 : 4.5 + Math.sin(this.time.value * 0.13) * 3),
        this.pos.z - Math.cos(a) * dist
      );
      c.up.set(0, 1, 0);
      t1.copy(this.pos).sub(c.position).normalize().cross(UP);
      const offsetX = narrow ? 0 : showcase ? -8.5 : -11.5;
      c.lookAt(t2.copy(this.pos).addScaledVector(t1, offsetX).setY(this.pos.y + (narrow ? -7 : 0.8)));
      fov = narrow ? 66 : showcase ? 46 : 50;
      c.position.y = Math.max(c.position.y, this.world.heightAt(c.position.x, c.position.z) + 6);
    } else if (this.hull <= 0) {
      c.position.addScaledVector(this.fwd, -dt * 9).addScaledVector(UP, dt * 5);
      c.position.y = Math.max(c.position.y, this.world.heightAt(c.position.x, c.position.z) + 8, 6);
      c.lookAt(this.pos);
      fov = 58;
    } else {
      const st = this.aircraft.stats;
      q1.setFromEuler(e1.set(this.pitch, this.yaw, this.bank * 0.34, "YXZ"));
      this.camQ.slerp(q1, 1 - Math.exp(-dt * 5.8));
      const back = 27 + clamp(this.speed - st.cruiseSpeed, -20, 150) * 0.04;
      c.position.set(0, 9.2, back).applyQuaternion(this.camQ).add(this.pos);
      c.quaternion.copy(this.camQ);
      c.position.y = Math.max(c.position.y, this.world.heightAt(c.position.x, c.position.z) + 3.5, 2.5);
      fov = 62 + clamp((this.speed - st.cruiseSpeed) / Math.max(1, st.boostSpeed - st.cruiseSpeed), 0, 1) * 18 - (this.speed < st.cruiseSpeed ? (st.cruiseSpeed - this.speed) * 0.12 : 0);
    }
    if (c.aspect < 1 && this.ui.screen === "playing" && !this.cine) fov += 14;
    this.fov = this.cine ? fov : lerp(this.fov, fov, 1 - Math.exp(-dt * 4)); c.fov = this.fov;
    this.shake = Math.max(0, this.shake - dt * 1.7);
    if (this.settings.shake && this.shake > 0) { const s = this.shake ** 1.5; c.rotateX((Math.random() - 0.5) * 0.04 * s); c.rotateY((Math.random() - 0.5) * 0.04 * s); c.rotateZ((Math.random() - 0.5) * 0.03 * s); }
    c.updateProjectionMatrix(); c.updateMatrixWorld(true);
    this.sky.position.copy(c.position); this.world.water.position.set(c.position.x, 0, c.position.z);
    const f = this.cine && this.boss ? this.boss.group.position : this.pos, snap = (680 / this.sun.shadow.mapSize.x) * 4;
    t1.set(Math.round(f.x / snap) * snap, Math.round(f.y / snap) * snap, Math.round(f.z / snap) * snap);
    this.sun.target.position.copy(t1); this.sun.position.copy(t1).addScaledVector(SUN, 800);
  }

  /** Advance the simulation; separate from rendering so it can be stepped headlessly. */
  tick(raw: number) {
    const dt = raw * this.slow; this.time.value += dt;
    const s = this.ui.screen; if (s === "paused" || s === "loading" || (this.mapOpen && !this.mp.active)) return;
    if (this.self) this.self.alive = this.hull > 0;
    this.mp.update(raw);
    if (this.hull > 0 || s === "menu" || s === "briefing") this.player(dt);
    if (s === "playing" || s === "dead") { if (this.hull > 0 && s === "playing" && !this.mp.active) this.direct(dt); this.enemies(dt); }
    if (s === "results" && this.boss) this.boss.group.visible = false;
    this.projectiles(dt); this.fx.update(dt); this.debris.update(dt, this.fx); this.cam(raw);
    if (this.deadT > 0 && s === "playing" && !this.mp.active && (this.deadT += raw) > 1.9) {
      this.deadT = 0; this.slow = 1; this.sound.engine(0, false, false);
      this.set({ screen: "dead", radio: null, terrainWarn: false });
    }
    this.hurt = Math.max(0, this.hurt - raw * 2.4); this.hurtT = Math.max(0, this.hurtT - raw * 1.4);
    this.hitMark = Math.max(0, this.hitMark - raw * 7); this.killMark = Math.max(0, this.killMark - raw * 2.6);
    if ((this.uiT += raw) > 0.08) {
      this.uiT = 0;
      if (s === "playing") {
        this.set({
          hull: this.hull, maxHull: this.aircraft.stats.hull,
          shield: this.shield, maxShield: this.aircraft.stats.shield,
          missiles: this.missiles, maxMissiles: this.aircraft.stats.missiles,
          boost: this.boost, phase: this.phase, step: this.step, time: this.runTime,
          speed: this.speed, alt: this.pos.y, boosting: this.boosting, terrainWarn: this.terrainWarn, mapOpen: this.mapOpen,
          incoming: this.shots3.some((m) => m.on && m.ghost && m.target !== null && m.target === this.self),
        });
      }
    }
  }

  private frame = (now: number) => {
    const ms = now - this.last; this.last = now; if (document.hidden) return;
    this.tick(Math.min(0.05, ms / 1000)); this.render(); this.adapt(ms);
  };

  private render() {
    const g = this.grade.uniforms, c = this.camera; t1.copy(c.position).addScaledVector(SUN, 5000).project(c);
    const facing = t2.set(0, 0, -1).applyQuaternion(c.quaternion).dot(SUN);
    g.sun.value.set(t1.x * 0.5 + 0.5, t1.y * 0.5 + 0.5, clamp(facing * 1.8 - 0.5, 0, 1));
    g.speed.value = this.settings.shake ? clamp((this.speed - 95) / 90, 0, 1) * (this.ui.screen === "playing" && !this.cine ? 1 : 0) : 0;
    g.hurt.value = Math.max(this.hurt, this.hull < 30 && this.ui.screen === "playing" ? 0.28 + Math.sin(this.time.value * 5) * 0.12 : 0);
    g.asp.value = c.aspect; g.t.value = this.time.value;
    this.composer.render();
    drawHud(this.hctx, this);
  }

  /** Drops internal resolution when the GPU can't keep up. */
  private adapt(ms: number) {
    this.frameAvg = lerp(this.frameAvg, Math.min(ms, 120), 0.04); this.slowT += ms;
    if (this.slowT > 2500 && this.frameAvg > 23 && this.scale > 0.55) { this.scale = Math.max(0.55, this.scale - 0.15); this.slowT = 0; this.resize(); }
  }
  get flying() { return this.ui.screen === "playing" && !this.cine && this.hull > 0; }
  private resize = () => {
    const w = innerWidth, h = innerHeight, pr = Math.min(devicePixelRatio, this.settings.quality === "high" ? 1.5 : 1) * this.scale;
    this.renderer.setPixelRatio(pr); this.renderer.setSize(w, h, false); this.composer.setPixelRatio(pr); this.composer.setSize(w, h);
    this.camera.aspect = w / h; this.fx.mat.uniforms.vh.value = h * pr;
    const d = Math.min(devicePixelRatio, 2); this.hudCanvas.width = w * d; this.hudCanvas.height = h * d; this.hctx.setTransform(d, 0, 0, d, 0, 0);
  };
}

export function readStore(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
export function writeStore(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } }
