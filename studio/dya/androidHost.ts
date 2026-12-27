// Added by aerogu-battery-android. Connects Studio to the Android app.
import { connect as connectWebBluetooth } from "@zmkfirmware/zmk-studio-ts-client/transport/gatt";
import type { RpcTransport } from "@zmkfirmware/zmk-studio-ts-client/transport/index";
import type { UseKeymapReturn } from "../hooks/useKeymap";
import { connect as connectDemo } from "../lib/transport/demo";
import { connectNative } from "./ble";
import { guard, type ByteTransport } from "./guard";
import type { DeviceKeymap } from "./keymap";

interface NativeHost {
  /** Opens the screen that writes these bindings into the firmware. */
  apply(json: string): void;
  /** A request that would have been stored on the keyboard was refused. */
  refused(): void;
}
declare global {
  interface Window {
    AeroguHost?: NativeHost;
    /** Test only: the simulated keyboard behind the same guard. */
    __aeroguDemo?: boolean;
  }
}

export const isAndroidHost = () => typeof window !== "undefined" && !!window.AeroguHost;

export async function connect(): Promise<RpcTransport> {
  if (!isAndroidHost()) return connectWebBluetooth();
  const inner = window.__aeroguDemo ? await connectDemo() : await connectNative();
  return guard(inner as ByteTransport, (isWrite) => { if (isWrite) window.AeroguHost!.refused(); }) as RpcTransport;
}

/** False until every layer and the built-in keymap have been read. */
export function canApply(keymap: UseKeymapReturn): boolean {
  if (!keymap.keymap || keymap.isLoading || !keymap.isFullyLoaded) return false;
  if (!keymap.isFastKeymapAvailable) return true;
  return keymap.keymap.layers.every((l) => l.bindings.every((_, i) => keymap.getDefaultBinding(l.id, i)));
}

export function applyToFirmware(keymap: UseKeymapReturn, device: string): void {
  const compact = (b: { behaviorId: number; param1: number; param2: number }) => ({
    b: b.behaviorId, p1: b.param1, p2: b.param2,
  });
  const data: DeviceKeymap = {
    device,
    layers: keymap.keymap!.layers.map((l) => ({
      id: l.id,
      name: l.name,
      cur: l.bindings.map(compact),
      def: l.bindings.map((b, i) =>
        compact(keymap.getDefaultBinding(l.id, i) ?? keymap.getOriginalBinding(l.id, i) ?? b),
      ),
      unsaved: l.bindings.flatMap((_, i) => (keymap.isBindingModified(l.id, i) ? [i] : [])),
      saved: l.bindings.flatMap((_, i) => {
        const def = keymap.getDefaultBinding(l.id, i);
        const saved = keymap.getOriginalBinding(l.id, i);
        return def && saved && JSON.stringify(compact(def)) !== JSON.stringify(compact(saved)) ? [i] : [];
      }),
    })),
    behaviors: [...keymap.behaviors].map(([id, b]) => ({ id, name: b.displayName })),
  };
  window.AeroguHost!.apply(JSON.stringify(data));
}
