import { describe, expect, it } from "vitest";
import { act, fireEvent, render, waitFor, within } from "@testing-library/react";
import { createMockRoom, linkMockRooms } from "@baditaflorin/mesh-common/testing";
import type { YRoom } from "@baditaflorin/mesh-common";
import { Feature } from "../../src/Feature";
import { config } from "../../src/config";

/** Phones in one room, every update relayed to all the others. */
function phones(ids: string[]) {
  const rooms = ids.map((peerId) => createMockRoom({ peerId }));
  const links = rooms.flatMap((a, i) => rooms.slice(i + 1).map((b) => linkMockRooms(a, b)));
  const views = rooms.map((room) => render(<Feature room={room} config={config} />).container);
  return { rooms, views, unlink: () => links.forEach((off) => off()) };
}

/** The current round's commit or reveal map, found by name. */
function roundMap(room: YRoom, kind: "commits" | "reveals") {
  const names = [...room.doc.share.keys()].filter((n) => n.endsWith(`:${kind}`));
  const maps = names.map((n) => room.doc.getMap<unknown>(n)).filter((m) => m.size > 0);
  return maps[maps.length - 1];
}

/** What a cheating phone can do without knowing any salt: claim another's entry. */
function copyEntry(room: YRoom, kind: "commits" | "reveals", from: string, to: string) {
  const map = roundMap(room, kind)!;
  const slot = [...map.keys()].find((k) => k.endsWith(`:${from}`))!;
  act(() => void map.set(slot.replace(/[^:]+$/, to), map.get(slot)));
}

const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 150)));

const result = (view: HTMLElement) => view.querySelector(".dw-result-big")?.textContent;
const spin = (view: HTMLElement) =>
  fireEvent.click(within(view).getByRole("button", { name: /SPIN/ }));

/** One honest phone, plus a player entry the cheater controls. */
function withCheater() {
  const table = phones(["honest"]);
  const room = table.rooms[0]!;
  act(() => void room.doc.getMap("players").set("cheat", { id: "cheat", name: "cheat" }));
  spin(table.views[0]!);
  return { room, view: table.views[0]! };
}

describe("a fair spin", () => {
  it("shows every phone the same dare", async () => {
    const { views } = phones(["a", "b", "c"]);
    spin(views[0]!);
    await waitFor(() => views.forEach((v) => expect(result(v)).toBeTruthy()));
    expect(new Set(views.map(result)).size).toBe(1);
  });

  it("reveals no salt until every listed phone has committed", async () => {
    const { room, view } = withCheater();
    await waitFor(() => expect(roundMap(room, "commits")).toBeTruthy());
    await settle();
    expect(roundMap(room, "reveals")).toBeUndefined();
    expect(result(view)).toBeUndefined();
  });

  it("does not accept a commitment and salt copied from another phone", async () => {
    const { room, view } = withCheater();
    await waitFor(() => expect(roundMap(room, "commits")).toBeTruthy());
    copyEntry(room, "commits", "honest", "cheat");
    await waitFor(() => expect(roundMap(room, "reveals")).toBeTruthy());
    copyEntry(room, "reveals", "honest", "cheat");
    await settle();
    expect(result(view)).toBeUndefined();
  });

  it("does not re-read a finished draw against an edited dare list", async () => {
    const { rooms, views, unlink } = phones(["a", "b"]);
    spin(views[0]!);
    await waitFor(() => expect(result(views[0]!)).toBeTruthy());
    unlink(); // b no longer answers, so any new draw on a cannot finish
    act(() => rooms[0]!.doc.getArray<string>("options").push(Array(50).fill("cheat's dare")));
    await settle();
    expect(result(views[0]!)).toBeUndefined();
  });

  it("shows no result to a phone that was left out of the spin", async () => {
    const { rooms, views } = phones(["a"]);
    act(() => void rooms[0]!.doc.getMap("phase").set("current", { phase: "spin", players: ["x"] }));
    await settle();
    expect(result(views[0]!)).toBeUndefined();
    expect(within(views[0]!).getByText(/started without you/)).toBeInTheDocument();
  });
});
