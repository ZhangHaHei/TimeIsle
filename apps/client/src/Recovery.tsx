import { useState } from "react";
import { ProfileChooser } from "./ProfileChooser";
import { originalChanges } from "./files";
import { BACKUP_LIMIT, parseBackup } from "./backup";
import { RecoveryAvailable } from "./storage";

type Preview = Awaited<ReturnType<typeof parseBackup>>;

export function Recovery({ failure }: { failure: unknown }) {
  const [preview, show] = useState<Preview | null>(null);
  const [busy, lock] = useState(false);
  const [switching, switchingTo] = useState(false);
  const [problem, report] = useState("");
  const recovery = failure instanceof RecoveryAvailable ? failure : null;
  async function inspect(file: File) {
    show(null);
    report("");
    lock(true);
    try {
      if (file.size > BACKUP_LIMIT)
        return report("文件超过 208 MiB，请选择更小的备份。");
      const result = await parseBackup(await file.text());
      show(result);
    } catch {
      report("备份未通过校验。请检查文件是否完整，或选择其他 JSON 备份。");
    } finally {
      lock(false);
    }
  }
  async function activate() {
    if (!recovery || !preview || busy) return;
    lock(true);
    report("");
    try {
      await recovery.restore(
        JSON.stringify(preview.data),
        originalChanges(preview.data),
      );
      window.location.reload();
    } catch {
      show(null);
      report(
        "无法创建副本。请检查可用空间，关闭其他窗口后重新加载，确认是否已有恢复副本。",
      );
      lock(false);
    }
  }
  return (
    <article className="recovery">
      <section>
        <h1>无法打开本地数据</h1>
        <p>
          {recovery
            ? "当前工作区无法读取。请保留原文件和浏览器数据，先尝试重新加载。"
            : "请检查存储权限、剩余空间和数据格式。请勿清除本机数据。"}{" "}
        </p>
        <button
          className="soft"
          disabled={busy || switching}
          onClick={() => location.reload()}
        >
          重新加载
        </button>
        {!busy && !preview && <ProfileChooser cold lock={switchingTo} />}
      </section>
      {recovery && (
        <section aria-busy={busy}>
          <h2>从备份恢复</h2>
          <p>
            选择从时光屿导出的 JSON
            文件，在本机创建独立副本。原工作区会保留，之后启动默认打开副本。请先关闭其他时光屿窗口。
          </p>
          <label>
            选择 JSON 备份
            <input
              type="file"
              accept=".json,application/json"
              disabled={busy || switching}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void inspect(file);
              }}
            />
          </label>
          {problem && <p role="alert">{problem}</p>}
          {preview && (
            <div aria-live="polite">
              <p>
                <strong>{preview.source}</strong>
              </p>
              <p>
                {preview.data.items.length} 个条目 · {preview.data.logs.length}{" "}
                条时间记录 · {preview.data.dirs.length} 个方向
                {preview.data.items.some((i) => i.files) &&
                  " · " +
                    preview.data.items.reduce(
                      (count, i) => count + (i.files?.length ?? 0),
                      0,
                    ) +
                    " 个附件"}
              </p>
              <p>
                只恢复文件内的数据，不含本机回收站和登录信息。
                {preview.data.timer ? "计时将保持暂停。" : ""}
                自动同步保持关闭，请核对内容后再连接服务器。
              </p>
              <div className="row">
                <button className="primary" disabled={busy} onClick={activate}>
                  确认创建恢复副本
                </button>
                <button disabled={busy} onClick={() => show(null)}>
                  取消
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </article>
  );
}
