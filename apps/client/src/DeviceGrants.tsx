import { useState } from "react";
import type { GrantList } from "./Devices";
import type { SyncReport } from "./pairing";
import { localTime } from "./WorkspaceOverview";
import { fold } from "./tags";

const activity = {
  all: "全部设备",
  recent: "7 天内有请求",
  older: "超过 7 天未请求",
  none: "无请求记录",
  unknown: "时间未知",
} as const;

function lastRequest(seen: number | null | undefined, now: number) {
  if (seen === null)
    return { group: "none", text: "暂无工作区请求记录" } as const;
  if (!Number.isSafeInteger(seen) || !seen || seen < 0 || seen * 1000 > 8.64e15)
    return { group: "unknown", text: "服务器未提供请求时间" } as const;
  return {
    group: seen >= now - 7 * 86400 ? "recent" : "older",
    text: "最近请求 " + localTime(seen * 1000),
  } as const;
}

function DeviceReport({
  report,
  outdated,
}: {
  report?: SyncReport | null;
  outdated: boolean;
}) {
  if (outdated) return <small>同步状态未刷新</small>;
  if (report === undefined) return <small>服务器未提供同步状态</small>;
  if (report === null) return <small>尚未收到同步上报</small>;
  const { state, pending, receivedAt, stale: expiredAtRefresh } = report;
  if (
    !Number.isSafeInteger(receivedAt) ||
    receivedAt <= 0 ||
    receivedAt * 1000 > 8.64e15 ||
    typeof expiredAtRefresh !== "boolean" ||
    !Number.isSafeInteger(pending) ||
    pending < 0 ||
    pending > 2147483647 ||
    !["synced", "pending", "paused", "retry"].includes(state) ||
    (state === "synced" && pending !== 0) ||
    (state === "pending" && pending === 0)
  )
    return <small>无法核对同步状态</small>;
  // An open management page may outlive the five-minute freshness window.
  const stale = expiredAtRefresh || Date.now() >= (receivedAt + 300) * 1000;
  const count = "待同步 " + pending + " 项";
  const text = {
    synced: "已同步",
    pending: count,
    paused: "已暂停 · " + count,
    retry: "等待重试 · " + count,
  }[state];
  return (
    <small className="device-report" data-state={state} data-stale={stale}>
      <span>
        {stale ? "历史上报（已过期）" : "上次上报"} · {text}
      </span>
      服务器接收于{" "}
      <time dateTime={new Date(receivedAt * 1000).toISOString()}>
        {localTime(receivedAt * 1000)}
      </time>
    </small>
  );
}

export function DeviceGrants({
  devices,
  managed,
  busy,
  outdated,
  revoke,
}: {
  devices: GrantList;
  managed: boolean;
  busy: boolean;
  outdated: boolean;
  revoke: (id: string) => void;
}) {
  const [query, search] = useState("");
  const [selected, select] = useState("all");
  if (!devices.length)
    return (
      <small>
        {managed && outdated ? "请刷新列表以核对当前授权。" : "暂无已配对设备"}
      </small>
    );

  const now = Math.floor(Date.now() / 1000);
  const words = fold(query).trim().split(/\s+/u).filter(Boolean);
  const counts = {
    all: devices.length,
    recent: 0,
    older: 0,
    none: 0,
    unknown: 0,
  };
  const matches = devices.flatMap(({ id, label, created, lastSeen, sync }) => {
    const code = id.slice(0, 6);
    const request = lastRequest(lastSeen, now);
    counts[request.group]++;
    const text = fold(label + " " + code);
    if (
      (selected !== "all" && request.group !== selected) ||
      !words.every((word) => text.includes(word))
    )
      return [];
    return [
      { id, label, code, paired: localTime(created * 1000), request, sync },
    ];
  });
  const filtered = query || selected !== "all";
  return (
    <>
      {managed && (
        <>
          <small>
            最近请求仅表示访问过工作区。上报反映设备当时的同步情况，满 5
            分钟标为过期。时间按本机时区显示。
          </small>
          <div className="grant-filters">
            <input
              type="search"
              aria-label="查找已配对设备"
              placeholder="设备名称或短编号"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select
              aria-label="按工作区请求筛选"
              value={selected}
              onChange={(e) => select(e.target.value)}
            >
              {Object.entries(activity).map(([key, text]) => (
                <option key={key} value={key}>
                  {text} · {counts[key as keyof typeof counts]}
                </option>
              ))}
            </select>
          </div>
          <div className="grant-result">
            <small aria-live="polite">
              {filtered
                ? matches.length
                  ? "找到 " + matches.length + " 台设备"
                  : "没有匹配的设备"
                : ""}
            </small>
            {filtered && (
              <button
                type="button"
                onClick={() => {
                  search("");
                  select("all");
                }}
              >
                清除筛选
              </button>
            )}
          </div>
          {outdated && <p role="status">列表未更新，请刷新后再撤销授权。</p>}
        </>
      )}
      {matches.map(({ id, label, code, paired, request, sync }) => (
        <div className="balance" key={id}>
          <div>
            <b>
              <bdi>{label}</bdi>
            </b>
            {managed && <DeviceReport report={sync} outdated={outdated} />}
            <small>
              {managed && <span className="device-seen">{request.text}</span>}
              配对于 {paired} · <bdi>{code}</bdi>
            </small>
          </div>
          <button
            type="button"
            className="soft"
            aria-description={label + " · " + code}
            disabled={busy || (managed && outdated)}
            onClick={() => {
              if (
                window.confirm(
                  "撤销「" +
                    label +
                    "」的同步权限？\n短编号 " +
                    code +
                    " · 配对于 " +
                    paired +
                    (managed ? "\n" + request.text : "") +
                    "\n设备上的本地内容会保留。再次同步需要重新配对。",
                )
              )
                revoke(id);
            }}
          >
            撤销授权
          </button>
        </div>
      ))}
    </>
  );
}
