// Talks to api.github.com only. The token stays in this process.
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { unzipSync } from "fflate";
import { check } from "./uf2";

export class Problem extends Error {}
const LIMIT = 64 * 1024 * 1024;

export class Github {
  constructor(private token: string, private api = "https://api.github.com") {}

  private open(path: string, init: RequestInit = {}) {
    if (!/^\/(?!\/)/.test(path) || new URL(this.api + path).origin !== new URL(this.api).origin) throw new Error("bad path");
    return fetch(this.api + path, {
      ...init, cache: "no-store", signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Bearer ${this.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "aerogu-studio-desktop", ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
    });
  }

  /** Status 0: no connection. */
  async request(method: string, path: string, body: string | null): Promise<{ status: number; body: string }> {
    if (!["GET", "POST", "PATCH"].includes(method)) throw new Error("bad method");
    try {
      const reply = await this.open(path, { method, body: body ?? undefined });
      return { status: reply.status, body: await reply.text() };
    } catch (e) {
      if (e instanceof Error && e.message === "bad path") throw e;
      return { status: 0, body: "" };
    }
  }

  /** Unpacks the UF2 files of a workflow artifact into `folder` and names them. */
  async download(repo: string, artifact: number, digest: string | null, folder: string): Promise<string[]> {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isInteger(artifact)) throw new Error("bad repository");
    let zip: Uint8Array;
    try {
      const redirect = await this.open(`/repos/${repo}/actions/artifacts/${artifact}/zip`, { redirect: "manual" });
      const to = redirect.headers.get("location");
      if (redirect.status !== 302 || !to) throw new Problem(`FWをダウンロードできません (${redirect.status})`);
      if (new URL(to).protocol !== new URL(this.api).protocol) throw new Problem("FWの保存先が安全ではありません");
      // The signed storage URL must not be sent the GitHub token.
      const storage = await fetch(to, { signal: AbortSignal.timeout(120_000) });
      if (!storage.ok) throw new Problem(`FWをダウンロードできません (${storage.status})`);
      zip = new Uint8Array(await storage.arrayBuffer());
    } catch (e) {
      throw e instanceof Problem ? e : new Problem("FWをダウンロードできません。ネットの接続を確かめてください");
    }
    // GitHub says what the file must hash to.
    if (digest && digest !== `sha256:${createHash("sha256").update(zip).digest("hex")}`) throw new Problem("ダウンロードしたFWが壊れています。もう一度試してください");
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(zip, { filter: (f) => /\.uf2$/i.test(f.name) && f.originalSize < LIMIT });
    } catch { throw new Problem("ダウンロードしたFWが壊れています。もう一度試してください"); }
    const found = Object.entries(files).map(([path, data]) => ({ name: safeName(path), data }));
    for (const f of found) { const wrong = check(f.data); if (wrong) throw new Problem(`${f.name}: ${wrong}`); }
    keep(folder, found);
    return found.map((f) => f.name).sort();
  }
}

/** Only the last part of a path, with nothing a file name must not have on Windows. */
export const safeName = (path: string) => basename(path.replaceAll("\\", "/")).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") || "firmware.uf2";

/** Replaces the files kept for writing. */
export function keep(folder: string, files: { name: string; data: Uint8Array }[]) {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  for (const f of files) writeFileSync(join(folder, f.name), f.data);
}
