// The Bluetooth helper (desktop/ble): started here, kept running, and asked in lines of JSON.
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Reading } from "./battery";

export interface Found { on: boolean; devices: { address: string; name: string }[] }
export interface Told {
  battery(device: string, readings: Reading[], error: string | null): void;
  studio(event: "open" | "data" | "written" | "closed", payload: string): void;
}
const GONE = "Bluetooth接続が切れました";

export class Ble {
  private child: ChildProcessWithoutNullStreams | null = null;
  private waiting = new Map<number, (m: any) => void>();
  private next = 1;
  private following = "";
  private ended = false;
  constructor(private command: string[], private told: Told) { this.start(); }

  private start() {
    const [exe, ...args] = this.command;
    const child = spawn(exe, args, { windowsHide: true });
    this.child = child;
    child.stdin.on("error", () => {}); // seen as its end below
    child.stderr.resume();
    createInterface({ input: child.stdout }).on("line", (line) => {
      let m: any;
      try { m = JSON.parse(line); } catch { return; }
      if (m.event === "battery") this.told.battery(m.device, m.readings, m.error ?? null);
      else if (m.event) this.told.studio(m.event, m.data ?? m.message ?? "");
      else { this.waiting.get(m.id)?.(m); this.waiting.delete(m.id); }
    });
    let over = false;
    const end = () => {
      if (over) return;
      over = true;
      this.child = null;
      for (const w of this.waiting.values()) w(null);
      this.waiting.clear();
      if (this.ended) return;
      this.told.studio("closed", GONE);
      if (this.following) this.told.battery(this.following, [], "未接続");
      setTimeout(() => { if (this.ended) return; this.start(); if (this.following) this.send({ do: "follow", device: this.following }); }, 3000);
    };
    child.on("error", end); child.on("exit", end);
  }

  private send(m: object) { this.child?.stdin.write(`${JSON.stringify(m)}\n`); }

  /** The keyboards this computer is connected to right now. */
  async list(): Promise<Found> {
    const id = this.next++;
    const m = this.child && await new Promise<any>((ok) => {
      this.waiting.set(id, ok);
      setTimeout(() => { this.waiting.delete(id); ok(null); }, 15_000);
      this.send({ id, do: "list" });
    });
    return { on: m?.on ?? false, devices: (m?.devices ?? []).map((d: { id: string; name: string }) => ({ address: d.id, name: d.name })) };
  }
  /** Reads the battery now and stays connected. "" ends it. */
  follow(device: string) { this.following = device; this.send({ do: "follow", device }); }
  open(device: string) {
    if (!this.child || !device) this.told.studio("closed", "キーボードがつながっていません");
    else this.send({ do: "open", device });
  }
  write(data: string) { this.send({ do: "write", data }); }
  close() { this.send({ do: "close" }); }
  stop() { this.ended = true; this.child?.kill(); }
}
