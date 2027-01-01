import { fold } from "./tags";

const actions = [
  ["快速记录", "写入收件箱", "想法 快记 capture inbox"],
  ["新增待办", "先写下一个行动", "任务 todo task"],
  ["新增笔记", "编辑 Markdown", "写作 note md"],
  ["快速收藏", "保存文字或链接", "网址 链接 bookmark link"],
  ["批量收件", "粘贴多条内容", "批量导入 网址 收件箱"],
  ["新增灵感", "记下一条灵感", "点子 idea"],
  ["补记", "记录已投入的时间", "补录 实践 时间记录"],
  ["私人日记", "打开本机日记本", "日记 加密 diary"],
  ["写周报", "本周复盘草稿", "回顾 复盘 周总结"],
  ["写月报", "本月复盘草稿", "回顾 复盘 月总结"],
  ["历史复盘", "浏览复盘日历", "历史 周报 月报 时间轴"],
  ["使用指南", "了解常用操作", "上手 教程 帮助 help"],
] as const;

const pageKeywords: Record<string, string> = {
  此刻: "首页 抽取 任务池",
  管理中心: "设备 配对 二维码",
  设置: "同步 备份 附件 导出 偏好",
  资料库: "阅读 学习队列 文件",
  统计: "时间 投入",
  今天: "今日 计划 重点",
};

export type ActionName = (typeof actions)[number][0];
type Command =
  | { type: "action"; name: ActionName; hint: string; keywords: string }
  | { type: "page"; name: string; hint: string; keywords: string };

export function commandsFor(
  pages: readonly string[],
  activeTimer: boolean,
  hosted: boolean,
) {
  const list: Command[] = actions.map(([name, hint, keywords]) => ({
    type: "action",
    name,
    hint,
    keywords,
  }));
  if (activeTimer)
    list.unshift({
      type: "page",
      name: "专注",
      hint: "返回当前计时器",
      keywords: "计时 暂停 继续 timer",
    });
  for (const name of [
    ...pages,
    ...(hosted ? ["管理中心"] : []),
    "回收站",
    "设置",
  ]) {
    list.push({
      type: "page",
      name,
      hint: "前往" + name,
      keywords: pageKeywords[name] ?? "",
    });
  }
  return list;
}

export function commandMatches(list: Command[], query: string) {
  const text = fold(query).trim();
  if (!text) return list;
  const words = text.split(/\s+/);
  const rank = (item: Command) =>
    fold(item.name) === text ? 0 : fold(item.name).includes(text) ? 1 : 2;
  return list
    .filter((item) => {
      const haystack = fold([item.name, item.hint, item.keywords].join(" "));
      return words.every((word) => haystack.includes(word));
    })
    .sort((a, b) => rank(a) - rank(b));
}
export type { Command };
