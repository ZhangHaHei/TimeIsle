import type { ItemFile } from "./files";

export const kinds = [
  "收件箱",
  "灵感",
  "资料库",
  "笔记",
  "待办",
  "项目",
  "愿望",
  "习惯",
] as const;
export type Kind = (typeof kinds)[number];
export const stages = ["构思", "准备", "进行", "完成", "放弃", "归档"] as const;
export const devices = [
  "手机",
  "电脑",
  "平板",
  "耳机",
  "相机",
  "乐器",
] as const;
export type Device = (typeof devices)[number];
export type HabitPlan = {
  metric: "days" | "count" | "minutes" | "quantity";
  period: "day" | "week" | "month";
  target: number;
  unit: string;
  task: string;
};
export type HabitEntry = {
  day: string;
  metric: Exclude<HabitPlan["metric"], "days">;
  unit: string;
  value: number;
};
export type ReadingPosition = {
  unit: "page" | "chapter" | "episode" | "time";
  value: number;
  total: number;
};
export type StudyMark = {
  id: string;
  at: number;
  text: string;
  position?: ReadingPosition;
  type: "note" | "question" | "resolved";
};
export type ReadingCopy = { id: string; at: number; text: string };
export type StudyPlan = {
  recommend: boolean;
  pool: string;
  dir: string;
  min: number;
};
export type Item = {
  id: string;
  title: string;
  kind: Kind;
  note: string;
  date: string;
  min: number;
  dir: string;
  pool: string;
  done: boolean;
  completedAt?: number;
  repeat: boolean;
  energy: number;
  devices?: Device[];
  project: string;
  focused?: boolean;
  watched?: boolean;
  stage?: (typeof stages)[number];
  paused?: boolean;
  resumeWhen?: string;
  goal?: string;
  nextTask?: string;
  progressMode?: "tasks" | "amount" | "notes";
  amount?: number;
  target?: number;
  priority?: 0 | 1 | 2;
  due?: string;
  cadence?:
    | "daily"
    | "weekly"
    | "monthly"
    | "weekdays"
    | "custom"
    | "interval"
    | "monthEnd"
    | "lastWeekday";
  // Multiples of a selected week or month. Omit for the legacy one-period rhythm.
  repeatEvery?: number;
  weekdays?: number[];
  intervalDays?: number;
  // Original schedule for subsequent occurrences after a one-time change.
  cycleBase?: { date: string; due: string; remind: string };
  skipped?: boolean;
  snoozedUntil?: number;
  series?: string;
  monthDay?: number;
  steps?: { text: string; done: boolean }[];
  archived?: boolean;
  acknowledged?: boolean;
  remind?: string;
  source?: string;
  url?: string;
  category?: string;
  tags?: string[];
  reading?: boolean;
  position?: ReadingPosition;
  study?: StudyPlan;
  studyMarks?: StudyMark[];
  readingCopies?: ReadingCopy[];
  links?: string[];
  demo?: boolean;
  image?: string;
  files?: ItemFile[];
  checks?: string[];
  habit?: HabitPlan;
  habitEntries?: HabitEntry[];
  habitPauses?: Span[];
  created: string;
};
export type Span = { start: number; end: number };
export type Log = {
  spans?: Span[];
  manual?: boolean;
  savedAt?: number;
  id: string;
  tid: string;
  project?: string;
  projectTitle?: string;
  title: string;
  dir: string;
  time: number;
  sec: number;
  note: string;
  next: string;
  more: boolean;
  demo?: boolean;
};
export type FocusRound = {
  mode: "countdown" | "pomodoro";
  minutes: number;
  rest: number;
  round: number;
  base: number;
  finishedAt?: number;
  overtime?: true;
};
export type Timer = {
  focus?: FocusRound;
  spans?: Span[];
  id: string;
  begin: number;
  start: number;
  ms: number;
};
export type Outcome = { id: string; day: string; text: string };
export type Growth = {
  dir: string;
  target?: number;
  next: string;
  outcomes: Outcome[];
};
export type Snapshot = {
  growth?: Growth[];
  items: Item[];
  logs: Log[];
  timer: Timer | null;
  dark: boolean;
  pools: string[];
  dirs: string[];
};
export type SyncPoint = {
  endpoint: string;
  space: string;
  revision: number;
  base: Snapshot;
};
export type Relation = { from: string; to: string; kind: "project" | "links" };
export type Deleted = { key: string; at: number; remote: boolean } & (
  { item: Item; relations: Relation[] } | { log: Log }
);
export type Data = Snapshot & {
  trash?: Deleted[];
  // Device-only. Each remote original retains the revision that can serve it.
  cache?: { onDemand: boolean; remote: Record<string, number> };
  local?: { recovery: Snapshot; savedAt: number; sync?: SyncPoint };
};
export const uid = () => crypto.randomUUID();
export const pad = (n: number) => String(n).padStart(2, "0");
export function date(t = Date.now()) {
  const d = new Date(t);
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
}
export function add(day: string, n: number) {
  const d = new Date(day + "T12:00:00");
  d.setDate(d.getDate() + n);
  return date(+d);
}
export const duration = (s: number) =>
  s < 60
    ? s + "秒"
    : (s >= 3600 ? Math.floor(s / 3600) + "小时" : "") +
      (s % 3600 >= 60 ? Math.floor((s % 3600) / 60) + "分" : "");
