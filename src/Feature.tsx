import { useEffect, useState } from "react";
import {
  useFairRng,
  usePerPeerValue,
  type MeshConfig,
  type YRoom,
} from "@baditaflorin/mesh-common";

type Props = { room: YRoom | null; config: MeshConfig };

type Player = { id: string; name: string };
/** A spin lists who draws it, fixed when SPIN is pressed. */
type Phase = { phase: "idle" } | { phase: "spin"; players: string[] };

const NAME_KEY = (prefix: string) => `${prefix}:displayName`;

const SEED_DARES = [
  "do 10 push-ups",
  "sing one verse of your favorite song",
  "tell your most embarrassing story",
  "do your best impression of the host",
  "let someone send a text from your phone",
  "wear something on your head for the next round",
  "buy the next round of drinks",
];

/** Who the running spin is for, or null when idle. Anyone can write the doc, so check the shape. */
function spinPlayers(value: unknown): string[] | null {
  const spin = value as { phase?: unknown; players?: unknown } | undefined;
  if (spin?.phase !== "spin" || !Array.isArray(spin.players)) return null;
  return spin.players.filter((id): id is string => typeof id === "string");
}

export function Feature({ room, config }: Props) {
  if (!room) {
    return (
      <div className="dw-screen">
        <h1>dare wheel</h1>
        <p className="dw-status">Connecting…</p>
      </div>
    );
  }
  return <Body room={room} config={config} />;
}

function Body({ room, config }: { room: YRoom; config: MeshConfig }) {
  const [name, setName] = useState(
    () => localStorage.getItem(NAME_KEY(config.storagePrefix)) ?? "",
  );
  const [draft, setDraft] = useState("");
  const [, rerender] = useState(0);

  const playersMap = usePerPeerValue<Player>(room, "players", { id: "", name: "" });

  useEffect(() => {
    if (name) localStorage.setItem(NAME_KEY(config.storagePrefix), name);
  }, [name, config.storagePrefix]);

  useEffect(() => {
    const yOptions = room.doc.getArray<string>("options");
    const yPhase = room.doc.getMap<Phase>("phase");

    // Seeds are rendered as a base layer (see `displayed` below) rather than
    // pushed into Yjs, so two peers racing on mount can never double-seed.
    // User-added dares live in yOptions; the spin RNG operates on the merged
    // list, which every peer computes identically.

    const onChange = () => rerender((n) => n + 1);
    yOptions.observe(onChange);
    yPhase.observe(onChange);
    return () => {
      yOptions.unobserve(onChange);
      yPhase.unobserve(onChange);
    };
  }, [room]);

  useEffect(() => {
    const myName = name.trim() || `peer-${room.peerId.slice(0, 4)}`;
    playersMap.setMy({ id: room.peerId, name: myName });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, name]);

  const yOptions = room.doc.getArray<string>("options");
  const yPhase = room.doc.getMap<Phase>("phase");
  const spinning = spinPlayers(yPhase.get("current"));

  const players: Player[] = playersMap.entries
    .map(([, p]) => p)
    .filter((p) => p && p.id)
    .sort((a, b) => a.id.localeCompare(b.id));
  const userAdded = yOptions.toArray();
  // Every peer renders the same merged list (no race-prone Yjs seeding).
  const options = [...SEED_DARES, ...userAdded];

  // The dare list is part of the round's key, so every phone's commitment is
  // bound to it: editing the list starts another draw, it can't re-read this one.
  const rng = useFairRng(room, JSON.stringify(["dare-wheel", options]), {
    peerIds: spinning ?? [],
  });
  // A phone left out of the spin had no say in the draw, so it shows no result.
  const inSpin = spinning?.includes(room.peerId) ?? false;
  const option = inSpin ? rng.pick(options) : null;

  const addOption = () => {
    const t = draft.trim();
    if (!t) return;
    yOptions.push([t]);
    setDraft("");
  };
  const removeOption = (i: number) => yOptions.delete(i, 1);

  const spin = () => {
    if (players.length < 1 || options.length < 2) return;
    room.doc.transact(() => {
      rng.rerollRound(); // every phone draws a fresh salt
      yPhase.set("current", { phase: "spin", players: players.map((p) => p.id) });
    });
  };

  const reset = () => yPhase.set("current", { phase: "idle" });

  return (
    <div className="dw-screen">
      <header className="dw-header">
        <h1>dare wheel</h1>
        <input
          className="dw-name"
          placeholder="your name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={24}
        />
        <p className="dw-status">
          {players.length} player{players.length === 1 ? "" : "s"} · {options.length} option
          {options.length === 1 ? "" : "s"}
        </p>
      </header>

      {spinning === null && (
        <>
          <ul className="dw-options">
            {options.map((opt, i) => {
              const isSeed = i < SEED_DARES.length;
              const userIdx = i - SEED_DARES.length;
              return (
                <li key={`${i}-${opt}`}>
                  <span>
                    {opt}
                    {isSeed && <span className="dw-seed-tag"> default</span>}
                  </span>
                  {!isSeed && (
                    <button type="button" onClick={() => removeOption(userIdx)}>
                      ×
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <form
            className="dw-add"
            onSubmit={(e) => {
              e.preventDefault();
              addOption();
            }}
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="add a dare…"
              maxLength={80}
            />
            <button type="submit">add</button>
          </form>
          <button type="button" className="dw-spin" disabled={options.length < 2} onClick={spin}>
            🎯 SPIN THE WHEEL
          </button>
        </>
      )}

      {inSpin && option === null && (
        <div className="dw-card">
          <p>committing entropy…</p>
          <p className="dw-help">waiting for all {spinning?.length} phones in this spin</p>
        </div>
      )}

      {option !== null && (
        <div className="dw-card dw-result">
          <p className="dw-result-tag">the wheel says</p>
          <p className="dw-result-big">{option}</p>
          <p className="dw-help">
            picked from {options.length} options · drawn together by {spinning?.length} phone
            {spinning?.length === 1 ? "" : "s"}
          </p>
          <button type="button" onClick={reset}>
            new spin
          </button>
        </div>
      )}

      {spinning !== null && !inSpin && (
        <div className="dw-card">
          <p>this spin started without you</p>
          <button type="button" onClick={reset}>
            new spin
          </button>
        </div>
      )}
    </div>
  );
}
