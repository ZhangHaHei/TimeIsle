import { isTauri } from "@tauri-apps/api/core";
import { HardDrive, RefreshCw } from "lucide-react";
import { useState, useEffect, useMemo } from "react";
import { bytes, workspaceLimit, type ItemFile } from "./files";
import type { Data } from "./model";
import {
  cacheInventory,
  draftSpace,
  estimateSpace,
  type SiteSpace,
} from "./storageSpace";

export function siteEstimate() {
  // The native workspace is in SQLite, outside the WebView's site quota.
  if (isTauri()) return Promise.resolve(null);
  return estimateSpace(() => navigator.storage.estimate());
}

function useEstimate(key: unknown) {
  const [version, update] = useState(0);
  const [result, setResult] = useState<{
    key: unknown;
    version: number;
    value: SiteSpace | null;
  }>();
  useEffect(() => {
    if (!key) return;
    let live = true;
    void siteEstimate().then((value) => {
      if (live) setResult({ key, version, value });
    });
    return () => {
      live = false;
    };
  }, [key, version]);
  return {
    result:
      result?.key === key && result?.version === version
        ? result.value
        : undefined,
    refresh: () => update((n) => n + 1),
  };
}

function capacity(size: number) {
  return size >= 1024 ** 3
    ? (size / 1024 ** 3).toFixed(2) + " GiB"
    : bytes(size);
}

export function SpaceOverview({ data, saved }: { data: Data; saved: boolean }) {
  const native = isTauri();
  const { result, refresh } = useEstimate(!native && saved ? data : null);
  const inventory = useMemo(() => cacheInventory(data), [data]);
  const low = !!result && inventory.missing > result.available;
  return (
    <section className="site-space" aria-label="本机存储概览">
      <div>
        <strong>
          <HardDrive size={17} aria-hidden /> 本机存储
        </strong>
        {!native && (
          <button
            type="button"
            className="soft"
            disabled={!saved || result === undefined}
            onClick={refresh}
          >
            <RefreshCw size={15} aria-hidden /> 刷新估算
          </button>
        )}
      </div>
      {saved ? (
        <>
          <small>
            当前条目本机原件 {bytes(inventory.local)}
            {inventory.historical > 0 && (
              <>
                {" "}
                · 仅在回退点、回收站或同步基线中保留{" "}
                {bytes(inventory.historical)}
              </>
            )}
          </small>
          {!native && (
            <small role="status">
              {result === undefined ? (
                "正在估算站点空间…"
              ) : !result ? (
                "浏览器未提供可用空间估算，仍可正常尝试保存。"
              ) : (
                <>
                  浏览器站点可用约 <b>{capacity(result.available)}</b> · 已用约{" "}
                  {capacity(result.usage)}
                  。估算包含同站点的其他数据，设备实际剩余空间可能更少。
                </>
              )}
            </small>
          )}
          {inventory.count > 0 && (
            <small className={low ? "space-warning" : ""}>
              未下载 {inventory.count} 份 · 全部取回需约{" "}
              {bytes(inventory.missing)}
              {low && "。预计站点空间不足，建议先逐份取回或释放已同步副本。"}
            </small>
          )}
          {inventory.historicalMissing > 0 && (
            <small>
              其中 {inventory.historicalMissing}{" "}
              份仅在回退点、回收站或同步基线中。服务器历史版本保留有限，请及时取回。
            </small>
          )}
        </>
      ) : (
        <small>当前修改还未保存，保存成功后更新空间估算。</small>
      )}
    </section>
  );
}

export function DraftSpace({
  data,
  ownerId,
  files,
}: {
  data: Data;
  ownerId: string;
  files: ItemFile[];
}) {
  const { additional, projected } = useMemo(
    () => draftSpace(data, ownerId, files),
    [data, ownerId, files],
  );
  const { result } = useEstimate(additional && !isTauri() ? files : null);
  if (projected > workspaceLimit)
    return (
      <small className="space-warning" role="alert">
        保存后原件会超出 128 MiB 上限 {bytes(projected - workspaceLimit)}
        ，请先减少附件。释放本机副本不会降低工作区总量。
      </small>
    );
  if (!result || additional <= result.available) return null;
  return (
    <small className="space-warning" role="status">
      新增原件约 {bytes(additional)}，浏览器站点预计只剩{" "}
      {capacity(result.available)}。建议先腾出空间再保存，保留当前窗口和原文件。
    </small>
  );
}
