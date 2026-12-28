import { spawn } from "node:child_process";
import { join } from "node:path";

/** A real serial port of the system with `hear` on its other end. Linux and Mac. */
export async function pty(hear: (bytes: Uint8Array) => void) {
  const child = spawn("python3", ["-u", join(process.cwd(), "test", "port.py")], { stdio: ["pipe", "pipe", "inherit"] });
  const path = await new Promise<string>((ok) => {
    let head: Buffer | null = Buffer.alloc(0);
    child.stdout.on("data", (b: Buffer) => {
      if (!head) return hear(new Uint8Array(b));
      head = Buffer.concat([head, b]);
      const at = head.indexOf(10);
      if (at >= 0) { ok(head.subarray(0, at).toString()); const rest = head.subarray(at + 1); head = null; if (rest.length) hear(new Uint8Array(rest)); }
    });
  });
  return { path, say: (bytes: Uint8Array) => { child.stdin.write(bytes); }, unplug: () => { child.kill(); } };
}
