import { useState, type FormEvent } from "react";
import { Button } from "./App";
import { AIRCRAFT_LIST, getAircraft } from "./game/aircraft";
import type { Engine, UiState } from "./game/engine";
import { MAX_PILOTS, loadPilotName, type Pilot } from "./game/multiplayer";

export const inviteCode = () => /room=([A-Za-z0-9]{5})/.exec(location.hash)?.[1].toUpperCase() ?? "";
const ranked = (p: Pilot[]) => [...p].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const field = "min-h-12 w-full bg-ink/70 px-4 text-lg text-chalk placeholder:text-chalk/55 focus-visible:outline-3 focus-visible:outline-neon select-text";

export function Lobby({ engine, ui }: { engine: Engine; ui: UiState }) {
  const s = ui.mp.status;
  return (
    <div className="menu-scrim absolute inset-0 overflow-y-auto">
      <div className="flex min-h-full max-w-2xl flex-col justify-center gap-6 p-[clamp(1.25rem,4vw,3.5rem)]">
        {s === "idle" || s === "connecting" ? <Entry engine={engine} ui={ui} /> : <Room engine={engine} ui={ui} />}
      </div>
    </div>
  );
}

function Entry({ engine, ui }: { engine: Engine; ui: UiState }) {
  const [name, setName] = useState(loadPilotName), [code, setCode] = useState(inviteCode);
  const busy = ui.mp.status === "connecting";
  const join = (e: FormEvent) => { e.preventDefault(); engine.sound.start(); engine.mp.join(code, name); };
  return (
    <>
      <header>
        <h1 className="font-display text-[clamp(3.6rem,9vw,8rem)] leading-[.82] font-black uppercase">Dogfight</h1>
        <p className="mt-4 max-w-[42ch] text-xl leading-snug font-medium">Up to {MAX_PILOTS} pilots, everyone for themselves. Create a room and send your friends the code.</p>
      </header>
      <form onSubmit={join} className="cut grid gap-5 bg-deep/90 p-5 sm:p-6">
        <label className="grid gap-1.5 font-semibold">Pilot name
          <input className={field} value={name} maxLength={14} placeholder="Pilot" autoComplete="nickname" disabled={busy} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="grid gap-1.5">
          <label htmlFor="room-code" className="font-semibold">Room code</label>
          <div className="flex gap-3">
            <input id="room-code" className={`${field} uppercase tracking-widest`} value={code} maxLength={5} placeholder="From a friend" autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={busy} onChange={(e) => setCode(e.target.value.toUpperCase())} />
            <Button type="submit" primary={code.length === 5} disabled={busy || code.length !== 5}>Join</Button>
          </div>
        </div>
        <p role="status" className={`min-h-6 ${ui.mp.error ? "font-semibold text-signal-bright" : ""}`}>{busy ? "Connecting…" : ui.mp.error}</p>
      </form>
      <div className="flex flex-wrap gap-3">
        <Button type="button" primary={code.length !== 5} disabled={busy} onClick={() => { engine.sound.start(); engine.mp.create(name); }}>Create a room</Button>
        <Button type="button" onClick={() => engine.toMenu()}>{busy ? "Cancel" : "Back"}</Button>
      </div>
    </>
  );
}

