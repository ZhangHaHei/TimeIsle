import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { make, type Data, type Item } from "./model";
import { fitsAttachments } from "./backup";
import { markQueued, validFiles, type Original } from "./files";

type Share = [
  string,
  (Pick<Item, "title" | "note" | "image"> & { files?: Original[] }) | null,
];
type Blocked = { id: string; reason: string };
export function delivered(data: Data, id: string) {
  const key = "share-" + id;
  return (
    data.items.some((i) => i.id === key) ||
    !!data.trash?.some((e) => "item" in e && e.item.id === key)
  );
}

export function planShare(data: Data, [id, row]: Share) {
  if (delivered(data, id)) return null;
  if (
    !row ||
    !row.title?.trim() ||
    typeof row.note !== "string" ||
    (row.files !== undefined &&
      (!validFiles(row.files) || row.files.some((f) => !("sha256" in f))))
  ) {
    throw Error("分享内容不完整或原件损坏，请从来源重新分享。");
  }
  const { title, note, image, files } = row;
  const item = make("收件箱", title, {
    note,
    id: "share-" + id,
    ...(image && /^data:image\/(jpeg|png|webp);base64,/.test(image)
      ? { image }
      : {}),
    ...(files ? { files } : {}),
  });
  const next = { ...data, items: [item, ...data.items] };
  if ((files || image) && !fitsAttachments(data, next))
    throw Error(
      "「" +
        title.slice(0, 48) +
        "」暂未收件，工作区容量不足。请整理附件后重试。",
    );
  if (files) markQueued(files, id);
  return next;
}

// Consume one delivery only after its predecessor has been committed. A
// blocked batch remains on disk and never prevents a later text capture.
export function useShares(
  saved: Data,
  ready: boolean,
  set: Dispatch<SetStateAction<Data>>,
  toast: (message: string) => void,
) {
  const [entry, select] = useState<Share | null>(null);
  const [blocked, block] = useState<Blocked[]>([]);
  const [epoch, reload] = useState(0);
  const [readError, fail] = useState(false);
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
    if (!isTauri() || entry || !ready) return;
    let stopped = false;
    void invoke<Share | null>("pending_shares", {
      skip: blocked.map((x) => x.id),
    })
      .then((value) => {
        if (!stopped) {
          fail(false);
          select(value);
        }
      })
      .catch(() => {
        if (!stopped) fail(true);
      });
    return () => {
      stopped = true;
    };
  }, [epoch, entry, blocked, ready]);
  useEffect(() => {
    if (!entry || !ready) return;
    const [id] = entry;
    try {
      const next = planShare(saved, entry);
      if (next) {
        set((current) => (current === saved ? next : current));
        return;
      }
    } catch (error) {
      block((rows) =>
        rows.some((x) => x.id === id)
          ? rows
          : [
              ...rows,
              {
                id,
                reason: error instanceof Error ? error.message : "无法接收分享",
              },
            ],
      );
      select(null);
      return;
    }
    let stopped = false;
    void invoke("ack_share", { id })
      .then(() => {
        if (!stopped) {
          select(null);
          toast("分享已保存到收件箱");
        }
      })
      .catch(() => {
        if (stopped) return;
        block((rows) => [
          ...rows,
          { id, reason: "分享已保存，暂时无法清理分享缓存。" },
        ]);
        select(null);
      });
    return () => {
      stopped = true;
    };
  }, [entry, saved, ready, set, toast, epoch]);
  const first = blocked[0];
  const [confirm, ask] = useState<string>();
  return {
    confirming: !!first && first.id === confirm,
    cancel: () => ask(undefined),
    notice: first?.reason || (readError ? "无法读取分享，请重试。" : ""),
    retry: () => {
      ask(undefined);
      block([]);
      reload((n) => n + 1);
    },
    discard:
      first && !delivered(saved, first.id)
        ? async () => {
            if (confirm !== first.id) {
              ask(first.id);
              return;
            }
            ask(undefined);
            try {
              await invoke("ack_share", { id: first.id });
              block((rows) => rows.filter((x) => x.id !== first.id));
            } catch {
              toast("暂时无法移除，请重试");
            }
          }
        : undefined,
  };
}
