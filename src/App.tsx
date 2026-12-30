import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from "react";
import { Engine, readStore, writeStore, type Difficulty, type Settings, type UiState } from "./game/engine";
import { MISSIONS, nextStoryMissionId } from "./game/story";
import { AIRCRAFT_LIST, getAircraft } from "./game/aircraft";
import { DogfightHud, Lobby, inviteCode } from "./Lobby";

const SAVE = "saltwing-settings-v2";
const DIFFS: { id: Difficulty; name: string; note: string }[] = [
  { id: "cadet", name: "Cadet", note: "Half damage, thinner patrols" },
  { id: "pilot", name: "Pilot", note: "The intended fight" },
  { id: "ace", name: "Ace", note: "More of them, and they rarely miss" },
];
const CONTROLS = [
  ["Steer", "Mouse (gentle attitude pitch) or arrow keys"],
  ["Cannons", "Left click or Space"],
  ["Missile", "Right click or F (lock-on)"],
  ["Tactical Map", "M (pauses mid-flight to inspect map)"],
  ["Boost", "Hold Shift or W for high speed"],
  ["Brake", "Hold S for slow precision"],
  ["Barrel roll", "A / D, deflects incoming fire"],
  ["Pause", "Esc"],
];

function loadSettings(): Settings {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches, touch = matchMedia("(pointer: coarse)").matches;
  const base: Settings = { sensitivity: 0.6, invert: false, volume: 0.7, music: 0.6, shake: !calm, quality: touch ? "low" : "high" };
  try { return { ...base, ...JSON.parse(readStore(SAVE) ?? "{}") }; } catch { return base; }
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export default function App() {
  const gl = useRef<HTMLCanvasElement>(null), hud = useRef<HTMLCanvasElement>(null), made = useRef<Engine | null>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [settings, setSettings] = useState(loadSettings);
  const [diff, setDiff] = useState<Difficulty>("pilot");
  useEffect(() => {
    made.current ??= new Engine(gl.current!, hud.current!, settings);
    setEngine(made.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const change = (s: Settings) => { setSettings(s); engine?.apply(s); writeStore(SAVE, JSON.stringify(s)); };
  return (
    <main className="fixed inset-0 overflow-hidden bg-deep text-chalk select-none">
      <canvas ref={gl} className="absolute inset-0 h-full w-full" />
      <canvas ref={hud} className="absolute inset-0 h-full w-full touch-none" aria-label="Saltwing game view" />
      {engine ? <Layer engine={engine} settings={settings} change={change} diff={diff} setDiff={setDiff} /> : null}
    </main>
  );
}

function Layer({
  engine, settings, change, diff, setDiff,
}: {
  engine: Engine; settings: Settings; change: (s: Settings) => void; diff: Difficulty; setDiff: (d: Difficulty) => void;
}) {
  const ui = useSyncExternalStore(engine.subscribe, engine.snapshot);
  const playing = ui.screen === "playing" && !ui.mp.menu;
  const atMenu = ui.screen === "menu", invited = useRef(false);
  useEffect(() => { if (atMenu && !invited.current && inviteCode()) { invited.current = true; engine.showLobby(); } }, [atMenu, engine]);
  useEffect(() => { document.body.style.cursor = playing ? "none" : ""; }, [playing]);
  return (
    <>
      {ui.screen === "loading" && <Loading p={ui.progress} />}
      {ui.screen === "error" && (
        <Center title="No 3D here"><p className="max-w-md text-lg">Saltwing needs WebGL 2. Turn on hardware acceleration in your browser settings, then reload the page.</p></Center>
      )}
      {ui.screen === "menu" && <Menu engine={engine} ui={ui} settings={settings} change={change} diff={diff} setDiff={setDiff} />}
      {ui.screen === "briefing" && <Briefing engine={engine} ui={ui} diff={diff} setDiff={setDiff} />}
      {ui.screen === "lobby" && <Lobby engine={engine} ui={ui} />}
      {ui.screen === "playing" && <Hud ui={ui} engine={engine} />}
      {ui.screen === "paused" && <Paused engine={engine} ui={ui} settings={settings} change={change} />}
      {ui.screen === "dead" && (
        <Center title={ui.deathTitle} tint>
          <p className="text-lg font-semibold text-signal-bright">{ui.deathReason}</p>
          <p className="mt-2 max-w-md text-lg">
            You restart at “{ui.objective}” with full hull.{ui.missionId === 1 && ui.step === 1 && " Relays you destroyed stay destroyed."}
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button primary autoFocus onClick={() => engine.retry()}>Fly again</Button>
            <Button onClick={() => engine.openBriefing(ui.missionId)}>Mission briefing</Button>
            <Button onClick={() => engine.toMenu()}>Quit to menu</Button>
          </div>
        </Center>
      )}
      {ui.screen === "results" && <Results ui={ui} engine={engine} diff={diff} />}
    </>
  );
}

function Loading({ p }: { p: number }) {
  return (
    <div className="absolute inset-0 flex flex-col justify-end bg-deep p-[clamp(1.5rem,5vw,4.5rem)]">
      <h1 className="font-display text-[clamp(4.5rem,17vw,15rem)] leading-[.8] font-black uppercase">Saltwing</h1>
      <div className="mt-8 h-1.5 w-full bg-chalk/15" role="progressbar" aria-valuenow={Math.round(p * 100)} aria-label="Loading">
        <div className="h-full origin-left bg-signal transition-transform duration-200" style={{ transform: `scaleX(${p})` }} />
      </div>
      <p className="mt-3 text-base">Raising the archipelago</p>
    </div>
  );
}

export function Button({ children, primary, ...p }: { children: ReactNode; primary?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...p} className={`cut min-h-12 shrink-0 cursor-pointer disabled:cursor-default disabled:opacity-55 px-7 py-2.5 text-lg font-semibold transition-colors duration-150 ${primary ? "bg-signal text-ink hover:bg-chalk" : "bg-deep/75 text-chalk hover:bg-chalk hover:text-ink"}`}>
      {children}
    </button>
  );
}

function Menu({
  engine, ui, settings, change, diff, setDiff,
}: {
  engine: Engine; ui: UiState; settings: Settings; change: (s: Settings) => void; diff: Difficulty; setDiff: (d: Difficulty) => void;
}) {
  const [panel, setPanel] = useState<"none" | "hangar" | "chapters" | "settings" | "controls">("none");
  const toggle = (p: "hangar" | "chapters" | "settings" | "controls") => {
    engine.sound.click();
    const next = panel === p ? "none" : p;
    setPanel(next);
    engine.setHangarOpen(next === "hangar");
  };
  useEffect(() => () => engine.setHangarOpen(false), [engine]);

  const nextId = nextStoryMissionId(ui.campaign);
  const doneCount = MISSIONS.filter((m) => ui.campaign[m.id]?.completed).length;
  const nextMission = MISSIONS[nextId];
  const craft = getAircraft(ui.aircraftId);

  return (
    <div className="menu-scrim absolute inset-0 overflow-y-auto">
      <div className={`flex min-h-full flex-col justify-end p-[clamp(1.25rem,4vw,3.5rem)] ${panel === "none" ? "gap-6" : "gap-4"}`}>
        <header className="rise">
          <p className="mb-1.5 text-sm font-semibold tracking-[0.2em] text-neon uppercase">
            Halden Line · {craft.name} ({craft.code}) · Campaign {doneCount}/{MISSIONS.length}
          </p>
          <h1 className={`font-display leading-[.8] font-black uppercase transition-all ${panel === "none" ? "text-[clamp(4.2rem,11.5vw,11rem)]" : "text-[clamp(2.8rem,6.5vw,5.6rem)]"}`}>
            Saltwing
          </h1>
          {panel === "none" && (
            <p className="mt-4 max-w-[38ch] text-xl leading-snug font-medium">
              Four story chapters across the Halden archipelago—choose your jet, read the radar, and bring down the Colossus.
            </p>
          )}
        </header>

        {panel === "hangar" && <HangarPanel engine={engine} ui={ui} />}

        {panel === "chapters" && (
          <div className="cut max-w-2xl bg-deep/90 p-5 sm:p-6">
            <div className="mb-3 flex items-baseline justify-between gap-4">
              <h2 className="font-display text-3xl font-extrabold uppercase">Select Story Mission</h2>
              <span className="text-sm text-chalk/75">{doneCount} of {MISSIONS.length} completed</span>
            </div>
            <div className="grid gap-2.5">
              {MISSIONS.map((m) => {
                const prog = ui.campaign[m.id];
                return (
                  <button
                    key={m.id}
                    onClick={() => engine.openBriefing(m.id)}
                    className="cut-sm group flex cursor-pointer items-center justify-between gap-4 bg-ink/55 px-4 py-3 text-left transition-colors duration-150 hover:bg-chalk hover:text-ink"
                  >
                    <div>
                      <p className="text-xs font-semibold tracking-[0.16em] text-neon uppercase group-hover:text-ink/70">
                        {m.chapter} · {m.location} · {m.timeOfDay}
                      </p>
                      <p className="font-display text-2xl leading-tight font-extrabold uppercase">{m.title}</p>
                      <p className="text-sm text-chalk/80 group-hover:text-ink/80">{m.subtitle}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      {prog?.completed ? (
                        <span className="cut-sm bg-signal px-3 py-1 font-display text-2xl leading-none font-black text-ink">
                          {prog.bestRank}
                        </span>
                      ) : (
                        <span className="text-xs font-semibold tracking-wider uppercase opacity-75">Play →</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {(panel === "settings" || panel === "controls") && (
          <div className="cut max-w-xl bg-deep/85 p-6">
            {panel === "settings" ? <SettingsPanel s={settings} change={change} /> : <Controls />}
          </div>
        )}

        <div className="rise-late flex flex-col items-start gap-5">
          <fieldset className={panel === "none" ? "" : "hidden"}>
            <legend className="sr-only">Difficulty</legend>
            <div className="flex">
              {DIFFS.map((d) => (
                <label key={d.id} className="min-h-11 cursor-pointer bg-deep/75 px-5 py-2.5 text-base font-semibold transition-colors duration-150 has-checked:bg-chalk has-checked:text-ink has-focus-visible:outline-3 has-focus-visible:outline-signal">
                  <input type="radio" name="difficulty" className="sr-only" checked={diff === d.id} onChange={() => { setDiff(d.id); engine.sound.click(); }} />{d.name}
                </label>
              ))}
            </div>
            <p className="mt-2 text-base">{DIFFS.find((d) => d.id === diff)!.note}</p>
          </fieldset>
          <div className="flex flex-wrap gap-3">
            <Button primary autoFocus onClick={() => engine.openBriefing(nextId)}>
              {doneCount > 0 && doneCount < MISSIONS.length ? `Continue · ${nextMission.chapter}` : "Story Mode"}
            </Button>
            <Button onClick={() => engine.showLobby()}>Multiplayer</Button>
            <Button aria-expanded={panel === "hangar"} onClick={() => toggle("hangar")}>
              Aircraft ({AIRCRAFT_LIST.length})
            </Button>
            <Button aria-expanded={panel === "chapters"} onClick={() => toggle("chapters")}>Missions ({MISSIONS.length})</Button>
            <Button aria-expanded={panel === "controls"} onClick={() => toggle("controls")}>Controls</Button>
            <Button aria-expanded={panel === "settings"} onClick={() => toggle("settings")}>Settings</Button>
          </div>
          {ui.best > 0 && <p className="text-base tabular-nums">Best sortie score {ui.best.toLocaleString()}</p>}
        </div>
      </div>
    </div>
  );
}

const StatBar = ({ label, value, color }: { label: string; value: number; color: string }) => (
  <div className="grid grid-cols-[4.5rem_1fr_2.2rem] items-center gap-2 text-xs font-semibold">
    <span className="uppercase tracking-wider opacity-80">{label}</span>
    <span className="cut-sm block h-2 bg-ink/70">
      <span className={`block h-full origin-left transition-all duration-200 ${color}`} style={{ width: `${value}%` }} />
    </span>
    <span className="text-right tabular-nums opacity-90">{value}</span>
  </div>
);

function HangarPanel({ engine, ui }: { engine: Engine; ui: UiState }) {
  const craft = getAircraft(ui.aircraftId);
  return (
    <div className="cut max-w-xl border-l-2 border-neon bg-deep/90 p-4 sm:p-5">
      <div className="mb-2.5 flex items-baseline justify-between gap-4">
        <h2 className="font-display text-2xl font-extrabold uppercase sm:text-3xl">Select Aircraft</h2>
        <span className="text-xs font-semibold tracking-widest text-neon uppercase">Live 3D Preview</span>
      </div>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {AIRCRAFT_LIST.map((a) => {
          const active = a.id === ui.aircraftId;
          return (
            <button
              key={a.id}
              onClick={() => engine.selectAircraft(a.id)}
              className={`cut-sm flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left transition-colors duration-150 ${
                active ? "bg-chalk text-ink" : "bg-ink/65 text-chalk hover:bg-ink/90"
              }`}
            >
              <div>
                <p className={`text-[10px] font-bold tracking-widest uppercase ${active ? "text-ink/70" : "text-neon"}`}>
                  {a.code} · {a.role}
                </p>
                <p className="font-display text-[1.45rem] leading-none font-black uppercase">{a.name}</p>
              </div>
              <div className="flex shrink-0 gap-1" aria-hidden="true">
                {a.swatch.map((col, idx) => (
                  <span key={idx} className="block h-5 w-2 rounded-[1px] ring-1 ring-black/25" style={{ backgroundColor: col }} />
                ))}
              </div>
            </button>
          );
        })}
      </div>
      <div className="mt-3 border-t border-chalk/15 pt-3">
        <p className="text-sm leading-snug text-chalk/90">{craft.description}</p>
        <div className="mt-2.5 grid gap-1 sm:grid-cols-2 sm:gap-x-6">
          <StatBar label="Speed" value={craft.ratings.speed} color="bg-neon" />
          <StatBar label="Agility" value={craft.ratings.agility} color="bg-chalk" />
          <StatBar label="Armor" value={craft.ratings.armor} color="bg-signal" />
          <StatBar label="Firepower" value={craft.ratings.firepower} color="bg-neon-pink" />
        </div>
        <p className="mt-2 text-xs font-semibold text-chalk/75">
          Cruise {Math.round(craft.stats.cruiseSpeed * 3.6)} km/h · Boost {Math.round(craft.stats.boostSpeed * 3.6)} km/h · {craft.stats.missiles} Missiles · {craft.stats.hull} Hull / {craft.stats.shield} Shield
        </p>
      </div>
    </div>
  );
}

function Briefing({
  engine, ui, diff, setDiff,
}: {
  engine: Engine; ui: UiState; diff: Difficulty; setDiff: (d: Difficulty) => void;
}) {
  const m = MISSIONS[ui.missionId] ?? MISSIONS[0];
  const prog = ui.campaign[m.id];
  return (
    <div className="menu-scrim absolute inset-0 overflow-y-auto">
      <div className="flex min-h-full max-w-3xl flex-col justify-center gap-4 p-[clamp(1.25rem,3.5vw,3.25rem)]">
        <header className="rise">
          <p className="text-sm font-semibold tracking-[0.2em] text-neon uppercase">
            {m.chapter} · {m.location} · {m.timeOfDay}
          </p>
          <h2 className="mt-1 font-display text-[clamp(3rem,7.2vw,6.2rem)] leading-[.84] font-black uppercase">
            {m.title}
          </h2>
          <p className="mt-3 max-w-[54ch] text-base leading-relaxed text-chalk/95 sm:text-lg">{m.briefing}</p>
        </header>

        <div className="rise-late cut grid gap-3 bg-deep/85 p-4 sm:p-5">
          <div>
            <p className="mb-2 text-xs font-semibold tracking-[0.18em] text-signal-bright uppercase">Mission Objectives</p>
            <ol className="grid gap-1.5 text-base">
              {m.objectives.map((obj, i) => (
                <li key={obj} className="flex gap-3">
                  <span className="font-display text-xl leading-tight font-black text-signal">0{i + 1}</span>
                  <span>{obj}</span>
                </li>
              ))}
            </ol>
          </div>
          <div className="border-t border-chalk/15 pt-3 text-sm text-chalk/80">
            <span className="font-semibold text-chalk">Threat profile:</span> {m.threat}
            {prog?.completed && (
              <span className="ml-4 font-semibold text-signal-bright">
                Best Rank {prog.bestRank} · {prog.bestScore.toLocaleString()}
              </span>
            )}
          </div>
        </div>

        <div className="rise-late flex flex-col items-start gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs font-semibold tracking-widest text-neon uppercase">Aircraft:</span>
            {AIRCRAFT_LIST.map((a) => (
              <button
                key={a.id}
                onClick={() => engine.selectAircraft(a.id)}
                className={`cut-sm cursor-pointer px-3 py-1.5 text-xs font-bold uppercase tracking-wider transition-colors ${
                  a.id === ui.aircraftId ? "bg-neon text-ink" : "bg-deep/80 text-chalk hover:bg-chalk hover:text-ink"
                }`}
              >
                {a.name}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex">
              {DIFFS.map((d) => (
                <label key={d.id} className="min-h-10 cursor-pointer bg-deep/75 px-4 py-2 text-sm font-semibold transition-colors duration-150 has-checked:bg-chalk has-checked:text-ink">
                  <input type="radio" name="brief-diff" className="sr-only" checked={diff === d.id} onChange={() => { setDiff(d.id); engine.sound.click(); }} />{d.name}
                </label>
              ))}
            </div>
            <span className="text-sm text-chalk/80">{DIFFS.find((d) => d.id === diff)!.note}</span>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button primary autoFocus onClick={() => engine.startMission(diff, m.id)}>Launch {m.chapter}</Button>
            {m.id > 0 && <Button onClick={() => engine.openBriefing(m.id - 1)}>← Prev</Button>}
            {m.id < MISSIONS.length - 1 && <Button onClick={() => engine.openBriefing(m.id + 1)}>Next →</Button>}
            <Button onClick={() => engine.toMenu()}>Menu</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Controls() {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-8 gap-y-2 text-base">
      {CONTROLS.map(([a, b]) => <div key={a} className="contents"><dt className="font-semibold">{a}</dt><dd>{b}</dd></div>)}
    </dl>
  );
}

function SettingsPanel({ s, change }: { s: Settings; change: (s: Settings) => void }) {
  const [reload, setReload] = useState(false);
  const range = (k: "sensitivity" | "volume" | "music", label: string, min: number, max: number) => (
    <label className="grid grid-cols-[9rem_1fr_3rem] items-center gap-3">
      {label}
      <input type="range" min={min} max={max} step={0.05} value={s[k]} onChange={(e) => change({ ...s, [k]: Number(e.target.value) })} className="h-8 accent-signal" />
      <span className="text-right text-sm tabular-nums opacity-80">{Math.round(s[k] * 100)}%</span>
    </label>
  );
  const check = (label: string, on: boolean, f: (v: boolean) => void) => (
    <label className="flex min-h-9 cursor-pointer items-center gap-3"><input type="checkbox" checked={on} onChange={(e) => f(e.target.checked)} className="size-5 accent-signal" />{label}</label>
  );
  return (
    <div className="grid gap-2 text-base">
      {range("sensitivity", "Steering", 0.2, 1.4)}{range("volume", "Master volume", 0, 1)}{range("music", "Music", 0, 1)}
      {check("Invert pitch", s.invert, (v) => change({ ...s, invert: v }))}
      {check("Camera shake and speed blur", s.shake, (v) => change({ ...s, shake: v }))}
      {check("High detail", s.quality === "high", (v) => { change({ ...s, quality: v ? "high" : "low" }); setReload(true); })}
      {reload && <p>Detail changes after you <button className="cursor-pointer font-semibold underline underline-offset-4" onClick={() => location.reload()}>reload the game</button>.</p>}
    </div>
  );
}

function Center({ title, children, tint }: { title: string; children: ReactNode; tint?: boolean }) {
  return (
    <div className={`absolute inset-0 overflow-y-auto ${tint ? "bg-[#3a0f07]/65" : "bg-deep/75"}`}>
      <div className="flex min-h-full flex-col justify-center p-[clamp(1.25rem,8vw,8rem)]">
        <h2 className="mb-5 font-display text-[clamp(4rem,11vw,10rem)] leading-[.82] font-black uppercase">{title}</h2>
        {children}
      </div>
    </div>
  );
}

function Paused({ engine, ui, settings, change }: { engine: Engine; ui: UiState; settings: Settings; change: (s: Settings) => void }) {
  const m = MISSIONS[ui.missionId] ?? MISSIONS[0];
  return (
    <Center title="Paused">
      <p className="mb-6 text-sm font-semibold tracking-[0.18em] text-signal-bright uppercase">
        {m.chapter} · {m.title} — Step {ui.step}/{ui.totalSteps}
      </p>
      <div className="flex flex-wrap gap-x-20 gap-y-8"><div className="w-full max-w-md"><SettingsPanel s={settings} change={change} /></div><Controls /></div>
      <div className="mt-9 flex flex-wrap gap-3">
        <Button primary autoFocus onClick={() => engine.resume()}>Resume</Button>
        <Button onClick={() => engine.retry()}>Restart checkpoint</Button>
        <Button onClick={() => engine.toMenu()}>Quit to menu</Button>
      </div>
    </Center>
  );
}

function Results({ ui, engine, diff }: { ui: UiState; engine: Engine; diff: Difficulty }) {
  const m = MISSIONS[ui.missionId] ?? MISSIONS[0];
  const hasNext = ui.missionId < MISSIONS.length - 1;
  const nextM = hasNext ? MISSIONS[ui.missionId + 1] : null;
  const rows: [string, string][] = [
    ["Score", ui.score.toLocaleString()],
    ["Targets destroyed", String(ui.kills)],
    ["Flight time", clock(ui.time)],
    ["Accuracy", `${Math.round(ui.accuracy * 100)}%`],
    ["Best score", ui.best.toLocaleString()],
  ];
  return (
    <div className="menu-scrim absolute inset-0 overflow-y-auto">
      <div className="flex min-h-full max-w-3xl flex-col justify-center p-[clamp(1.25rem,6vw,6rem)]">
        <p className="rise text-sm font-semibold tracking-[0.2em] text-signal-bright uppercase">
          {m.chapter} Complete · {m.title}
        </p>
        <h2 className="rise mt-1 font-display text-[clamp(3.6rem,9.5vw,8.5rem)] leading-[.82] font-black uppercase">
          {hasNext ? "Mission Cleared" : <>The coast<br />is clear</>}
        </h2>
        <p className="rise-late mt-5 max-w-[52ch] text-lg leading-relaxed">
          <b className="mr-2 text-signal-bright">{m.epilogueWho}</b>“{m.epilogue}”
        </p>
        <div className="rise-late mt-7 flex flex-wrap items-center gap-x-12 gap-y-6">
          <p className="cut bg-signal px-8 py-3 font-display text-[8rem] leading-[.9] font-black text-ink" aria-label={`Rank ${ui.rank}`}>{ui.rank}</p>
          <dl className="grid grid-cols-[auto_auto] gap-x-10 gap-y-1 text-lg tabular-nums">
            {rows.map(([a, b]) => <div key={a} className="contents"><dt>{a}</dt><dd className="text-right font-semibold">{b}</dd></div>)}
          </dl>
        </div>
        <div className="mt-9 flex flex-wrap gap-3">
          {nextM ? (
            <Button primary autoFocus onClick={() => engine.nextMission()}>
              Next: {nextM.chapter} · {nextM.title} →
            </Button>
          ) : (
            <Button primary autoFocus onClick={() => engine.toMenu()}>Campaign Complete · Menu</Button>
          )}
          <Button onClick={() => engine.startMission(diff, m.id)}>Replay {m.chapter}</Button>
          <Button onClick={() => engine.toMenu()}>Menu</Button>
        </div>
      </div>
    </div>
  );
}

const Bar = ({ v, max = 100, label, tone }: { v: number; max?: number; label: string; tone: string }) => {
  const pct = Math.max(0, Math.min(1, v / Math.max(1, max)));
  return (
    <div role="meter" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={Math.round(max)} className="grid grid-cols-[3.6rem_1fr] items-center gap-2 text-sm font-semibold">
      <span>{label}</span>
      <span className="cut-sm block h-3 bg-ink/45"><span className={`block h-full origin-left transition-transform duration-100 ${tone}`} style={{ transform: `scaleX(${pct})` }} /></span>
    </div>
  );
};

function Hud({ ui, engine }: { ui: UiState; engine: Engine }) {
  const cine = ui.cine !== null, touch = matchMedia("(pointer: coarse)").matches;
  const m = MISSIONS[ui.missionId] ?? MISSIONS[0];
  const craft = getAircraft(ui.aircraftId);
  const online = ui.mp.status === "playing";
  const hullLow = ui.hull / Math.max(1, ui.maxHull) < 0.3;
  return (
    <div className="pointer-events-none absolute inset-0 hud-text">
      <div className={`absolute inset-x-0 top-0 h-[11vh] origin-top bg-black transition-transform duration-500 ${cine ? "" : "-translate-y-[102%]"}`} />
      <div className={`absolute inset-x-0 bottom-0 h-[11vh] bg-black transition-transform duration-500 ${cine ? "" : "translate-y-[102%]"}`} />
      {ui.cine && <h2 className="rise absolute bottom-[15vh] left-[6vw] max-w-[14ch] font-display text-[clamp(3rem,8vw,7.5rem)] leading-[.85] font-black uppercase">{ui.cine}</h2>}
      {cine && <p className="absolute right-[6vw] bottom-[4vh] text-base">{touch ? "Tap" : "Click"} to skip</p>}
      {ui.radio && !ui.mapOpen && (
        <p key={ui.radio.text} role="status" className={`radio absolute left-1/2 w-[min(34rem,90vw)] lg:w-[min(38rem,44vw)] -translate-x-1/2 text-center text-lg leading-snug text-balance font-medium ${cine ? "bottom-[13vh]" : touch ? "top-52" : "top-24"}`}>
          <b className="mr-2 text-signal-bright">{ui.radio.who}</b>{ui.radio.text}
        </p>
      )}
      {!cine && !ui.mapOpen && (
        <>
          {!online && <div className="absolute top-5 left-5 max-w-[60vw] sm:top-8 sm:left-9">
            <p className="text-xs font-semibold tracking-[0.18em] text-neon uppercase">
              {m.chapter} · {m.title} · Step {ui.step}/{ui.totalSteps}
            </p>
            <h2 className="mt-0.5 font-display text-3xl leading-none font-extrabold uppercase sm:text-4xl">{ui.objective}</h2>
            <p className="mt-1 text-base font-medium">{ui.detail}</p>
          </div>}
          {!online && <p className="absolute top-5 right-5 text-right font-display text-3xl leading-none font-extrabold tabular-nums sm:top-8 sm:right-9 sm:text-4xl" aria-label="Score">{ui.score.toLocaleString()}</p>}
          {ui.boss !== null && (
            <div className="absolute top-24 left-1/2 w-[min(26rem,72vw)] xl:w-[30vw] -translate-x-1/2 sm:top-9">
              <div className="cut-sm h-3.5 bg-ink/50"><div className="h-full origin-left bg-signal transition-transform duration-200" style={{ transform: `scaleX(${ui.boss})` }} /></div>
              <p className="mt-1.5 text-center text-sm font-semibold">{ui.bossLabel}</p>
            </div>
          )}
          <div className={`absolute left-5 w-52 space-y-1.5 sm:left-9 sm:w-72 ${touch ? "top-28" : "bottom-8"}`}>
            <Bar v={ui.shield} max={ui.maxShield} label="Shield" tone={ui.aircraftId === "gemini-neon" ? "bg-neon" : "bg-chalk"} />
            <Bar v={ui.hull} max={ui.maxHull} label="Hull" tone={hullLow ? "bg-signal-bright" : "bg-signal"} />
            <Bar v={ui.boost} label="Boost" tone={ui.boosting ? "bg-signal-bright" : "bg-chalk/60"} />
          </div>
          <div className={`absolute right-5 flex items-end gap-5 sm:right-9 ${touch ? "top-16" : "bottom-8"}`}>
            {!touch && (
              <p className="text-right text-sm font-semibold tabular-nums">
                <span className="text-[11px] tracking-widest text-neon uppercase">{craft.name}</span>
                <br />
                <span className={ui.boosting ? "text-signal-bright" : ""}>
                  {Math.round(ui.speed * 3.6)} km/h{ui.boosting ? " · BOOST" : ""}
                </span>
                <br />
                {Math.round(ui.alt)} m
              </p>
            )}
            <div role="img" aria-label={`${ui.missiles} missiles`} className="flex gap-1.5">
              {Array.from({ length: ui.maxMissiles }).map((_, i) => (
                <span key={i} className={`missile block h-10 w-3 transition-colors duration-200 ${i < ui.missiles ? (ui.aircraftId === "gemini-neon" ? "bg-neon" : "bg-chalk") : "bg-ink/45"}`} />
              ))}
            </div>
          </div>
          {touch && !ui.mp.menu && <Touch engine={engine} />}
        </>
      )}
      {online && <DogfightHud engine={engine} ui={ui} touch={touch} />}
    </div>
  );
}

function Touch({ engine }: { engine: Engine }) {
  const knob = useRef<HTMLSpanElement>(null), origin = useRef<{ x: number; y: number } | null>(null);
  const move = (e: PointerEvent) => {
    if (!origin.current) return;
    const dx = e.clientX - origin.current.x, dy = e.clientY - origin.current.y, l = Math.max(1, Math.hypot(dx, dy) / 58);
    engine.input.touch = true; engine.input.sx = dx / l / 58; engine.input.sy = dy / l / 58;
    if (knob.current) knob.current.style.transform = `translate(${dx / l}px,${dy / l}px)`;
  };
  const end = () => { origin.current = null; engine.input.sx = engine.input.sy = 0; if (knob.current) knob.current.style.transform = ""; };
  useEffect(() => { engine.input.touch = true; return () => { Object.assign(engine.input, { sx: 0, sy: 0, fire: false, boost: false }); }; }, [engine]);
  const hold = (k: "fire" | "boost") => ({ onPointerDown: (e: PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId); engine.input[k] = true; }, onPointerUp: () => { engine.input[k] = false; }, onPointerCancel: () => { engine.input[k] = false; } });
  const pad = "pointer-events-auto absolute touch-none rounded-full bg-deep/60 text-sm font-semibold active:bg-signal active:text-ink";
  return (
    <>
      <div className="pointer-events-auto absolute bottom-7 left-6 grid size-36 touch-none place-items-center rounded-full bg-deep/40" onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); e.currentTarget.setPointerCapture(e.pointerId); origin.current = { x: r.left + r.width / 2, y: r.top + r.height / 2 }; move(e); }} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        <span ref={knob} className="size-14 rounded-full bg-chalk/85" />
      </div>
      <button className={`${pad} right-5 bottom-7 size-24`} {...hold("fire")}>Fire</button>
      <button className={`${pad} right-32 bottom-5 size-16`} onPointerDown={() => engine.launch()}>Missile</button>
      <button className={`${pad} right-28 bottom-24 size-16`} {...hold("boost")}>Boost</button>
      <button className={`${pad} right-6 bottom-36 size-16`} onPointerDown={() => engine.dodge(engine.stick.x > 0 ? -1 : 1)}>Roll</button>
      <button className={`${pad} top-32 right-20 size-12 text-xs text-neon`} onClick={() => engine.toggleMap()} aria-label="Tactical Map">Map</button>
      <button className={`${pad} top-32 right-5 size-12`} onClick={() => engine.pause()} aria-label="Pause"><span className="mx-auto block h-4 w-3.5 border-x-4 border-current" /></button>
    </>
  );
}