function Room({ engine, ui }: { engine: Engine; ui: UiState }) {
  const mp = ui.mp, over = mp.status === "over", [copied, setCopied] = useState("");
  const order = over ? ranked(mp.pilots) : mp.pilots, winner = order[0];
  const copy = async () => {
    try { await navigator.clipboard.writeText(`${location.href.split("#")[0]}#room=${mp.code}`); setCopied("Link copied"); }
    catch { setCopied("Copy blocked, share the code"); }
    setTimeout(() => setCopied(""), 2500);
  };
  return (
    <>
      <header>
        <h1 className="font-display text-[clamp(3rem,7.5vw,6.5rem)] leading-[.84] font-black uppercase">
          {over && winner ? (winner.id === mp.me ? "You win" : `${winner.name} wins`) : <>Room <span className="text-neon select-text">{mp.code}</span></>}
        </h1>
        {over ? <p className="mt-3 text-lg">Room {mp.code} is still open for a rematch.</p> : <p className="mt-3 text-lg">First to {mp.target} kills, or the most after 10 minutes.</p>}
      </header>
      <div className="cut bg-deep/90 p-5 sm:p-6">
        <table className="w-full text-left text-lg tabular-nums">
          <thead className="text-sm"><tr><th className="pb-2 font-semibold">Pilot</th><th className="pb-2 font-semibold">Aircraft</th>{over && <><th className="pb-2 text-right font-semibold">Kills</th><th className="pb-2 text-right font-semibold">Deaths</th></>}</tr></thead>
          <tbody>
            {order.map((p) => (
              <tr key={p.id} className="border-t border-chalk/15">
                <td className={`py-2 font-semibold ${p.id === mp.me ? "text-neon" : ""}`}>{p.name}{p.id === mp.me ? " (you)" : p.id === 0 ? " (host)" : ""}</td>
                <td className="py-2">{getAircraft(p.craft).name}</td>
                {over && <><td className="py-2 text-right font-semibold">{p.kills}</td><td className="py-2 text-right">{p.deaths}</td></>}
              </tr>
            ))}
          </tbody>
        </table>
        <fieldset className="mt-5">
          <legend className="mb-2 font-semibold">Your aircraft</legend>
          <div className="flex flex-wrap gap-1.5">
            {AIRCRAFT_LIST.map((a) => (
              <button key={a.id} aria-pressed={a.id === ui.aircraftId} onClick={() => { engine.selectAircraft(a.id); engine.mp.setCraft(a.id); }} className={`min-h-11 cursor-pointer px-3 text-[.95rem] font-semibold transition-colors duration-150 ${a.id === ui.aircraftId ? "bg-neon text-ink" : "bg-ink/65 hover:bg-chalk hover:text-ink"}`}>{a.name}</button>
            ))}
          </div>
        </fieldset>
        {mp.isHost && (
          <fieldset className="mt-5">
            <legend className="mb-2 font-semibold">Kills to win</legend>
            <div className="flex gap-2">
              {[5, 10, 20].map((n) => <button key={n} aria-pressed={n === mp.target} onClick={() => engine.mp.setTarget(n)} className={`min-h-11 min-w-14 cursor-pointer font-semibold transition-colors duration-150 ${n === mp.target ? "bg-chalk text-ink" : "bg-ink/65 hover:bg-chalk hover:text-ink"}`}>{n}</button>)}
            </div>
          </fieldset>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {mp.isHost && <Button primary disabled={mp.pilots.length < 2} onClick={() => engine.mp.start()}>{mp.pilots.length < 2 ? "Waiting for a second pilot" : over ? "Rematch" : "Start dogfight"}</Button>}
        <Button onClick={() => void copy()}>{copied || "Copy invite link"}</Button>
        <Button onClick={() => { engine.mp.leave(); }}>Leave room</Button>
      </div>
      {!mp.isHost && <p role="status" className="text-lg">Waiting for the host to start{over ? " a rematch" : ""}.</p>}
      {mp.isHost && <p className="max-w-[52ch]">You're hosting, so keep this tab open and in front. The room closes if you leave.</p>}
    </>
  );
}

export function DogfightHud({ engine, ui, touch }: { engine: Engine; ui: UiState; touch: boolean }) {
  const mp = ui.mp, down = ui.hull <= 0;
  return (
    <>
      {!ui.mapOpen && (
        <div className="absolute top-5 left-5 w-52 sm:top-8 sm:left-9 sm:w-64">
          <p className="font-display text-3xl leading-none font-extrabold tabular-nums sm:text-4xl" aria-label="Time left">{clock(mp.timeLeft)}</p>
          {!touch && <p className="mt-1 text-base font-medium">First to {mp.target}</p>}
          <ol className={`mt-3 text-base font-semibold tabular-nums ${touch ? "hidden" : ""}`}>
            {ranked(mp.pilots).map((p) => <li key={p.id} className={`flex justify-between gap-4 ${p.id === mp.me ? "text-neon" : ""}`}><span className="truncate">{p.name}</span><span>{p.kills}</span></li>)}
          </ol>
          {touch && <p className="mt-1 font-semibold tabular-nums">You {mp.pilots.find((p) => p.id === mp.me)?.kills ?? 0} · Best {ranked(mp.pilots)[0]?.kills ?? 0} of {mp.target}</p>}
        </div>
      )}
      {!ui.mapOpen && <ul aria-live="polite" className={`absolute left-1/2 w-[min(26rem,86vw)] -translate-x-1/2 text-center text-base font-semibold ${touch ? "top-52" : "top-8"}`}>{mp.feed.map((f) => <li key={f.key} className="radio">{f.text}</li>)}</ul>}
      {ui.incoming && !down && <p role="alert" className="absolute inset-x-0 top-[24%] text-center text-xl font-bold text-signal-bright">Missile incoming, roll!</p>}
      {down && !mp.menu && (
        <div className="absolute inset-0 grid place-content-center text-center">
          <h2 className="font-display text-[clamp(3.5rem,9vw,8rem)] leading-[.85] font-black uppercase">{ui.deathTitle}</h2>
          <p className="mt-3 text-xl font-semibold tabular-nums">Back in {Math.max(1, mp.respawn)}</p>
        </div>
      )}
      {mp.menu && (
        <div className="pointer-events-auto absolute inset-0 flex flex-col justify-center gap-6 bg-deep/75 p-[clamp(1.25rem,8vw,8rem)]">
          <h2 className="font-display text-[clamp(3.5rem,9vw,8rem)] leading-[.85] font-black uppercase">Still flying</h2>
          <p className="max-w-[44ch] text-lg">An online match can't pause. Your ship is holding level, and rivals can still hit it.</p>
          <div className="flex flex-wrap gap-3"><Button primary autoFocus onClick={() => engine.pause()}>Back to the fight</Button><Button onClick={() => engine.toMenu()}>Leave match</Button></div>
        </div>
      )}
    </>
  );
}
