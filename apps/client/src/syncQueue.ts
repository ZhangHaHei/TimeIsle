import type { Snapshot } from "./model";
import { same } from "./sync";

export type Pending = {
  added: number;
  edited: number;
  removed: number;
  other: number;
  total: number;
};

// The last acknowledged snapshot is the durable baseline. Count the net
// difference, not button presses or requests. Never serialize the local cache.
export function changesSince(
  before: Snapshot,
  after: Snapshot,
  describe?: (text: string) => void,
): Pending {
  const counts: Pending = {
    added: 0,
    edited: 0,
    removed: 0,
    other: 0,
    total: 0,
  };
  function extra(text: string) {
    counts.other++;
    describe?.(text);
  }
  for (const key of ["items", "logs"] as const) {
    if (before[key] === after[key]) continue;
    const previous = new Map(
      before[key].map((item, index) => [item.id, { item, index }] as const),
    );
    let lastIndex = -1,
      reordered = false;
    for (const item of after[key]) {
      const old = previous.get(item.id);
      if (!old) {
        counts.added++;
        describe?.("新增 · " + item.title);
      } else {
        if (!same(item, old.item)) {
          counts.edited++;
          describe?.("修改 · " + item.title);
        }
        if (old.index < lastIndex) reordered = true;
        lastIndex = old.index;
        previous.delete(item.id);
      }
    }
    counts.removed += previous.size;
    if (describe)
      for (const row of previous.values()) describe("移除 · " + row.item.title);
    if (reordered) extra(key === "items" ? "调整条目顺序" : "调整记录顺序");
  }
  if (!same(before.timer, after.timer)) extra("变更活动计时");
  if (!same(before.growth, after.growth)) extra("更新方向目标、成果或下一步");
  if (!same(before.dirs, after.dirs)) extra("更新方向列表");
  if (!same(before.pools, after.pools)) extra("更新任务池");
  counts.total = counts.added + counts.edited + counts.removed + counts.other;
  return counts;
}

export function delta(current: Snapshot, next: Snapshot) {
  const changes: string[] = [];
  changesSince(current, next, (text) => changes.push(text));
  return changes;
}
export type SaveState = "saved" | "saving" | "failed";
export type PauseReason = false | "manual" | "conflict" | "attention";
type State = {
  save: SaveState;
  paused: PauseReason;
  offline: boolean;
  retrying: boolean;
  active: boolean;
  ready: boolean;
  synced: boolean;
};
export function progress(s: State) {
  if (s.save === "failed") return "本机保存失败，请先导出当前修改或重试保存。";
  if (s.save === "saving") return "正在保存到本机，完成前请勿关闭。";
  if (s.paused === "conflict")
    return "两端有冲突，请预览同步并选择保留的内容。";
  if (s.paused === "attention")
    return "同步已暂停，请在设置中核对连接和工作区。";
  if (s.paused === "manual") return "已手动暂停，请在设置中重新开启同步。";
  if (!s.active) return "当前为手动同步，请预览并确认后再上传。";
  if (s.offline) return "当前离线，网络恢复后将继续同步。";
  if (s.retrying) return "正在等待自动重试。";
  if (!s.ready) return "操作完成后继续同步。";
  return s.synced ? "最近一次核对时两端一致。" : "正在等待服务器确认。";
}
