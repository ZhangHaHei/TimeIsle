import { useEffect, useMemo, useRef, useState } from "react";
import { carryOriginals } from "./files";
import { FileList } from "./FileFields";
import { keepCandidates } from "./competingSessions";
import { JoinDevice, ManageDevices } from "./Devices";
import type { Invitation } from "./pairing";
import { delta } from "./syncQueue";
import { ServerMigration } from "./ServerMigration";
import { SyncProgress } from "./SyncProgress";
import type { AutoSync } from "./useAutoSync";
import { Cloud, Download, Upload, History } from "lucide-react";
import { duration, uid, type Data, type Snapshot } from "./model";
import {
  downloadBackup,
  fitsAttachments,
  checked,
  checkpoint,
  BACKUP_LIMIT,
  parseBackup,
  restoreCheckpoint,
  snapshot,
} from "./backup";
import {
  withRemoteFiles,
  anchor,
  endpointOf,
  exchange,
  reconcile,
  same,
  incompatible,
  incompatibleMessage,
  historical,
  historyList,
  type HistoryList,
  type Choice,
  type Head,
} from "./sync";

type Preview = {
  current: Data;
  source: string;
  incoming: Snapshot | null;
  remote?: { endpoint: string; head: Head };
};
function Summary({ value, label }: { value: Snapshot; label: string }) {
  const files = value.items.reduce((n, i) => n + (i.files?.length ?? 0), 0);
  const photos = value.items.reduce(
    (sum, i) =>
      sum +
      (i.image ? 1 : 0) +
      (i.note.match(/data:image\/(?:png|webp|jpeg);base64,/g)?.length || 0),
    0,
  );
  const targets = value.growth?.filter((g) => g.target).length || 0;
  const outcomes =
    value.growth?.reduce((sum, g) => sum + g.outcomes.length, 0) || 0;
  const notes = value.items.filter((i) => i.kind === "笔记").length;
  return (
    <div className="balance">
      <b>{label}</b>
      <span>
        {value.items.length} 条内容 · {value.logs.length} 次投入 ·{" "}
        {duration(value.logs.reduce((s, l) => s + l.sec, 0))}
        {notes ? " · " + notes + " 篇笔记" : ""}
        {photos ? " · " + photos + " 张图片" : ""}
        {files ? " · " + files + " 个附件" : ""}
        {targets ? " · " + targets + " 个月目标" : ""}
        {outcomes ? " · " + outcomes + " 项成果" : ""}
        {value.timer ? (value.timer.start ? " · 计时中" : " · 计时暂停") : ""}
      </span>
    </div>
  );
}
export function Transfer({
  manageSync,
  fresh,
  initial,
  consumed,
  auto,
  data,
  saved,
  apply,
  onBusy,
}: {
  onBusy?: (busy: boolean) => void;
  manageSync?: string | null;
  fresh: boolean;
  initial: Invitation | null;
  consumed: () => void;
  auto: AutoSync;
  data: Data;
  saved: boolean;
  apply: (d: Data) => void;
}) {
  const previous = data.local;
  const [server, address] = useState(
    previous?.sync?.endpoint ??
      (location.protocol === "https:" && location.hostname !== "tauri.localhost"
        ? location.origin
        : ""),
  );
  const [credentialVersion, resetPanel] = useState(0);
  const [secret, token] = useState("");
  useEffect(() => {
    if (!auto.enabled && auto.session) {
      address(auto.session.endpoint);
      token(auto.session.token);
    } else token("");
  }, [auto.enabled, auto.session]);
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (initial && details.current) {
      details.current.open = true;
      details.current.scrollIntoView();
      consumed();
    }
  }, []);
  const [preview, set] = useState<(Preview & { at: number }) | null>(null);
  const review = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (preview) review.current?.focus();
  }, [preview]);
  const [automatic, setAutomatic] = useState(true);
  const [replace, mode] = useState(false);
  const [picks, pick] = useState<Record<string, Choice>>({});
  const [versions, history] = useState<HistoryList | null>(null);
  const [copyTag] = useState(uid);
  useEffect(() => {
    history(null);
  }, [server, secret, auto.enabled]);
  const [busy, working] = useState(false);
  const [progress, report] = useState("");
  const [message, say] = useState("");
  const [pending, wait] = useState<Data | null>(null);
  const [moving, move] = useState(false);
  const moved = useRef(false);
  const transferring = busy || !!pending || moving;
  useEffect(() => {
    onBusy?.(transferring);
    return () => onBusy?.(false);
  }, [transferring, onBusy]);
  const [acknowledged, acknowledge] = useState<Snapshot | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  const live = useRef(data);
  live.current = data;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (pending && saved) {
      say(
        moved.current
          ? "已更换服务器并保存到本机。原服务器数据保留，新服务器为手动同步。"
          : pending.local?.sync
            ? "同步完成，已保存到本机"
            : "已恢复到本机",
      );
      moved.current = false;
      wait(null);
    }
  }, [pending, saved]);
  function stage(value: Preview | null, useIncoming = false) {
    acknowledge(null);
    set(value && { ...value, at: Date.now() });
    pick({});
    mode(useIncoming);
    say("");
  }
  async function run(fn: () => Promise<void>) {
    say("");
    working(true);
    report("");
    try {
      await fn();
    } catch (error) {
      say(
        error instanceof Error &&
          !(error instanceof TypeError) &&
          !(error instanceof DOMException)
          ? error.message
          : error instanceof TypeError && (preview?.remote || secret)
            ? "网络中断或服务不可达，请检查连接后重试。已上传的附件分片可在 24 小时内复用。"
            : "操作未完成，请检查文件或服务器地址、网络与跨域配置",
      );
    } finally {
      working(false);
    }
  }
  const remote = preview?.remote;
  const link = remote && anchor(data, remote.endpoint, remote.head);
  const plan = useMemo(() => {
    if (!preview) return null;
    const { incoming, current } = preview;
    const merged = !incoming
      ? { data: snapshot(current), conflicts: [] }
      : replace
        ? { data: incoming, conflicts: [] }
        : reconcile(current, incoming, link?.base, picks, copyTag, preview.at);
    const result = {
      ...merged.data,
      dark: remote ? current.dark : merged.data.dark,
    };
    return {
      ...merged,
      candidates: "candidates" in merged ? merged.candidates : [],
      sampleCount: "sampleCount" in merged ? merged.sampleCount : 0,
      detached: "detached" in merged ? merged.detached : [],
      blocked: !!remote && incompatible(result, remote.head),
      data: result,
      changes: delta(current, result),
      uploads: remote && incoming ? delta(incoming, result) : [],
    };
  }, [preview, replace, picks, link, remote]);
  const pendingCount = auto.pending?.total ?? 0;
  const replacesTimer = !!data.timer && !same(data.timer, plan?.data.timer);
  const needsReview = !remote && (pendingCount > 0 || replacesTimer);
  const reviewDue = needsReview && acknowledged !== plan?.data;
  async function load(file: File) {
    stage(null);
    if (file.size > BACKUP_LIMIT) throw Error("请选择 208 MiB 以内的文件");
    const incoming = await parseBackup(await file.text());
    stage(
      { current: data, source: incoming.source, incoming: incoming.data },
      true,
    );
  }
  async function listVersions() {
    stage(null);
    history(null);
    const endpoint = endpointOf(server);
    const record = await historyList(endpoint, secret);
    if (
      previous?.sync &&
      (previous.sync.space !== record.space ||
        previous.sync.endpoint !== endpoint)
    )
      throw Error("当前关联的服务器或工作区不同，请检查地址和设备令牌");
    history(record);
  }
  async function restoreVersion(number: number) {
    stage(null);
    if (!versions) return;
    const incoming = await historical(
      endpointOf(server),
      secret,
      versions.space,
      number,
      { local: data, report },
    );
    stage(
      {
        current: data,
        source:
          "服务器历史 · " +
          versions.space +
          " · 版本 " +
          number +
          " · 仅恢复到本机，不覆盖服务器。历史计时只保留已累计的部分。",
        incoming,
      },
      true,
    );
  }
  async function inspect(input = server, credential = secret) {
    history(null);
    stage(null);
    const endpoint = endpointOf(input);
    if (previous?.sync && previous.sync.endpoint !== endpoint)
      throw Error(
        "当前工作区已关联其他服务器，请先核对地址。迁移数据请使用服务器搬家。",
      );
    const head = await exchange(endpoint, credential, undefined, undefined, {
      local: data,
      device: data,
      report,
    });
    const linked = anchor(data, endpoint, head);
    if (previous?.sync && !linked)
      throw Error(
        "当前工作区已关联其他空间，或服务器版本发生回退。请先导出本机备份，另建本机工作区或在独立浏览器配置中连接新空间。",
      );
    stage(
      {
        current: data,
        source: endpoint + " · " + head.space + " · 版本 " + head.revision,
        incoming: head.data,
        remote: { endpoint, head },
      },
      !!head.data && !linked && fresh,
    );
  }
  const requested = useRef(false);
  useEffect(() => {
    // Local status must be visible on save failure. A preview with a token
    // still has to wait for a durable workspace.
    if (
      manageSync == null ||
      requested.current ||
      !details.current ||
      (!!manageSync && !saved)
    )
      return;
    requested.current = true;
    details.current.open = true;
    details.current.scrollIntoView();
    if (
      !manageSync ||
      auto.session ||
      (previous?.sync && previous.sync.endpoint !== location.origin)
    )
      return;
    address(location.origin);
    token(manageSync);
    void run(() => inspect(location.origin, manageSync));
  }, [manageSync, saved, auto.session, previous]);
  async function commit() {
    if (
      !plan ||
      !preview ||
      preview.current !== data ||
      !saved ||
      reviewDue ||
      transferring
    )
      return;
    if (plan.blocked) throw Error(incompatibleMessage);
    if (plan.conflicts.some((c) => !picks[c.key]))
      throw Error("请先处理所有冲突");
    const value = checked(plan.data);
    if (!replace && !fitsAttachments(data, value))
      throw Error("合并后将超过原件或快照限制，请先整理附件");
    let next: Data;
    if (remote) {
      const { endpoint, head } = remote;
      if (head.data) carryOriginals(head.data, value);
      const ack = await exchange(
        endpoint,
        secret,
        {
          space: head.space,
          revision: head.revision,
          recordBase: head.recordsSupported
            ? (head.data ?? undefined)
            : undefined,
          incremental: head.incremental,
          filesSupported: head.filesSupported,
          originalsSupported: head.originalsSupported,
          planningSupported: head.planningSupported,
          extendedPlanningSupported: head.extendedPlanningSupported,
          studySupported: head.studySupported,
          focusSupported: head.focusSupported,
          data: { ...value, dark: head.data?.dark ?? value.dark },
        },
        undefined,
        { report, device: data },
      );
      next = checkpoint(data, value, {
        endpoint,
        space: ack.space,
        revision: ack.revision,
        base: value,
      });
      next = withRemoteFiles(next, ack);
    } else next = await restoreCheckpoint(data, value, report);
    if (remote && previous && next.local && same(snapshot(data), value)) {
      next.local.recovery = previous.recovery;
      next.local.savedAt = previous.savedAt;
    }
    if (!mounted.current) return;
    if (live.current !== data) throw Error("本机已有新修改，请重新预览");
    history(null);
    if (!remote) {
      auto.stop();
      token("");
    } else if (automatic && next.local?.sync)
      auto.start(secret, next.local.sync);
    else if (auto.session) auto.stop();
    if (remote && next.local?.sync) auto.confirmed(next.local.sync);
    stage(null);
    next = keepCandidates(next, plan.candidates);
    wait(next);
    apply(next);
  }
  if (moving)
    return (
      <div className="transfer">
        <ServerMigration
          current={{ data, saved, automatic: auto.enabled || auto.storing }}
          previousTokens={[auto.session?.token, manageSync, secret]}
          summary={<Summary label="即将复制" value={data} />}
          back={() => {
            move(false);
            say("未切换服务器，原绑定保留。自动同步仍暂停，可手动开启。");
          }}
          finish={(next) => {
            auto.stop();
            token("");
            address(next.local!.sync!.endpoint);
            resetPanel((n) => n + 1);
            moved.current = true;
            move(false);
            wait(next);
            apply(next);
          }}
        />
      </div>
    );
  return (
    <div className="transfer">
      <h2>
        <Download />
        备份与恢复
      </h2>
      <p>
        备份包含笔记、图片、附件和记录原文，文件未加密。运行中的计时按导出时刻暂停保存。
      </p>
      <div className="actions">
        <button
          className="soft"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const result = await downloadBackup(data);
              if (result === "saved") say("已另存完整备份");
            })
          }
        >
          <Download />
          导出 JSON
        </button>
        <button
          className="soft"
          disabled={busy || !saved || auto.enabled}
          onClick={() => input.current?.click()}
        >
          <Upload />
          导入备份
        </button>
        <input
          aria-label="备份文件"
          type="file"
          hidden
          accept=".json,application/json"
          ref={input}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void run(() => load(file));
          }}
        />
      </div>
      {previous && (
        <button
          className="rollback"
          disabled={busy || !saved || auto.enabled}
          onClick={() =>
            stage(
              {
                current: data,
                source: "上次操作前的本机副本",
                incoming: previous.recovery,
              },
              true,
            )
          }
        >
          <History />
          回退到 {new Date(previous.savedAt).toLocaleString()}
        </button>
      )}
      <details className="syncbox" ref={details}>
        <summary>
          <Cloud />
          私人服务器同步
        </summary>
        <p>
          首次确认后默认记住此设备。应用打开时，图片、原文和计时会自动同步到已确认的空间。扫码配对的设备还会向管理中心报告同步状态和待传数量。
        </p>
        {previous?.sync && (
          <small>
            上次同步 · {previous.sync.space} · 版本 {previous.sync.revision}
          </small>
        )}
        <SyncProgress
          auto={auto}
          preview={
            !busy &&
            saved &&
            !preview &&
            auto.session &&
            server === auto.session.endpoint &&
            secret === auto.session.token
              ? () => void run(inspect)
              : undefined
          }
        />
        {auto.enabled ? (
          <>
            <p>{previous?.sync?.endpoint}</p>
            <p role="status">{auto.status}</p>
            {auto.saveError && (
              <p role="alert">
                无法记住设备，本次仍会自动同步。请检查本机存储权限后重试。
              </p>
            )}
            <p>暂停自动同步后可查看历史版本、导入或回退。</p>
            <button
              className="soft"
              disabled={auto.storing}
              onClick={() => {
                stage(null);
                auto.suspend();
              }}
            >
              暂停并管理版本
            </button>
            {auto.session?.remembered ? (
              <small>已记住此设备，重启将自动同步。</small>
            ) : (
              <button
                className="primary"
                disabled={auto.storing || !auto.verified}
                onClick={() => void auto.keep()}
              >
                记住此设备
              </button>
            )}
            <button
              className="soft"
              disabled={auto.storing}
              onClick={() => {
                auto.stop();
                token("");
                say("");
              }}
            >
              {auto.session?.remembered
                ? "停止同步并忘记此设备"
                : "停止自动同步"}
            </button>
            {auto.session &&
              auto.verified &&
              !auto.session.token.startsWith("ti_paired_") && (
                <ManageDevices
                  binding={previous?.sync}
                  server={auto.session.endpoint}
                  token={auto.session.token}
                />
              )}
          </>
        ) : (
          <>
            {!busy && !preview && !auto.session && (
              <JoinDevice
                initial={initial}
                linked={previous?.sync?.endpoint}
                onReady={(endpoint, credential) => {
                  address(endpoint);
                  token(credential);
                  void run(() => inspect(endpoint, credential));
                }}
              />
            )}
            {auto.session && (
              <button
                onClick={() => {
                  auto.stop();
                  token("");
                  say("");
                }}
              >
                忘记此设备
              </button>
            )}
            {!secret.trim() && !auto.session && !initial && (
              <p className="pair-help">
                发起配对时，请在下方填入原始设备令牌，再点「生成配对二维码」。新设备点「扫码加入」，在发起端输入新设备显示的六位确认码。
              </p>
            )}
            <label>
              服务器地址
              <input
                disabled={busy}
                value={server}
                onChange={(e) => {
                  address(e.target.value);
                  token("");
                  stage(null);
                }}
                placeholder="https://sync.example.com"
                inputMode="url"
                autoCapitalize="none"
                autoComplete="off"
              />
            </label>
            <label>
              设备令牌
              <input
                disabled={busy}
                value={secret}
                type="password"
                autoComplete="off"
                onChange={(e) => {
                  resetPanel((n) => n + 1);
                  token(e.target.value);
                  stage(null);
                }}
              />
            </label>
            <button
              className="soft"
              disabled={busy || !saved || !server || !secret}
              onClick={() => run(inspect)}
            >
              预览同步
            </button>
            <button
              className="soft history-load"
              disabled={busy || !saved || !server || !secret}
              onClick={() => run(listVersions)}
            >
              <History size={17} />
              {versions ? "刷新历史版本" : "查看历史版本"}
            </button>
            {versions && (
              <div className="history-list">
                <h3>版本记录 · {versions.space}</h3>
                <p>
                  最多保留最近 10
                  个不同版本。预览不会写入服务器。恢复只改本机，保留操作前的副本，并清除本机记住的同步登录。
                </p>
                {!versions.versions.length && <p>此工作区还没有历史记录。</p>}
                {versions.versions.map((v) => (
                  <div className="row" key={v.revision}>
                    <div>
                      <b>
                        版本 {v.revision}
                        {v.revision === versions.revision ? " · 最新" : ""}
                      </b>
                      <small>
                        {v.savedAt
                          ? new Date(v.savedAt).toLocaleString()
                          : "旧版未记录时间"}{" "}
                        · {Math.ceil(v.bytes / 1024)} KiB
                      </small>
                    </div>
                    <button
                      className="soft"
                      aria-label={"预览版本 " + v.revision}
                      disabled={busy || !saved}
                      onClick={() => run(() => restoreVersion(v.revision))}
                    >
                      预览恢复
                    </button>
                  </div>
                ))}
              </div>
            )}
            {secret.trim() &&
              !secret.trim().startsWith("ti_paired_") &&
              server.trim() && (
                <div hidden={busy}>
                  <ManageDevices
                    key={credentialVersion}
                    binding={previous?.sync}
                    server={server}
                    token={secret}
                  />
                </div>
              )}
            {previous?.sync && (
              <button
                className="primary"
                disabled={
                  busy ||
                  !saved ||
                  !!preview ||
                  !secret.trim() ||
                  server.trim().replace(/\/$/, "") !== previous.sync.endpoint
                }
                onClick={() => {
                  auto.start(secret);
                  token("");
                  say("");
                }}
              >
                开启本次自动同步
              </button>
            )}
          </>
        )}
        {previous?.sync && !preview && (
          <>
            <button
              type="button"
              className="soft"
              disabled={transferring || !saved || auto.storing}
              onClick={() => {
                if (auto.enabled) auto.suspend();
                stage(null);
                history(null);
                move(true);
              }}
            >
              更换服务器
            </button>
            <small>暂停原自动同步，预览后再决定是否复制到新的空空间。</small>
          </>
        )}
      </details>
      {preview && plan && (
        <div
          className="review"
          role="region"
          aria-label={remote ? "同步预览" : "恢复预览"}
          ref={review}
          tabIndex={-1}
        >
          <h3>{remote ? "同步预览" : "恢复预览"}</h3>
          <p>{preview.source}</p>
          {remote && (
            <small>
              {remote.head.incremental
                ? "图片和附件分片传输，断网重试可复用已上传分片。预览时会取回本机缺少的原件。"
                : "此服务使用完整快照传输，图片和附件随工作区一同同步。"}
            </small>
          )}
          {plan.blocked && (
            <p role="alert" className="sync-alert">
              {incompatibleMessage}
            </p>
          )}
          {!!plan.detached.length && (
            <p role="alert" className="sync-alert">
              所属项目已被删除，以下内容将独立保留 · {plan.detached.join("、")}
            </p>
          )}
          {remote && !link && (
            <p>
              首次连接此空间。请核对处理方式和应用后的总时长。合并会保留不同的个人记录。
            </p>
          )}
          {plan.sampleCount > 0 && (
            <p role="status">
              已合并 {plan.sampleCount}{" "}
              条重复示例（含投入记录），保留已有的个人内容。
            </p>
          )}
          {!!remote?.head.deferred?.length && (
            <p role="status">
              本机按需下载，本次有 {remote.head.deferred.length}{" "}
              份原件仅同步引用。自动同步开启后，可在附件中心取回。
            </p>
          )}
          <Summary label="本机" value={preview.current} />
          {preview.incoming ? (
            <>
              <Summary
                label={remote ? "服务器" : "备份"}
                value={preview.incoming}
              />
              <select
                aria-label="处理方式"
                disabled={busy}
                value={replace ? "replace" : "merge"}
                onChange={(e) => mode(e.target.value === "replace")}
              >
                <option value="replace">
                  {remote ? "采用服务器版本，替换本机" : "用备份替换本机"}
                </option>
                <option value="merge">
                  {remote ? "合并两端修改" : "合并到本机"}
                </option>
              </select>
            </>
          ) : (
            <p>服务器为空，确认后将上传当前工作区。</p>
          )}
          {plan.conflicts.map((x) => (
            <div className="decision" key={x.key}>
              <b>
                {x.competing
                  ? "两端计时或投入重叠，请选择保留哪一侧"
                  : "同一内容有两个版本，请选择"}
              </b>
              {x.competing && !x.historical && (
                <small>
                  只处理下列冲突。未选的投入保存在本机回收站，不计入统计。未选计时按预览时刻截取，不足一秒不生成记录。任务状态请单独核对。
                </small>
              )}
              {x.historical && (
                <small>
                  包含已改时间的历史记录。采用所选端下列记录的完整版本，未选的改动留在本机回收站。未选计时按预览时刻截取，不足一秒不生成记录。
                </small>
              )}
              {x.sameRecord && (
                <small>
                  只计入选中的一条记录。另一版本留在本机回收站，需先移除同一记录才能恢复。
                </small>
              )}
              {x.canCopy && (
                <small>
                  未冲突的修改会自动合并。保留两份时，本机版本保留原编号，另一份另存为副本。
                </small>
              )}
              {x.files && (
                <details className="file-choices">
                  <summary>附件有差异，选择前可分别下载核对</summary>
                  {(["local", "remote"] as const).map((side) =>
                    x.files?.[side]?.length ? (
                      <div key={side}>
                        <b>
                          {side === "local"
                            ? "本机附件"
                            : remote
                              ? "服务器附件"
                              : "备份附件"}
                        </b>
                        <FileList files={x.files[side]!} />
                      </div>
                    ) : null,
                  )}
                </details>
              )}
              {(["local", "remote"] as const).map((side) => (
                <label key={side}>
                  <input
                    type="radio"
                    disabled={busy}
                    name={x.key}
                    checked={picks[x.key] === side}
                    onChange={() => pick({ ...picks, [x.key]: side })}
                  />
                  {side === "local" ? "本机" : remote ? "服务器" : "备份"}
                  <pre>{x[side]}</pre>
                </label>
              ))}
              {x.canCopy && (
                <label>
                  <input
                    type="radio"
                    disabled={busy}
                    name={x.key}
                    checked={picks[x.key] === "both"}
                    onChange={() => pick({ ...picks, [x.key]: "both" })}
                  />
                  保留两份
                </label>
              )}
            </div>
          ))}
          <Summary label="应用后" value={plan.data} />
          <details>
            <summary>
              本机变更 {plan.changes.length} 项
              {remote
                ? " · 远端变更 " +
                  (preview.incoming
                    ? plan.uploads.length
                    : plan.data.items.length + plan.data.logs.length) +
                  " 项"
                : ""}
            </summary>
            {[...plan.changes, ...plan.uploads.map((x) => "远端 " + x)]
              .slice(0, 80)
              .map((x, i) => (
                <div key={i}>{x}</div>
              ))}
            {plan.changes.length + plan.uploads.length > 80 && (
              <small>仅列出前 80 项</small>
            )}
          </details>
          <p>
            确认后仅保留此次操作前的一份本机副本。
            {remote
              ? "两端计时以本次选择为准。"
              : "恢复后会清除本机记住的同步登录。旧文件只恢复已累计的计时。"}
          </p>
          {!remote && (
            <div className="sync-choice">
              {previous && (
                <>
                  <small>
                    现有回退点（{new Date(previous.savedAt).toLocaleString()}
                    ）会被替换。可先另存为未加密的 JSON。
                  </small>
                  <button
                    className="soft"
                    disabled={transferring || preview.current !== data}
                    onClick={() =>
                      run(async () => {
                        const result = await downloadBackup({
                          ...previous.recovery,
                          cache: data.cache,
                        });
                        if (result === "saved") say("已另存旧回退点");
                      })
                    }
                  >
                    <Download size={16} />
                    导出旧回退点
                  </button>
                </>
              )}
              {needsReview && (
                <>
                  <div className="sync-alert" role="status">
                    {pendingCount > 0 && (
                      <p>
                        本机有 {pendingCount}{" "}
                        项待同步变化。恢复不会上传这些变化。请先核对「本机变更」，需要保留时可取消并导出当前
                        JSON。
                      </p>
                    )}
                    {replacesTimer && (
                      <p>
                        当前计时将由恢复方案替换，已计时长以暂停状态保留在新回退点，不会自动记为一次投入。
                      </p>
                    )}
                  </div>
                  <label className="inline">
                    <input
                      type="checkbox"
                      checked={!reviewDue}
                      disabled={transferring || preview.current !== data}
                      onChange={(e) =>
                        acknowledge(e.target.checked ? plan.data : null)
                      }
                    />
                    我已核对本机变化和回退方式
                  </label>
                </>
              )}
            </div>
          )}
          {remote && (
            <div className="sync-choice">
              <label className="inline">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={automatic}
                  onChange={(event) => setAutomatic(event.target.checked)}
                />
                自动同步并记住此设备
              </label>
              <small>
                重新打开后自动同步。共用设备请取消勾选，仅同步这一次。
                {!secret.trim().startsWith("ti_paired_") &&
                  "记住原始令牌也会保留设备管理权限。"}
              </small>
            </div>
          )}
          {preview.current !== data && <p>本机已有新修改，请重新预览。</p>}
          <div className="actions">
            <button disabled={busy} onClick={() => stage(null)}>
              取消
            </button>
            <button
              className="primary"
              disabled={
                !saved ||
                transferring ||
                reviewDue ||
                plan.blocked ||
                preview.current !== data ||
                plan.conflicts.some((x) => !picks[x.key])
              }
              onClick={() => run(commit)}
            >
              {remote ? "确认同步" : "确认恢复"}
            </button>
          </div>
        </div>
      )}
      {(message || busy) && (
        <p className="feedback" role="status">
          {busy ? progress || "正在处理…" : message}
        </p>
      )}
    </div>
  );
}
