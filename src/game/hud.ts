import * as THREE from "three";
import { WORLD_SIZE } from "./world";
import type { Engine } from "./engine";

const CHALK = "#f6efe0", RED = "#ff5a2e", ACID = "#e6f24a", NEON = "#00f0ff", MAGENTA = "#ff4da6";
const v = new THREE.Vector3();
const FONT = '"Instrument Sans Variable", sans-serif';

/** World-anchored HUD + live Gemini Neon radar minimap & fullscreen tactical map. */
export function drawHud(c: CanvasRenderingContext2D, g: Engine) {
  const W = innerWidth, H = innerHeight;
  c.clearRect(0, 0, W, H);
  if (!g.flying) return;

  if (g.mapOpen) {
    drawFullMap(c, g, W, H);
    return;
  }

  c.lineCap = "butt"; c.shadowColor = "rgba(10,25,32,.65)"; c.shadowBlur = 4;
  const proj = (p: THREE.Vector3) => { v.copy(p).project(g.camera); const front = v.z < 1; return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H, front, nx: v.x, ny: v.y }; };
  const dist = (p: THREE.Vector3) => p.distanceTo(g.pos);
  const text = (s: string, x: number, y: number, col = CHALK, size = 13, align: CanvasTextAlign = "center") => { c.font = `600 ${size}px ${FONT}`; c.textAlign = align; c.fillStyle = col; c.fillText(s, x, y); };

  /** Pins an off-screen point to an ellipse around the centre. */
  const edge = (s: ReturnType<typeof proj>) => {
    let dx = s.nx, dy = -s.ny; if (!s.front) { dx = -dx; dy = -dy; }
    const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    const rx = Math.min(W * 0.4, H * 0.62), ry = H * 0.33;
    return { x: W / 2 + dx * rx, y: H / 2 + dy * ry, a: Math.atan2(dy, dx) };
  };
  const arrow = (x: number, y: number, a: number, col: string, s: number) => { c.save(); c.translate(x, y); c.rotate(a); c.fillStyle = col; c.beginPath(); c.moveTo(s, 0); c.lineTo(-s * 0.7, -s * 0.75); c.lineTo(-s * 0.3, 0); c.lineTo(-s * 0.7, s * 0.75); c.fill(); c.restore(); };

  const used: number[] = [];
  for (const m of g.markers()) {
    const s = proj(m.p), on = s.front && Math.abs(s.nx) < 0.92 && Math.abs(s.ny) < 0.85, d = `${Math.round(dist(m.p))} m`;
    if (on) {
      c.strokeStyle = RED; c.lineWidth = 2.5;
      c.beginPath(); c.moveTo(s.x, s.y - 11); c.lineTo(s.x + 11, s.y); c.lineTo(s.x, s.y + 11); c.lineTo(s.x - 11, s.y); c.closePath(); c.stroke();
      text(m.label, s.x, s.y - 34); text(d, s.x, s.y - 18, "rgba(246,239,224,.85)", 12);
    } else {
      const e = edge(s);
      while (used.some((y) => Math.abs(y - e.y) < 24)) e.y += 24;
      used.push(e.y);
      arrow(e.x, e.y, e.a, RED, 15);
      text(m.label, e.x - Math.cos(e.a) * 34, e.y - Math.sin(e.a) * 30 + 4, CHALK, 12);
    }
  }

  for (const u of g.units) {
    const rival = u.kind === "rival", air = rival || u.kind === "fighter";
    if (!u.alive) continue; const d = dist(u.pos); if (!air && d > (u.relay ? 850 : 1150)) continue;
    const s = proj(u.pos), on = s.front && Math.abs(s.nx) < 1 && Math.abs(s.ny) < 1;
    if (!on) { if (air && (rival || d < 1600)) { const e = edge(s); arrow(e.x, e.y, e.a, ACID, 10); if (rival) text(u.label, e.x - Math.cos(e.a) * 30, e.y - Math.sin(e.a) * 24 + 4, CHALK, 12); } continue; }
    if (u.shielded) { if (d < 650) text("Shielded", s.x, s.y - 10, "rgba(230,242,74,.95)", 12); continue; }
    const r = Math.max(9, Math.min(46, (u.r * 1.25 * H) / (2 * Math.tan((g.camera.fov * Math.PI) / 360) * d))), k = r * 0.45, hot = u === g.lockTarget;
    c.strokeStyle = hot ? RED : air ? ACID : "rgba(230,242,74,.7)"; c.lineWidth = hot ? 2.5 : 1.5; c.beginPath();
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { c.moveTo(s.x + a * r, s.y + b * (r - k)); c.lineTo(s.x + a * r, s.y + b * r); c.lineTo(s.x + a * (r - k), s.y + b * r); }
    c.stroke();
    if (u.hp < u.max) { c.fillStyle = "rgba(12,28,34,.6)"; c.fillRect(s.x - r, s.y - r - 8, r * 2, 3); c.fillStyle = CHALK; c.fillRect(s.x - r, s.y - r - 8, (r * 2 * u.hp) / u.max, 3); }
    if (rival) text(u.label, s.x, s.y - r - 14, CHALK, 13);
    if (hot) {
      const q = g.lockT, z = r + 7 + (1 - q) * 34; c.save(); c.translate(s.x, s.y); c.rotate(Math.PI / 4 + (1 - q) * 1.6); c.globalAlpha = 0.35 + q * 0.65; c.strokeRect(-z * 0.78, -z * 0.78, z * 1.56, z * 1.56); c.restore();
      text(q >= 1 ? `Locked · ${Math.round(d)} m` : rival ? `${Math.round(d)} m` : u.label, s.x, s.y + z * 1.1 + 18, q >= 1 ? RED : CHALK, 12);
    }
    if (air && d < 1000) { const l = proj(v.clone().copy(u.pos).addScaledVector(u.vel, d / 860)); c.fillStyle = ACID; c.beginPath(); c.arc(l.x, l.y, 3, 0, 7); c.fill(); }
  }

  // Reticle follows the ship's true nose
  const a = proj(g.aim), hot = !!g.focus;
  c.strokeStyle = hot ? RED : g.aircraft.id === "gemini-neon" ? NEON : CHALK;
  c.lineWidth = 2; c.beginPath();
  for (let i = 0; i < 4; i++) { const t = (i * Math.PI) / 2 + Math.PI / 4; c.moveTo(a.x + Math.cos(t - 0.42) * 19, a.y + Math.sin(t - 0.42) * 19); c.arc(a.x, a.y, 19, t - 0.42, t + 0.42); }
  c.stroke(); c.fillStyle = hot ? RED : g.aircraft.id === "gemini-neon" ? NEON : CHALK; c.fillRect(a.x - 1.5, a.y - 1.5, 3, 3);

  // Subtle center deadzone ring + cursor indicator matching 0.56 steering radius & 0.13 deadzone
  if (!g.input.touch) {
    const k = Math.min(W, H) * 0.56;
    const mx = W / 2 + g.rawMouse.x * k, my = H / 2 + g.rawMouse.y * k;
    const dz = k * 0.13;
    c.strokeStyle = g.aircraft.id === "gemini-neon" ? "rgba(0,240,255,.22)" : "rgba(246,239,224,.18)";
    c.lineWidth = 1;
    c.beginPath(); c.arc(W / 2, H / 2, dz, 0, 7); c.stroke();
    if (Math.hypot(g.rawMouse.x, g.rawMouse.y) > 0.03) {
      c.strokeStyle = "rgba(246,239,224,.26)";
      c.beginPath(); c.moveTo(W / 2, H / 2); c.lineTo(mx, my); c.stroke();
      c.strokeStyle = g.aircraft.id === "gemini-neon" ? "rgba(0,240,255,.8)" : "rgba(246,239,224,.7)";
      c.lineWidth = 1.5;
      c.beginPath(); c.arc(mx, my, 5.5, 0, 7); c.stroke();
    }
  }

  if (g.hitMark > 0 || g.killMark > 0) {
    const kill = g.killMark > 0, o = kill ? 24 + (1 - g.killMark) * 10 : 14; c.globalAlpha = Math.min(1, kill ? g.killMark * 2 : g.hitMark); c.strokeStyle = kill ? RED : CHALK; c.lineWidth = kill ? 4 : 2.5; c.beginPath();
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { c.moveTo(a.x + x * o, a.y + y * o); c.lineTo(a.x + x * (o + 9), a.y + y * (o + 9)); } c.stroke(); c.globalAlpha = 1;
  }
  if (g.hurtT > 0 && g.hurtDir !== null) {
    c.globalAlpha = g.hurtT; c.strokeStyle = RED; c.lineWidth = 9;
    c.beginPath(); c.arc(W / 2, H / 2, Math.min(W, H) * 0.3, g.hurtDir - Math.PI / 2 - 0.3, g.hurtDir - Math.PI / 2 + 0.3); c.stroke(); c.globalAlpha = 1;
  }
  if (g.terrainWarn) {
    const pulse = 0.55 + 0.45 * Math.sin(performance.now() * 0.018);
    c.globalAlpha = pulse;
    text("▲ PULL UP · TERRAIN", W / 2, H * 0.33, RED, 18);
    c.globalAlpha = 1;
  }
  if (Math.hypot(g.pos.x, g.pos.z) > 4300) text("Leaving the combat zone", W / 2, H * 0.27, RED, 18);

  // Live heading-up corner radar minimap
  drawMinimap(c, g, W);
}

