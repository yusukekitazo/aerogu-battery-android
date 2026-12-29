// Copies a UF2 file to the bootloader's USB drive: the way out when the serial port does not work. As Flasher.kt.
import { closeSync, existsSync, fsyncSync, openSync, readdirSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { Problem } from "./github";
import { boardProblem, check } from "./uf2";

const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
const INFO = "INFO_UF2.TXT";

function places(): string[] {
  if (process.platform === "win32") return [..."DEFGHIJKLMNOPQRSTUVWXYZ"].map((c) => `${c}:\\`);
  try { return readdirSync("/Volumes").map((n) => join("/Volumes", n)); } catch { return []; }
}

export class Drive {
  private stopped = false;
  constructor(private progress: (text: string) => void, private roots = places, private limits = { find: 5 * 60_000, restart: 40_000 }) {}
  /** Ends the wait for a drive; a write under way goes on. */
  stop() { this.stopped = true; }

  async flash(name: string, data: Uint8Array): Promise<string> {
    this.stopped = false;
    const wrong = check(data);
    if (wrong) throw new Problem(wrong);
    const end = Date.now() + this.limits.find;
    while (Date.now() < end) {
      if (this.stopped) throw new Problem("中止しました");
      for (const root of this.roots()) {
        // Every UF2 bootloader has this file; an ordinary USB stick does not.
        let info: string;
        try { info = readFileSync(join(root, INFO), "latin1"); } catch { continue; }
        const other = boardProblem(info, data);
        if (other) throw new Problem(other);
        this.progress("書き込んでいます… ケーブルを抜かないでください");
        await this.write(root, name, data);
        return this.restarted(root, name);
      }
      await wait(500);
    }
    throw new Problem("キーボードのドライブが見つかりませんでした。書き込みモードとケーブルを確認してください。");
  }

  private async write(root: string, name: string, data: Uint8Array) {
    let sent = 0, last = false;
    try {
      const file = openSync(join(root, name), "w");
      try {
        while (sent < data.length) {
          const n = Math.min(16 * 1024, data.length - sent);
          last = sent + n === data.length;
          writeSync(file, data, sent, n);
          sent += n;
          this.progress(`書き込んでいます… ${Math.floor((sent * 100) / data.length)}%`);
          await wait(0);
        }
        fsyncSync(file);
      } finally { closeSync(file); }
    } catch {
      // The keyboard restarts as soon as it has every block, which makes the drive vanish
      // while the system is still finishing the file. Whether it did restart is seen below.
      if (!last) throw new Problem("書き込みが途中で止まりました。もう一度やり直してください。");
    }
  }

  private async restarted(root: string, name: string): Promise<string> {
    this.progress("キーボードの再起動を待っています…");
    for (const end = Date.now() + this.limits.restart; Date.now() < end; await wait(500))
      if (!existsSync(join(root, INFO))) return `${name} を書き込み、キーボードが再起動しました。`;
    throw new Problem("書き込みましたが、再起動を確認できません。キーが動くか確かめてください。");
  }
}
