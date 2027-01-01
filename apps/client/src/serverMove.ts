import type { Data } from "./model";
import { checked, snapshot } from "./backup";
import { carryOriginals, originalBlob, workspaceOriginals } from "./files";
import {
  endpointOf,
  exchange,
  historyList,
  incompatible,
  incompatibleMessage,
  RetrySync,
  same,
  SyncRevoked,
} from "./sync";
import { changesSince } from "./syncQueue";

export type MoveState = {
  data: Data;
  saved: boolean;
  automatic: boolean;
};
type Reporter = (text: string) => void;
export type MovePlan = Awaited<ReturnType<typeof previewMove>>;

function source({ data, saved, automatic }: MoveState) {
  const point = data.local?.sync;
  if (!saved) throw Error("请先完成本机保存。");
  if (automatic) throw Error("请先暂停原服务器的自动同步。");
  if (!point || point.revision < 1) throw Error("请先完成原服务器的首次同步。");
  if (data.timer) throw Error("请先结束或放弃当前计时，暂停中的计时也需处理。");
  if (changesSince(point.base, data).total)
    throw Error("本机有待发修改，请先与原服务器完成同步。");
  if (data.cache && Object.keys(data.cache.remote).length)
    throw Error("请先在附件中心取回全部云端原件，再更换服务器。");
  return point;
}

// Keep the original service independent. Original files referenced only by the
// rollback copy or trash must remain usable locally, but never go in the upload.
async function verifyFiles(data: Data, signal: AbortSignal, report: Reporter) {
  const groups = workspaceOriginals(data);
  let index = 0;
  for (const refs of groups.values()) {
    signal.throwIfAborted();
    report("正在核对本机原件 · " + ++index + "/" + groups.size);
    await originalBlob(refs);
  }
  signal.throwIfAborted();
}

const occupied = "新空间已有数据，不能覆盖。请选择空空间。";
const expired = "本机或目标空间已变化，迁移预览失效。请重新核对。";

export async function previewMove(
  current: () => MoveState,
  address: string,
  credential: string,
  previousTokens: (string | undefined | null)[],
  signal: AbortSignal,
  report: Reporter,
) {
  const start = current();
  const original = source(start);
  const endpoint = endpointOf(address);
  const token = credential.trim();
  if (endpoint === endpointOf(original.endpoint))
    throw Error("请使用与原服务器不同的新地址。");
  if (!token || previousTokens.some((old) => old?.trim() === token))
    throw Error("请单独输入新服务器的设备令牌，不能沿用原令牌。");
  const payload = checked(snapshot(start.data));
  carryOriginals(start.data, payload);
  const valid = (signal: AbortSignal, checkPayload = false) => {
    signal.throwIfAborted();
    const now = current();
    if (
      now.data !== start.data ||
      !now.saved ||
      now.automatic ||
      now.data.local?.sync !== original ||
      (checkPayload &&
        (source(now) !== original || !same(snapshot(now.data), payload)))
    )
      throw Error(expired);
  };
  async function inspect(signal: AbortSignal, recheck = false) {
    valid(signal);
    await verifyFiles(start.data, signal, report);
    valid(signal);
    report("正在核对新服务器的工作区与版本…");
    // Check metadata first, so occupied workspaces never cause attachment reads.
    const info = await historyList(endpoint, token);
    valid(signal);
    if (info.revision !== 0 && !(recheck && info.revision === 1))
      throw Error(occupied);
    const head = await exchange(
      endpoint,
      token,
      undefined,
      signal,
      recheck ? { local: payload } : {},
    );
    valid(signal, true);
    if (head.space !== info.space || head.revision !== info.revision)
      throw Error(expired);
    if (head.schema !== 2 || incompatible(payload, head))
      throw Error(incompatibleMessage);
    return head;
  }
  const target = await inspect(signal);
  let uncertain = false;
  let running = false;
  let finished = false;
  return {
    endpoint,
    space: target.space,
    get uncertain() {
      return uncertain;
    },
    // Rechecking a lost receipt never performs another upload. Only the exact
    // first snapshot from this confirmed preview can complete the handover.
    async finish(signal: AbortSignal): Promise<Data> {
      if (running || finished) throw Error("本次迁移正在处理或已完成。");
      running = true;
      try {
        const head = await inspect(signal, uncertain);
        valid(signal);
        if (head.space !== target.space) throw Error(expired);
        if (uncertain) {
          if (head.revision === 0) {
            uncertain = false;
            throw Error("新空间仍为空。请重新确认后再复制。");
          }
          if (!same(head.data, payload))
            throw Error("新服务器的副本与预览不一致，未切换绑定。");
        } else {
          if (!same(head, target)) throw Error(expired);
          report("正在复制，提交后无法自动撤回。请勿离开…");
          uncertain = true;
          let reply;
          try {
            reply = await exchange(
              endpoint,
              token,
              { ...target, data: payload },
              signal,
              { report },
            );
          } catch (error) {
            if (
              error instanceof SyncRevoked ||
              (error instanceof RetrySync && error.reason === "changed")
            )
              uncertain = false;
            throw error;
          }
          if (reply.revision !== 1)
            throw Error("新服务器返回的版本不符，请核对目标空间。");
        }
        valid(signal, true);
        uncertain = false;
        finished = true;
        const data = start.data;
        return {
          ...data,
          local: {
            ...data.local!,
            sync: { endpoint, space: target.space, revision: 1, base: payload },
          },
        };
      } finally {
        running = false;
      }
    },
  };
}
