import assert from "node:assert/strict";
import test from "node:test";
import { makeLock, verifyLock } from "../apps/client/src/appLock.ts";
test("P04e 独立本机验证记录可识别正确密码，拒绝过短、错误和异常记录", async () => {
  const password = "本地测试密码-2027";
  await assert.rejects(() => makeLock("short"), /8 至/);
  await assert.rejects(() => makeLock(" ".repeat(10)), /8 至/);
  const first = await makeLock(password);
  const other = await makeLock(password);
  assert.notEqual(first, other);
  assert.ok(!first.includes(password));
  await verifyLock(first, password);
  await assert.rejects(() => verifyLock(first, "错误的应用密码01"), /不正确/);
  for (const raw of [
    "",
    "null",
    "[]",
    JSON.stringify({ ...JSON.parse(first), version: 2 }),
    JSON.stringify({ ...JSON.parse(first), salt: [1] }),
  ])
    await assert.rejects(() => verifyLock(raw, password), /记录不可用/);
});
