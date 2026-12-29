import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) =>
  readFileSync(new URL("../" + path, import.meta.url), "utf8");
test("TASK-018 网页、依赖锁、桌面及移动包和同步服务使用同一发布版本", () => {
  const { version } = JSON.parse(read("package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[""].version, version);
  const dir = "apps/client/src-tauri/";
  assert.equal(JSON.parse(read(dir + "tauri.conf.json")).version, version);
  for (const file of ["Cargo.toml", "Cargo.lock"]) {
    assert.equal(
      read(dir + file).match(
        /^name = "timeisle"\r?\nversion = "([^"]+)"/m,
      )?.[1],
      version,
      file,
    );
  }
  assert.equal(
    read("apps/server/workspace.py").match(
      /response.headers\["X-TimeIsle-Version"\] = "([^"]+)"/,
    )?.[1],
    version,
  );
});
