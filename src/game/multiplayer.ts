import * as THREE from "three";
import Peer, { type DataConnection, type PeerOptions } from "peerjs";
import { AIRCRAFT_LIST, getAircraft, type AircraftId } from "./aircraft";
import { makePlayer, type PlayerCraft } from "./models";
import { Ribbon } from "./effects";
import type { Engine, Unit } from "./engine";

/**
 * Online dogfights. The room host relays traffic and keeps score; every pilot flies their
 * own ship locally, and the shooter decides hits against what they saw on their screen.
 */
export const MAX_PILOTS = 6;
const PROTOCOL = 1;
const MATCH_SECONDS = 600;
const RESPAWN = 3.2;
const SEND_EVERY = 0.05;
const DELAY = 110; // ms of interpolation
const SILENCE = 20000; // drop a peer after this long without a packet
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const NAME_KEY = "saltwing-pilot";

export interface Pilot { id: number; name: string; craft: AircraftId; kills: number; deaths: number }
export interface MpState {
  status: "idle" | "connecting" | "lobby" | "playing" | "over";
  code: string; error: string; isHost: boolean; me: number; pilots: Pilot[]; target: number;
  timeLeft: number; respawn: number; menu: boolean; feed: { key: number; text: string }[];
}
export const emptyMp = (): MpState => ({ status: "idle", code: "", error: "", isHost: false, me: 0, pilots: [], target: 10, timeLeft: 0, respawn: 0, menu: false, feed: [] });

type Shot = number[];
type Msg =
  | { t: "hello"; v: number; name: string; craft: string }
  | { t: "welcome"; id: number }
  | { t: "refuse"; why: string }
  | { t: "roster"; pilots: Pilot[]; target: number }
  | { t: "craft"; craft: string }
  | { t: "start"; left: number; target: number }
  | { t: "over" }
  | { t: "s"; id?: number; d: number[]; b?: Shot[] }
  | { t: "m"; id?: number; d: number[]; to: number }
  | { t: "hit"; id?: number; to: number; dmg: number }
  | { t: "dead"; by: number }
  | { t: "down"; id: number; by: number }
  | { t: "ping" };

interface Snap { t: number; p: THREE.Vector3; q: THREE.Quaternion; v: THREE.Vector3 }
interface Rival { unit: Unit; craft: PlayerCraft; craftId: AircraftId; snaps: Snap[]; offset: number; trails: Ribbon[]; boosting: boolean; seen: number }
interface Link { conn: DataConnection; id: number; last: number }

const tmp = new THREE.Vector3();
const finite = (a: unknown, n: number): a is number[] => Array.isArray(a) && a.length >= n && a.every((x) => typeof x === "number" && Number.isFinite(x));
const cleanName = (s: unknown) => String(s ?? "").replace(/[^\p{L}\p{N} _.-]/gu, "").trim().slice(0, 14) || "Pilot";
const cleanCraft = (s: unknown): AircraftId => getAircraft(String(s)).id;
const cleanCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5);
const peerId = (code: string) => `saltwing-dogfight-${PROTOCOL}-${code}`;
const round = (n: number) => Math.round(n * 1000) / 1000;

/** Set VITE_PEER_HOST (and optionally VITE_PEER_PORT) to use your own PeerServer instead of the public one. */
function peerOptions(): PeerOptions {
  const host = import.meta.env.VITE_PEER_HOST as string | undefined;
  if (!host) return { debug: 0 };
  const port = Number(import.meta.env.VITE_PEER_PORT ?? 443);
  return { debug: 0, host, port, path: "/", secure: port === 443 };
}

export function loadPilotName() { try { return localStorage.getItem(NAME_KEY) ?? ""; } catch { return ""; } }

export class Multiplayer {
  state = emptyMp();
  private peer: Peer | null = null;
  private links: Link[] = []; // host: every client. client: just the host.
  private rivals = new Map<number, Rival>();
  private name = "Pilot";
  private sendT = 0; private shots: Shot[] = []; private endsAt = 0; private respawnT = 0;
  private lastHitBy = -1; private lastHitAt = 0; private feedKey = 0; private feedUntil: number[] = [];
  private beat = 0; private joinTimer = 0;

