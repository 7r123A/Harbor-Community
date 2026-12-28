import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { REMOTE_WS_PATH, WEB_PORT } from "@/lib/remote/protocol";
import { useSettings } from "@/lib/settings";

const ANSWER_MS = 4000;
/** The server starts just after "Connect with other devices" is turned on. */
const SERVER_START_MS = 1500;

function answers(host: string): Promise<boolean> {
  return new Promise((resolve) => {
    let socket: WebSocket;
    try {
      socket = new WebSocket(`ws://${host}:${WEB_PORT}${REMOTE_WS_PATH}`);
    } catch {
      resolve(false);
      return;
    }
    const done = (ok: boolean) => {
      window.clearTimeout(timer);
      socket.onopen = socket.onerror = socket.onclose = null;
      socket.close();
      resolve(ok);
    };
    const timer = window.setTimeout(() => done(false), ANSWER_MS);
    socket.onopen = () => done(true);
    socket.onerror = socket.onclose = () => done(false);
  });
}

/**
 * The address other devices can type to find this one, while it lets them connect. `blocked` means
 * that Harbor answers on this device but not on that address, so something here is in the way. Many
 * firewalls let a device reach itself, so without `blocked` one can still be in the way.
 */
export function useOwnAddress(): { address?: string; blocked: boolean } {
  const { settings } = useSettings();
  const open = isTauri() && settings.remoteControlEnabled;
  const [address, setAddress] = useState<string>();
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      const own = await invoke<string | null>("lan_ip").catch(() => null);
      if (!active || !own) return;
      setAddress(own);
      const stopped = (await answers("127.0.0.1")) && !(await answers(own));
      if (active) setBlocked(stopped);
    }, SERVER_START_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
      setAddress(undefined);
      setBlocked(false);
    };
  }, [open]);
  return { address, blocked };
}
