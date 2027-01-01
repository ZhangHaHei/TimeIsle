import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
  type FormEvent,
} from "react";
import {
  BookLock,
  ChevronLeft,
  ChevronRight,
  Download,
  LockKeyhole,
  Save,
} from "lucide-react";
import { add, date, duration, type Snapshot } from "./model";
import { reviewFacts } from "./reviewFacts";
import type { DraftGuard } from "./ReviewDraft";
import { androidSaveAvailable, saveDocument } from "./downloadFile";
import {
  createDiary,
  deleteDiary,
  diaryBackupLimit,
  DiaryConflictError,
  importDiary,
  readDiary,
  saveDiary,
  sealDiary,
  unlockDiary,
  type DiarySession,
} from "./diaryVault";
import { fold } from "./tags";
import "./privateDiary.css";

type Editor = { book: DiarySession; day: string; text: string };
type Paused = { base: string; draft: string };
const readDay = (book: DiarySession, day: string) => ({
  book,
  day,
  text: book.entries.find((e) => e.day === day)?.text ?? "",
});
const changed = (value: Editor) =>
  value.text !== readDay(value.book, value.day).text;

function updateDay(value: Editor, remove = false) {
  const entries = value.book.entries.filter((e) => e.day !== value.day);
  if (!remove)
    entries.push({ day: value.day, text: value.text, updated: Date.now() });
  return entries.sort((a, b) => b.day.localeCompare(a.day));
}
async function download(raw: string) {
  const file = new Blob([raw], { type: "application/json" });
  const name = "TimeIsle-diary-" + Date.now() + ".json";
  if (androidSaveAvailable()) return saveDocument(name, file);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = name;
  try {
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
}

export function PrivateDiary({
  data,
  initialDay,
  hour,
  guard,
}: {
  data: Snapshot;
  initialDay: string;
  hour: number;
  guard: Ref<DraftGuard>;
}) {
  const [existing, exists] = useState<boolean>();
  const [restore, chooseRestore] = useState(false);
  const [editor, edit] = useState<Editor | null>(null);
  const [held, pause] = useState<Paused | null>(null);
  const [busy, wait] = useState(false);
  const [locking, mask] = useState(false);
  const [message, notify] = useState("");
  const [error, fail] = useState("");
  const [removing, remove] = useState(false);
  const working = useRef(false);
  const epoch = useRef(0);
  const lastDay = useRef(initialDay);
  const committing = useRef<Promise<DiarySession> | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const dirty = editor ? changed(editor) : !!held;
  const blocked = locking || busy;
  const create = existing === false && !restore;
  const clearStatus = () => {
    fail("");
    notify("");
  };

  useEffect(() => {
    let current = true;
    if (!window.crypto?.subtle || !window.isSecureContext) {
      fail("当前环境不能使用日记加密。请在 HTTPS 网页或受支持的本机应用打开。");
      return;
    }
    readDiary().then(
      (raw) => {
        if (current) exists(raw != null);
      },
      () => {
        if (current)
          fail("无法读取本机日记。请检查此站点的存储权限，不要清除数据。");
      },
    );
    return () => {
      current = false;
      epoch.current++;
    };
  }, []);

  useImperativeHandle(
    guard,
    () => ({
      canClose: () =>
        !blocked &&
        (!dirty ||
          window.confirm("放弃尚未保存的日记修改？已保存的内容会保留。")),
    }),
    [blocked, dirty],
  );
  useEffect(() => {
    if (!dirty && !blocked) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, blocked]);

  // A hidden document cannot be unlocked by an outstanding async operation.
  // Only a sealed, in-memory copy of the edited day survives the lock.
  function lock() {
    epoch.current++;
    form.current
      ?.querySelectorAll<HTMLInputElement>("input[type=password]")
      .forEach((input) => {
        input.value = "";
      });
    if (!editor) return;
    lastDay.current = editor.day;
    edit(null);
    remove(false);
    clearStatus();
    if (changed(editor) && editor.text.trim()) {
      mask(true);
      // Do not resurrect a stale draft if a save finishes during this lock.
      const pending = committing.current;
      const keepDraft = async () => {
        if (
          pending &&
          (await pending.then(
            () => true,
            () => false,
          ))
        )
          return;
        const draft = await sealDiary(editor.book, [
          { day: editor.day, text: editor.text, updated: Date.now() },
        ]);
        pause({ base: editor.book.raw, draft });
      };
      keepDraft()
        .catch(() =>
          fail("未能临时加密这次编辑。日记已锁定，已保存的版本仍在。"),
        )
        .finally(() => mask(false));
    }
  }
  const autoLock = useEffectEvent(lock);
  useEffect(() => {
    let timeout = 0;
    function arm() {
      clearTimeout(timeout);
      timeout = window.setTimeout(() => autoLock(), 5 * 60 * 1000);
    }
    const hide = () => autoLock();
    const visibility = () => {
      if (document.hidden) hide();
      else arm();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", hide);
    window.addEventListener("timeisle-lock", hide);
    const events = ["keydown", "pointerdown", "input", "wheel", "touchstart"];
    for (const event of events)
      window.addEventListener(event, arm, { passive: true });
    arm();
    return () => {
      clearTimeout(timeout);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("timeisle-lock", hide);
      for (const event of events) window.removeEventListener(event, arm);
    };
  }, []);

  async function run(action: (current: () => boolean) => Promise<void>) {
    if (working.current || locking) return;
    working.current = true;
    const token = epoch.current;
    wait(true);
    clearStatus();
    try {
      await action(() => token === epoch.current && !document.hidden);
    } catch (e) {
      if (e instanceof DiaryConflictError)
        fail(
          "另一页面已更改本机日记，未覆盖它。请先导出当前加密备份，再锁定并重新打开。",
        );
      else if (e instanceof Error && !(e instanceof DOMException))
        fail(e.message);
      else fail("操作未完成，请检查存储权限和可用空间后重试。");
    } finally {
      working.current = false;
      wait(false);
    }
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const password = String(fields.get("password"));
    if (create && password !== fields.get("again")) {
      fail("两次输入的密码不一致。");
      return;
    }
    if (
      create &&
      ([...password].length < 12 ||
        [...password].length > 256 ||
        !password.trim())
    ) {
      fail("请使用 12 至 256 个字符的非空密码。");
      return;
    }
    const file = fields.get("backup");
    e.currentTarget
      .querySelectorAll<HTMLInputElement>("input[type=password]")
      .forEach((el) => {
        el.value = "";
      });
    void run(async (current) => {
      let book: DiarySession;
      if (restore) {
        if (
          !(file instanceof File) ||
          !file.size ||
          file.size > diaryBackupLimit
        )
          throw new Error("请选择不超过 16 MiB 的加密日记备份。");
        book = await importDiary(await file.text(), password);
      } else if (create) book = await createDiary(password);
      else {
        const raw = await readDiary();
        if (raw === null && !held) {
          exists(false);
          throw new Error("本机日记已移除，请重新核对。");
        }
        book = await unlockDiary(held?.base ?? raw!, password);
        if (held && raw !== held.base)
          fail(
            "本机已有更新。请先导出临时草稿的加密备份，旧版本不能覆盖新版本。",
          );
      }
      exists(true);
      chooseRestore(false);
      const draft = held
        ? (await unlockDiary(held.draft, password)).entries[0]
        : undefined;
      if (!current()) return;
      pause(null);
      edit(
        draft
          ? { book, day: draft.day, text: draft.text }
          : readDay(book, lastDay.current),
      );
      if (draft) notify("已找回未保存的草稿，请核对后保存。");
      else if (restore) notify("已恢复到本机");
    });
  }

  function store(deleting = false) {
    if (!editor) return;
    if (
      deleting &&
      !window.confirm(
        "永久删除 " + editor.day + " 的日记？已有的备份文件不受影响。",
      )
    )
      return;
    void run(async (current) => {
      committing.current = saveDiary(editor.book, updateDay(editor, deleting));
      const book = await committing.current.finally(() => {
        committing.current = null;
      });
      if (current()) {
        edit(readDay(book, editor.day));
        notify(deleting ? "已删除当天日记" : "已保存到本机");
      }
    });
  }
  function backup() {
    if (!editor) return;
    void run(async () => {
      const raw = dirty
        ? await sealDiary(editor.book, updateDay(editor))
        : editor.book.raw;
      const status = await download(raw);
      notify(
        status === "cancel"
          ? "已取消导出"
          : status === "saved"
            ? "已另存加密备份"
            : "已请求导出，请核对下载的加密备份。",
      );
    });
  }
  function destroy(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (
      !editor ||
      new FormData(e.currentTarget).get("phrase") !== "删除日记本"
    ) {
      fail("请输入完整的确认文字。");
      return;
    }
    if (!window.confirm("永久删除本机全部日记？此操作不可撤销。")) return;
    void run(async () => {
      await deleteDiary(editor.book);
      pause(null);
      edit(null);
      exists(false);
      remove(false);
      notify("本机日记本已删除");
    });
  }

  return (
    <div className="private-diary">
      {!editor ? (
        <>
          <div className="diary-intro">
            <BookLock size={24} />
            <div>
              <strong>
                {existing
                  ? "日记已锁定"
                  : restore
                    ? "恢复本机日记"
                    : "本机加密日记"}
              </strong>
              <small>
                仅保存在当前浏览器或应用中。日记不参与工作区同步、普通备份或全局搜索。
              </small>
            </div>
          </div>
          {held && <p>未保存的草稿只在本次窗口内暂存。解锁后可继续编辑。</p>}
          {existing !== undefined && (
            <form ref={form} onSubmit={submit} autoComplete="off">
              <fieldset disabled={blocked}>
                {restore && (
                  <label>
                    加密日记备份
                    <input
                      type="file"
                      name="backup"
                      accept=".json,application/json"
                      required
                    />
                  </label>
                )}
                <label>
                  日记密码
                  <input
                    autoComplete="off"
                    name="password"
                    type="password"
                    required
                    placeholder={
                      create ? "至少 12 个字符的独立密码" : "输入创建时的密码"
                    }
                  />
                </label>
                {create && (
                  <label>
                    再次输入密码
                    <input
                      autoComplete="off"
                      name="again"
                      type="password"
                      required
                    />
                  </label>
                )}
                {!existing && (
                  <p className="diary-risk">
                    忘记密码无法找回。清理浏览器或应用数据会删除日记，请定期单独导出加密备份。
                  </p>
                )}
                <footer>
                  {!existing && (
                    <button
                      type="button"
                      onClick={() => {
                        form.current?.reset();
                        clearStatus();
                        chooseRestore(!restore);
                      }}
                    >
                      {restore ? "返回创建" : "从备份恢复"}
                    </button>
                  )}
                  <button type="submit" className="primary">
                    {busy
                      ? "正在处理…"
                      : existing
                        ? "解锁"
                        : restore
                          ? "恢复日记本"
                          : "创建日记本"}
                  </button>
                </footer>
              </fieldset>
            </form>
          )}
        </>
      ) : (
        <>
          <DiaryWriting
            data={data}
            hour={hour}
            value={editor}
            blocked={blocked}
            lock={lock}
            save={store}
            backup={backup}
            change={(next) => {
              clearStatus();
              remove(false);
              edit(next);
            }}
          />
          <details
            className="diary-manage"
            open={removing}
            onToggle={(e) => remove(e.currentTarget.open)}
          >
            <summary>管理本机日记本</summary>
            {removing && (
              <form onSubmit={destroy}>
                <p>删除全部日记后可从加密备份恢复。请先检查备份和密码。</p>
                <label>
                  输入「删除日记本」确认
                  <input name="phrase" autoComplete="off" />
                </label>
                <button type="submit" disabled={blocked || dirty}>
                  永久删除本机日记本
                </button>
              </form>
            )}
          </details>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </div>
  );
}

function DiaryWriting({
  value,
  data,
  hour,
  change,
  blocked,
  lock,
  save,
  backup,
}: {
  value: Editor;
  data: Snapshot;
  hour: number;
  change: (v: Editor) => void;
  blocked: boolean;
  lock: () => void;
  save: (deleting?: boolean) => void;
  backup: () => void;
}) {
  const { book, day, text } = value;
  const [query, search] = useState("");
  const [limit, more] = useState(12);
  const dirty = changed(value);
  const valid = text.length <= 30000 && !!text.trim();
  const hasEntry = book.entries.some((e) => e.day === day);
  const rows = useMemo(() => {
    const needle = fold(query.trim());
    return book.entries
      .filter((e) => !needle || fold(e.day + " " + e.text).includes(needle))
      .sort((a, b) => b.day.localeCompare(a.day));
  }, [book, query]);
  const [facts, showFacts] = useState("");
  function openDay(next: string) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(next) ||
      next < "0001-01-01" ||
      next === day
    )
      return;
    if (dirty && !window.confirm("切换日期会放弃尚未保存的修改，继续吗？"))
      return;
    showFacts("");
    change(readDay(book, next));
  }
  function summarize() {
    const info = reviewFacts(data, {
      now: Date.now(),
      period: 1,
      offset: 0,
      day,
      hour,
      selected: "",
    });
    showFacts(
      "当天投入 " +
        duration(info.seconds) +
        "，开始 " +
        info.count +
        " 次，完成 " +
        info.done.length +
        " 项，阶段成果 " +
        info.outcomes.length +
        " 项。" +
        (info.demo ? "（含示例）" : ""),
    );
  }
  const insertion = (text ? text + "\n\n" : "") + facts;
  return (
    <>
      <div className="diary-bar">
        <small>页面隐藏或 5 分钟无操作后锁定</small>
        <button className="soft" disabled={blocked} onClick={lock}>
          <LockKeyhole />
          锁定
        </button>
      </div>
      <fieldset disabled={blocked}>
        <div className="diary-picker">
          <button
            disabled={day === "0001-01-01"}
            aria-label="前一天"
            onClick={() => openDay(add(day, -1))}
          >
            <ChevronLeft />
          </button>
          <input
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            aria-label="日记日期"
            value={day}
            onChange={(e) => openDay(e.target.value)}
          />
          <button
            disabled={day === "9999-12-31"}
            aria-label="后一天"
            onClick={() => openDay(add(day, 1))}
          >
            <ChevronRight />
          </button>
        </div>
        <label>
          日记正文
          <textarea
            rows={7}
            placeholder="写下今天想留给自己的事…"
            maxLength={30000}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={text}
            onChange={(e) => change({ ...value, text: e.target.value })}
          />
        </label>
        <div className="diary-bar">
          <button onClick={summarize}>查看当天汇总</button>
          <small>
            {dirty ? "未保存 · " : ""}
            {text.length} / 30000
          </small>
        </div>
        {facts && (
          <div className="diary-summary">
            <small>全部方向 · {hour} 点换日</small>
            <p>{facts}</p>
            <button
              className="soft"
              disabled={insertion.length > 30000}
              onClick={() => {
                change({ ...value, text: insertion });
                showFacts("");
              }}
            >
              加入日记
            </button>
          </div>
        )}
        <div className="diary-bar diary-save">
          {hasEntry && (
            <button
              className="diary-delete"
              onClick={() => save(true)}
              disabled={dirty}
            >
              删除当天
            </button>
          )}
          <button
            className="primary"
            disabled={!dirty || !valid}
            onClick={() => save()}
          >
            <Save />
            保存日记
          </button>
        </div>
        <details className="diary-list">
          <summary>查找日记 · {book.entries.length} 篇</summary>
          <input
            type="search"
            spellCheck={false}
            autoComplete="off"
            aria-label="仅搜索本机日记"
            placeholder="按日期或正文搜索"
            value={query}
            onChange={(e) => {
              search(e.target.value);
              more(12);
            }}
          />
          {rows.slice(0, limit).map((e) => (
            <button
              key={e.day}
              aria-pressed={day === e.day}
              onClick={() => openDay(e.day)}
            >
              <b>{e.day}</b>
              <span>{e.text.slice(0, 80)}</span>
            </button>
          ))}
          {!rows.length && <p>没有符合条件的日记。</p>}
          {rows.length > limit && (
            <button onClick={() => more(limit + 12)}>显示更多</button>
          )}
        </details>
        <div className="diary-backup">
          <button className="soft" onClick={backup} disabled={dirty && !valid}>
            <Download />
            导出加密备份
          </button>
          <small>
            整本日记单独备份{dirty ? "，包括当前修改" : ""}
            。清除站点或应用数据会删除本机日记。
          </small>
        </div>
      </fieldset>
    </>
  );
}
