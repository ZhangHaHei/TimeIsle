import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { make, type Data, type Item } from "./model";

type Share = [string, Pick<Item, "title" | "note" | "image">];

// Read one file at a time. Only a committed workspace is proof of delivery.
export function useShares(
  saved: Data,
  set: Dispatch<SetStateAction<Data>>,
  toast: (message: string) => void,
) {
  const [entry, select] = useState<Share | null>(null);
  const [epoch, reload] = useState(0);
  useEffect(() => {
    if (!isTauri()) return;
    const refresh = () => {
      if (!document.hidden) reload((n) => n + 1);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  useEffect(() => {
    if (!isTauri() || entry) return;
    let stopped = false;
    void invoke<Share | null>("pending_shares")
      .then((value) => {
        if (stopped || !value) return;
        const [id, { title, note, image }] = value;
        const item = make("收件箱", title, {
          note,
          id: "share-" + id,
          image:
            image && /^data:image\/(jpeg|png|webp);base64,/.test(image)
              ? image
              : undefined,
        });
        set((d) =>
          d.items.some((t) => t.id === item.id)
            ? d
            : { ...d, items: [item, ...d.items] },
        );
        select(value);
      })
      .catch(() => toast("无法读取分享，请重新打开应用重试"));
    return () => {
      stopped = true;
    };
  }, [epoch, entry, set, toast]);
  useEffect(() => {
    if (!entry || !saved.items.some((t) => t.id === "share-" + entry[0]))
      return;
    let stopped = false;
    void invoke("ack_share", { id: entry[0] })
      .then(() => {
        if (!stopped) {
          select(null);
          toast("分享已保存到收件箱");
        }
      })
      .catch(() => toast("已保存，待清理分享缓存"));
    return () => {
      stopped = true;
    };
  }, [entry, saved, toast, epoch]);
}
