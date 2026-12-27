import { base64Of, bytesOf, originalBlob, type ItemFile } from "./files";

interface FileBridge {
  postMessage(value: string): void;
  onmessage: ((event: MessageEvent<string>) => void) | null;
}
declare global {
  interface Window {
    TimeIsleFiles?: FileBridge;
  }
}
export class SaveError extends Error {}
let active = false;
const chunkSize = 192 * 1024;

// Android WebView signals a blob download but cannot hand the blob URL to
// DownloadManager. Only send bytes after the user selects a destination.
export async function saveAndroid(
  bridge: FileBridge,
  name: string,
  blob: Blob,
) {
  if (active) throw new SaveError("请等待上一份附件保存完成。");
  const id = crypto.randomUUID();
  active = true;
  const request = (command: object, offset: number, timeout: number) =>
    new Promise<boolean>((resolve, reject) => {
      const fail = () =>
        reject(
          new SaveError("文件未能完整保存，请检查目标位置和可用空间后重试。"),
        );
      const timer = setTimeout(fail, timeout);
      bridge.onmessage = ({ data }) => {
        let reply;
        try {
          reply = JSON.parse(data);
        } catch {
          return;
        }
        if (reply?.id !== id) return;
        clearTimeout(timer);
        if (reply.status === "cancel" && offset === 0) resolve(false);
        else if (reply.status === "ok" && reply.offset === offset)
          resolve(true);
        else fail();
      };
      try {
        bridge.postMessage(JSON.stringify({ id, ...command }));
      } catch {
        clearTimeout(timer);
        fail();
      }
    }).finally(() => {
      bridge.onmessage = null;
    });
  try {
    const selected = await request(
      { action: "choose", name, size: blob.size },
      0,
      300000,
    );
    if (!selected) return "cancel" as const;
    for (let offset = 0; offset < blob.size; offset += chunkSize) {
      const end = Math.min(blob.size, offset + chunkSize);
      const part = await blob.slice(offset, end).arrayBuffer();
      await request(
        { action: "write", offset, bytes: base64Of(new Uint8Array(part)) },
        end,
        60000,
      );
    }
    return "saved" as const;
  } catch (error) {
    try {
      bridge.postMessage(JSON.stringify({ id, action: "abort" }));
    } catch {
      /* Already disconnected. */
    }
    throw error;
  } finally {
    active = false;
  }
}

export async function downloadFile(file: ItemFile) {
  const original =
    "body" in file ? bytesOf(atob(file.body)) : await originalBlob([file]);
  const blob = new Blob([original], { type: "application/octet-stream" });
  if (window.TimeIsleFiles)
    return saveAndroid(window.TimeIsleFiles, file.name, blob);
  if ("__TAURI_INTERNALS__" in window && /Android/.test(navigator.userAgent))
    throw new SaveError(
      "系统另存功能不可用，请更新 Android 系统 WebView 或从网页下载。",
    );
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = file.name;
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
}
