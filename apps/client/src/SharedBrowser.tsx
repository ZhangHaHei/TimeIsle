import { currentProfile, profiles } from "./localProfiles";
import { readDiary } from "./diaryVault";
import { useEffect, useRef, useState } from "react";
import { Download, LogOut, ShieldCheck } from "lucide-react";
import { downloadBackup } from "./backup";
import type { Data } from "./model";
import type { AutoSync } from "./useAutoSync";
import "./browserExit.css";

import type { BrowserExitMode } from "./browserExit";
export type ExitMode = BrowserExitMode;

export function ExitButton({ open }: { open: () => void }) {
  return (
    <button className="browser-exit-link" onClick={open}>
      <LogOut size={17} />
      退出此浏览器
    </button>
  );
}

// Do not include titles, notes, endpoints or credentials in the exit preview.
export function BrowserExit({
  data,
  auto,
  waiting,
  close,
  lock,
  finish,
}: {
  data: Data;
  auto: AutoSync;
  waiting: boolean;
  close: () => void;
  lock: (busy: boolean) => void;
  finish: (mode: ExitMode) => Promise<void>;
}) {
  const [snapshot] = useState(data);
  const [mode, choose] = useState<ExitMode>("credentials");
  const [confirmed, confirm] = useState(false);
  const [phrase, type] = useState("");
  const [message, say] = useState("");
  const [busy, wait] = useState(false);
  const working = useRef(false);
  const [diary, setDiary] = useState<string | null>();
  const [diaryError, failDiary] = useState(false);
  const [removeDiary, confirmDiary] = useState(false);
  useEffect(() => {
    readDiary().then(setDiary, () => failDiary(true));
  }, []);
  const clear = mode === "clear";
  const pending = auto.pending?.total;
  const trash = data.trash?.length ?? 0;
  const attachments = data.items.reduce(
    (n, item) => n + (item.files?.length ?? 0),
    0,
  );
  const unconfirmed = pending === undefined || pending > 0;
  const requiresPhrase = unconfirmed || diary != null;
  const blocker =
    snapshot !== data
      ? "工作区刚刚有变化。请取消并重新核对。"
      : auto.save === "failed"
        ? "本机保存失败。请先重试保存，或导出当前修改后再处理。"
        : waiting || auto.storing || auto.save !== "saved"
          ? "正在处理本机数据，请稍候。"
          : clear && data.timer
            ? "还有未结束的计时。请先结束或放弃计时，再清除副本。"
            : "";
  const ready =
    !busy &&
    !blocker &&
    (!clear ||
      (diary !== undefined &&
        (diary === null || removeDiary) &&
        confirmed &&
        (!requiresPhrase || phrase.trim() === "清除本机")));
  function select(next: ExitMode) {
    choose(next);
    confirmDiary(false);
    confirm(false);
    type("");
    say("");
  }
  async function perform(exporting: boolean) {
    if (working.current || (!exporting && !ready)) return;
    if (
      exporting &&
      !window.confirm(
        "导出到此设备的 JSON 文件未加密，不包含私人日记、回收站和恢复点。请保存到私人位置，退出后检查下载目录。继续导出？",
      )
    )
      return;
    working.current = true;
    wait(true);
    lock(true);
    say("");
    try {
      if (exporting) {
        await downloadBackup(data);
        say("已请求导出。清除前请确认文件已保存到私人位置。");
      } else {
        await finish(clear && diary != null ? { clearDiary: diary } : mode);
      }
    } catch (e) {
      confirm(false);
      type("");
      say(
        exporting
          ? "备份未完成，请检查剩余空间并取回缺少的原件。"
          : e instanceof Error
            ? e.message
            : "退出未完成，请检查站点存储权限。",
      );
    } finally {
      lock(false);
      working.current = false;
      wait(false);
    }
  }
  return (
    <>
      <div className="browser-exit">
        <p>同时退出管理和同步登录。请先关闭其他时光屿标签页，包括旧版本。</p>
        {profiles().length > 1 && (
          <p>
            仅处理「{currentProfile().name}
            」的登录和副本。其他工作区及本机工作区名称会保留。
          </p>
        )}
        <fieldset disabled={busy}>
          <legend>此浏览器里的数据</legend>
          <label>
            <input
              type="radio"
              name="exit-mode"
              checked={!clear}
              onChange={() => select("credentials")}
            />
            <span>
              <b>保留本机副本</b>
              <small>下次打开仍能看到内容。适合自己的电脑。</small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="exit-mode"
              checked={clear}
              onChange={() => select("clear")}
            />
            <span>
              <b>清除本机副本</b>
              <small>
                移除工作区、附件缓存、偏好和旧版存储。适合共用电脑。
              </small>
            </span>
          </label>
        </fieldset>
        {clear && (
          <div className="exit-review">
            <strong>
              {pending === undefined
                ? "未连接同步，无法确认有云端副本"
                : "本机待同步 " + pending + " 项"}
            </strong>
            <p>
              {data.items.length} 条内容 · {data.logs.length} 条投入 ·{" "}
              {attachments} 个附件引用
            </p>
            <p>
              回收站 {trash} 项{data.local ? " · 1 个本机恢复点" : ""}
              。已下载的文件需自行移走。
            </p>
            {diaryError && (
              <p role="alert">
                无法核对私人日记，暂不能清除副本。请检查本站存储权限。
              </p>
            )}
            {diary != null && (
              <label className="exit-check">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={removeDiary}
                  onChange={(e) => confirmDiary(e.target.checked)}
                />
                <span>
                  同时永久删除本机私人日记。工作区备份不含日记，请先在「回顾」单独导出加密备份。
                </span>
              </label>
            )}
            {unconfirmed && (
              <p>
                未上传的内容会永久丢失。可取消后先同步，或将未加密的备份保存到私人位置。
              </p>
            )}
            <button
              className="exit-export"
              disabled={busy || waiting || data !== snapshot}
              onClick={() => void perform(true)}
            >
              <Download size={16} />
              导出当前工作区
            </button>
          </div>
        )}
        <small>
          服务器数据与其他设备授权不变。
          {!clear && data.timer ? "本机计时状态会保留。" : ""}
        </small>
        {blocker ? (
          <p role="alert">{blocker}</p>
        ) : (
          clear && (
            <>
              <label className="exit-check">
                <input
                  disabled={busy}
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => confirm(e.target.checked)}
                />
                <span>我已核对，确认清除后无法从本机恢复</span>
              </label>
              {requiresPhrase && (
                <label className="exit-phrase">
                  输入「清除本机」确认放弃本机内容
                  <input
                    autoComplete="off"
                    disabled={busy}
                    value={phrase}
                    onChange={(e) => type(e.target.value)}
                  />
                </label>
              )}
            </>
          )
        )}
        {message && <p role="alert">{message}</p>}
      </div>
      <footer>
        <button data-focus disabled={busy} onClick={close}>
          取消
        </button>
        <button
          className={clear ? "exit-remove" : "primary"}
          disabled={!ready}
          onClick={() => void perform(false)}
        >
          {busy
            ? "正在处理…"
            : clear
              ? "退出并清除本机副本"
              : "退出并保留本机副本"}
        </button>
      </footer>
    </>
  );
}

export function ExitReceipt({
  mode,
  failure,
}: {
  mode: ExitMode;
  failure?: string;
}) {
  return (
    <div className="exit-receipt">
      <section role="status">
        <ShieldCheck size={34} />
        <h1>{failure ? "清理未完成" : "已退出此浏览器"}</h1>
        {failure ? (
          <p>{failure}</p>
        ) : (
          <p>
            {profiles().length > 1
              ? "当前工作区已移除管理和同步登录，其他工作区仍保留。"
              : "已移除管理和同步登录。"}
            {mode !== "credentials"
              ? "本机副本已清除。请检查下载目录中是否还有个人文件。"
              : "本机副本已保留，再次打开仍能查看内容。"}
          </p>
        )}
        <button className="soft" onClick={() => location.reload()}>
          重新打开时光屿
        </button>
      </section>
    </div>
  );
}
