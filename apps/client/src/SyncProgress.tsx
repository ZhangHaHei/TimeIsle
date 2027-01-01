import { useState } from "react";
import type { AutoSync } from "./useAutoSync";
import "./syncProgress.css";

export function SyncProgress({
  auto,
  preview,
}: {
  auto: AutoSync;
  preview?: () => void;
}) {
  const [expanded, expand] = useState(false);
  const { pending, save, detail, checkedAt, retryNow } = auto;
  if (!pending) return null;
  const breakdown = [
    pending.added && "新增 " + pending.added,
    pending.edited && "修改 " + pending.edited,
    pending.removed && "移除 " + pending.removed,
    pending.other && "其他 " + pending.other,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="sync-progress">
      <strong role="status">
        {save === "saved"
          ? "本机已保存"
          : save === "failed"
            ? "本机未保存"
            : "本机保存中"}{" "}
        · {save === "saved" ? "待同步" : "当前变化"} {pending.total} 项
      </strong>
      {breakdown && <small>{breakdown}</small>}
      <p>{detail}</p>
      {(auto.recovery || auto.retryPlan) && (
        <div className="sync-recovery">
          {auto.recovery && <p>{auto.recovery}</p>}
          {auto.retryPlan && (
            <>
              <p>{auto.retryPlan.reason}</p>
              <small>
                连续失败 {auto.retryPlan.attempt} 次 · 预计{" "}
                {new Date(auto.retryPlan.nextAt).toLocaleTimeString()} 再试
              </small>
            </>
          )}
          {auto.conflict && preview && (
            <button className="soft" type="button" onClick={preview}>
              查看冲突并选择版本
            </button>
          )}
        </div>
      )}
      {checkedAt && (
        <small>
          本次打开后最近核对 ·{" "}
          <time dateTime={new Date(checkedAt).toISOString()}>
            {new Date(checkedAt).toLocaleString()}
          </time>
        </small>
      )}
      {retryNow && (
        <button type="button" className="soft" onClick={retryNow}>
          立即重试同步
        </button>
      )}
      <button
        className="sync-explain"
        type="button"
        aria-expanded={expanded}
        onClick={() => expand(!expanded)}
      >
        怎样计算待同步数量？
      </button>
      {expanded && (
        <small>
          与上次确认的版本比较。每条内容或时间记录只计一次，附件随所属条目统计。计时、方向目标、方向列表、任务池和排序变化计入其他。只统计本机工作区的改动，不包括编辑器内还没提交的草稿。零项也不代表其他设备没有更新。
        </small>
      )}
    </div>
  );
}
