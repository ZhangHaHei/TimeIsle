import { RetrySync, SyncConflict, SyncRevoked } from "./sync";

export function retryPlan(error: unknown, attempt: number, reconnect = false) {
  let reason: string;
  if (error instanceof RetrySync) {
    reason = {
      changed: "其他设备刚更新了工作区，下次会先核对最新版本。",
      limited: "请求较频繁，请等候自动重试。",
      busy: "同步服务暂时不可用，本机修改已保留。",
    }[error.reason];
  } else if (error instanceof DOMException && error.name === "TimeoutError") {
    reason = "服务器响应超时，重试时会先检查上次提交是否成功。";
  } else if (error instanceof TypeError || error instanceof DOMException) {
    reason = "无法连接同步服务，请检查网络和服务器地址。";
  } else return null;
  const delay = reconnect
    ? 100
    : Math.min(60000, 2000 * 2 ** Math.min(5, attempt - 1));
  return { reason, delay, attempt, nextAt: Date.now() + delay };
}

export function recoveryHint(error: unknown) {
  if (error instanceof SyncRevoked)
    return "授权已失效。请在网页管理中心重新生成配对码，再用「扫码加入」或填写有效的设备令牌。";
  if (error instanceof SyncConflict)
    return "请先预览同步，逐项核对冲突。确认前不会自动上传。";
  return error instanceof Error && error.message
    ? error.message
    : "请检查当前服务器地址与工作区，再预览同步。";
}
