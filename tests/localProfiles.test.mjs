import assert from "node:assert/strict";
import test from "node:test";
import {
  parseDirectory,
  selectProfile,
  profileKey,
} from "../apps/client/src/localProfiles.ts";
import { seed } from "../apps/client/src/model.ts";
import { reconcile, incompatible, exchange } from "../apps/client/src/sync.ts";

test("P04f 默认资料沿用旧位置，不按外部名称选择数据库，创建与切换不改启动指针", () => {
  const old = parseDirectory(undefined);
  assert.equal(profileKey("timeisle"), "timeisle");
  const next = selectProfile(old, { name: "  Project  " });
  assert.equal(next.profiles[1].name, "Project");
  assert.notEqual(next.active, "Project");
  assert.equal(parseDirectory(next).active, next.active);
  assert.equal(old.active, "default");
  assert.equal(old.profiles.length, 1);
  assert.equal(selectProfile(next, { id: "default" }).active, "default");
  for (const name of [
    "",
    " ",
    "默认工作区",
    "Ｐｒｏｊｅｃｔ",
    "Project\u202e",
    "X".repeat(37),
  ])
    assert.throws(() => selectProfile(next, { name }));
  for (const id of ["", "not-present", next.active])
    assert.throws(() => selectProfile(next, { id }));
});
test("P04f 损坏的本机目录不能回退到默认账号", () => {
  const p = selectProfile(parseDirectory(undefined), { name: "A" });
  for (const raw of [
    null,
    {},
    [],
    { active: "default", profiles: [] },
    { ...p, active: "other" },
    { ...p, profiles: [...p.profiles, p.profiles[1]] },
    { ...p, profiles: [p.profiles[0], { id: "../timeisle", name: "Z" }] },
  ])
    assert.throws(() => parseDirectory(raw));
});
test("扩展周期在不支持的服务前阻止上传，修改间隔与另一端改期必须核对", async () => {
  const task = {
    ...seed().items[0],
    kind: "待办",
    date: "2027-01-04",
    repeat: false,
    cadence: "custom",
    weekdays: [1],
    repeatEvery: 2,
  };
  const base = { ...seed(), items: [task], logs: [], timer: null };
  const head = {
    schema: 2,
    planningSupported: true,
    studySupported: true,
    filesSupported: true,
    tagsSupported: true,
    originalsSupported: true,
  };
  assert.ok(incompatible(base, head));
  assert.equal(
    incompatible(base, { ...head, extendedPlanningSupported: true }),
    false,
  );
  await assert.rejects(
    exchange("https://example.invalid", "fixture", {
      ...head,
      data: base,
      space: "one",
      revision: 1,
    }),
    /已阻止上传/,
  );
  const left = { ...base, items: [{ ...task, repeatEvery: 3 }] },
    right = { ...base, items: [{ ...task, date: "2027-01-05" }] };
  const { conflicts } = reconcile(left, right, base);
  assert.equal(conflicts.length, 1);
  assert.match(conflicts[0].local, /周期倍数/);
  assert.deepEqual(
    reconcile(left, right, base, { [conflicts[0].key]: "remote" }).data.items,
    right.items,
  );
});
