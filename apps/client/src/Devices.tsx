import { useCallback, useEffect, useRef, useState } from "react";
import { QrCode, ScanLine } from "lucide-react";
import {
  deviceRequest,
  invitation,
  readQR,
  renderQR,
  type Invitation,
  type Overview,
} from "./pairing";
import { WorkspaceOverview, localTime } from "./WorkspaceOverview";
import { endpointOf } from "./sync";

export function describe(e: unknown) {
  return e instanceof Error &&
    !(e instanceof TypeError || e instanceof DOMException)
    ? e.message
    : "操作失败，请检查服务器、网络或配对链接";
}

function Expiry({ until, expire }: { until: number; expire: () => void }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const clock = window.setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(clock);
  }, []);
  useEffect(() => {
    if (now >= until) expire();
  }, [now, until, expire]);
  return <small>剩余 {Math.max(0, Math.ceil((until - now) / 1000))} 秒</small>;
}

export type GrantList = Awaited<
  ReturnType<typeof deviceRequest<"list">>
>["devices"];
export async function newInvite(server: string, token: string) {
  const endpoint = endpointOf(server);
  const { invite, ttl } = await deviceRequest(endpoint, "create", token);
  return {
    invite,
    until: Date.now() + ttl * 1000,
    qr: renderQR(endpoint, invite),
  };
}
export function ManageDevices({
  server,
  token,
  center,
  visible,
}: {
  visible?: boolean;
  server: string;
  token: string;
  center?: {
    devices: GrantList;
    overview?: Overview;
    initial: Awaited<ReturnType<typeof newInvite>> | null;
  };
}) {
  const [active, set] = useState(center?.initial ?? null);
  const [code, enter] = useState("");
  const [notice, say] = useState("");
  const [busy, wait] = useState(false);
  const [list, update] = useState<GrantList | null>(center?.devices ?? null);
  async function run(action: () => Promise<void>) {
    wait(true);
    say("");
    try {
      await action();
    } catch (e) {
      say(describe(e));
    } finally {
      wait(false);
    }
  }
  async function create() {
    enter("");
    set(await newInvite(server, token));
  }
  const [overview, summarize] = useState(center?.overview);
  const [outdated, mark] = useState(false);
  const generation = useRef(0);
  const managed = !!center;
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const result = await deviceRequest(
        server,
        "list",
        token,
        managed ? { overview: "1" } : {},
      );
      if (request !== generation.current) return;
      update(result.devices);
      summarize(result.overview);
      mark(false);
    } catch (error) {
      if (request !== generation.current) return;
      mark(true);
      throw error;
    }
  }, [server, token, managed]);

  const wasHidden = useRef(false);
  useEffect(() => {
    if (!visible) {
      wasHidden.current = true;
      return;
    }
    function check() {
      if (!document.hidden && !busy) void refresh().catch(() => {});
    }
    if (wasHidden.current) check();
    wasHidden.current = false;
    const timer = window.setInterval(check, 30000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [visible, busy, refresh]);
  async function finish(action: "approve" | "cancel") {
    if (!active) return;
    await deviceRequest(server, action, token, { invite: active.invite, code });
    set(null);
    enter("");
    say(action === "approve" ? "已授权，请在新设备上确认同步" : "邀请已取消");
    if (action === "approve") await refresh();
  }
  return (
    <>
      {center && (
        <WorkspaceOverview
          data={overview}
          outdated={outdated}
          disabled={busy}
          refresh={() => run(refresh)}
        />
      )}
      <div className="device-panel">
        <div className="invite-pane">
          <h3>{center ? "添加新设备" : "配对与授权"}</h3>
          {center && !active && (
            <p>
              生成一次性二维码，在新设备的「设置 →
              私人服务器同步」中选择「扫码加入」。
            </p>
          )}
          {!active ? (
            <div className="actions">
              <button
                className={center ? "primary" : "soft"}
                disabled={busy}
                onClick={() => run(create)}
              >
                <QrCode />
                生成配对二维码
              </button>
              {!center && (
                <button
                  disabled={busy}
                  onClick={() => (list ? update(null) : run(refresh))}
                >
                  {list ? "收起设备" : "管理配对设备"}
                </button>
              )}
            </div>
          ) : (
            <>
              <p>
                用手机相机扫码打开网页版，或在应用内拍照识别。只输入自己设备显示的确认码。
              </p>
              <img
                className="pair-qr"
                alt="时光屿临时配对二维码"
                src={active.qr}
              />
              <Expiry
                until={active.until}
                expire={() => {
                  set(null);
                  say("邀请已过期，请重新生成");
                }}
              />
              <label>
                新设备上的确认码
                <input
                  inputMode="numeric"
                  autoComplete="off"
                  value={code}
                  placeholder="六位数字"
                  onChange={(e) =>
                    enter(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                />
              </label>
              <div className="actions">
                <button
                  className="primary"
                  disabled={busy || code.length !== 6}
                  onClick={() => run(() => finish("approve"))}
                >
                  授权这台设备
                </button>
                <button
                  disabled={busy}
                  onClick={() => run(() => finish("cancel"))}
                >
                  取消邀请
                </button>
              </div>
            </>
          )}
          {notice && <p role="status">{notice}</p>}
        </div>
        <div className="grant-pane">
          {center && (
            <header>
              <h3>已配对设备 · {list?.length ?? 0}</h3>
              <button
                className="soft"
                disabled={busy}
                onClick={() => run(refresh)}
              >
                刷新列表
              </button>
            </header>
          )}
          {center && !!list?.length && (
            <small>
              最近请求指设备访问工作区的时间，不代表同步成功或仍在线。
            </small>
          )}
          {list?.length === 0 && <small>暂无已配对设备</small>}
          {list?.map((device) => (
            <div className="balance" key={device.id}>
              <div>
                <b>{device.label}</b>
                <br />
                <small>
                  {center && device.lastSeen !== undefined && (
                    <span className="device-seen">
                      {device.lastSeen
                        ? "最近请求 " + localTime(device.lastSeen * 1000)
                        : "暂无工作区请求记录"}
                    </span>
                  )}
                  配对于 {localTime(device.created * 1000)} ·{" "}
                  {device.id.slice(0, 6)}
                </small>
              </div>
              <button
                className="soft"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      "撤销「" +
                        device.label +
                        "」的同步权限？设备上的本地内容会保留。",
                    )
                  )
                    void run(async () => {
                      await deviceRequest(server, "revoke", token, {
                        id: device.id,
                      });
                      await refresh();
                      say("已撤销授权");
                    });
                }}
              >
                撤销授权
              </button>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

type Claim = { token: string; code: string; until: number; endpoint: string };
export function JoinDevice({
  initial,
  linked,
  onReady,
}: {
  initial: Invitation | null;
  linked?: string;
  onReady: (endpoint: string, token: string) => void;
}) {
  const [offer, set] = useState(initial);
  const [busy, wait] = useState(false);
  const [message, say] = useState("");
  const [claim, show] = useState<Claim | null>(null);
  const [expanded, expand] = useState(!!initial);
  const [label, name] = useState(
    /Android/i.test(navigator.userAgent)
      ? "Android 手机"
      : /iPhone|iPad/i.test(navigator.userAgent)
        ? "iOS 设备"
        : "我的设备",
  );
  const file = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    if (!claim) return;
    let disposed = false;
    let clock: number;
    async function poll(current: Claim) {
      if (disposed) return;
      try {
        const reply = await deviceRequest(
          current.endpoint,
          "poll",
          current.token,
        );
        if (disposed) return;
        if (reply.approved) {
          show(null);
          set(null);
          expand(false);
          say("");
          ready.current(current.endpoint, current.token);
          return;
        }
      } catch (e) {
        if (disposed) return;
        if (
          e instanceof Error &&
          !(e instanceof TypeError || e instanceof DOMException)
        ) {
          show(null);
          set(null);
          say(describe(e));
          return;
        }
        say("连接中断，正在重试");
      }
      clock = window.setTimeout(() => poll(current), 2000);
    }
    void poll(claim);
    return () => {
      disposed = true;
      clearTimeout(clock);
    };
  }, [claim]);
  async function run(fn: () => Promise<void>) {
    say("");
    wait(true);
    try {
      await fn();
    } catch (e) {
      say(describe(e));
    } finally {
      wait(false);
    }
  }
  function read(input: HTMLInputElement) {
    const image = input.files?.[0];
    input.value = "";
    if (image) void run(async () => set(await readQR(image)));
  }
  async function join() {
    if (!offer || !label.trim() || (linked && linked !== offer.endpoint))
      return;
    const { code, token, ttl } = await deviceRequest(
      offer.endpoint,
      "claim",
      "",
      { invite: offer.invite, label: label.trim() },
    );
    show({
      endpoint: offer.endpoint,
      code,
      token,
      until: Date.now() + ttl * 1000,
    });
  }
  if (!expanded)
    return (
      <button className="soft" onClick={() => expand(true)}>
        <ScanLine />
        扫码加入
      </button>
    );
  return (
    <div className="device-panel">
      <h3>加入已有工作区</h3>
      {claim ? (
        <>
          <p>在生成二维码的设备上输入以下数字。请勿将确认码告诉他人。</p>
          <strong className="pair-code">{claim.code}</strong>
          <Expiry
            until={claim.until}
            expire={() => {
              show(null);
              set(null);
              say("邀请已过期");
            }}
          />
        </>
      ) : offer ? (
        <>
          <p>请核对自己的服务器地址</p>
          <b>{offer.endpoint}</b>
          {linked && linked !== offer.endpoint ? (
            <p>本机已绑定其他服务器，请先检查同步设置。</p>
          ) : (
            <>
              <label>
                设备名称
                <input
                  value={label}
                  maxLength={40}
                  onChange={(e) => name(e.target.value)}
                />
              </label>
              <button
                className="primary"
                disabled={busy || !label.trim()}
                onClick={() => run(join)}
              >
                获取确认码
              </button>
            </>
          )}
        </>
      ) : (
        <>
          <p>在原设备生成二维码。图片只在本机识别。</p>
          <div className="actions">
            <button
              className="soft"
              disabled={busy}
              onClick={() => camera.current?.click()}
            >
              拍照识别
            </button>
            <button
              className="soft"
              disabled={busy}
              onClick={() => file.current?.click()}
            >
              选择二维码图片
            </button>
          </div>
          <input
            hidden
            aria-label="拍摄配对码"
            type="file"
            accept="image/*"
            capture="environment"
            ref={camera}
            onChange={(e) => read(e.target)}
          />
          <input
            hidden
            aria-label="配对二维码图片"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            ref={file}
            onChange={(e) => read(e.target)}
          />
          <label>
            或粘贴扫码得到的链接
            <input
              type="password"
              autoComplete="off"
              onPaste={(e) => {
                e.preventDefault();
                try {
                  set(invitation(e.clipboardData.getData("text").trim()));
                  say("");
                } catch {
                  say("无法识别配对链接");
                }
              }}
            />
          </label>
        </>
      )}
      {!claim && (
        <button
          disabled={busy}
          onClick={() => {
            set(null);
            expand(false);
            say("");
          }}
        >
          取消配对
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
