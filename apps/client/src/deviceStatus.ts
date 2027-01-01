import { useEffect, useRef } from "react";
import type { Session } from "./deviceVault";
import type { DeviceSync } from "./pairing";
import { endpointOf } from "./sync";
import type { SaveState } from "./syncQueue";

type Observation = {
  verified: boolean;
  online: boolean;
  saved: SaveState;
  pending?: number;
  paused: boolean;
  retrying: boolean;
  synced: boolean;
};

export function deviceObservation({
  verified,
  online,
  saved,
  pending,
  paused,
  retrying,
  synced,
}: Observation): DeviceSync | undefined {
  if (
    !verified ||
    !online ||
    saved !== "saved" ||
    pending == null ||
    !Number.isSafeInteger(pending) ||
    pending < 0 ||
    pending > 2147483647
  )
    return;
  if (paused) return { state: "paused", pending };
  if (retrying) return { state: "retry", pending };
  if (pending) return { state: "pending", pending };
  if (synced) return { state: "synced", pending: 0 };
}

// Independent from workspace writes. Keep only the newest observation while
// waiting for an acknowledgement, even on a slow or unavailable older server.
export function deviceReporter(session: Session) {
  const controller = new AbortController();
  let newest: DeviceSync | undefined;
  let last: { state: string; pending: number; at: number } | undefined;
  let running = false;
  let unsupported = false;
  async function submit(sample?: DeviceSync) {
    if (
      !session.token.startsWith("ti_paired_") ||
      controller.signal.aborted ||
      unsupported
    )
      return;
    newest = sample;
    if (running) return;
    running = true;
    try {
      while (newest && !controller.signal.aborted) {
        const { state, pending } = newest;
        newest = undefined;
        const at = Date.now();
        if (
          last &&
          last.state === state &&
          last.pending === pending &&
          at >= last.at &&
          at - last.at < 120000
        )
          continue;
        try {
          const response = await fetch(
            endpointOf(session.endpoint) + "/api/v1/devices/status",
            {
              method: "POST",
              headers: {
                Authorization: "Bearer " + session.token,
                "Content-Type": "application/json",
              },
              credentials: "omit",
              referrerPolicy: "no-referrer",
              redirect: "error",
              cache: "no-store",
              signal: AbortSignal.any([
                controller.signal,
                AbortSignal.timeout(5000),
              ]),
              body: JSON.stringify({ state, pending }),
            },
          );
          if ([401, 403, 404, 405].includes(response.status)) {
            unsupported = true;
            return;
          }
          last = response.ok ? { state, pending, at } : undefined;
        } catch {
          // The next successful workspace check can publish a fresh observation.
          last = undefined;
        }
      }
    } finally {
      running = false;
    }
  }
  return {
    submit,
    stop: () => {
      newest = undefined;
      controller.abort();
    },
  };
}

export function useDeviceStatus(
  session: Session | null,
  sample: DeviceSync | undefined,
  checkedAt?: number,
) {
  const current = useRef<ReturnType<typeof deviceReporter> | null>(null);
  useEffect(() => {
    if (!session || !session.token.startsWith("ti_paired_")) return;
    const reporter = deviceReporter(session);
    current.current = reporter;
    return () => {
      reporter.stop();
      current.current = null;
    };
  }, [session?.endpoint, session?.space, session?.token]);
  useEffect(() => {
    void current.current?.submit(sample);
  }, [
    session?.endpoint,
    session?.space,
    session?.token,
    sample?.state,
    sample?.pending,
    checkedAt,
  ]);
}
