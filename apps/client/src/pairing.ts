import qrcode from "qrcode-generator";
import jsQR from "jsqr";
import { endpointOf } from "./sync";

export type Invitation = { endpoint: string; invite: string };
export function invitation(link: string): Invitation {
  const url = new URL(link);
  const match = /^#pair=([\w-]{43})$/.exec(url.hash);
  if (!match) throw Error("请使用时光屿的配对二维码");
  url.hash = "";
  return { endpoint: endpointOf(url.href), invite: match[1] };
}

export function takeInvitation() {
  if (!location.hash.startsWith("#pair=")) return null;
  const link = location.href;
  history.replaceState(null, "", location.pathname);
  try {
    return invitation(link);
  } catch {
    return null;
  }
}

export function renderQR(endpoint: string, invite: string) {
  const qr = qrcode(0, "M");
  qr.addData(endpoint + "/#pair=" + invite);
  qr.make();
  return qr.createDataURL(6, 24);
}

export async function readQR(file: File) {
  if (
    file.size > 15 * 1024 * 1024 ||
    !/^image\/(png|jpeg|webp)$/.test(file.type)
  )
    throw Error("请选择 15 MB 以内的 PNG、JPEG 或 WebP 图片");
  const image = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, 1440 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * ratio);
    canvas.height = Math.round(image.height * ratio);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const result = jsQR(pixels.data, pixels.width, pixels.height);
    if (!result) throw Error("没有识别到二维码，请靠近一些或使用清晰截图");
    return invitation(result.data);
  } finally {
    image.close();
  }
}

export type DeviceSync = {
  state: "synced" | "pending" | "paused" | "retry";
  pending: number;
};
export type SyncReport = DeviceSync & {
  receivedAt: number;
  stale: boolean;
};

type Device = {
  id: string;
  label: string;
  created: number;
  lastSeen?: number | null;
  // Old servers omit the field. A capable server returns null until first report.
  sync?: SyncReport | null;
};
export type Overview = {
  revision: number;
  updatedAt: number | null;
  versions: number;
  inbox: number;
  pending: number;
  ideas: number;
  logs: number;
  backup: { checkedAt: number; ok: boolean; stale: boolean } | null;
};
type Replies = {
  create: { invite: string; ttl: number };
  claim: { code: string; token: string; ttl: number };
  poll: { approved: boolean };
  approve: { ok: boolean };
  cancel: { ok: boolean };
  list: { devices: Device[]; overview?: Overview };
  revoke: { ok: boolean };
};
export async function deviceRequest<T extends keyof Replies>(
  endpoint: string,
  action: T,
  token: string,
  payload: Record<string, string> = {},
): Promise<Replies[T]> {
  const response = await fetch(
    endpointOf(endpoint) + "/api/v1/devices/" + action,
    {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token.trim() } : {}),
      },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify(payload),
    },
  );
  if (response.status === 410)
    throw Error("邀请已过期、已使用或已取消，请重新生成");
  if (response.status === 409)
    throw Error("确认码不匹配，请核对新设备上的六位数字");
  if (response.status === 403)
    throw Error(
      "管理验证失败，请使用服务器的原始设备令牌。扫码取得的令牌没有管理权限。",
    );
  if (!response.ok) throw Error("设备操作失败，请检查服务器与连接后重试");
  return response.json();
}
