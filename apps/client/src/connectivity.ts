interface NetworkBridge {
  postMessage(value: string): void;
  onmessage: ((event: MessageEvent<string>) => void) | null;
}

declare global {
  interface Window {
    TimeIsleNetwork?: NetworkBridge;
  }
}

// Android's default route takes precedence after the first native reply.
// Keep browser events as a fallback on other platforms and older APKs.
export function observeConnectivity(
  changed: (online: boolean) => void,
  host: Window = window,
) {
  const bridge = host.TimeIsleNetwork;
  let native = false;
  let previous: boolean | undefined;
  function report(online: boolean) {
    if (online === previous) return;
    previous = online;
    changed(online);
  }
  function refresh(event?: Event) {
    // A browser may signal a route change without a preceding offline event.
    // Let that explicit signal wake a pending sync even if the badge was online.
    if (!native && event?.type === "online") previous = undefined;
    if (!native) report(host.navigator.onLine);
    bridge?.postMessage("status");
  }
  if (bridge) {
    bridge.onmessage = ({ data }) => {
      if (data !== "online" && data !== "offline") return;
      native = true;
      report(data === "online");
    };
  }
  host.addEventListener("online", refresh);
  host.addEventListener("offline", refresh);
  host.addEventListener("focus", refresh);
  refresh();
  return () => {
    host.removeEventListener("online", refresh);
    host.removeEventListener("offline", refresh);
    host.removeEventListener("focus", refresh);
    if (bridge) bridge.onmessage = null;
  };
}
