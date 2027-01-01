import { BookOpen, ChevronRight, X } from "lucide-react";
import "./gettingStarted.css";

export function StartHint({
  samples,
  empty,
  guide,
  clear,
  hide,
  task,
}: {
  samples: boolean;
  empty: boolean;
  guide: () => void;
  clear: () => void;
  hide: () => void;
  task: () => void;
}) {
  if (!samples && !empty) return null;
  return (
    <div className="start-hint" role="region" aria-label="开始使用">
      <button className="start-guide-link" onClick={guide}>
        <BookOpen />
        开始使用
        <ChevronRight size={15} />
      </button>
      <span>
        {samples ? "示例也会计入统计。" : "有想法？也可以先记入收件箱。"}
      </span>
      <button className="soft" onClick={samples ? clear : task}>
        {samples ? "清除示例" : "创建首个待办"}
      </button>
      <button aria-label="收起使用提示" title="收起使用提示" onClick={hide}>
        <X />
      </button>
    </div>
  );
}

export function StartGuide({
  capture,
  task,
  review,
  search,
  home,
}: {
  capture: () => void;
  task: () => void;
  review: () => void;
  search: () => void;
  home: () => void;
}) {
  return (
    <ol className="start-guide">
      <li>
        <b>先记下一个想法</b>
        <p>在首页点「记下此刻的想法」，写一句话存进收件箱，稍后再整理。</p>
        <button className="soft" onClick={capture}>
          试试收件
        </button>
      </li>
      <li>
        <b>给自己留一件小事</b>
        <p>比如写下「读两页书」，填上预计用时。收件箱里的想法也能转为待办。</p>
        <button className="soft" onClick={task}>
          写个待办
        </button>
      </li>
      <li>
        <b>选一件事，中断后接着做</b>
        <p>
          在「此刻」选时长，点「帮我选一件事」。结束专注时选「下次继续」，下回从「接着上次」继续。
        </p>
        <button className="soft" onClick={home}>
          去选任务
        </button>
      </li>
      <li>
        <b>找回记过的内容</b>
        <p>
          点顶部的搜索图标，或按 <kbd>Ctrl K</kbd>
          ，输入关键词查找待办、资料和笔记。
        </p>
        <button className="soft" onClick={search}>
          试试搜索
        </button>
      </li>
      <li>
        <b>看看这一周做了什么</b>
        <p>在「回顾」里查看投入和进展，点「写周报」记下下一步。</p>
        <button className="soft" onClick={review}>
          去看回顾
        </button>
      </li>
    </ol>
  );
}
