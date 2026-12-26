function time(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    Number.isFinite(new Date(value).getTime())
  );
}

export function readReport(raw: string) {
  try {
    const r = JSON.parse(raw);
    if (
      r?.type !== "reminder" ||
      !time(r.next) ||
      !time(r.due) ||
      !time(r.submitted) ||
      (r.due === 0) !== (r.submitted === 0) ||
      r.submitted < r.due ||
      typeof r.channelBlocked !== "boolean" ||
      typeof r.channelSettings !== "boolean"
    )
      return null;
    return {
      next: r.next,
      due: r.due,
      submitted: r.submitted,
      channelBlocked: r.channelBlocked as boolean,
      channelSettings: r.channelSettings as boolean,
    };
  } catch {
    return null;
  }
}

export function reminderTime(ms: number) {
  return new Date(ms).toLocaleString("zh-CN", { hour12: false });
}
