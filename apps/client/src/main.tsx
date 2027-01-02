import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Sun,
  Sunrise,
  LockKeyhole,
  Cloud,
  CloudOff,
  Inbox,
  CalendarDays,
  CalendarCheck,
  CheckSquare,
  Lightbulb,
  BookOpen,
  NotebookPen,
  Layers,
  Star,
  Heart,
  Shuffle,
  ChartColumn,
  History,
  Sparkles,
  Settings,
  QrCode,
  Plus,
  Search,
  Moon,
  ChevronRight,
  ArrowRight,
  Play,
  Pause,
  Square,
  Coffee,
  Music2,
  Clock3,
  Gamepad2,
  Dices,
  Menu,
  X,
  Check,
  Trash2,
  RotateCcw,
  RefreshCw,
  PanelLeft,
  Timer as Watch,
  Feather,
  Compass,
  BatteryMedium,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import {
  date,
  make,
  kinds,
  seed,
  elapsed,
  duration,
  type Log,
  type Data,
  type Item,
  type Kind,
} from "./model";
import {
  BrowserExitError,
  connect,
  saveFailure,
  type Workspace,
} from "./storage";
import {
  BrowserExit,
  ExitButton,
  ExitReceipt,
  type ExitMode,
} from "./SharedBrowser";
import {
  candidates,
  defaults,
  discoverable,
  durations,
  locationTag,
  missingField,
  placeOptions,
  recommend,
  type Scene,
} from "./moment";
import { Revisit, SceneControls, useVisits } from "./MomentViews";
import { CaptureSuggestion } from "./CaptureSuggestion";
import { Recovery } from "./Recovery";
import { browserLease } from "./browserExit";
import {
  prepareProfiles,
  profileKey,
  profiles,
  currentProfile,
} from "./localProfiles";
import { ProfileSettings, ProfileChooser } from "./ProfileChooser";
import { AppAccess, LockSettings, useAccess } from "./AppAccess";
import { useShares } from "./shares";
import { useDesktop } from "./desktop";
import { Habits, HabitFields } from "./HabitViews";
import { validHabit } from "./habits";
import { PlanCalendar } from "./PlanCalendar";
import { Planning, Checklist, Reminder } from "./TaskFields";
import {
  alerts,
  complete,
  status,
  ruleLabel,
  skipOccurrence,
  snooze,
  reminderLabel,
  validPlan,
  priorities,
} from "./planning";
import { same } from "./sync";
import { FileCacheProvider } from "./FileCache";
import { BatchCapture } from "./BatchCaptureView";
import { newCapture } from "./batchCapture";
import { QuickCollect, ConnectionBrowser } from "./CollectionViews";
import {
  connections,
  pastedCapture,
  parseLink,
  quickLink,
  similarIdea,
} from "./collection";
import { FocusView, useImmersive } from "./FocusView";
import { settle, toggleTimer, nextRound, roundDisplay } from "./focus";
import { StudyView } from "./StudyView";
import { positionText, studySuggestions } from "./study";
import { Library, KnowledgeFields } from "./LibraryViews";
import { MarkdownNote } from "./MarkdownNote";
import {
  editableItem,
  duplicateOf,
  noteText,
  originalUrl,
  relatedItems,
  webUrl,
  readingState,
} from "./library";
import { version as appVersion } from "../src-tauri/tauri.conf.json";
import { useFocusSignals } from "./useFocusSignals";
import { useAndroidAlerts } from "./useAndroidAlerts";
import { useAutoSync } from "./useAutoSync";
import { takeInvitation } from "./pairing";
import { Attachments } from "./Attachments";
import { localCache, originalSize, workspaceLimit } from "./files";
import { FileFields, FileList } from "./FileFields";
import { WebDevices, hosted } from "./WebDevices";
import { SearchView, TagField } from "./SearchView";
import { QuickActions } from "./QuickActions";
import { commandsFor, type Command } from "./commands";
import { StartGuide, StartHint } from "./GettingStarted";
import { validTags, parseTags } from "./tags";
import { TrashView, TrashPreview, type BatchPlan } from "./TrashView";
import { recycle } from "./trash";
import { Transfer } from "./Transfer";
import {
  checkpoint,
  downloadBackup,
  missingBackupOriginals,
  fitsAttachments,
  snapshot,
  LIMIT,
} from "./backup";
import { InboxReview } from "./InboxReview";
import {
  actionFor,
  organize,
  undoOrganization,
  type Change,
  type Move,
} from "./inbox";
import { Island } from "./Island";
import { Today } from "./Today";
import { Projects, ProjectFields } from "./Projects";
import { blockedProjects, closed, dayPlan, projectStamp } from "./dayPlan";
import "./style.css";
import "./planner.css";
import { DirectionCard, GrowthForm, Review, HomeTime } from "./GrowthViews";
import { PrivateDiary } from "./PrivateDiary";
import { ReviewHistory } from "./ReviewHistory";
import { ReviewDraft, type DraftGuard } from "./ReviewDraft";
import type { ReviewScope } from "./reviewFacts";
import { MONTH, WEEK, clearSamples } from "./growth";
import { PracticeEditor, DeviceChoices } from "./PracticeViews";
import { report, reportWindow, recentPractice, resumeList } from "./practice";
import "./practice.css";
import "./largeText.css";
const icons: Record<string, LucideIcon> = {
  此刻: Sun,
  今天: CalendarCheck,
  收件箱: Inbox,
  待办: CheckSquare,
  日历: CalendarDays,
  灵感: Lightbulb,
  资料库: BookOpen,
  笔记: NotebookPen,
  项目: Layers,
  愿望: Star,
  任务池: Shuffle,
  习惯: Heart,
  方向: Compass,
  统计: ChartColumn,
  回顾: History,
  "AI 助手": Sparkles,
  回收站: Trash2,
  管理中心: QrCode,
  设置: Settings,
  专注: Watch,
};
const groups = [
  ["", "此刻", "今天", "收件箱", "待办", "日历"],
  ["个人空间", "灵感", "资料库", "笔记", "项目", "愿望"],
  ["兴趣与成长", "任务池", "习惯", "方向", "统计", "回顾", "AI 助手"],
];
const intro: Record<string, string> = {
  收件箱: "先记下来，随时整理",
  资料库: "收藏、阅读与学习队列",
  笔记: "用 Markdown 记录进展",
  项目: "当前关注与项目任务",
  灵感: "值得再看一眼的想法",
  习惯: "每天都可以重新开始",
  回顾: "按时间查看你的实践记录",
  "AI 助手": "本地演示 · 仅根据当前数据生成建议",
  管理中心: "查看服务器工作区与备份，管理设备配对和访问权限",
  回收站: "本机恢复与批量管理 · 时间记录可单独找回",
  设置: "当前设备存储 · 示例与个人记录一起统计",
};
const levels = ["放松", "适中", "充沛"];
function Modal({
  close,
  children,
  title,
}: {
  close: () => void;
  children: React.ReactNode;
  title: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector<HTMLElement>("[data-focus]")?.focus();
    const view = window.visualViewport;
    let frame = 0;
    function fit() {
      if (!view) return;
      const top = Math.max(0, view.offsetTop);
      const height = Math.min(view.height, window.innerHeight - top);
      el.style.setProperty("--visible-height", height + "px");
      el.style.setProperty("--visible-top", top + "px");
      el.style.setProperty(
        "--visible-bottom",
        Math.max(0, window.innerHeight - top - height) + "px",
      );
    }
    function resize() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    }
    fit();
    view?.addEventListener("resize", resize);
    view?.addEventListener("scroll", resize);
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(frame);
      view?.removeEventListener("resize", resize);
      view?.removeEventListener("scroll", resize);
      window.removeEventListener("resize", resize);
      el.close();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
const guideKey = () => profileKey("timeisle.guideHidden.v1");
const pageNames = groups.flatMap(([, ...pages]) => pages);
const firstCenter = hosted && location.hash === "#devices";
const firstInvite = takeInvitation();
function App({ workspace }: { workspace: Workspace }) {
  const access = useAccess();
  const [d, updateData] = useState<Data>(workspace.initial),
    set: React.Dispatch<React.SetStateAction<Data>> = React.useCallback(
      (action: React.SetStateAction<Data>) => {
        updateData((current) =>
          localCache(typeof action === "function" ? action(current) : action),
        );
      },
      [],
    ),
    [persisted, markSaved] = useState(workspace.initial),
    [now, tick] = useState(Date.now),
    [visited, visit] = useState(firstCenter),
    [manageSync, fromManager] = useState<string | null>(null),
    [page, setPage] = useState(
      firstInvite ? "设置" : firstCenter ? "管理中心" : "此刻",
    ),
    [modal, show] = useState(""),
    [draft, edit] = useState<Item>(make("收件箱")),
    [filesBusy, setFilesBusy] = useState(false),
    [initialQuery, setInitialQuery] = useState(""),
    [searchActions, showSearchActions] = useState(false),
    [recent, setRecent] = useState<string[]>([]),
    [mini, toggle] = useState(false),
    [menu, open] = useState(false),
    [msg, toast] = useState(""),
    [error, fail] = useState(""),
    [retry, tryAgain] = useState(0);
  const [hintHidden, setHintHidden] = useState(() => {
    try {
      return localStorage.getItem(guideKey()) === "1";
    } catch {
      return false;
    }
  });
  function hideHint(hidden: boolean) {
    setHintHidden(hidden);
    try {
      if (hidden) localStorage.setItem(guideKey(), "1");
      else localStorage.removeItem(guideKey());
    } catch {
      toast("偏好未能写入本机，仅本次打开生效");
    }
  }
  const samples = React.useMemo(
    () => d.items.some((i) => i.demo) || d.logs.some((l) => l.demo),
    [d.items, d.logs],
  );
  const empty = !d.items.length && !d.logs.length;
  const [managerBusy, managerWait] = useState(false);
  const [transferBusy, transferWait] = useState(false);
  const exitBusy = useRef(false);
  const exitTitle = "退出此浏览器";
  function requestExit() {
    toast("");
    show(exitTitle);
  }
  async function finishExit(mode: ExitMode) {
    let failure: string | undefined;
    try {
      await workspace.exitBrowser(mode);
    } catch (error) {
      if (!(error instanceof BrowserExitError && error.signedOut)) throw error;
      failure = error.message;
    }
    // Discard all in-memory tokens, drafts and search caches. Also works offline.
    root.render(
      <ExitReceipt
        mode={mode === "credentials" ? "credentials" : "clear"}
        failure={failure}
      />,
    );
    window.history.replaceState(null, "", location.pathname);
  }
  const [visits, saveVisits] = useVisits(toast);
  const [scene, setScene] = useState<Scene>(defaults);
  const { minutes, pool, available, energy } = scene;
  const exploring = scene.mode === "灵感探索";
  const [custom, setCustom] = useState<string | null>(null),
    [editingLog, setEditingLog] = useState<Log | undefined>(),
    [reason, explain] = useState(""),
    [seen, remember] = useState<string[]>([]),
    [choice, choose] = useState(""),
    [note, write] = useState(""),
    [next, step] = useState(""),
    [day, pick] = useState(date()),
    [period, range] = useState(WEEK),
    [direction, setDirection] = useState(""),
    [growthDir, setGrowthDir] = useState(""),
    [filter, filterBy] = useState("全部"),
    [ai, ask] = useState(""),
    [answer, reply] = useState(""),
    [preview, showPreview] = useState(false);
  const [captureDraft, setCaptureDraft] = useState(() => newCapture());
  const [captureFromEditor, fromEditor] = useState(false);
  function bulk(text = "", tags = "", from = false) {
    setCaptureDraft(newCapture(text, tags));
    fromEditor(from);
    toast("");
    show("批量收件");
  }
  const [pastedLinks, setPastedLinks] = useState("");
  const studyDirty = useRef(false);
  const [reviewScope, setReviewScope] = useState<ReviewScope>();
  const reviewGuard = useRef<DraftGuard>(null);
  const [diaryDate, selectDiary] = useState({ day: date(), hour: 0 });
  const [inHistory, showHistory] = useState(false);
  const [origin, focusOrigin] = useState<Item | null>(null);
  const graph = React.useMemo(() => connections(d.items), [d.items]);
  const countConnections = (item: Item) => graph.get(item.id)?.size ?? 0;
  const [planTrash, reviewTrash] = useState<BatchPlan | null>(null);
  const [trashVersion, refreshTrash] = useState(0);
  const [batch, mark] = useState<string[]>([]),
    [archived, archiveView] = useState(false),
    [undo, rememberUndo] = useState<Change | null>(null),
    [queue, enqueue] = useState<Item[]>([]);
  const today = date(now),
    current = new Date(now),
    hour = current.getHours();
  const of = (kind: Kind) => d.items.filter((x) => x.kind === kind);
  const allTasks = of("待办").sort(
      (a, b) => (b.priority || 0) - (a.priority || 0),
    ),
    tasks = allTasks.filter((t) => !t.skipped),
    blocked = blockedProjects(d.items),
    plan = dayPlan(tasks, today),
    { daily, focus } = plan,
    done = daily.filter((t) => t.done).length;
  const timer = d.timer ? settle(d.timer, now) : null,
    byId = (id: string) => d.items.find((t) => t.id === id),
    active = byId(timer?.id || "");
  const immersive = useImmersive(page === "专注" && !!active, modal);
  const round = timer ? roundDisplay(timer, now) : null;
  const secs = timer ? Math.floor(elapsed(timer, now) / 1000) : 0;
  const windowToday = reportWindow(now, 1);
  const logs = report(d.logs, windowToday.from, windowToday.to),
    total = logs.reduce((sum, r) => sum + r.seconds, 0);
  const ideas = React.useMemo(
    () => d.items.filter((i) => i.kind === "灵感" && !i.archived),
    [d.items],
  );
  const places = React.useMemo(() => placeOptions(d.items), [d.items]);
  const latest = recentPractice(d.logs);
  const resumes = resumeList(latest, tasks, blocked);
  const previous = active ? latest.get(active.id) : undefined;
  const activeSource = active?.source ? byId(active.source) : undefined;
  const suggestions = React.useMemo(
    () =>
      studySuggestions(d.items, d.pools, d.dirs).filter(
        (t) => !blocked.has(t.project),
      ),
    [d.items, d.pools, d.dirs],
  );
  const options = exploring
      ? discoverable(ideas, visits, today)
      : candidates(
          scene,
          tasks.filter((t) => !blocked.has(t.project)),
          suggestions,
          latest,
        ),
    selected = options.find((t) => t.id === choice);
  const patch = (a: Partial<Data>) => set((old) => ({ ...old, ...a }));
  function allowFiles(items: Item[]) {
    if (filesBusy) {
      toast("正在读取附件，请稍候");
      return false;
    }
    if (originalSize(items) > workspaceLimit) {
      toast("原件总量将超过 128 MiB，请减少附件后再保存");
      return false;
    }
    if (!fitsAttachments(d, { ...d, items })) {
      toast("工作区将超过 32 MiB，请减少附件或文字后再保存");
      return false;
    }
    return true;
  }
  function save(item: Item) {
    if (item.demo) item = { ...item, demo: undefined };
    if (item.kind === "待办" && item.done !== byId(item.id)?.done)
      item = {
        ...item,
        completedAt: item.done ? Date.now() : undefined,
        snoozedUntil: item.done ? undefined : item.snoozedUntil,
      };
    if (
      active &&
      ((item.id === active.project && (item.paused || closed(item))) ||
        (item.id === active.id && item.project !== active.project))
    ) {
      toast("请先结束当前专注，再调整项目");
      return;
    }
    const items = byId(item.id)
      ? d.items.map((t) => (t.id === item.id ? item : t))
      : [item, ...d.items];
    if (!allowFiles(items)) return false;
    patch({ items });
    show("");
    toast("已保存到" + item.kind);
    return true;
  }
  function study(item: Item) {
    focusOrigin(item);
    studyDirty.current = false;
    toast("");
    show("学习记录");
  }
  function cancelStudy() {
    if (!studyDirty.current || window.confirm("放弃尚未保存的学习记录？"))
      close();
  }
  function browse(item: Item) {
    focusOrigin(item);
    toast("");
    show("关联浏览");
  }
  function collect(text = "") {
    setPastedLinks(text);
    toast("");
    show("快速收藏");
  }
  function openSearch(tag = "") {
    showSearchActions(false);
    setInitialQuery(tag ? "#" + tag : "");
    show("搜索");
  }
  const actions = React.useMemo(
    () => commandsFor(pageNames, !!timer, hosted),
    [!!timer],
  );
  function runCommand(cmd: Command) {
    toast("");
    open(false);
    if (cmd.type === "page") {
      go(cmd.name);
      return;
    }
    switch (cmd.name) {
      case "快速记录":
        return create("收件箱");
      case "快速收藏":
        return collect();
      case "批量收件":
        return bulk();
      case "新增待办":
        return create("待办");
      case "新增灵感":
        return create("灵感");
      case "新增笔记":
        return create("笔记");
      case "补记":
        return openPractice();
      case "使用指南":
        return show("使用指南");
      case "私人日记":
        selectDiary({ day: date(), hour: 0 });
        return show("私人日记");
      case "历史复盘":
        go("回顾");
        showHistory(true);
        return;
      case "写周报":
      case "写月报":
        setReviewScope({
          now: Date.now(),
          period: cmd.name === "写周报" ? WEEK : MONTH,
          hour: 0,
          selected: "",
          offset: 0,
        });
        return show("复盘草稿");
    }
  }
  function visitRecord(key: string) {
    setRecent((old) => [key, ...old.filter((x) => x !== key)].slice(0, 8));
  }
  function editor(item: Item) {
    setFilesBusy(false);
    if (byId(item.id)) visitRecord("i/" + item.id);
    showPreview(false);
    edit(editableItem(item));
    show("edit");
  }
  function create(kind: Kind, attrs: Partial<Item> = {}) {
    editor(make(kind, "", attrs));
  }
  function close() {
    if (
      exitBusy.current ||
      (reviewGuard.current && !reviewGuard.current.canClose())
    )
      return;
    setFilesBusy(false);
    reviewTrash(null);
    focusOrigin(null);
    setPastedLinks("");
    enqueue([]);
    show("");
  }
  function viewRecords(dir: string, span: number) {
    go("统计");
    setDirection(dir);
    range(span);
  }
  function openSyncSettings() {
    auto.dismiss();
    if (page !== "设置") {
      go("设置");
      fromManager("");
      return;
    }
    const box = document.querySelector<HTMLDetailsElement>(".syncbox");
    if (box) {
      box.open = true;
      box.scrollIntoView({ block: "center" });
      box.querySelector("summary")?.focus({ preventScroll: true });
    }
  }
  function go(name: string) {
    fromManager(null);
    if (hosted && name === "管理中心") {
      visit(true);
      window.history.replaceState(
        null,
        "",
        location.pathname + location.search + "#devices",
      );
    } else if (location.hash === "#devices")
      window.history.replaceState(
        null,
        "",
        location.pathname + location.search,
      );
    setDirection("");
    showHistory(false);
    if (name === "回顾") range(WEEK);
    mark([]);
    archiveView(false);
    setPage(name);
    open(false);
    close();
    filterBy("全部");
    window.scrollTo(0, 0);
  }
  function convert(item: Item, kind: "待办" | "项目" = "待办") {
    if (
      modal === "edit" &&
      item.id === draft.id &&
      (filesBusy || !same(editableItem(item), draft))
    ) {
      toast("请先保存原文修改");
      return;
    }
    editor(actionFor(item, kind));
  }
  function fileInbox(moves: Move[], action?: Item) {
    const result = organize(d.items, moves, action);
    if (!result) {
      toast("内容已变化，请重新选择");
      return false;
    }
    if (!allowFiles(result.items)) return false;
    patch({ items: result.items });
    mark([]);
    rememberUndo(result.undo);
    close();
    toast(
      action
        ? "已保留原文并创建" + action.kind
        : "已" + result.undo.label + " " + moves.length + " 项",
    );
    return true;
  }
  function undoInbox() {
    if (!undo) return;
    const items = undoOrganization(d, undo);
    if (!items) {
      toast("相关内容已更改或使用，无法直接撤销");
      return;
    }
    patch({ items });
    rememberUndo(null);
    mark([]);
    archiveView(!!undo.before.length && undo.before.every((i) => i.archived));
    toast("已撤销" + undo.label);
  }
  function openPractice(l?: Log) {
    if (l) visitRecord("l/" + l.id);
    setEditingLog(l);
    toast("");
    show(l ? "修正记录" : "补记");
  }
  function recordPractice(l: Log, remove = false) {
    if (l.demo) l = { ...l, demo: undefined };
    if (editingLog && d.logs.find((x) => x.id === l.id) !== editingLog) {
      toast("该记录已变化，请关闭后重试");
      return;
    }
    if (remove && editingLog) set(recycle(d, [], [editingLog]));
    else
      patch({
        logs: editingLog
          ? d.logs.map((x) => (x.id === l.id ? l : x))
          : [l, ...d.logs],
      });
    close();
    toast(
      remove
        ? "时间记录已移入本机回收站"
        : editingLog
          ? "已修正记录"
          : "已补记 " + duration(l.sec),
    );
  }
  function begin(item: Item) {
    if (item.skipped) return;
    if (timer) {
      go("专注");
      if (timer.id !== item.id) toast("请先结束当前计时");
      return;
    }
    if (blocked.has(item.project)) {
      toast("请先恢复所属项目");
      return;
    }
    const n = Date.now();
    tick(n);
    patch({ timer: { id: item.id, begin: n, start: n, ms: 0, spans: [] } });
    go("专注");
  }
  function hold() {
    if (!timer) return;
    const n = Date.now();
    tick(n);
    try {
      patch({
        timer: timer.focus?.finishedAt
          ? nextRound(timer, n)
          : toggleTimer(timer, n),
      });
    } catch (e) {
      toast((e as Error).message);
    }
  }
  function end() {
    if (timer?.start) hold();
    write("");
    step("");
    show("结束专注");
  }
  function finish(more: boolean) {
    if (!timer || !active) return;
    const sec = Math.floor(timer.ms / 1000);
    if (!sec) {
      toast("至少计时 1 秒再保存");
      return;
    }
    const entry = {
      id: "session-" + timer.begin + "-" + active.id,
      tid: active.id,
      ...projectStamp(active, d.items),
      title: active.title,
      time: timer.begin,
      savedAt: Date.now(),
      spans: timer.spans,
      dir: active.dir || "未分类",
      sec,
      more,
      note,
      next: more ? next : "",
    };
    patch({
      timer: null,
      logs: [entry, ...d.logs.filter((l) => l.id !== entry.id)],
      items:
        !more && active.cadence
          ? complete(d.items, active, today, Date.now())
          : tasks.includes(active)
            ? d.items.map((t) =>
                t.id === active.id
                  ? {
                      ...t,
                      demo: undefined,
                      done: !more && !t.repeat,
                      snoozedUntil:
                        !more && !t.repeat ? undefined : t.snoozedUntil,
                      completedAt: !more && !t.repeat ? Date.now() : undefined,
                    }
                  : t,
              )
            : d.items,
    });
    choose("");
    go("此刻");
    toast("已记录 " + duration(sec));
  }
  function random() {
    const pick = recommend(scene, options, seen, d.logs, now);
    choose(pick?.id || "none");
    explain(pick?.why ?? "");
    remember(pick?.seen ?? []);
  }
  function applyScene(next: Scene, preset = true) {
    setScene(next);
    if (preset)
      setCustom(durations.includes(next.minutes) ? null : String(next.minutes));
    reset();
  }
  const [offer, offerUsed] = useState(firstInvite);
  useEffect(() => {
    function receive() {
      if (exitBusy.current || access.locked) return;
      if (
        hosted &&
        location.hash === "#devices" &&
        !modal &&
        page !== "管理中心"
      ) {
        go("管理中心");
        return;
      }
      const next = takeInvitation();
      if (!next) return;
      if (modal || page === "设置") {
        toast("请先退出编辑或设置，再重新扫码");
        return;
      }
      offerUsed(next);
      go("设置");
    }
    window.addEventListener("hashchange", receive);
    // The invitation can arrive while the local database is opening.
    receive();
    return () => window.removeEventListener("hashchange", receive);
  }, [modal, page, access.locked]);
  const signals = useFocusSignals(timer, now, toast);
  const androidAlerts = useAndroidAlerts(persisted, signals.enabled);
  const [transferring, transfer] = useState(false);
  const auto = useAutoSync(
    d,
    d === persisted && !modal && !error && !transferring,
    set,
    error ? "failed" : d === persisted ? "saved" : "saving",
  );
  const shares = useShares(
    persisted,
    d === persisted && !modal && !error && !transferring && !access.locked,
    set,
    toast,
  );
  const controls = useDesktop(
    workspace,
    access.locked ? "应用锁" : modal,
    persisted === d,
    (command) => {
      if (command === "capture") create("收件箱");
      if (command === "task") create("待办", { date: today });
      if (command === "today") go("今天");
      if (command === "timer") go(timer ? "专注" : "此刻");
      if (command === "quit") toast("请先保存或关闭当前窗口，再退出");
    },
  );
  function reset() {
    choose("");
    remember([]);
  }
  function toggleItem(t: Item) {
    if (timer?.id === t.id) {
      go("专注");
      return;
    }
    if (t.kind === "习惯") {
      go("习惯");
      return;
    }
    if (t.kind === "待办" && !t.done && t.cadence) {
      patch({ items: complete(d.items, t, today, Date.now()) });
      toast("已完成本期");
      reset();
      return;
    }
    save({ ...t, done: !t.done });
    reset();
  }
  useEffect(() => {
    if (d === workspace.initial && !workspace.pending()) return;
    let current = true;
    workspace.save(d).then(
      () => {
        if (current) {
          markSaved(d);
          fail("");
        }
      },
      (reason) => {
        if (current) fail(saveFailure(reason));
      },
    );
    return () => {
      current = false;
    };
  }, [d, workspace, retry]);
  useEffect(() => {
    if (timer && timer !== d.timer) {
      set((old) => (old.timer === d.timer ? { ...old, timer } : old));
    }
    if (page === "专注" && !active) setPage("此刻");
  }, [timer, d.timer, page, active, set]);
  useEffect(() => {
    const refresh = () => tick(Date.now());
    const id = setInterval(refresh, timer ? 500 : 30000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [!!timer]);
  useEffect(() => {
    if (!msg) return;
    const id = setTimeout(() => toast(""), 2300);
    return () => clearTimeout(id);
  }, [msg]);
  useEffect(() => {
    document.documentElement.dataset.theme = d.dark ? "dark" : "light";
  }, [d.dark]);
  // Native dialog.close() may run after React has detached a replaced dialog.
  // Keep the initial trigger through a chain of search, commands and editors.
  const focusOriginRef = useRef<{
    trigger: HTMLElement | null;
    page: string;
  } | null>(null);
  React.useLayoutEffect(() => {
    if (modal) {
      if (!focusOriginRef.current) {
        const el = document.activeElement;
        focusOriginRef.current = {
          page,
          trigger:
            el instanceof HTMLElement && el !== document.body ? el : null,
        };
      }
      return;
    }
    const origin = focusOriginRef.current;
    if (!origin) return;
    focusOriginRef.current = null;
    if (
      page === origin.page &&
      origin.trigger?.isConnected &&
      origin.trigger.getClientRects().length
    ) {
      origin.trigger.focus({ preventScroll: true });
    } else {
      (
        document.querySelector<HTMLElement>("main article h1") ??
        document.querySelector<HTMLElement>("main .search")
      )?.focus({ preventScroll: true });
    }
  }, [modal, page]);

  useEffect(() => {
    function hot(e: KeyboardEvent) {
      if (
        access.locked ||
        modal ||
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.repeat ||
        e.altKey
      )
        return;
      const target = e.target;
      if (
        (e.key === "?" || e.key === "？") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !(
          target instanceof HTMLElement &&
          (target.isContentEditable ||
            target.closest("textarea, input, select, [role=textbox]"))
        )
      ) {
        e.preventDefault();
        toast("");
        show("快捷操作");
        return;
      }
      if (e.key === "Escape") open(false);
      if (e.ctrlKey || e.metaKey) {
        if (e.key.toLowerCase() === "k") {
          e.preventDefault();
          openSearch();
        }
        if (e.shiftKey && e.code === "Space") {
          e.preventDefault();
          create("收件箱");
        }
      }
    }
    window.addEventListener("keydown", hot);
    return () => window.removeEventListener("keydown", hot);
  }, [modal, access.locked]);
  function nav(name: string) {
    const Icon = icons[name],
      n =
        name === "今天"
          ? daily.length - done
          : name === "收件箱"
            ? of("收件箱").filter((i) => !i.archived).length
            : 0;
    return (
      <button
        key={name}
        aria-label={name}
        title={name}
        className={"nav " + (page === name ? "on" : "")}
        onClick={() => go(name)}
      >
        <Icon />
        <span>{name}</span>
        {n > 0 && <small>{n}</small>}
      </button>
    );
  }
  function list(items: Item[], extra?: (t: Item) => React.ReactNode) {
    if (!items.length) return <p className="empty">这里暂时没有内容</p>;
    return items.map((t) => {
      const checkable =
          !t.skipped && ["待办", "习惯", "资料库"].includes(t.kind),
        checked = t.kind === "习惯" ? t.checks?.includes(today) : t.done,
        Icon = icons[t.kind];
      return (
        <div className="row" key={t.id}>
          {page === "收件箱" && !modal && t.kind === "收件箱" && (
            <input
              className="batch-check"
              aria-label={"选择 " + t.title}
              type="checkbox"
              checked={batch.includes(t.id)}
              onChange={() =>
                mark(
                  batch.includes(t.id)
                    ? batch.filter((x) => x !== t.id)
                    : [...batch, t.id],
                )
              }
            />
          )}
          {checkable ? (
            <button
              aria-label={checked ? "恢复 " + t.title : "完成 " + t.title}
              className={"check " + (checked ? "checked" : "")}
              onClick={() => toggleItem(t)}
            >
              <i>{checked && <Check size={14} />}</i>
            </button>
          ) : (
            <Icon />
          )}
          <button className="title" onClick={() => editor(t)}>
            <span className={checked ? "strike" : ""}>{t.title}</span>
            {page !== "此刻" && (
              <small>
                {[
                  t.dir,
                  t.files && t.files.length + " 个附件",
                  t.tags?.map((tag) => "#" + tag).join(" "),
                  t.project && byId(t.project)?.title,
                  blocked.has(t.project) &&
                    (byId(t.project)?.paused ? "项目已暂停" : "项目已结束"),
                  t.priority ? priorities[t.priority] : "",
                  t.demo && "示例",
                  t.devices?.join("、"),
                  t.date &&
                    (page !== "今天" || t.date !== today) &&
                    "计划 " + t.date,
                  t.due && t.due !== today && "截止 " + t.due,
                  status(t, today),
                  !t.skipped &&
                    t.remind &&
                    (t.snoozedUntil ? "稍后提醒 " : "提醒 ") + reminderLabel(t),
                  t.cadence && ruleLabel(t),
                  t.steps?.length
                    ? "子任务 " +
                      t.steps.filter((s) => s.done).length +
                      "/" +
                      t.steps.length
                    : "",
                  t.repeat && "自由实践",
                  t.kind === "习惯" &&
                    "累计 " + (t.checks?.length || 0) + " 天",
                  t.kind === "资料库" && readingState(t),
                  t.kind !== "待办" && noteText(t.note).slice(0, 70),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            )}
          </button>
          {t.kind === "待办" ? (
            <>
              {t.min > 0 && <small>{t.min} 分</small>}
              {extra?.(t)}
              {!t.done &&
                !t.skipped &&
                !blocked.has(t.project) &&
                page !== "此刻" && (
                  <button title="开始专注" onClick={() => begin(t)}>
                    <Play />
                  </button>
                )}
            </>
          ) : t.kind === "习惯" ? null : (
            <button title="转为待办" onClick={() => convert(t)}>
              <ArrowRight />
            </button>
          )}
        </div>
      );
    });
  }
  const primary = (text: string, fn: () => void) => (
    <button className="primary" onClick={fn}>
      <Plus />
      {text}
    </button>
  );
  function picker() {
    const invalid =
      custom !== null && (!Number.isSafeInteger(minutes) || minutes <= 0);
    const stale = !!missingField(scene, d.pools, d.dirs);
    const rest = (
      <button
        onClick={() => {
          reset();
          toast("休息一下，享受留白");
        }}
      >
        <Coffee />
        休息
      </button>
    );
    return (
      <section className="picker">
        <header>
          <h2>
            <Dices />
            此刻做点什么？
          </h2>
          {choice && (
            <button onClick={reset}>
              <SlidersHorizontal />
              调整条件
            </button>
          )}
        </header>
        {!choice ? (
          <>
            {!exploring && (
              <>
                {" "}
                <div className="times">
                  {durations.map((n) => (
                    <button
                      key={n}
                      className={
                        custom === null && minutes === n ? "selected" : ""
                      }
                      onClick={() => {
                        setCustom(null);
                        setScene({ ...scene, minutes: n });
                        reset();
                      }}
                    >
                      {n ? n + " 分钟" : "不限时"}
                    </button>
                  ))}
                </div>
                <div className="custom-time inline">
                  <label>
                    自定义
                    <input
                      aria-label="自定义分钟"
                      type="number"
                      inputMode="numeric"
                      min="1"
                      step="1"
                      placeholder="25"
                      value={custom ?? ""}
                      onChange={(e) => {
                        setCustom(e.target.value);
                        setScene({ ...scene, minutes: Number(e.target.value) });
                        reset();
                      }}
                    />
                    分钟
                  </label>
                  <button
                    type="button"
                    aria-pressed={available !== undefined}
                    className={available ? "soft" : ""}
                    onClick={() => {
                      setScene({
                        ...scene,
                        available: available ? undefined : [],
                      });
                      reset();
                    }}
                  >
                    <SlidersHorizontal />
                    设备{available ? " · " + available.length : "不限"}
                  </button>
                </div>
                {available && (
                  <>
                    <DeviceChoices
                      available
                      value={available}
                      change={(x) => {
                        setScene({ ...scene, available: x });
                        reset();
                      }}
                    />
                    {!available.length && (
                      <small>
                        只选无需设备的任务。再次点击设备按钮可取消限制。
                      </small>
                    )}
                  </>
                )}
                <div className="fields">
                  <label>
                    <Layers />
                    <select
                      aria-label="任务池"
                      value={pool}
                      onChange={(e) => {
                        setScene({ ...scene, pool: e.target.value });
                        reset();
                      }}
                    >
                      <option value="">全部任务池</option>
                      {pool && !d.pools.includes(pool) && (
                        <option disabled value={pool}>
                          {pool}（已移除）
                        </option>
                      )}
                      {d.pools.map((p) => (
                        <option key={p}>{p}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <BatteryMedium />
                    <select
                      aria-label="当前精力"
                      value={energy}
                      onChange={(e) => {
                        setScene({ ...scene, energy: +e.target.value });
                        reset();
                      }}
                    >
                      {levels.map((l, i) => (
                        <option key={l} value={i + 1}>
                          精力{l}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {invalid && (
                  <small role="alert">请填写正整数分钟，或选择上方预设。</small>
                )}
              </>
            )}
            <SceneControls
              scene={scene}
              places={places}
              dirs={d.dirs}
              pools={d.pools}
              change={(next, preset) => applyScene(next, !!preset)}
              invalid={invalid}
              toast={toast}
            />
            <button
              disabled={!exploring && (invalid || stale)}
              className="primary wide"
              onClick={random}
            >
              <Shuffle />
              {exploring ? "探索一条灵感" : "帮我选一件事"}
            </button>
            <div className="picker-shortcuts">
              <button onClick={() => go(exploring ? "灵感" : "待办")}>
                {exploring ? "浏览全部灵感" : "自己选待办"}
              </button>
              {rest}
            </div>
          </>
        ) : selected?.kind === "灵感" ? (
          <div className="result">
            <small>{reason}</small>
            <h2>{selected.title}</h2>
            <p>{noteText(selected.note)}</p>
            <footer>
              <button className="primary" onClick={() => convert(selected)}>
                转为待办
              </button>
              <button onClick={() => editor(selected)}>查看灵感</button>
              {options.length > 1 && (
                <button onClick={random}>
                  <RefreshCw />
                  换一个
                </button>
              )}
              {rest}
            </footer>
          </div>
        ) : selected ? (
          <div className="result">
            <small>
              {selected.dir} · {selected.pool} · {selected.min} 分钟
            </small>
            <h2>{selected.title}</h2>
            <div className="moment-why">{reason}</div>
            {scene.mode === "续做" && (
              <p>
                {latest.get(selected.id)?.next || latest.get(selected.id)?.note}
              </p>
            )}
            {selected.kind === "资料库" && (
              <p>
                学习队列 · {positionText(selected.position) || "未记位置"} ·
                确认保存后才创建待办
              </p>
            )}
            <p>{selected.note}</p>
            <small>
              精力{levels[selected.energy - 1]} ·{" "}
              {selected.devices?.length
                ? selected.devices.join("、")
                : "无需设备"}{" "}
              · {minutes ? minutes + " 分钟内可做" : "不限时"}
            </small>
            <footer>
              {selected.kind === "资料库" ? (
                <>
                  <button
                    className="primary"
                    onClick={() =>
                      editor({
                        ...actionFor(selected, "待办"),
                        min: selected.min,
                        dir: selected.dir,
                        note: [
                          positionText(selected.position),
                          noteText(selected.note),
                        ]
                          .filter(Boolean)
                          .join("\n"),
                      })
                    }
                  >
                    <Plus />
                    确认学习待办
                  </button>
                  <button onClick={() => study(byId(selected.id)!)}>
                    查看进度
                  </button>
                </>
              ) : (
                <button className="primary" onClick={() => begin(selected)}>
                  <Play />
                  开始专注
                </button>
              )}
              {options.length > 1 && (
                <button onClick={random}>
                  <RefreshCw />
                  换一个
                </button>
              )}
              {rest}
            </footer>
          </div>
        ) : (
          <div className="result">
            {exploring ? (
              <>
                <p>当前没有可探索的灵感。可以浏览全部，或记下新想法。</p>
                <button onClick={() => go("灵感")}>浏览全部灵感</button>
                {primary("添加灵感", () => create("灵感"))}
              </>
            ) : (
              <>
                <p>
                  {scene.mode === "续做"
                    ? "当前条件下没有标为「下次继续」的任务。"
                    : "当前条件下没有合适的任务。"}
                </p>
                {primary("添加任务", () =>
                  create("待办", {
                    min: minutes || 15,
                    energy,
                    dir: scene.dir || d.dirs[0],
                    pool: pool || d.pools[0],
                    tags: scene.place ? [locationTag(scene.place)] : undefined,
                  }),
                )}
              </>
            )}
            {rest}
          </div>
        )}
      </section>
    );
  }
  function home() {
    return (
      <>
        <div className="cover">
          <Island />
          <div className="greet">
            <small>
              {today.slice(0, 4)} 年 {current.getMonth() + 1} 月{" "}
              {current.getDate()} 日　星期{"日一二三四五六"[current.getDay()]}
            </small>
            <h1 tabIndex={-1}>
              {hour < 6
                ? "夜深了"
                : hour < 11
                  ? "早上好"
                  : hour < 14
                    ? "中午好"
                    : hour < 18
                      ? "下午好"
                      : "晚上好"}
              ，岛主
            </h1>
            <button onClick={() => create("收件箱")}>
              <Feather />
              记下此刻的想法…
              <Plus />
            </button>
          </div>
        </div>
        {!hintHidden && (samples || empty) && (
          <StartHint
            samples={samples}
            empty={empty}
            guide={() => show("使用指南")}
            task={() => create("待办", { date: today })}
            clear={() => show("清除示例")}
            hide={() => hideHint(true)}
          />
        )}
        <div className="columns">
          <div className="stack">
            {picker()}
            <section>
              <header>
                <h2>
                  <History />
                  接着上次
                </h2>
                <button onClick={() => openPractice()}>补记</button>
                <button onClick={() => go("回顾")}>
                  全部记录
                  <ChevronRight />
                </button>
              </header>
              {!resumes.length && (
                <p className="empty">
                  结束专注时选择「下次继续」，在这里接着做。
                </p>
              )}
              {resumes.map((l) => (
                <div key={l.id} className="resume">
                  <i className={l.dir === "钢琴" ? "peach" : "blue"}>
                    {l.dir === "钢琴" ? <Music2 /> : <Gamepad2 />}
                  </i>
                  <div>
                    <b>{byId(l.tid)?.title || l.title}</b>
                    <small>
                      {l.next || l.note || "上次投入 " + duration(l.sec)}
                    </small>
                  </div>
                  <button className="soft" onClick={() => begin(byId(l.tid)!)}>
                    <Play size={15} fill="currentColor" />
                    继续
                  </button>
                </div>
              ))}
            </section>
          </div>
          <div className="stack">
            <section>
              <header>
                <h2>
                  <Sunrise />
                  今日概览
                </h2>
                <button aria-label="时间统计" onClick={() => go("统计")}>
                  <ChevronRight />
                </button>
              </header>
              <div className="summary">
                <div
                  className="ring"
                  style={{
                    background:
                      "conic-gradient(var(--accent) " +
                      (daily.length ? (done / daily.length) * 360 : 0) +
                      "deg,var(--soft) 0)",
                  }}
                >
                  <div>
                    <b>
                      {done}/{daily.length}
                    </b>
                    <small>已完成</small>
                  </div>
                </div>
                <div>
                  <small>
                    <Clock3 size={15} />
                    今日投入
                  </small>
                  <h2>{duration(total)}</h2>
                  <small>
                    共 {logs.filter((r) => r.started).length} 次实践
                  </small>
                </div>
              </div>
              <header className="focushead">
                <button onClick={() => go("今天")}>
                  <b>{focus.length ? "今日重点" : "今日计划"}</b>
                  <ArrowRight size={15} />
                </button>
                <button
                  aria-label="添加今日任务"
                  onClick={() => create("待办", { date: today })}
                >
                  <Plus />
                </button>
              </header>
              {list(focus.length ? focus : daily.slice(0, 3))}
            </section>
            <HomeTime logs={d.logs} now={now} open={viewRecords} />
            <Revisit
              ideas={ideas}
              visits={visits}
              save={saveVisits}
              today={today}
              open={editor}
              browse={() => go("灵感")}
              create={() => create("灵感")}
            />
          </div>
        </div>
      </>
    );
  }

  function body() {
    if (page === "回收站")
      return (
        <TrashView
          key={trashVersion}
          data={d}
          now={now}
          preview={(plan) => {
            reviewTrash(plan);
            toast("");
            show(plan.action);
          }}
        />
      );
    if (page === "管理中心") return null;
    if (page === "此刻") return home();
    if (page === "专注" && timer && active)
      return (
        <section className="zen">
          <FocusView
            signalControl={signals.control}
            key={timer.begin + "-" + timer.id}
            timer={timer}
            task={active}
            now={now}
            change={(value) => {
              tick(Date.now());
              patch({ timer: value });
            }}
            hold={hold}
            end={end}
            {...immersive}
          />
          {activeSource?.kind === "资料库" && (
            <button className="soft" onClick={() => study(activeSource)}>
              <BookOpen />
              学习记录 {positionText(activeSource.position)}
            </button>
          )}
          <Checklist
            task={active}
            update={(changes) =>
              patch({
                items: d.items.map((t) =>
                  t.id === active.id
                    ? { ...t, ...changes, demo: undefined }
                    : t,
                ),
              })
            }
          />
          {active.note && <p>{active.note}</p>}
          {previous && (
            <div className="last-practice">
              <small>
                上次投入 · {date(previous.time)} · {duration(previous.sec)}
              </small>
              {previous.note && <p>{previous.note}</p>}
              {previous.more && previous.next && (
                <p>
                  <b>下一步</b> · {previous.next}
                </p>
              )}
            </div>
          )}
          <footer>
            <button
              onClick={() =>
                create("收件箱", { source: active.id, project: active.project })
              }
            >
              <Feather />
              闪念记录
            </button>
            <button onClick={() => show("放弃计时")}>放弃计时</button>
          </footer>
        </section>
      );
    if (page === "回顾" && inHistory)
      return (
        <ReviewHistory
          items={d.items}
          open={editor}
          back={() => showHistory(false)}
        />
      );
    if (page === "统计" || page === "回顾")
      return (
        <Review
          key={page + direction}
          data={d}
          initial={direction}
          review={page === "回顾"}
          diary={(day, hour) => {
            toast("");
            selectDiary({ day, hour });
            show("私人日记");
          }}
          history={() => showHistory(true)}
          compose={(scope) => {
            toast("");
            setReviewScope(scope);
            show("复盘草稿");
          }}
          period={period}
          range={range}
          now={now}
          edit={openPractice}
        />
      );
    if (page === "设置")
      return (
        <section>
          <div className="row guide-settings">
            <button className="soft" onClick={() => show("使用指南")}>
              使用指南
            </button>
            {(samples || empty) && (
              <button onClick={() => hideHint(!hintHidden)}>
                {hintHidden ? "恢复首页提示" : "收起首页提示"}
              </button>
            )}
          </div>
          {hosted && <ProfileSettings open={() => show("切换本机工作区")} />}
          <LockSettings />
          {controls.settings}
          <small>时光屿 · 开发预览（基于 v{appVersion}）</small>
          {androidAlerts}
          {signals.control}
          {hosted && (
            <div className="row">
              <button
                className="soft center-link"
                onClick={() => go("管理中心")}
              >
                <QrCode size={18} />
                管理中心与设备配对
              </button>
              <ExitButton open={requestExit} />
            </div>
          )}
          <div className="row">
            深色模式
            <button className="soft" onClick={() => patch({ dark: !d.dark })}>
              {d.dark ? "切换浅色" : "切换深色"}
            </button>
          </div>
          <small>当前存储 · {workspace.name} · 默认仅保存到本机</small>
          <button className="soft" onClick={() => go("回收站")}>
            <Trash2 />
            回收站与批量管理 · {d.trash?.length ?? 0}
          </button>
          <Attachments
            data={d}
            readSizes={workspace.originalSizes}
            save={save}
            open={editor}
            saved={d === persisted}
            automatic={auto.enabled}
            migrate={(items) => {
              rememberUndo(null);
              set(checkpoint(d, { ...d, items }, d.local?.sync));
            }}
          />
          <Transfer
            onBusy={transferWait}
            manageSync={manageSync}
            fresh={workspace.fresh && d === workspace.initial}
            initial={offer}
            consumed={() => offerUsed(null)}
            auto={auto}
            data={d}
            saved={d === persisted}
            apply={(next) => {
              rememberUndo(null);
              set(next);
              tick(Date.now());
              applyScene(defaults);
            }}
          />
          {samples && (
            <button className="soft" onClick={() => show("清除示例")}>
              清除示例
            </button>
          )}
          <button onClick={() => show("重置示例")}>
            <RotateCcw />
            恢复初始示例
          </button>
        </section>
      );
    if (page === "AI 助手")
      return (
        <section>
          <h2>
            <Sparkles />
            今天想推进什么？
          </h2>
          <p>输入一个关键词查找已有内容，或把一个想法拆成任务草稿。</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (ai.trim()) reply(ai.trim());
            }}
          >
            <input
              aria-label="输入想法"
              value={ai}
              placeholder="例如 桌面机器人"
              onChange={(e) => ask(e.target.value)}
            />
            <button className="primary">生成建议</button>
          </form>
          {answer && (
            <>
              <h3>相关内容</h3>
              {list(d.items.filter((i) => (i.title + i.note).includes(answer)))}
              <h3>行动建议 · 本地模板</h3>
              <p>先花 15 分钟列出「{answer}」的材料和已有资料。</p>
              <button
                className="soft"
                onClick={() =>
                  create("待办", {
                    title: "整理「" + answer + "」的现有资料",
                    min: 15,
                  })
                }
              >
                确认任务草稿
                <ArrowRight />
              </button>
            </>
          )}
        </section>
      );

    if (page === "日历")
      return (
        <PlanCalendar
          items={d.items}
          logs={d.logs}
          save={save}
          list={list}
          edit={openPractice}
          create={() => create("待办", { date: day })}
          day={day}
          pick={pick}
          today={today}
        />
      );
    if (page === "方向" || page === "任务池") {
      const isPool = page === "任务池";
      return (
        <div className="stack">
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              const name = String(
                new FormData(e.currentTarget).get("newName"),
              ).trim();
              if (!name || (isPool ? d.pools : d.dirs).includes(name)) {
                toast("请填写不重复的名称");
                return;
              }
              patch(
                isPool
                  ? { pools: [name, ...d.pools] }
                  : { dirs: [name, ...d.dirs] },
              );
              e.currentTarget.reset();
            }}
          >
            <input
              name="newName"
              aria-label="名称"
              placeholder={"新" + page + "名称"}
            />
            <button className="primary">添加</button>
          </form>
          {!isPool && (
            <div className="growth-grid">
              {d.dirs.map((dir) => (
                <DirectionCard
                  key={dir}
                  dir={dir}
                  data={d}
                  now={now}
                  list={list}
                  tasks={tasks.filter((t) => t.dir === dir)}
                  create={() =>
                    create("待办", { dir, pool: d.pools[0] || "", min: 30 })
                  }
                  open={() => viewRecords(dir, 0)}
                  edit={() => {
                    setGrowthDir(dir);
                    show("方向目标与成果");
                  }}
                />
              ))}
            </div>
          )}
          {isPool &&
            d.pools.map((s) => (
              <section key={s}>
                <header>
                  <h2>{s}</h2>
                  <button
                    title="添加任务"
                    onClick={() =>
                      create("待办", {
                        pool: s,
                        dir: d.dirs[0] || "",
                        min: 30,
                      })
                    }
                  >
                    <Plus />
                  </button>
                </header>
                {list(tasks.filter((t) => t.pool === s))}
              </section>
            ))}
        </div>
      );
    }
    if (page === "习惯")
      return (
        <Habits
          items={d.items}
          logs={d.logs}
          today={today}
          save={save}
          editor={editor}
          create={() => create("习惯")}
        />
      );
    if (page === "今天")
      return (
        <Today
          key={today}
          today={today}
          plan={plan}
          list={list}
          blocked={blocked}
          create={() => create("待办", { date: today })}
          save={save}
        />
      );
    if (page === "项目")
      return (
        <Projects
          activeProject={active?.project}
          items={d.items}
          tasks={tasks}
          logs={d.logs}
          list={list}
          editor={editor}
          create={create}
          save={save}
          begin={begin}
        />
      );
    if (page === "资料库" || page === "笔记")
      return (
        <Library
          study={study}
          searchTag={openSearch}
          collect={() => collect()}
          browse={browse}
          count={countConnections}
          key={page}
          kind={page}
          items={d.items}
          editor={editor}
          save={save}
          convert={convert}
        />
      );
    const kind = page as Kind;
    const base =
      kind === "待办"
        ? filter === "已跳过"
          ? allTasks.filter((t) => t.skipped)
          : filter === "全部"
            ? allTasks
            : tasks
        : kind === "收件箱"
          ? of(kind).filter((t) => !!t.archived === archived)
          : of(kind);
    const selected =
      kind === "收件箱" ? base.filter((i) => batch.includes(i.id)) : [];
    function review(mode: "批量整理" | "逐条整理") {
      toast("");
      enqueue(selected.length ? selected : base);
      show(mode);
    }
    return (
      <div className="stack">
        <header>
          <div className="inline">
            {kind === "待办" ? (
              [
                "全部",
                "待做",
                "待重排",
                "已逾期",
                "已完成",
                ...(allTasks.some((t) => t.skipped) || filter === "已跳过"
                  ? ["已跳过"]
                  : []),
              ].map((s) => (
                <button
                  key={s}
                  className={filter === s ? "soft" : ""}
                  onClick={() => filterBy(s)}
                >
                  {s}
                </button>
              ))
            ) : (
              <b>共 {base.length} 项</b>
            )}
          </div>
          {primary("新增" + (kind === "资料库" ? "资料" : kind), () =>
            create(kind),
          )}
        </header>
        {kind === "收件箱" && (
          <div className="inline inbox-actions">
            {!archived && (
              <button className="soft" onClick={() => bulk()}>
                <Layers />
                批量收件
              </button>
            )}
            {base.length > 0 && !archived && (
              <button className="soft" onClick={() => review("逐条整理")}>
                逐条整理
              </button>
            )}
            {!!base.length && (
              <button
                onClick={() =>
                  mark(
                    selected.length === base.length
                      ? []
                      : base.map((i) => i.id),
                  )
                }
              >
                {selected.length === base.length ? "取消全选" : "全选"}
              </button>
            )}
            {selected.length > 0 && (
              <>
                {!archived && (
                  <button
                    className="primary"
                    onClick={() => review("批量整理")}
                  >
                    分类 {selected.length} 项
                  </button>
                )}
                <button
                  className="soft"
                  onClick={() =>
                    fileInbox(
                      selected.map((original) => ({
                        original,
                        to: archived ? "移回" : "归档",
                      })),
                    )
                  }
                >
                  {archived ? "移回" : "归档"} {selected.length} 项
                </button>
              </>
            )}
            <button
              onClick={() => {
                archiveView(!archived);
                mark([]);
              }}
            >
              {archived ? "返回收件箱" : "已归档"}
            </button>
            {undo && (
              <button onClick={undoInbox}>
                <RotateCcw />
                撤销{undo.label}
              </button>
            )}
          </div>
        )}
        {["灵感", "愿望"].includes(kind) && base.length > 0 ? (
          <div className="deck">
            {base.map((item, i) => {
              const Mark = icons[kind];
              const linked = countConnections(item);
              return (
                <section key={item.id} className={"entry tone" + (i % 3)}>
                  <header>
                    <i>
                      <Mark />
                    </i>
                    <small>{item.created}</small>
                  </header>
                  <button className="title" onClick={() => editor(item)}>
                    <b>{item.title}</b>
                    <span>
                      {item.note ||
                        (item.files
                          ? item.files.length + " 个附件"
                          : "添加备注…")}
                    </span>
                  </button>
                  {!!item.tags?.length && (
                    <div className="inline">
                      {item.tags.map((tag) => (
                        <button
                          className="search-tag"
                          key={tag}
                          onClick={() => openSearch(tag)}
                        >
                          #{tag}
                        </button>
                      ))}
                    </div>
                  )}
                  <header>
                    <button
                      className="connection-trigger"
                      onClick={() => browse(item)}
                    >
                      关联 {linked} 项<ChevronRight size={14} />
                    </button>
                    <button onClick={() => convert(item, "项目")}>
                      建立项目
                    </button>
                    <button onClick={() => convert(item)}>
                      转为待办
                      <ArrowRight />
                    </button>
                  </header>
                </section>
              );
            })}
          </div>
        ) : (
          <section>
            {list(
              base.filter(
                (t) =>
                  filter === "全部" ||
                  filter === "已跳过" ||
                  (filter === "已逾期" || filter === "待重排"
                    ? filter === "待重排"
                      ? !t.done && !!t.date && t.date < today
                      : status(t, today) === filter
                    : t.done === (filter === "已完成")),
              ),
            )}
          </section>
        )}
      </div>
    );
  }
  const update = (a: Partial<Item>) => {
    if (msg) toast("");
    edit((old) => ({ ...old, ...a }));
  };
  const savedDraft = byId(draft.id);
  const dirty = React.useMemo(
    () =>
      filesBusy ||
      !savedDraft ||
      !same(draft.files, savedDraft.files) ||
      !same(
        { ...draft, files: undefined },
        { ...editableItem(savedDraft), files: undefined },
      ),
    [draft, savedDraft, filesBusy],
  );
  function form() {
    const source = draft.source ? byId(draft.source) : undefined;
    const linked = relatedItems(draft, d.items);
    const knowledge = draft.kind === "资料库" || draft.kind === "笔记";
    const first =
      draft.series && draft.series !== source?.id
        ? byId(draft.series)
        : undefined;
    function follow(i: Item) {
      if (dirty) {
        toast("请先保存修改");
        return;
      }
      editor(i);
    }
    const existing = savedDraft,
      isTask = draft.kind === "待办";
    if (existing?.skipped)
      return (
        <div className="stack">
          <h3>{existing.title}</h3>
          <strong>已跳过 · {existing.date}</strong>
          <small>{ruleLabel(existing)} · 本期未计入完成</small>
          {existing.note && <p>{existing.note}</p>}
          {existing.files && <FileList files={existing.files} />}
          <footer>
            <button
              type="button"
              aria-label="删除"
              onClick={() => show("删除条目")}
            >
              <Trash2 />
            </button>
            <button className="soft" onClick={close}>
              返回
            </button>
          </footer>
        </div>
      );
    const link = !existing && !source ? quickLink(draft) : undefined;
    const duplicate = link && duplicateOf(link, d.items);
    const similar =
      !existing && !link ? similarIdea(draft, d.items) : undefined;
    const otherActions =
      source && isTask && !existing
        ? tasks.filter((t) => t.source === source.id && !t.done)
        : [];
    const canStart =
      isTask && !!source && !existing && !timer && !blocked.has(draft.project);
    return (
      <form
        key={draft.id}
        onSubmit={(e) => {
          e.preventDefault();
          if (filesBusy) return;
          if (draft.tags && !validTags(draft.tags)) {
            toast("请检查标签数量和长度");
            return;
          }
          if (draft.kind === "资料库" && draft.url && !webUrl(draft.url)) {
            toast("请填写有效的 HTTP 或 HTTPS 链接");
            return;
          }
          const title =
            draft.title.trim() ||
            (draft.kind === "资料库" ? webUrl(draft.url) : "") ||
            draft.files?.[0]?.name;
          if (!title) {
            toast("请填写内容");
            return;
          }
          if (isTask && draft.cadence && !draft.date) {
            toast("周期任务需要计划日期");
            return;
          }
          if (!validHabit(draft)) {
            toast("请检查习惯目标和计量单位，单位请使用 1–10 个字符");
            return;
          }
          if (isTask && !validPlan(draft)) {
            toast("请检查周期日期、重复星期和间隔（1–365）");
            return;
          }
          if (isTask && draft.pool && (!draft.dir || !draft.min)) {
            toast("加入任务池需要方向与预计时长");
            return;
          }
          const item = { ...draft, title };
          if (knowledge) {
            item.category = item.category?.trim() || undefined;
            if (item.kind === "资料库")
              item.url = webUrl(item.url) || undefined;
            if (!item.links?.length) delete item.links;
          }
          const pendingStep = String(
            new FormData(e.currentTarget).get("newStep") || "",
          ).trim();
          if (isTask && existing && existing.date !== item.date)
            delete item.focused;
          if ((isTask || draft.kind === "项目") && pendingStep)
            item.steps = [
              ...(item.steps || []),
              { text: pendingStep, done: false },
            ];
          const startNow =
            (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
            "start";
          if (startNow && !canStart) {
            toast("当前无法开始专注，请先保存待办");
            return;
          }
          const original = draft.source && byId(draft.source);
          if (
            !existing &&
            original &&
            original.kind === "收件箱" &&
            (item.kind === "待办" || item.kind === "项目")
          ) {
            if (!fileInbox([{ original, to: item.kind }], item)) return;
          } else if (!save(item)) return;
          if (startNow) begin(item);
          reset();
        }}
      >
        {!existing && !draft.source && (
          <div className="capture-switch">
            <select
              aria-label="保存位置"
              disabled={filesBusy}
              value={draft.kind}
              onChange={(e) =>
                edit(
                  make(e.target.value as Kind, draft.title, {
                    note: draft.note,
                    tags: draft.tags,
                    id: draft.id,
                    image: draft.image,
                    files: draft.files,
                    project: ["待办", "笔记", "资料库"].includes(e.target.value)
                      ? draft.project
                      : "",
                  }),
                )
              }
            >
              {kinds.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            {draft.kind === "收件箱" &&
              !draft.files &&
              !filesBusy &&
              !draft.image &&
              !draft.project && (
                <button
                  type="button"
                  className="open-batch"
                  onClick={() =>
                    bulk(
                      [draft.title, draft.note].filter(Boolean).join("\n"),
                      draft.tags?.join(" "),
                      true,
                    )
                  }
                >
                  <Layers />
                  批量收件
                </button>
              )}
          </div>
        )}
        <label>
          标题或想法
          <input
            data-focus
            placeholder={draft.files?.[0]?.name || "写下想法或粘贴链接"}
            value={draft.title}
            onPaste={(e) => {
              if (
                existing ||
                draft.kind !== "收件箱" ||
                draft.source ||
                draft.title ||
                draft.note ||
                draft.tags?.length ||
                draft.files ||
                filesBusy ||
                draft.image ||
                draft.project
              )
                return;
              const pasted = pastedCapture(
                e.clipboardData.getData("text/plain"),
              );
              if (!pasted) return;
              e.preventDefault();
              if (pasted.batch) {
                if (
                  pasted.batch
                    .split("\n")
                    .every((line) => !line.trim() || parseLink(line))
                )
                  collect(pasted.batch);
                else bulk(pasted.batch, "", true);
              } else update({ title: pasted.title, note: pasted.note });
            }}
            onChange={(e) => update({ title: e.target.value })}
          />
        </label>
        {!existing && !draft.source && (
          <CaptureSuggestion
            key={draft.id}
            draft={draft}
            update={update}
            now={now}
            busy={filesBusy}
          />
        )}
        {link && !filesBusy && (
          <div className="capture-hint" data-new={!duplicate}>
            <b>
              {duplicate
                ? "已收藏 · " + duplicate.title
                : "识别到链接 · " + new URL(link.url).hostname}
            </b>
            <small>
              {duplicate
                ? "可在资料编辑器中核对并追加批注。"
                : "也可以直接存入资料库，保留批注和标签。"}
            </small>
            <button
              type="button"
              onClick={() => {
                if (draft.tags && !validTags(draft.tags)) {
                  toast("请检查标签数量和长度");
                  return;
                }
                if (duplicate) editor(link);
                else save(link);
              }}
            >
              {duplicate ? "核对重复资料" : "直接收藏"}
            </button>
          </div>
        )}
        {similar && (
          <div className="capture-hint">
            <b>
              已有同名{similar.kind} · {similar.title}
            </b>
            {similar.note && (
              <small>{noteText(similar.note).slice(0, 100)}</small>
            )}
            <small>继续保存会保留两份内容。</small>
          </div>
        )}
        {otherActions.length > 0 && (
          <div className="capture-hint">
            <b>原文已有 {otherActions.length} 条未完成待办</b>
            <small>
              {otherActions
                .slice(0, 3)
                .map((t) => t.title)
                .join("、")}
              。保存会新增一条。
            </small>
          </div>
        )}
        {draft.image && (
          <img
            src={draft.image}
            alt="分享的图片"
            style={{
              maxWidth: "100%",
              maxHeight: "40vh",
              objectFit: "contain",
            }}
          />
        )}
        {existing?.kind === "资料库" && (
          <button
            type="button"
            className="soft"
            onClick={() => (dirty ? toast("请先保存修改") : study(existing))}
          >
            <BookOpen />
            学习记录 {positionText(existing.position)}
            {existing.study ? " · 学习队列" : ""}
          </button>
        )}
        {knowledge && (
          <KnowledgeFields
            draft={draft}
            items={d.items}
            update={update}
            merge={(other) => {
              if (filesBusy || draft.files) return;
              const tags = parseTags(
                [...(other.tags ?? []), ...(draft.tags ?? [])].join(" "),
              );
              if (!validTags(tags)) {
                toast("合并后标签超出限制，请先调整");
                return;
              }
              save({
                ...editableItem(other),
                ...(tags.length ? { tags } : {}),
                note: [editableItem(other).note, draft.note.trim()]
                  .filter(Boolean)
                  .join("\n\n"),
              });
            }}
          />
        )}
        {draft.kind === "笔记" ? (
          <MarkdownNote
            draft={draft}
            onChange={(note) => update({ note })}
            preview={preview}
            toggle={showPreview}
            dirty={dirty || d !== persisted}
          />
        ) : (
          <label>
            {draft.kind === "资料库" ? "批注" : "备注"}
            <textarea
              rows={3}
              placeholder="补充细节、网址或下一步…"
              value={draft.note}
              onChange={(e) => update({ note: e.target.value })}
            />
          </label>
        )}
        {draft.kind === "习惯" && (
          <HabitFields task={draft} items={d.items} update={update} />
        )}
        <FileFields item={draft} update={update} onBusy={setFilesBusy} />
        {draft.kind === "待办" && draft.cadence && draft.files && (
          <small>附件保存在本期。后续待办可从来源或首期查看共用文件。</small>
        )}
        {first?.files && first.id !== draft.id && (
          <details className="triage-source">
            <summary>首期附件 · {first.files.length} 个</summary>
            <FileList files={first.files} />
          </details>
        )}
        <TagField
          item={draft}
          items={d.items}
          change={(tags) => update({ tags })}
        />
        {originalUrl(draft) && (
          <a target="_blank" rel="noreferrer" href={originalUrl(draft)}>
            打开原始链接 ↗
          </a>
        )}
        {source ? (
          <details className="triage-source">
            <summary>
              来源 · {source.kind} · {source.title}
              {source.files && " · " + source.files.length + " 个附件"}
            </summary>
            {source.kind === "资料库" &&
              (existing ? (
                <button
                  type="button"
                  className="soft"
                  onClick={() =>
                    dirty ? toast("请先保存修改") : study(source)
                  }
                >
                  学习记录 {positionText(source.position)}
                </button>
              ) : (
                <small>{positionText(source.position)}</small>
              ))}
            {source.files && <FileList files={source.files} />}
            {source.note && <p>{noteText(source.note).slice(0, 500)}</p>}
            {originalUrl(source) && (
              <a href={originalUrl(source)} target="_blank" rel="noreferrer">
                打开来源链接 ↗
              </a>
            )}
            {existing && (
              <button type="button" onClick={() => follow(source)}>
                查看来源
              </button>
            )}
            {source.image && <img src={source.image} alt="来源图片" />}
            <small>收集于 {source.created}</small>
          </details>
        ) : (
          draft.source && <small>来源已移除</small>
        )}
        {existing &&
          (countConnections(existing) > 0 ||
            d.logs.some((l) => l.tid === existing.id)) && (
            <button
              type="button"
              className="soft connection-trigger"
              onClick={() => {
                if (dirty) {
                  toast("请先保存修改");
                  return;
                }
                browse(existing);
              }}
            >
              浏览关联与实践
              <ChevronRight size={14} />
            </button>
          )}
        {linked.length > 0 && (
          <details className="triage-source">
            <summary>关联内容 · {linked.length} 项</summary>
            {linked.map((i) => (
              <button type="button" key={i.id} onClick={() => follow(i)}>
                {i.kind} · {i.title}
              </button>
            ))}
          </details>
        )}
        {isTask && (
          <>
            <div className="grid">
              <label>
                计划日期
                <input
                  type="date"
                  value={draft.date}
                  onChange={(e) =>
                    update({
                      date: e.target.value,
                      monthDay: draft.cycleBase ? draft.monthDay : undefined,
                    })
                  }
                />
              </label>
              <label>
                预计分钟
                <input
                  type="number"
                  min="0"
                  max="1440"
                  value={draft.min || ""}
                  onChange={(e) => update({ min: Number(e.target.value) })}
                />
              </label>
              <label>
                方向
                <select
                  value={draft.dir}
                  onChange={(e) => update({ dir: e.target.value })}
                >
                  <option value="">未分类</option>
                  {d.dirs.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label>
                任务池
                <select
                  value={draft.pool}
                  onChange={(e) => update({ pool: e.target.value })}
                >
                  <option value="">不参与抽取</option>
                  {d.pools.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label>
                所需精力
                <select
                  value={draft.energy}
                  onChange={(e) => update({ energy: +e.target.value })}
                >
                  {levels.map((l, i) => (
                    <option key={l} value={i + 1}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <DeviceChoices
              value={draft.devices ?? []}
              change={(x) => update({ devices: x.length ? x : undefined })}
            />
            <Planning
              task={draft}
              update={update}
              original={existing}
              skip={
                existing && !existing.done && timer?.id !== existing.id
                  ? (e) => {
                      if (
                        dirty ||
                        e.currentTarget.form
                          ?.querySelector<HTMLInputElement>(
                            'input[name="newStep"]',
                          )
                          ?.value.trim()
                      ) {
                        toast("请先保存或取消编辑，再跳过本次");
                        return;
                      }
                      const items = skipOccurrence(d.items, existing, date());
                      if (items === d.items || !allowFiles(items)) return;
                      patch({ items });
                      reset();
                      close();
                      toast("已跳过本次，下期 " + items[0].date);
                    }
                  : undefined
              }
            />
          </>
        )}
        {draft.kind === "项目" && (
          <ProjectFields project={draft} update={update} />
        )}
        {(isTask || draft.kind === "笔记" || draft.kind === "资料库") && (
          <label>
            所属项目
            <select
              value={draft.project}
              onChange={(e) => update({ project: e.target.value })}
            >
              <option value="">不关联项目</option>
              {of("项目").map((x) => (
                <option value={x.id} key={x.id}>
                  {x.title}
                </option>
              ))}
            </select>
          </label>
        )}
        {existing &&
          !isTask &&
          draft.kind !== "项目" &&
          draft.kind !== "习惯" && (
            <div className="inline">
              <button
                type="button"
                className="soft"
                disabled={filesBusy}
                onClick={() => convert(existing)}
              >
                转为待办
              </button>
              <button
                type="button"
                disabled={filesBusy}
                onClick={() => convert(existing, "项目")}
              >
                建立项目
              </button>
              {existing.kind === "收件箱" &&
                (["灵感", "资料库", "笔记", "愿望"] as const).map((to) => (
                  <button
                    type="button"
                    key={to}
                    disabled={filesBusy}
                    onClick={() => {
                      if (draft.tags && !validTags(draft.tags)) {
                        toast("请检查标签数量和长度");
                        return;
                      }
                      if (!draft.title.trim()) {
                        toast("请填写内容");
                        return;
                      }
                      if (to === "资料库" && duplicateOf(draft, d.items)) {
                        show("重复链接");
                        return;
                      }
                      fileInbox([
                        {
                          original: existing,
                          edited: { ...draft, title: draft.title.trim() },
                          to,
                        },
                      ]);
                    }}
                  >
                    移入{to}
                  </button>
                ))}
            </div>
          )}
        <footer>
          {existing &&
            existing.id !== timer?.id &&
            existing.id !== active?.project && (
              <button
                type="button"
                aria-label="删除"
                disabled={filesBusy}
                onClick={() => {
                  if (!same(editableItem(existing), draft)) {
                    toast("请先保存修改，再移入回收站");
                    return;
                  }
                  show("删除条目");
                }}
              >
                <Trash2 />
              </button>
            )}
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="primary" disabled={filesBusy}>
            保存
          </button>
          {canStart && (
            <button
              className="soft"
              type="submit"
              value="start"
              disabled={filesBusy}
            >
              <Play />
              保存并开始
            </button>
          )}
        </footer>
      </form>
    );
  }
  function cancelCapture() {
    if (captureFromEditor) {
      toast("");
      show("edit");
    } else close();
  }
  function panel() {
    if (modal === "私人日记")
      return (
        <PrivateDiary
          data={d}
          initialDay={diaryDate.day}
          hour={diaryDate.hour}
          guard={reviewGuard}
        />
      );
    if (modal === "复盘草稿" && reviewScope)
      return (
        <ReviewDraft
          data={d}
          scope={reviewScope}
          save={(note, action) => {
            if (save(note) && action) editor(action);
          }}
          close={close}
          guard={reviewGuard}
        />
      );
    if (hosted && modal === "切换本机工作区")
      return (
        <ProfileChooser
          protectedSpace={access.enabled}
          pending={auto.pending?.total}
          blocked={
            d.timer
              ? "请先结束或放弃计时，暂停中的计时也需处理。"
              : error || d !== persisted || workspace.pending()
                ? "请先完成本机保存，再切换工作区。"
                : transferBusy || managerBusy || transferring || auto.storing
                  ? "请等当前操作完成后再切换。"
                  : ""
          }
          lock={(busy) => {
            exitBusy.current = busy;
          }}
          close={close}
        />
      );
    if (hosted && modal === exitTitle)
      return (
        <BrowserExit
          data={d}
          auto={auto}
          waiting={transferBusy || managerBusy || transferring}
          lock={(busy) => {
            exitBusy.current = busy;
          }}
          close={close}
          finish={finishExit}
        />
      );
    if (modal === "批量收件")
      return (
        <BatchCapture
          draft={captureDraft}
          change={setCaptureDraft}
          items={d.items}
          close={cancelCapture}
          save={(rows) => {
            if (!rows.length) return;
            const items = [...rows, ...d.items];
            if (
              new Blob([JSON.stringify(snapshot({ ...d, items }))]).size >
              LIMIT - 1024
            ) {
              toast("工作区将超过 32 MiB，请减少勾选内容后重试。");
              return;
            }
            if (!allowFiles(items)) return;
            patch({ items });
            rememberUndo({
              before: [],
              after: [],
              created: rows,
              label: "批量收件",
            });
            mark([]);
            archiveView(false);
            setCaptureDraft(newCapture());
            close();
            toast("已存入收件箱 " + rows.length + " 条，可在收件箱撤销");
          }}
        />
      );

    if (modal === "快速收藏")
      return (
        <QuickCollect
          initial={pastedLinks}
          items={d.items}
          close={close}
          save={(rows) => {
            patch({ items: [...rows, ...d.items] });
            close();
            toast("已收藏 " + rows.length + " 份资料");
          }}
        />
      );
    if (modal === "学习记录" && origin) {
      return (
        <StudyView
          item={origin}
          dirs={d.dirs}
          pools={d.pools}
          changed={() => {
            studyDirty.current = true;
          }}
          close={cancelStudy}
          save={(item, mark) => {
            if (!same(byId(origin.id), origin)) {
              toast("资料已更新，请关闭后重新打开，避免覆盖修改。");
              return;
            }
            if (!save(item)) return;
            if (mark)
              editor({
                ...actionFor(item, "待办"),
                title: Array.from(mark.text.split("\n")[0])
                  .slice(0, 100)
                  .join(""),
                note: [positionText(mark.position), mark.text]
                  .filter(Boolean)
                  .join("\n"),
                dir: d.dirs.includes(item.study?.dir || "")
                  ? item.study?.dir || ""
                  : item.dir,
                min: item.study?.min || 15,
              });
          }}
        />
      );
    }
    if (modal === "关联浏览" && origin)
      return (
        <ConnectionBrowser
          data={d}
          graph={graph}
          root={origin}
          edit={editor}
          practice={openPractice}
          convert={convert}
          start={begin}
          blocked={blocked}
        />
      );
    if (planTrash && modal === planTrash.action)
      return (
        <TrashPreview
          plan={planTrash}
          current={d}
          close={close}
          apply={(next) => {
            set(next);
            reset();
            mark([]);
            rememberUndo(null);
            refreshTrash((v) => v + 1);
            toast(planTrash.action + " · " + planTrash.rows.length + " 项");
            close();
          }}
        />
      );
    if (modal === "重复链接")
      return (
        <>
          <p>
            已有「{duplicateOf(draft, d.items)?.title}
            」。是否保留原文，另外收藏一份？
          </p>
          <footer>
            <button onClick={() => show("edit")}>返回编辑</button>
            <button
              className="primary"
              onClick={() => {
                const original = byId(draft.id);
                if (original)
                  fileInbox([{ original, edited: draft, to: "资料库" }]);
              }}
            >
              另存一份
            </button>
          </footer>
        </>
      );
    if (modal === "方向目标与成果")
      return (
        <GrowthForm
          dir={growthDir}
          initial={d.growth?.find((g) => g.dir === growthDir)}
          close={close}
          save={(g) => {
            const rest = (d.growth || []).filter((x) => x.dir !== g.dir);
            const growth =
              g.target || g.next || g.outcomes.length ? [...rest, g] : rest;
            patch({ growth: growth.length ? growth : undefined });
            close();
            toast("已保存方向进展");
          }}
        />
      );
    if (modal === "清除示例") {
      const cleaned = clearSamples(d);
      return (
        <>
          <p>
            将移除 {d.items.length - cleaned.items.length} 个示例条目和{" "}
            {d.logs.length - cleaned.logs.length}{" "}
            条示例记录。保留个人记录、关联任务、方向目标、阶段成果、任务池和活动计时。
          </p>
          <small>
            仅处理带示例标记的数据。清除前会生成本机恢复点，替换上一次恢复点。
          </small>
          <footer>
            <button onClick={close}>取消</button>
            <button
              className="primary"
              onClick={() => {
                rememberUndo(null);
                set(checkpoint(d, cleaned, d.local?.sync));
                reset();
                close();
                toast("已清除示例");
              }}
            >
              确认清除
            </button>
          </footer>
        </>
      );
    }
    if (modal === "补记" || modal === "修正记录")
      return (
        <PracticeEditor
          data={d}
          tasks={tasks}
          original={editingLog}
          close={close}
          save={recordPractice}
          remove={(l) => recordPractice(l, true)}
        />
      );
    if (modal === "逐条整理" || modal === "批量整理")
      return (
        <InboxReview
          items={d.items}
          queue={queue}
          batch={modal === "批量整理"}
          commit={fileInbox}
          close={close}
        />
      );
    if (modal === "edit") return form();
    if (modal === "使用指南")
      return (
        <StartGuide
          capture={() => create("收件箱")}
          task={() => create("待办", { date: today })}
          review={() => go("回顾")}
          search={() => openSearch()}
          home={() => go("此刻")}
        />
      );
    if (modal === "快捷操作")
      return (
        <QuickActions
          actions={actions}
          run={runCommand}
          back={() => openSearch()}
        />
      );
    if (modal === "搜索")
      return (
        <SearchView
          initialQuery={initialQuery}
          quick={searchActions}
          showQuick={showSearchActions}
          data={d}
          today={today}
          recent={recent}
          open={(entry) =>
            "kind" in entry ? editor(entry) : openPractice(entry)
          }
          command={runCommand}
          actions={actions}
        />
      );
    if (modal === "结束专注")
      return (
        <>
          <p>
            {active?.title} · {duration(secs)}
          </p>
          <label>
            本次成果
            <textarea
              data-focus
              value={note}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <label>
            下次行动
            <input value={next} onChange={(e) => step(e.target.value)} />
          </label>
          <footer>
            <button className="soft" onClick={() => finish(false)}>
              本次完成
            </button>
            <button className="primary" onClick={() => finish(true)}>
              下次继续
            </button>
          </footer>
        </>
      );
    return (
      <>
        <p>
          {modal === "重置示例"
            ? "当前数据将替换为示例，保留此次重置前的本机副本。"
            : modal === "删除条目"
              ? "移除「" +
                draft.title +
                "」到本机回收站并解除关联，保留已保存的时间记录。下次同步时会从其他设备移除。"
              : "这段未保存的时间将被丢弃。"}
        </p>
        <footer>
          <button onClick={close}>取消</button>
          <button
            className="primary"
            onClick={() => {
              if (modal === "重置示例") {
                if (d.cache && Object.keys(d.cache.remote).length) {
                  toast(
                    "请先在「附件、图片与存储」取回所有原件，保留可恢复的本机副本。",
                  );
                  return;
                }
                auto.stop();
                rememberUndo(null);
                set(checkpoint(d, seed()));
                applyScene(defaults);
                go("此刻");
              }
              if (modal === "删除条目") {
                const saved = byId(draft.id);
                if (
                  !saved ||
                  !same(editableItem(saved), draft) ||
                  timer?.id === draft.id ||
                  active?.project === draft.id
                ) {
                  toast("条目已变化，请重新打开");
                  return;
                }
                set(recycle(d, [saved], []));
                rememberUndo(null);
                mark([]);
                toast("已移入本机回收站");
              }
              if (modal === "放弃计时") {
                patch({ timer: null });
                go("此刻");
              }
              close();
              reset();
            }}
          >
            确认
          </button>
        </footer>
      </>
    );
  }
  const PageIcon = icons[page];
  const content = (
    <div
      className={
        "app " +
        (mini ? "mini " : "") +
        (menu ? "open " : "") +
        (immersive.full ? "immersive " : "") +
        (timer ? "timing" : "")
      }
    >
      {menu && (
        <button
          aria-label="收起导航"
          className="veil"
          onClick={() => open(false)}
        />
      )}
      <aside>
        <button className="brand" onClick={() => go("此刻")} title="时光屿">
          <i>
            <Sunrise size={25} />
          </i>
          <b>时光屿</b>
          <small>TimeIsle</small>
        </button>
        <nav>
          {groups.map(([name, ...pages]) => (
            <div key={name}>
              {name && <small>{name}</small>}
              {pages.map(nav)}
            </div>
          ))}
          {nav("回收站")}
        </nav>
        {hosted && nav("管理中心")}
        {access.enabled && (
          <button
            type="button"
            className="nav"
            aria-label="锁定应用"
            title="立即锁定（Ctrl + Shift + L）"
            onClick={access.lock}
          >
            <LockKeyhole />
            <span>锁定应用</span>
          </button>
        )}
        {nav("设置")}
      </aside>
      <main aria-busy={persisted !== d}>
        <div className="top">
          <button
            className="collapse"
            aria-label="折叠导航"
            onClick={() => toggle(!mini)}
          >
            <PanelLeft />
          </button>
          <button className="hamb" aria-label="菜单" onClick={() => open(true)}>
            <Menu />
          </button>
          <b>
            {page}
            {hosted && profiles().length > 1 && (
              <bdi title={currentProfile().name} className="profile-indicator">
                {currentProfile().name}
              </bdi>
            )}
          </b>
          {controls.button}
          {auto.badge && (
            <button
              className="sync-badge"
              data-state={auto.badge}
              title={auto.warning || auto.detail}
              aria-label={"同步设置 · " + auto.badge}
              aria-description={
                auto.pending
                  ? auto.detail + " 本机变化 " + auto.pending.total + " 项"
                  : undefined
              }
              onClick={openSyncSettings}
            >
              {auto.badge === "离线" ? (
                <CloudOff size={15} />
              ) : (
                <Cloud size={15} />
              )}
              {auto.badge}
              {!!auto.pending?.total && (
                <span className="sync-count" aria-hidden="true">
                  {auto.pending.total > 99 ? "99+" : auto.pending.total}
                </span>
              )}
            </button>
          )}
          <button
            className="search"
            aria-label="搜索"
            title="搜索（Ctrl K）或快捷操作（?）"
            aria-keyshortcuts="Control+k Meta+k"
            onClick={() => openSearch()}
          >
            <Search />
            <span>搜索</span>
            <kbd>Ctrl K</kbd>
          </button>
          <button
            title="切换主题"
            aria-label="切换主题"
            onClick={() => patch({ dark: !d.dark })}
          >
            {d.dark ? <Sun /> : <Moon />}
          </button>
          <button className="primary" onClick={() => create("收件箱")}>
            <Plus />
            <span>快速记录</span>
          </button>
        </div>
        <article>
          {shares.notice && (
            <div role="alert" className="feedback">
              <span>{shares.notice}</span>
              {shares.confirming && shares.discard ? (
                <>
                  <span>将移除这一批暂存文件，原应用中的文件会保留。</span>
                  <button onClick={shares.cancel}>取消</button>
                  <button onClick={shares.discard}>确认放弃分享</button>
                </>
              ) : (
                <>
                  <button onClick={shares.retry}>重试收件</button>
                  {shares.discard && (
                    <button onClick={shares.discard}>放弃这次分享</button>
                  )}
                </>
              )}
            </div>
          )}
          {auto.warning && (
            <div role="alert" className="feedback">
              {auto.warning}{" "}
              <button onClick={openSyncSettings}>查看设置</button>
            </div>
          )}
          {page !== "此刻" && page !== "专注" && (
            <div className="heading">
              <h1 tabIndex={-1}>
                <PageIcon />
                {page}
              </h1>
              {intro[page] && <small>{intro[page]}</small>}
            </div>
          )}
          <Reminder
            items={alerts(tasks, now)}
            later={(t, minutes) => {
              const later = snooze(t, Date.now(), minutes);
              if (later === t) return;
              patch({ items: d.items.map((i) => (i.id === t.id ? later : i)) });
              toast("将在 " + reminderLabel(later) + " 提醒");
            }}
            edit={editor}
            clear={(t) =>
              patch({
                items: d.items.map((i) =>
                  i.id === t.id
                    ? { ...i, acknowledged: true, snoozedUntil: undefined }
                    : i,
                ),
              })
            }
          />
          {hosted && visited && (
            <div hidden={page !== "管理中心"}>
              <WebDevices
                key={JSON.stringify([
                  d.local?.sync?.endpoint,
                  d.local?.sync?.space,
                ])}
                boundSpace={d.local?.sync?.space}
                visible={
                  !access.locked && page === "管理中心" && modal !== exitTitle
                }
                exit={requestExit}
                onBusy={managerWait}
                openTrash={() => go("回收站")}
                auto={auto}
                linked={d.local?.sync?.endpoint}
                sync={(value) => {
                  go("设置");
                  fromManager(value);
                }}
              />
            </div>
          )}
          {body()}
        </article>
      </main>
      {timer && active && page !== "专注" && (
        <div className="bar">
          <button onClick={() => go("专注")}>
            <Watch />
            <span>{active.title}</span>{" "}
            {round?.finished ? round.status + " " : ""}
            {round?.display}
          </button>
          {!round?.finished && (
            <button aria-label={timer.start ? "暂停" : "继续"} onClick={hold}>
              {timer.start ? <Pause /> : <Play />}
            </button>
          )}
          <button aria-label="结束" onClick={end}>
            <Square />
          </button>
        </div>
      )}
      <div className="bottom">
        {nav("此刻")}
        {nav("今天")}
        <button
          className="primary"
          aria-label="快速添加"
          onClick={() => create("收件箱")}
        >
          <Plus />
        </button>
        {nav("收件箱")}
        <button className="nav" onClick={() => open(true)}>
          <Menu />
          更多
        </button>
      </div>
      {modal && (
        <Modal
          key={modal}
          title={
            modal === "edit"
              ? byId(draft.id)
                ? "编辑" + draft.kind
                : "快速记录"
              : modal === "搜索" && searchActions
                ? "快捷操作"
                : modal
          }
          close={
            modal === "批量收件"
              ? cancelCapture
              : modal === "学习记录"
                ? cancelStudy
                : close
          }
        >
          {panel()}
          {msg && <small role="status">{msg}</small>}
        </Modal>
      )}
      {((!modal && (msg || persisted !== d)) || error) && (
        <div className={error ? "toast save-failed" : "toast"} role="status">
          {error ? (
            <>
              {error}
              <button onClick={() => tryAgain((n) => n + 1)}>重试</button>
              <button
                onClick={() => {
                  if (missingBackupOriginals(d)) {
                    window.alert(
                      "仍有未下载的附件，无法导出完整备份。请保留当前窗口，先处理本机保存问题并重试。保存成功后，在设置中取回原件再导出。",
                    );
                    return;
                  }
                  if (
                    window.confirm(
                      "导出当前工作区（含尚未保存的修改）？JSON 含个人内容，未加密，不含回收站和登录信息。",
                    )
                  )
                    void downloadBackup(d).catch(() =>
                      window.alert(
                        "导出未完成。请保留当前页面，释放空间后再试。",
                      ),
                    );
                }}
              >
                导出当前修改
              </button>
            </>
          ) : persisted !== d ? (
            "正在保存到本机…"
          ) : (
            msg
          )}
        </div>
      )}
    </div>
  );
  return (
    <FileCacheProvider
      data={d}
      saved={d === persisted && !error}
      set={set}
      auto={auto}
      transfer={transfer}
    >
      {content}
    </FileCacheProvider>
  );
}
const root = createRoot(document.getElementById("root")!);
function WorkspaceSession({
  lease,
}: {
  lease: Awaited<ReturnType<typeof browserLease>>;
}) {
  const [screen, display] = useState<React.ReactNode>(null);
  useEffect(() => {
    connect(lease)
      .then((workspace) => display(<App workspace={workspace} />))
      .catch((err) => {
        console.error(
          "打开本地数据失败",
          err instanceof Error ? err.name : "StorageError",
        );
        display(<Recovery failure={err} />);
      });
  }, []);
  return screen;
}
async function start() {
  // Resolve the local namespace before the lock, vault or workspace can open.
  const lease = hosted ? await browserLease() : undefined;
  if (hosted) await prepareProfiles(lease);
  root.render(
    <AppAccess>
      <WorkspaceSession lease={lease} />
    </AppAccess>,
  );
}
void start().catch(() =>
  root.render(
    <div className="exit-receipt">
      <section role="alert">
        <h1>无法核对本机工作区</h1>
        <p>请检查站点存储权限，关闭其他时光屿页面后重试。未打开其他工作区。</p>
        <button className="primary" onClick={() => location.reload()}>
          重新检查
        </button>
      </section>
    </div>,
  ),
);
