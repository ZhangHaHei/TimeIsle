import { useEffect, useRef, useState } from "react";
import { Cloud, MonitorCheck, QrCode, ShieldCheck } from "lucide-react";
import { ManageDevices, describe, newInvite, type GrantList } from "./Devices";
import { deviceRequest, type Overview } from "./pairing";
import { forgetManager, loadManager, saveManager } from "./deviceVault";
import { checkManagerSpace } from "./sync";
import { SyncProgress } from "./SyncProgress";
import type { AutoSync } from "./useAutoSync";
import { ExitButton } from "./SharedBrowser";
import "./webDevices.css";

export const hosted =
  location.hostname !== "tauri.localhost" &&
  (location.protocol === "https:" ||
    (location.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(location.hostname)));
type Access = {
  token: string;
  devices: GrantList;
  overview?: Overview;
  initial: Awaited<ReturnType<typeof newInvite>> | null;
  remembered: boolean;
};

export function WebDevices({
  visible,
  exit,
  onBusy,
  openTrash,
  auto,
  sync,
  linked,
  boundSpace,
}: {
  visible: boolean;
  exit: () => void;
  onBusy: (busy: boolean) => void;
  openTrash: () => void;
  auto: AutoSync;
  sync: (token: string) => void;
  linked?: string;
  boundSpace?: string;
}) {
  const server = location.origin;
  const [access, set] = useState<Access | null>(null);
  const [input, edit] = useState("");
  const [keep, remember] = useState(false);
  const [busy, wait] = useState(true);
  const [message, say] = useState("");
  useEffect(() => {
    onBusy(busy);
    return () => onBusy(false);
  }, [busy, onBusy]);
  const submit = useRef<HTMLInputElement>(null);
  const active =
    auto.verified &&
    auto.session?.endpoint === server &&
    !auto.session.token.startsWith("ti_paired_")
      ? auto.session
      : null;
  const usable = linked === undefined || linked === server;
  const expected = linked === server ? boundSpace : undefined;

  useEffect(() => {
    let live = true;
    async function init() {
      try {
        const saved = await loadManager();
        if (!live || !saved) return;
        await checkManagerSpace(server, saved, expected);
        if (!live) return;
        const result = await deviceRequest(server, "list", saved, {
          overview: "1",
        });
        if (live)
          set({ token: saved, ...result, initial: null, remembered: true });
      } catch (e) {
        if (live) say("管理登录未恢复，请重新验证或清除已保存的登录。");
      } finally {
        if (live) wait(false);
      }
    }
    void init();
    return () => {
      live = false;
    };
  }, [server, expected]);

  async function enter(generate: boolean) {
    if (busy) return;
    const token = input.trim() || active?.token;
    if (!token || token.startsWith("ti_paired_")) {
      say("请先输入原始设备令牌，只有管理端可以添加设备。");
      submit.current?.focus();
      return;
    }
    wait(true);
    say("");
    try {
      await checkManagerSpace(server, token, expected);
      const result = await deviceRequest(server, "list", token, {
        overview: "1",
      });
      const initial = generate ? await newInvite(server, token) : null;
      let remembered = false;
      try {
        if (keep) {
          await saveManager(token);
          remembered = true;
        } else await forgetManager();
      } catch {
        say("浏览器未能更新管理登录，请检查存储权限。");
      }
      set({ token, ...result, initial, remembered });
      edit("");
      remember(false);
    } catch (e) {
      say(describe(e));
    } finally {
      wait(false);
    }
  }
  async function logout() {
    wait(true);
    try {
      await forgetManager();
      say("已退出设备管理。工作区同步设置保持不变。");
    } catch {
      say("无法清除浏览器中记住的管理登录，请检查站点存储权限。");
    } finally {
      set(null);
      edit("");
      remember(false);
      wait(false);
    }
  }
  return (
    <div className="web-devices">
      <div className="manager-status">
        <div>
          <MonitorCheck />
          <div>
            <b>{access ? "网页管理端已登录" : "网页管理端"}</b>
            <small>
              {server}
              {access?.remembered ? " · 此浏览器已记住登录" : ""}
            </small>
          </div>
        </div>
        <div className="exit-links">
          {access && (
            <button disabled={busy} onClick={() => void logout()}>
              退出设备管理
            </button>
          )}
          <ExitButton open={exit} />
        </div>
      </div>
      {message && (
        <p className="manager-notice" role="status">
          {message}
        </p>
      )}
      {access ? (
        <>
          <ManageDevices
            visible={visible}
            server={server}
            token={access.token}
            center={access}
          />
          <section className="manager-sync">
            <div>
              <h3>
                <Cloud size={19} />
                此网页的工作区
              </h3>
              <p>
                {!usable
                  ? "本机工作区已绑定其他服务器，请在设置中核对。"
                  : auto.pending
                    ? auto.badge
                    : "配对只授予设备访问权限。要让手机看到网页里的内容，请先预览并确认同步。"}
              </p>
              {usable && <SyncProgress auto={auto} />}
            </div>
            <button className="soft" disabled={busy} onClick={openTrash}>
              本机回收站与批量管理
            </button>
            <button
              className="soft"
              disabled={busy}
              onClick={() => sync(usable && !auto.session ? access.token : "")}
            >
              {auto.session || !usable ? "查看同步设置" : "预览网页同步"}
            </button>
          </section>
        </>
      ) : (
        <div className="manager-grid">
          <section>
            <h3>
              <ShieldCheck size={21} />
              验证管理权限
            </h3>
            <p>
              {active
                ? "当前同步登录仍可管理设备。请点「退出此浏览器」同时退出管理与同步登录。"
                : "首次使用时，请输入这台服务器的原始设备令牌。六位确认码在新设备扫码后才会出现。"}
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void enter(true);
              }}
            >
              {!active && (
                <label>
                  管理员令牌
                  <input
                    ref={submit}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    type="password"
                    placeholder="粘贴原始设备令牌"
                    value={input}
                    onChange={(e) => edit(e.target.value)}
                    disabled={busy}
                  />
                </label>
              )}
              <label className="remember-manager">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={keep}
                  onChange={(e) => remember(e.target.checked)}
                />
                在此浏览器记住管理登录
              </label>
              <small>只在个人电脑上勾选。管理登录不会自动上传本机数据。</small>
              <div className="manager-actions">
                <button type="submit" className="primary" disabled={busy}>
                  <QrCode size={18} />
                  生成配对二维码
                </button>
                <button
                  type="button"
                  className="soft"
                  disabled={busy}
                  onClick={() => void enter(false)}
                >
                  查看已配对设备
                </button>
              </div>
              {message.includes("管理登录未恢复") && (
                <button type="button" onClick={() => void logout()}>
                  清除已保存的登录
                </button>
              )}
            </form>
          </section>
          <section className="pair-guide">
            <h3>用手机加入</h3>
            <ol>
              <li>
                <b>在网页上生成二维码</b>
                <small>每张二维码有效 3 分钟，只能配对一次。</small>
              </li>
              <li>
                <b>打开手机应用扫码</b>
                <small>
                  进入「设置 → 私人服务器同步 →
                  扫码加入」，核对地址并获取确认码。
                </small>
              </li>
              <li>
                <b>回到网页授权</b>
                <small>
                  输入手机显示的六位数字，再在手机上预览和确认同步。
                </small>
              </li>
            </ol>
            <details>
              <summary>能看到其他设备的同步情况吗？</summary>
              <p>
                登录后看「已配对设备」。支持上报的设备会在确认同步后报告状态和待同步数量。设备断网时，网页只能显示以前收到的报告。
              </p>
            </details>
            <details>
              <summary>管理员令牌在哪里？</summary>
              <p>
                向服务器部署者获取原始设备令牌。如果电脑上已有
                TimeIsle-DesktopToken.cmd，双击运行并输入
                COPY，再把令牌粘贴到管理端输入框。请勿把令牌发给他人。
              </p>
            </details>
          </section>
        </div>
      )}
    </div>
  );
}