function drawMinimap(c: CanvasRenderingContext2D, g: Engine, W: number) {
  if (!g.world?.mapCanvas) return;
  const desktop = W >= 640;
  const r = desktop ? 74 : 46;
  const cx = desktop ? W - 36 - r : W - 20 - r;
  const cy = desktop ? 76 + r : 186 + r;
  const range = 2200; // world meters visible from center to rim
  const pxPerMeter = r / range;
  const half = WORLD_SIZE / 2;
  const ms = g.world.mapCanvas.width;
  const data = g.getMapData();

  c.save();
  c.shadowBlur = 0;

  // Clip circle for radar screen
  c.beginPath();
  c.arc(cx, cy, r, 0, Math.PI * 2);
  c.fillStyle = "rgba(5, 18, 28, 0.88)";
  c.fill();
  c.clip();

  // Draw baked terrain map rotated heading-up around player position
  c.save();
  c.translate(cx, cy);
  c.rotate(g.yaw); // yaw=0 faces -Z (north up on canvas)
  const scale = (ms / WORLD_SIZE) / pxPerMeter;
  const drawSize = ms / scale;
  const px = ((g.pos.x + half) / WORLD_SIZE) * drawSize;
  const pz = ((g.pos.z + half) / WORLD_SIZE) * drawSize;
  c.globalAlpha = 0.88;
  c.drawImage(g.world.mapCanvas, -px, -pz, drawSize, drawSize);
  c.globalAlpha = 1;
  c.restore();

  // Range rings & crosshair
  c.strokeStyle = "rgba(0, 240, 255, 0.22)";
  c.lineWidth = 1;
  c.beginPath();
  c.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
  c.moveTo(cx - r, cy); c.lineTo(cx + r, cy);
  c.moveTo(cx, cy - r); c.lineTo(cx, cy + r);
  c.stroke();

  // Subtle rotating radar sweep cone
  const sweep = (performance.now() * 0.0022) % (Math.PI * 2);
  c.save();
  c.translate(cx, cy);
  c.rotate(sweep);
  const grad = c.createLinearGradient(0, 0, r, 0);
  grad.addColorStop(0, "rgba(0,240,255,0.22)");
  grad.addColorStop(1, "rgba(0,240,255,0.03)");
  c.fillStyle = grad;
  c.beginPath();
  c.moveTo(0, 0);
  c.arc(0, 0, r, -0.45, 0);
  c.closePath();
  c.fill();
  c.restore();

  // Forward field-of-view wedge
  c.fillStyle = "rgba(0, 240, 255, 0.1)";
  c.beginPath();
  c.moveTo(cx, cy);
  c.arc(cx, cy, r * 0.96, -Math.PI / 2 - 0.45, -Math.PI / 2 + 0.45);
  c.closePath();
  c.fill();

  // Transform world (wx, wz) -> heading-up radar (rx, ry), clamped to rim if distant
  const cos = Math.cos(g.yaw), sin = Math.sin(g.yaw);
  const toRadar = (wx: number, wz: number, clampEdge = true) => {
    const dx = wx - g.pos.x, dz = wz - g.pos.z;
    let rx = (dx * cos - dz * sin) * pxPerMeter;
    let ry = (dx * sin + dz * cos) * pxPerMeter;
    const dist = Math.hypot(rx, ry);
    const maxR = r - 7;
    if (clampEdge && dist > maxR) {
      rx = (rx / dist) * maxR;
      ry = (ry / dist) * maxR;
    }
    return { x: cx + rx, y: cy + ry, clamped: dist > maxR };
  };

  // Canyon gate blips
  for (const gt of data.gates) {
    if (gt.cleared) continue;
    const p = toRadar(gt.x, gt.z, true);
    const s = gt.active ? 5 : 3;
    c.fillStyle = gt.active ? RED : "rgba(246, 239, 224, 0.55)";
    c.save();
    c.translate(p.x, p.y);
    c.rotate(Math.PI / 4);
    c.fillRect(-s / 2, -s / 2, s, s);
    c.restore();
  }

  // Storm Relay / Flak Spire blips
  for (const rel of data.relays) {
    const p = toRadar(rel.x, rel.z, true);
    if (rel.dead) {
      c.strokeStyle = "rgba(180, 200, 210, 0.45)";
      c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(p.x - 3, p.y - 3); c.lineTo(p.x + 3, p.y + 3); c.moveTo(p.x + 3, p.y - 3); c.lineTo(p.x - 3, p.y + 3); c.stroke();
    } else {
      if (rel.shielded) {
        c.strokeStyle = NEON;
        c.lineWidth = 1.2;
        c.beginPath(); c.arc(p.x, p.y, 6, 0, Math.PI * 2); c.stroke();
      }
      c.fillStyle = RED;
      c.fillRect(p.x - 3.5, p.y - 3.5, 7, 7);
    }
  }

  // Colossus dreadnought icon
  if (data.boss) {
    const p = toRadar(data.boss.x, data.boss.z, true);
    c.save();
    c.translate(p.x, p.y);
    c.rotate(g.yaw + data.boss.angle - Math.PI / 2);
    c.fillStyle = MAGENTA;
    c.fillRect(-3.5, -10, 7, 20);
    c.strokeStyle = CHALK;
    c.lineWidth = 1;
    c.strokeRect(-3.5, -10, 7, 20);
    c.restore();
  }

  // Enemy fighter blips
  for (const f of data.fighters) {
    const p = toRadar(f.x, f.z, true);
    c.fillStyle = f.ace ? MAGENTA : ACID;
    c.beginPath();
    c.arc(p.x, p.y, f.ace ? 3.5 : 2.6, 0, Math.PI * 2);
    c.fill();
  }

  // Player icon at center pointing straight up
  c.fillStyle = NEON;
  c.beginPath();
  c.moveTo(cx, cy - 6.5);
  c.lineTo(cx + 4.5, cy + 5);
  c.lineTo(cx, cy + 2.5);
  c.lineTo(cx - 4.5, cy + 5);
  c.closePath();
  c.fill();

  c.restore();

  // Outer glowing Gemini Neon ring + cardinal ticks
  c.save();
  c.shadowColor = "rgba(0, 240, 255, 0.5)";
  c.shadowBlur = 8;
  c.strokeStyle = "rgba(0, 240, 255, 0.72)";
  c.lineWidth = 2;
  c.beginPath();
  c.arc(cx, cy, r, 0, Math.PI * 2);
  c.stroke();
  c.shadowBlur = 0;

  // Rotating compass letters around the rim
  const cardinals: [string, number][] = [["N", 0], ["E", Math.PI / 2], ["S", Math.PI], ["W", -Math.PI / 2]];
  c.font = `700 ${desktop ? 10 : 9}px ${FONT}`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  for (const [label, angle] of cardinals) {
    const a = angle + g.yaw;
    const tx = cx + Math.sin(a) * (r - 10);
    const ty = cy - Math.cos(a) * (r - 10);
    c.fillStyle = label === "N" ? NEON : "rgba(246, 239, 224, 0.78)";
    c.fillText(label, tx, ty);
  }

  // Caption under minimap
  if (desktop) {
    c.font = `600 11px ${FONT}`;
    c.textAlign = "center";
    c.textBaseline = "top";
    c.fillStyle = "rgba(0, 240, 255, 0.9)";
    c.fillText("RADAR · [M] MAP", cx, cy + r + 8);
  }
  c.restore();
}