  constructor(private g: Engine) {}

  get active() { return this.state.status === "playing"; }
  /** Player isn't steering: the ship holds level and climbs over terrain. */
  get handsOff() { return this.active && (this.state.menu || this.g.mapOpen); }
  private put(p: Partial<MpState>) { this.state = { ...this.state, ...p }; this.g.set({ mp: this.state }); }

  /* ================= rooms ================= */
  create(name: string, attempt = 0) {
    this.open(name);
    const code = Array.from({ length: 5 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
    const peer = (this.peer = new Peer(peerId(code), peerOptions()));
    this.armTimeout(peer, "The matchmaking server didn't answer. Check your connection and try again.");
    peer.on("open", () => {
      if (this.peer !== peer || this.state.status !== "connecting") return;
      clearTimeout(this.joinTimer);
      this.put({ status: "lobby", code, isHost: true, me: 0, pilots: [{ id: 0, name: this.name, craft: this.g.aircraft.id, kills: 0, deaths: 0 }] });
    });
    peer.on("connection", (conn) => { if (this.peer === peer) this.accept(conn); });
    peer.on("disconnected", () => { if (this.peer === peer && !peer.destroyed && this.state.status !== "connecting") setTimeout(() => { if (this.peer === peer && peer.disconnected && !peer.destroyed) peer.reconnect(); }, 2000); });
    peer.on("error", (e) => {
      if (this.peer !== peer) return;
      if (e.type === "unavailable-id" && attempt < 4) return this.create(name, attempt + 1);
      if (this.state.status === "connecting") this.fail("Couldn't reach the matchmaking server. Check your connection and try again.");
    });
  }

  join(rawCode: string, name: string) {
    const code = cleanCode(rawCode);
    if (code.length !== 5) return this.put({ error: "Room codes are 5 characters long." });
    this.open(name);
    const peer = (this.peer = new Peer(peerOptions()));
    this.armTimeout(peer, "Couldn't connect to that room. A strict firewall on either side can block it.");
    peer.on("open", () => {
      if (this.peer !== peer) return;
      const conn = peer.connect(peerId(code), { reliable: true, serialization: "json" });
      const link: Link = { conn, id: 0, last: performance.now() };
      this.links = [link];
      conn.on("open", () => this.send(link, { t: "hello", v: PROTOCOL, name: this.name, craft: this.g.aircraft.id }));
      conn.on("data", (d) => { if (this.peer === peer) { link.last = performance.now(); this.fromHost(d as Msg, code); } });
      conn.on("close", () => { if (this.peer === peer) this.fail("The host closed the room."); });
    });
    peer.on("error", (e) => {
      if (this.peer !== peer || this.state.status !== "connecting") return;
      this.fail(e.type === "peer-unavailable" ? `No open room with the code ${code}.` : "Couldn't reach the matchmaking server. Check your connection and try again.");
    });
  }

  private open(name: string) {
    this.close();
    this.name = cleanName(name);
    try { localStorage.setItem(NAME_KEY, this.name); } catch { /* storage blocked */ }
    this.put({ ...emptyMp(), status: "connecting", target: this.state.target });
    this.beat = window.setInterval(() => this.heartbeat(), 1000);
  }
  private armTimeout(peer: Peer, why: string) {
    clearTimeout(this.joinTimer);
    this.joinTimer = window.setTimeout(() => { if (this.peer === peer && this.state.status === "connecting") this.fail(why); }, 20000);
  }
  private close() {
    clearTimeout(this.joinTimer); clearInterval(this.beat);
    const p = this.peer; this.peer = null; this.links = []; p?.destroy();
    this.dropRivals();
  }
  private fail(error: string) {
    const wasFlying = this.active || this.state.status === "over";
    this.close(); this.put({ ...emptyMp(), error });
    if (wasFlying) this.g.showLobby();
  }
  leave() { this.close(); this.put(emptyMp()); }

  private accept(conn: DataConnection) {
    const link: Link = { conn, id: -1, last: performance.now() };
    conn.on("data", (d) => { link.last = performance.now(); this.fromClient(link, d as Msg); });
    const gone = () => this.dropLink(link);
    conn.on("close", gone); conn.on("error", gone);
  }
  private dropLink(link: Link) {
    if (!this.links.includes(link)) return;
    this.links = this.links.filter((l) => l !== link);
    const p = this.pilot(link.id);
    this.put({ pilots: this.state.pilots.filter((x) => x.id !== link.id) });
    if (p) this.note(`${p.name} left`);
    link.conn.close(); this.shareRoster();
  }
  private heartbeat() {
    const now = performance.now();
    for (const l of [...this.links]) {
      this.send(l, { t: "ping" });
      if (now - l.last < SILENCE) continue;
      if (this.state.isHost) this.dropLink(l);
      else if (this.state.status !== "connecting") return this.fail("Lost the connection to the host.");
    }
    if (!this.active) return;
    this.put({ timeLeft: Math.max(0, Math.ceil((this.endsAt - now) / 1000)) });
    if (this.state.isHost && now >= this.endsAt) this.endMatch();
  }

  /* ================= messages ================= */
  private send(l: Link, m: Msg) {
    if (!l.conn.open) return;
    // Flight updates are disposable: skip them rather than queue behind a slow connection.
    if (m.t === "s" && (l.conn.dataChannel?.bufferedAmount ?? 0) > 64000) return;
    void l.conn.send(m);
  }
  private broadcast(m: Msg, except = -1) { for (const l of this.links) if (l.id !== except) this.send(l, m); }
  private pilot(id: number) { return this.state.pilots.find((p) => p.id === id); }
  private shareRoster() { this.broadcast({ t: "roster", pilots: this.state.pilots, target: this.state.target }); this.syncRivals(); }

  private fromClient(link: Link, m: Msg) {
    if (!m || typeof m !== "object" || !this.state.isHost) return;
    if (m.t === "hello") {
      if (link.id >= 0) return;
      const why = m.v !== PROTOCOL ? "This room runs a different version of the game. Reload the page." : this.state.pilots.length >= MAX_PILOTS ? "That room is full." : "";
      if (why) { this.send(link, { t: "refuse", why }); setTimeout(() => link.conn.close(), 500); return; }
      let id = 1; while (this.pilot(id)) id++;
      link.id = id; this.links.push(link);
      const pilot: Pilot = { id, name: cleanName(m.name), craft: cleanCraft(m.craft), kills: 0, deaths: 0 };
      this.put({ pilots: [...this.state.pilots, pilot] });
      this.send(link, { t: "welcome", id }); this.shareRoster(); this.note(`${pilot.name} joined`);
      if (this.active) this.send(link, { t: "start", left: (this.endsAt - performance.now()) / 1000, target: this.state.target });
      return;
    }
    if (link.id < 0) return;
    const id = link.id;
    if (m.t === "craft") {
      if (this.active) return;
      this.put({ pilots: this.state.pilots.map((p) => (p.id === id ? { ...p, craft: cleanCraft(m.craft) } : p)) }); this.shareRoster();
    } else if (m.t === "s" || m.t === "m") { const r = { ...m, id }; this.broadcast(r, id); this.flight(r); }
    else if (m.t === "hit") { if (m.to === 0) this.takeHit(id, m.dmg); else { const l = this.links.find((x) => x.id === m.to); if (l) this.send(l, { ...m, id }); } }
    else if (m.t === "dead") this.score(id, m.by);
  }

  private fromHost(m: Msg, code: string) {
    if (!m || typeof m !== "object") return;
    switch (m.t) {
      case "refuse": return this.fail(String(m.why).slice(0, 120));
      case "welcome": clearTimeout(this.joinTimer); return this.put({ status: "lobby", code, me: m.id, isHost: false });
      case "roster": {
        if (!Array.isArray(m.pilots)) return;
        const pilots = m.pilots.slice(0, MAX_PILOTS).map((p) => ({ id: Number(p.id), name: cleanName(p.name), craft: cleanCraft(p.craft), kills: Number(p.kills) || 0, deaths: Number(p.deaths) || 0 }));
        this.put({ pilots, target: Number(m.target) || 10 }); return this.syncRivals();
      }
      case "start": return this.begin(Number(m.left) || MATCH_SECONDS, Number(m.target) || 10);
      case "over": return this.finish();
      case "s": case "m": return this.flight(m);
      case "hit": return this.takeHit(m.id ?? -1, m.dmg);
      case "down": return this.onDown(m.id, m.by);
    }
  }

  /* ================= lobby and match flow ================= */
  setCraft(craft: AircraftId) {
    if (this.state.status !== "lobby" && this.state.status !== "over") return;
    this.put({ pilots: this.state.pilots.map((p) => (p.id === this.state.me ? { ...p, craft } : p)) });
    if (this.state.isHost) this.shareRoster(); else this.broadcast({ t: "craft", craft });
  }
  setTarget(target: number) { if (this.state.isHost && !this.active) { this.put({ target }); this.shareRoster(); } }
  setMenu(menu: boolean) { this.put({ menu }); }

  start() {
    if (!this.state.isHost || this.state.pilots.length < 2 || this.active) return;
    this.put({ pilots: this.state.pilots.map((p) => ({ ...p, kills: 0, deaths: 0 })) });
    this.shareRoster(); this.broadcast({ t: "start", left: MATCH_SECONDS, target: this.state.target });
    this.begin(MATCH_SECONDS, this.state.target);
  }
  private begin(left: number, target: number) {
    this.dropRivals();
    this.endsAt = performance.now() + left * 1000; this.respawnT = 0; this.lastHitBy = -1; this.shots = [];
    this.feedUntil = []; this.put({ status: "playing", target, timeLeft: Math.ceil(left), respawn: 0, menu: false, feed: [] });
    this.g.enterDogfight(); this.syncRivals();
    this.spawn((this.state.me / MAX_PILOTS) * Math.PI * 2);
  }
  private endMatch() { this.broadcast({ t: "over" }); this.finish(); }
  private finish() { if (!this.active) return; this.dropRivals(); this.put({ status: "over", menu: false, respawn: 0 }); this.g.leaveDogfight(); }

  private score(victim: number, by: number) {
    if (!this.active || !this.pilot(victim)) return;
    const killer = by !== victim && this.pilot(by) ? by : -1;
    this.put({ pilots: this.state.pilots.map((p) => (p.id === victim ? { ...p, deaths: p.deaths + 1 } : p.id === killer ? { ...p, kills: p.kills + 1 } : p)) });
    this.broadcast({ t: "down", id: victim, by: killer }); this.shareRoster(); this.onDown(victim, killer);
    if ((this.pilot(killer)?.kills ?? 0) >= this.state.target) this.endMatch();
  }
  private onDown(victim: number, by: number) {
    const v = this.pilot(victim), k = this.pilot(by), me = this.state.me;
    if (v) this.note(k ? victim === me ? `${k.name} shot you down` : `${by === me ? "You" : k.name} shot down ${v.name}` : `${victim === me ? "You" : v.name} crashed`);
    const r = this.rivals.get(victim);
    if (r) { r.snaps = []; if (r.unit.alive) this.g.blowUp(r.unit); r.unit.alive = false; r.craft.group.visible = false; }
    if (by === me && victim !== me) this.g.confirmKill();
  }
  private note(text: string) {
    this.feedUntil.push(performance.now() + 5000);
    this.put({ feed: [...this.state.feed, { key: this.feedKey++, text }].slice(-4) }); this.feedUntil = this.feedUntil.slice(-4);
  }

  /* ================= combat ================= */
  private spawn(angle?: number) {
    let best = angle ?? 0;
    if (angle === undefined) {
      // furthest open spot from every living rival
      let top = -1;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2; let d = 1e9;
        for (const r of this.rivals.values()) if (r.unit.alive) d = Math.min(d, Math.hypot(r.unit.pos.x - Math.sin(a) * 900, r.unit.pos.z - Math.cos(a) * 900));
        d += Math.random() * 120; if (d > top) { top = d; best = a; }
      }
    }
    this.g.spawnAt(Math.sin(best) * 900, Math.cos(best) * 900, best);
  }
  onShot(p: THREE.Vector3, v: THREE.Vector3) { if (this.active && this.shots.length < 8) this.shots.push([p.x, p.y, p.z, v.x, v.y, v.z].map(round)); }
  onMissile(p: THREE.Vector3, v: THREE.Vector3, target: Unit | null) {
    if (!this.active) return;
    let to = -1; for (const [id, r] of this.rivals) if (r.unit === target) to = id;
    this.broadcast({ t: "m", id: this.state.me, d: [p.x, p.y, p.z, v.x, v.y, v.z].map(round), to });
  }
  onHit(u: Unit, dmg: number) {
    for (const [to, r] of this.rivals) if (r.unit === u) {
      const m: Msg = { t: "hit", id: this.state.me, to, dmg: round(dmg) };
      if (this.state.isHost) { const l = this.links.find((x) => x.id === to); if (l) this.send(l, m); } else this.broadcast(m);
    }
  }
  private takeHit(from: number, dmg: number) {
    if (!this.active || !Number.isFinite(dmg)) return;
    if (this.g.untouchable) return;
    this.lastHitBy = from; this.lastHitAt = performance.now();
    this.g.takeRivalHit(Math.min(80, Math.max(0, dmg)), this.rivals.get(from)?.unit.pos);
  }
  /** Called by the engine whenever the local ship is destroyed, by fire or by flying into something. */
  onDeath() {
    if (!this.active || this.respawnT > 0) return;
    const by = performance.now() - this.lastHitAt < 8000 ? this.lastHitBy : -1;
    this.lastHitBy = -1; this.respawnT = RESPAWN; this.put({ respawn: Math.ceil(RESPAWN) });
    if (this.state.isHost) this.score(0, by); else this.broadcast({ t: "dead", by });
  }

  /* ================= rivals ================= */
  private syncRivals() {
    if (!this.active) return;
    for (const [id, r] of this.rivals) { const p = this.pilot(id); if (!p || p.craft !== r.craftId) this.dropRival(id); }
    for (const p of this.state.pilots) if (p.id !== this.state.me && !this.rivals.has(p.id)) {
      const craft = makePlayer(this.g.mats, p.craft); craft.group.visible = false; this.g.scene.add(craft.group);
      const spec = AIRCRAFT_LIST.find((a) => a.id === p.craft)!;
      const trails = [0, 1].map(() => { const t = new Ribbon(40, 0.3, spec.tipColor, p.craft === "gemini-neon"); this.g.scene.add(t.mesh); return t; });
      const unit = this.g.addRival(p.name, craft.group);
      this.rivals.set(p.id, { unit, craft, craftId: p.craft, snaps: [], offset: Infinity, trails, boosting: false, seen: 0 });
    }
  }
  private dropRival(id: number) {
    const r = this.rivals.get(id); if (!r) return;
    r.unit.alive = false; this.g.units = this.g.units.filter((u) => u !== r.unit);
    r.craft.group.removeFromParent(); r.craft.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); }); r.craft.plumeMat.dispose();
    r.trails.forEach((t) => t.dispose()); this.rivals.delete(id);
  }
  private dropRivals() { for (const id of [...this.rivals.keys()]) this.dropRival(id); }

  private flight(m: Extract<Msg, { t: "s" | "m" }>) {
    const r = this.rivals.get(m.id ?? -1); if (!r || !this.active) return;
    if (m.t === "m") {
      if (finite(m.d, 6)) this.g.rivalMissile(new THREE.Vector3(m.d[0], m.d[1], m.d[2]), new THREE.Vector3(m.d[3], m.d[4], m.d[5]), m.to === this.state.me ? "me" : this.rivals.get(m.to)?.unit ?? null);
      return;
    }
    if (!finite(m.d, 14)) return;
    const d = m.d, now = performance.now(), u = r.unit; r.seen = now;
    // Smallest observed gap between clocks is the least-delayed packet; let it drift up slowly.
    r.offset = Math.min(now - d[0], r.offset + 0.5);
    u.hp = d[11]; u.max = Math.max(1, d[12]); r.boosting = (d[13] & 2) > 0;
    if (!(d[13] & 1)) { u.alive = false; r.craft.group.visible = false; r.snaps = []; return; }
    const s: Snap = { t: d[0], p: new THREE.Vector3(d[1], d[2], d[3]), q: new THREE.Quaternion(d[4], d[5], d[6], d[7]).normalize(), v: new THREE.Vector3(d[8], d[9], d[10]) };
    if (!r.snaps.length) { u.pos.copy(s.p); r.trails.forEach((t) => t.reset()); }
    r.snaps.push(s); if (r.snaps.length > 24) r.snaps.shift();
    u.alive = true;
    if (Array.isArray(m.b)) for (const b of m.b.slice(0, 8)) if (finite(b, 6)) this.g.rivalShot(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5]));
  }

  /** Runs every frame of a match with real (not slow-motion) time. */
  update(dt: number) {
    if (!this.active) return;
    const now = performance.now(), g = this.g;
    if (this.feedUntil.length && this.feedUntil[0] < now) { this.feedUntil.shift(); this.put({ feed: this.state.feed.slice(1) }); }
    if (this.respawnT > 0) {
      this.respawnT -= dt; const left = Math.max(0, Math.ceil(this.respawnT));
      if (left !== this.state.respawn) this.put({ respawn: left });
      if (this.respawnT <= 0) this.spawn();
    }
    for (const r of this.rivals.values()) {
      const u = r.unit;
      if (now - r.seen > 4000) { u.alive = false; r.craft.group.visible = false; r.snaps = []; } // tab in background
      if (u.alive && r.snaps.length) {
        const at = now - r.offset - DELAY, s = r.snaps; let i = s.length - 1; while (i > 0 && s[i].t > at) i--;
        const a = s[i], b = s[i + 1];
        if (b && at >= a.t) { const k = (at - a.t) / Math.max(1, b.t - a.t); u.pos.lerpVectors(a.p, b.p, k); u.vel.lerpVectors(a.v, b.v, k); r.craft.group.quaternion.slerpQuaternions(a.q, b.q, k); }
        else { u.pos.copy(a.p).addScaledVector(a.v, THREE.MathUtils.clamp((at - a.t) / 1000, 0, 0.3)); u.vel.copy(a.v); r.craft.group.quaternion.copy(a.q); }
        r.craft.group.position.copy(u.pos); r.craft.group.visible = true;
        const thr = r.boosting ? 1.5 : 0.55; r.craft.plumes.forEach((p) => p.scale.set(1, 1, thr)); r.craft.plumeMat.uniforms.p.value = thr * 0.7; r.craft.plumeMat.uniforms.t.value = now / 1000;
      }
      r.trails.forEach((t, i) => { const o = r.craft.tipOffsets[i]; tmp.set(o[0], o[1], o[2]).applyQuaternion(r.craft.group.quaternion).add(u.pos); t.push(tmp, u.alive && r.snaps.length ? (r.boosting ? 0.4 : 0.16) : 0, dt, g.camera.position); });
    }
    this.sendT += dt;
    if (this.sendT >= SEND_EVERY) {
      this.sendT = 0; const f = g.flightState();
      const m: Msg = { t: "s", id: this.state.me, d: [Math.round(now), ...f.map(round)] };
      if (this.shots.length) { m.b = this.shots; this.shots = []; }
      this.broadcast(m);
    }
  }
}
