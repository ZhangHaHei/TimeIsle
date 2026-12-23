import { Database, RefreshCw, ShieldCheck, ShieldAlert } from "lucide-react";
import type { Overview } from "./pairing";

export function localTime(ms: number) {
  return new Date(ms).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function Backup({ report }: { report: Overview["backup"] }) {
  const good = report?.ok && !report.stale;
  const Icon = good ? ShieldCheck : ShieldAlert;
  return (
    <div className="manager-backup" data-ok={!!good}>
      <Icon size={20} aria-hidden />
      <div>
        <b>
          {!report
            ? "暂无备份校验报告"
            : !report.ok
              ? "最近一次备份或校验失败"
              : report.stale
                ? "超过 36 小时未收到新报告"
                : "整库备份恢复校验通过"}
        </b>
        <small>
          {report && localTime(report.checkedAt * 1000) + " · "}
          {!report
            ? "无法确认服务器备份状态，请检查每日备份任务。"
            : !good
              ? "请检查服务器备份任务，并导出本地副本。"
              : "备份保存在同一台服务器，可能未包含最新改动。"}
        </small>
      </div>
    </div>
  );
}

export function WorkspaceOverview({
  data,
  outdated,
  disabled,
  refresh,
}: {
  data?: Overview;
  outdated: boolean;
  disabled: boolean;
  refresh: () => void;
}) {
  return (
    <section className="manager-overview" aria-label="服务器工作区">
      <div className="overview-heading">
        <h3>
          <Database size={19} />
          服务器工作区
        </h3>
        <button className="soft" onClick={refresh} disabled={disabled}>
          <RefreshCw size={15} />
          刷新概览
        </button>
      </div>
      {outdated && (
        <p role="status">
          刷新失败，概览和设备列表仍为上次获取的结果。请检查连接或重新登录。
        </p>
      )}
      {!data ? (
        <p>此服务器暂未提供概览，仍可管理设备。</p>
      ) : (
        <>
          {data.revision ? (
            <>
              <small>
                版本 {data.revision} · 保留 {data.versions} 个版本 ·{" "}
                {data.updatedAt
                  ? "更新于 " + localTime(data.updatedAt)
                  : "更新时间未知"}
              </small>
              <dl>
                {(
                  [
                    ["收件箱", data.inbox],
                    ["未完成待办", data.pending],
                    ["灵感", data.ideas],
                    ["时间记录", data.logs],
                  ] as const
                ).map(([name, n]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{n.toLocaleString("zh-CN")}</dd>
                  </div>
                ))}
              </dl>
              <small>
                按服务器最新版本统计，含示例，排除已归档条目。页面可见时每 30
                秒刷新。
              </small>
            </>
          ) : (
            <p>
              服务器尚无工作区版本。首次确认同步后，这里会显示已上传的内容统计。
            </p>
          )}
          {!outdated && <Backup report={data.backup} />}
        </>
      )}
    </section>
  );
}