function drawFullMap(c: CanvasRenderingContext2D, g: Engine, W: number, H: number) {
  const half = WORLD_SIZE / 2;
  const size = Math.min(W * 0.78, H * 0.72, 600);
  const left = (W - size) / 2;
  const top = (H - size) / 2 - 8;
  const toScreen = (wx: number, wz: number) => ({
    x: left + ((wx + half) / WORLD_SIZE) * size,
    y: top + ((wz + half) / WORLD_SIZE) * size,
  });
  const data = g.getMapData();

  c.save();
  // Backdrop tint
  c.fillStyle = "rgba(5, 16, 24, 0.84)";
  c.fillRect(0, 0, W, H);

  // Header
  c.font = `800 32px "Big Shoulders Display", sans-serif`;
  c.textAlign = "center";
  c.fillStyle = CHALK;
  c.fillText("ARCHIPELAGO TACTICAL MAP", W / 2, top - 34);
  c.font = `600 13px ${FONT}`;
  c.fillStyle = NEON;
  c.fillText("HALDEN SECTOR · 9.0 × 9.0 KM · PRESS [M] OR [ESC] TO " + (g.mp.active ? "CLOSE · YOUR SHIP IS STILL FLYING" : "RESUME"), W / 2, top - 14);

  // Map panel border
  c.shadowColor = "rgba(0, 240, 255, 0.35)";
  c.shadowBlur = 16;
  c.strokeStyle = NEON;
  c.lineWidth = 2;
  c.strokeRect(left, top, size, size);
  c.shadowBlur = 0;

  // Draw terrain canvas
  c.drawImage(g.world.mapCanvas, left, top, size, size);

  // Subtle dashed corridor connecting canyon beacon gates
  if (data.gates.length > 1) {
    c.strokeStyle = "rgba(255, 90, 46, 0.75)";
    c.lineWidth = 2;
    c.setLineDash([6, 5]);
    c.beginPath();
    data.gates.forEach((gt, i) => {
      const p = toScreen(gt.x, gt.z);
      if (i === 0) c.moveTo(p.x, p.y);
      else c.lineTo(p.x, p.y);
    });
    c.stroke();
    c.setLineDash([]);
  }

  // Gate icons
  data.gates.forEach((gt, i) => {
    const p = toScreen(gt.x, gt.z);
    c.save();
    c.translate(p.x, p.y);
    c.rotate(Math.PI / 4);
    const s = gt.active ? 9 : 6;
    c.fillStyle = gt.cleared ? "rgba(0, 240, 255, 0.55)" : gt.active ? RED : CHALK;
    c.fillRect(-s / 2, -s / 2, s, s);
    c.restore();
    if (gt.active) {
      c.font = `700 11px ${FONT}`;
      c.textAlign = "left";
      c.fillStyle = CHALK;
      c.fillText(`GATE ${i + 1}`, p.x + 10, p.y + 4);
    }
  });

  // Relays & Flak Spire
  for (const rel of data.relays) {
    const p = toScreen(rel.x, rel.z);
    if (rel.dead) {
      c.strokeStyle = "rgba(180,200,210,0.5)";
      c.lineWidth = 2;
      c.beginPath(); c.moveTo(p.x - 6, p.y - 6); c.lineTo(p.x + 6, p.y + 6); c.moveTo(p.x + 6, p.y - 6); c.lineTo(p.x - 6, p.y + 6); c.stroke();
    } else {
      if (rel.shielded) {
        c.strokeStyle = NEON;
        c.lineWidth = 2;
        c.beginPath(); c.arc(p.x, p.y, 11, 0, Math.PI * 2); c.stroke();
      }
      c.fillStyle = RED;
      c.fillRect(p.x - 5.5, p.y - 5.5, 11, 11);
    }
    c.font = `700 11px ${FONT}`;
    c.textAlign = "center";
    c.fillStyle = rel.dead ? "rgba(180,200,210,0.65)" : CHALK;
    c.fillText(rel.name.toUpperCase(), p.x, p.y - 16);
    c.fillStyle = rel.dead ? "rgba(180,200,210,0.5)" : rel.shielded ? NEON : RED;
    c.fillText(rel.dead ? "DESTROYED" : rel.shielded ? "SHIELDED" : "EXPOSED", p.x, p.y + 20);
  }

  // Dreadnought Colossus
  if (data.boss) {
    const p = toScreen(data.boss.x, data.boss.z);
    c.save();
    c.translate(p.x, p.y);
    c.rotate(data.boss.angle - Math.PI / 2);
    c.fillStyle = MAGENTA;
    c.fillRect(-6, -18, 12, 36);
    c.strokeStyle = CHALK;
    c.lineWidth = 1.5;
    c.strokeRect(-6, -18, 12, 36);
    c.restore();
    c.font = `700 12px ${FONT}`;
    c.textAlign = "center";
    c.fillStyle = MAGENTA;
    c.fillText("DREADNOUGHT COLOSSUS", p.x, p.y - 26);
  }

  // Hostile Fighters
  for (const f of data.fighters) {
    const p = toScreen(f.x, f.z);
    c.fillStyle = f.ace ? MAGENTA : ACID;
    c.beginPath();
    c.arc(p.x, p.y, f.ace ? 5 : 4, 0, Math.PI * 2);
    c.fill();
  }

  // Player position & heading cone
  const pl = toScreen(g.pos.x, g.pos.z);
  c.save();
  c.translate(pl.x, pl.y);
  c.rotate(-g.yaw);
  c.fillStyle = "rgba(0, 240, 255, 0.16)";
  c.beginPath();
  c.moveTo(0, 0);
  c.arc(0, 0, 56, -Math.PI / 2 - 0.45, -Math.PI / 2 + 0.45);
  c.closePath();
  c.fill();
  c.fillStyle = NEON;
  c.strokeStyle = "#041218";
  c.lineWidth = 1.5;
  c.beginPath();
  c.moveTo(0, -10);
  c.lineTo(7, 8);
  c.lineTo(0, 4);
  c.lineTo(-7, 8);
  c.closePath();
  c.fill();
  c.stroke();
  c.restore();

  // North indicator
  c.font = `700 13px ${FONT}`;
  c.textAlign = "left";
  c.fillStyle = NEON;
  c.fillText("▲ N", left + 12, top + 20);

  // Legend + live telemetry footer
  const fy = top + size + 24;
  c.font = `600 12px ${FONT}`;
  c.textAlign = "center";
  const hdg = Math.round((((-g.yaw * 180) / Math.PI) % 360 + 360) % 360);
  c.fillStyle = CHALK;
  c.fillText(
    `${g.aircraft.name.toUpperCase()} (${g.aircraft.code})   ·   POS ${Math.round(g.pos.x)}, ${Math.round(g.pos.z)}   ·   HDG ${hdg}°   ·   ALT ${Math.round(g.pos.y)} m   ·   SPD ${Math.round(g.speed * 3.6)} km/h`,
    W / 2,
    fy
  );

  // Legend chips spaced cleanly by measured text width
  const items: [string, string][] = [
    [NEON, "YOU"],
    [RED, "RELAY / GATE"],
    [ACID, g.mp.active ? "RIVAL" : "INTERCEPTOR"],
    [MAGENTA, "ACE / COLOSSUS"],
  ];
  const gap = 28;
  const widths = items.map(([, label]) => 16 + c.measureText(label).width);
  const totalW = widths.reduce((a, b) => a + b, 0) + gap * (items.length - 1);
  let lx = (W - totalW) / 2;
  c.textAlign = "left";
  items.forEach(([col, label], i) => {
    c.fillStyle = col;
    c.fillRect(lx, fy + 16, 10, 10);
    c.fillStyle = "rgba(246,239,224,0.88)";
    c.fillText(label, lx + 15, fy + 25);
    lx += widths[i] + gap;
  });

  c.restore();
}