export const clock = (s: number) =>
  [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(pad).join(":");
// One limit for display, session snapshots, backups and overlap checks.
export const targetMs = (f: FocusRound) => f.base + f.minutes * 60000;
export const activeEnd = (t: Timer, now: number) =>
  t.focus && !t.focus.overtime && t.start
    ? Math.min(now, t.start + (targetMs(t.focus) - t.ms))
    : now;
export const elapsed = (t: Timer, now: number) =>
  t.ms + (t.start ? Math.max(0, activeEnd(t, now) - t.start) : 0);
export function pause(t: Timer, now: number): Timer {
  if (!t.start) return t;
  const end = activeEnd(t, now),
    ms = elapsed(t, now);
  return {
    ...t,
    start: 0,
    ms,
    ...(t.focus && !t.focus.overtime && ms === targetMs(t.focus)
      ? { focus: { ...t.focus, finishedAt: end } }
      : {}),
    ...(t.spans && end > t.start
      ? { spans: [...t.spans, { start: t.start, end }] }
      : {}),
  };
}
export const make = (
  kind: Kind,
  title = "",
  extra: Partial<Item> = {},
): Item => ({
  id: uid(),
  title,
  kind,
  note: "",
  date: "",
  dir: "",
  pool: "",
  min: 0,
  done: false,
  repeat: false,
  energy: 1,
  project: "",
  created: date(),
  ...extra,
});
export function draw(options: Item[], seen: string[], rng = Math.random) {
  let rest = options.filter((t) => !seen.includes(t.id));
  if (!rest.length)
    rest =
      options.length > 1
        ? options.filter((t) => t.id !== seen.at(-1))
        : options;
  const choose = <T>(a: T[]) => a[Math.floor(rng() * a.length)];
  const dir = choose([...new Set(rest.map((t) => t.dir))]);
  return choose(rest.filter((t) => t.dir === dir));
}
export function eligible(
  items: Item[],
  min: number,
  pool: string,
  energy: number,
  available?: readonly Device[],
  suggestions: Item[] = [],
) {
  return [
    ...items.filter((t) => t.kind === "待办"),
    ...suggestions.filter((t) => t.kind === "资料库" && t.study?.recommend),
  ].filter(
    (t) =>
      !t.done &&
      !t.skipped &&
      t.pool &&
      t.min > 0 &&
      (!min || t.min <= min) &&
      (!pool || pool === t.pool) &&
      t.energy <= energy &&
      (available === undefined ||
        !t.devices?.length ||
        t.devices.every((x) => available.includes(x))),
  );
}
export function seed(): Data {
  const today = date(),
    yesterday = add(today, -1);
  const pools = ["下班放松", "周末项目", "学习充电"];
  const dirs = [
    "钢琴",
    "Godot",
    "读书",
    "PCB",
    "木工雕刻",
    "剪视频",
    "硬件",
    "理财量化",
    "健身",
    "做饭",
    "考证",
  ];
  const robot = make("项目", "桌面机器人", {
    note: "用 ESP32 做一个会显示天气的小伙伴。",
  });
  const game = make("项目", "像素咖啡馆", {
    note: "完成游戏第一个可玩的场景。",
  });
  const song = make("待办", "慢练《诀别书》前两小节", {
    dir: "钢琴",
    repeat: true,
    min: 20,
    pool: pools[0],
    energy: 2,
  });
  const godot = make("待办", "调整角色移动手感", {
    dir: "Godot",
    min: 30,
    pool: pools[1],
    project: game.id,
    energy: 2,
  });
  const read = make("待办", "读完《芯片战争》第三章", {
    dir: "读书",
    min: 15,
    pool: pools[0],
    date: today,
    done: true,
    completedAt: Date.now(),
  });
  const board = make("待办", "绘制电源原理图", {
    dir: "PCB",
    min: 60,
    pool: pools[1],
    date: today,
    project: robot.id,
    energy: 3,
  });
  const logs = [
    {
      tid: song.id,
      title: song.title,
      dir: song.dir,
      sec: 1080,
      note: "右手已顺",
      next: "从第二小节左手开始",
      more: true,
    },
    {
      tid: godot.id,
      title: godot.title,
      dir: "Godot",
      sec: 2220,
      note: "已完成基础移动",
      next: "调整跳跃时的加速度",
      more: true,
    },
    {
      tid: read.id,
      title: read.title,
      dir: "读书",
      sec: 1800,
      note: "做了三条读书笔记",
      next: "",
      more: false,
    },
  ].map((l, i) => ({
    ...l,
    id: uid(),
    time: +new Date(
      today + "T" + (i + 8).toString().padStart(2, "0") + ":00:00",
    ),
  }));
  const items = [
    song,
    godot,
    board,
    make("待办", "整理周末拍摄的素材", {
      date: today,
      min: 15,
      dir: "剪视频",
      pool: pools[0],
    }),
    read,
    make("待办", "看一节 ESP32 教程", { dir: "硬件", min: 15, pool: pools[2] }),
    make("待办", "取快递", { date: add(today, 1) }),
    robot,
    game,
    make("灵感", "做一个像素风天气时钟", {
      note: "让桌面上的小岛跟着窗外的天气变化，下雨时小屋亮起暖光。",
      created: add(today, -126),
    }),
    make("灵感", "给木制键盘加一排快捷键", {
      note: "试试胡桃木和黄铜旋钮的组合。",
      created: yesterday,
    }),
    make("收件箱", "墨水屏桌面日历的外壳草图"),
    make("收件箱", "试试用延时摄影记录木工过程"),
    make("收件箱", "https://godotengine.org/"),
    make("资料库", "Godot 官方文档", {
      note: "https://docs.godotengine.org/zh-cn/stable/",
    }),
    make("资料库", "ESP-IDF 开发指南", { note: "https://docs.espressif.com/" }),
    make("笔记", "钢琴练习笔记", {
      note: "## 左右手配合\n\n先分手慢练，再试着合拍。\n- 左手保持节奏\n- 右手注意连贯",
    }),
    make("愿望", "做一张实木书桌"),
    make("习惯", "睡前读书 20 分钟"),
    make("习惯", "练琴 15 分钟"),
  ];
  return {
    items: items.map((i) => ({ ...i, demo: true })),
    pools,
    dirs,
    logs: logs.map((l) => ({ ...l, demo: true })),
    dark: false,
    timer: null,
  };
}
