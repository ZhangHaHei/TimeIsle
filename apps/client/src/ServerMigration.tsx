import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Data } from "./model";
import { previewMove, type MovePlan, type MoveState } from "./serverMove";

export function ServerMigration({
  current,
  previousTokens,
  summary,
  back,
  finish,
}: {
  current: MoveState;
  previousTokens: (string | null | undefined)[];
  summary: ReactNode;
  back: () => void;
  finish: (next: Data) => void;
}) {
  const [address, setAddress] = useState("");
  const [credential, setCredential] = useState("");
  const [plan, setPlan] = useState<MovePlan | null>(null);
  const [accepted, accept] = useState(false);
  const [status, report] = useState("");
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const active = useRef<AbortController | null>(null);
  const live = useRef(current);
  live.current = current;
  const point = current.data.local?.sync;
  const stale = useRef(current.data).current !== current.data;
  useLayoutEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (active.current) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", leave);
    return () => {
      window.removeEventListener("beforeunload", leave);
      active.current?.abort();
    };
  }, []);
  useLayoutEffect(() => {
    if (stale || !current.saved || current.automatic) active.current?.abort();
  }, [stale, current.saved, current.automatic]);

  async function perform() {
    if (active.current || stale || (plan && !accepted)) return;
    const controller = new AbortController();
    active.current = controller;
    wait(true);
    fail("");
    const progress = (message: string) => {
      if (!controller.signal.aborted) report(message);
    };
    try {
      if (!plan) {
        const next = await previewMove(
          () => live.current,
          address,
          credential,
          previousTokens,
          controller.signal,
          progress,
        );
        if (!controller.signal.aborted) setPlan(next);
      } else {
        const next = await plan.finish(controller.signal);
        if (!controller.signal.aborted) finish(next);
      }
    } catch (e) {
      if (!plan?.uncertain) accept(false);
      if (!controller.signal.aborted)
        fail(
          e instanceof Error &&
            !(e instanceof TypeError) &&
            !(e instanceof DOMException)
            ? e.message
            : "无法核对新服务器，请检查网络、地址和跨域配置。",
        );
    } finally {
      active.current = null;
      wait(false);
      report("");
    }
  }
  const blocked = stale || current.automatic || !current.saved;
  return (
    <div className="review" role="region" aria-label="更换服务器">
      <h3>更换服务器</h3>
      <p>
        原服务器 · {point?.endpoint} · {point?.space} · 版本 {point?.revision}
      </p>
      <p>
        仅复制本机上次已同步的普通工作区，包括示例、笔记、附件、投入、目标和主题。其他设备尚未同步到本机的修改不会复制。建议先导出备份。
      </p>
      <p>
        不复制回收站、历史版本、私人日记、应用锁和设备授权。原服务器保留原数据，其他设备需单独连接。
      </p>
      {!plan ? (
        <>
          <label>
            新服务器地址
            <input
              autoFocus
              type="url"
              autoComplete="off"
              autoCapitalize="none"
              placeholder="https://sync.example.com"
              disabled={busy}
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
                setCredential("");
                fail("");
              }}
            />
          </label>
          <label>
            新设备令牌
            <input
              type="password"
              autoComplete="off"
              disabled={busy}
              value={credential}
              onChange={(e) => {
                setCredential(e.target.value);
                fail("");
              }}
            />
          </label>
          <small>预览只核对本机原件和目标空间，不上传工作区。</small>
        </>
      ) : (
        <>
          <h3>迁移预览</h3>
          <p>
            新服务器 · {plan.endpoint} · {plan.space} · 预览时为空，版本 0
          </p>
          {summary}
          <p>
            确认后会向目标发送原件和数据，不能自动撤回。切换成功后本机忘记原同步登录，新服务器使用手动同步，不保存新令牌。
          </p>
          {!plan.uncertain && (
            <label className="inline">
              <input
                type="checkbox"
                disabled={busy}
                checked={accepted}
                onChange={(e) => accept(e.target.checked)}
              />
              我已核对目标地址和复制范围
            </label>
          )}
        </>
      )}
      {busy && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
      {blocked && <p role="alert">本机状态已变化，请返回重新预览。</p>}
      {plan?.uncertain && !busy && (
        <p role="alert">
          新服务器可能已收到副本。请先核对提交结果，核对不会再次上传。离开后请在新服务器检查副本。
        </p>
      )}
      <div className="actions">
        <button
          type="button"
          disabled={busy && !!plan}
          onClick={() => {
            active.current?.abort();
            back();
          }}
        >
          {plan?.uncertain ? "保留原绑定并返回" : "取消迁移"}
        </button>
        {!blocked && (
          <button
            type="button"
            className="primary"
            disabled={
              busy ||
              !credential.trim() ||
              !address.trim() ||
              (!!plan && !accepted)
            }
            onClick={() => void perform()}
          >
            {!plan
              ? "预览迁移"
              : plan.uncertain
                ? "核对提交结果"
                : "确认复制并更换服务器"}
          </button>
        )}
      </div>
    </div>
  );
}
