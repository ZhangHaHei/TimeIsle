import assert from "node:assert/strict";
import test from "node:test";
import {
  addFiles,
  originalBlob,
  fileInventory,
  fileSize,
  validFiles,
} from "../apps/client/src/files.ts";

const limit = 4 * 1024 * 1024;
const row = (name, content = "ok") => ({
  name,
  body: Buffer.from(content).toString("base64"),
});

test("支持的原件保留原始字节及名称，文件类型不依赖浏览器报告", async () => {
  for (const [name, content] of [
    ["资料.PDF", "%PDF-1.7"],
    ["笔记.Md", "中文\n# 我的小世界"],
    ["备忘.txt", "x"],
    ["图片.PNG", Buffer.from("89504e470d0a1a0a", "hex")],
    ["照片.jpg", Buffer.from("ffd8ff", "hex")],
    ["相册.jpeg", Buffer.from("ffd8ff", "hex")],
    ["截屏.webp", "RIFF1234WEBP"],
    ...["docx", "xlsx", "pptx"].map((ext) => ["课件." + ext, "PK\x03\x04"]),
  ]) {
    const file = new File([content], name, {
      type: "application/octet-stream",
    });
    const { files } = await addFiles([], [file]);
    assert.equal(files[0].name, name);
    assert.equal(files[0].body, undefined);
    assert.deepEqual(
      Buffer.from(await (await originalBlob(files)).arrayBuffer()),
      Buffer.from(content),
    );
    assert.equal(fileSize(files[0]), file.size);
    assert.ok(validFiles(files), name);
  }
});

test("拒绝路径、控制字符、保留设备名、非法扩展名及超长主名", () => {
  for (const name of [
    ".pdf",
    ".txt",
    "... .md",
    " .. .txt",
    "a",
    "a.",
    "a.txt ",
    " a.txt",
    "a.txt\n",
    "a\0.txt",
    "a\u0085.txt",
    "a\u061c.txt",
    "b\u2067.txt",
    "x\u202e.txt",
    "x\ufeff.txt",
    "a\ud800.md",
    "../x.txt",
    "a\\b.txt",
    "a:b.txt",
    "x?.txt",
    "x*.txt",
    "a|b.txt",
    'a".txt',
    "<x>.txt",
    "con.txt",
    "prn.old.txt",
    "AUX .txt",
    "Nul \u3000.x.txt",
    "com¹.txt",
    "LPT2.txt",
    "lpt³.txt",
    "conin$.txt",
    "CONOUT$.txt",
    "插件.exe",
    "x.html",
    "字".repeat(117) + ".txt",
  ])
    assert.equal(validFiles([row(name)]), false, name);
  for (const name of [
    ".说明.txt",
    "concrete.txt",
    "COM10.txt",
    "📎".repeat(116) + ".txt",
  ])
    assert.ok(validFiles([row(name)]), name);
});

test("拒绝损坏的编码、无效文件头、非纯文本及额外字段", async () => {
  const sample = row("a.txt");
  for (const value of [
    undefined,
    null,
    [],
    [null],
    [0],
    [sample, sample],
    [row("x.txt"), sample],
    [{ ...sample, path: "../" }],
    [{ name: 42, body: "YQ==" }],
    [{ ...sample, body: [] }],
    ...[
      "",
      "YQ",
      "YR==",
      "YQ====",
      "YQ==\n",
      "Y Q==",
      "!!!!",
      "data:text/plain;base64,YQ==",
    ].map((body) => [{ ...sample, body }]),
  ])
    assert.equal(validFiles(value), false);
  for (const [name, content] of [
    ["坏.txt", ""],
    ["坏.txt", "x\0x"],
    ["坏.md", Uint8Array.of(255)],
    ["坏.png", "PNG"],
    ["坏.pdf", "%PDF"],
    ["坏.webp", "RIFFWEBP"],
    ["坏.jpg", "jpg"],
    ["坏.docx", "PK"],
    ["坏.txt.exe", "MZ"],
  ]) {
    assert.equal(validFiles([row(name, content)]), false, name);
    await assert.rejects(addFiles([], [new File([content], name)]));
  }
});

test("旧附件上限 4 MiB，新附件上限 64 MiB，拒绝读取不完整的文件", async () => {
  const name = "上限.txt";
  const bytes = Buffer.alloc(limit, 97);
  const { files } = await addFiles([], [new File([bytes], name)]);
  assert.ok(validFiles(files));
  assert.equal(fileSize(files[0]), limit);
  assert.equal(validFiles([row(name, Buffer.alloc(limit + 1, 97))]), false);
  assert.equal(
    (await addFiles([], [new File([bytes, "x"], name)])).files[0].size,
    limit + 1,
  );
  await assert.rejects(
    addFiles([], [{ size: 64 * 1024 * 1024 + 1, name }]),
    /64 MiB/,
  );
  await assert.rejects(
    addFiles(
      [],
      [{ name, size: 1, arrayBuffer: async () => new ArrayBuffer(0) }],
    ),
    /不完整/,
  );
  await assert.rejects(
    addFiles(
      [],
      [
        {
          name,
          size: 1,
          arrayBuffer: async () => {
            throw Error("denied");
          },
        },
      ],
    ),
    /权限/,
  );
});

test("按内容跳过重复，允许同名不同内容，混入无效文件或超出 8 个时保留已有草稿", async () => {
  const original = Object.freeze([row("原件.txt", "1")]);
  const batch = [
    new File(["1"], "改名.txt"),
    new File(["2"], "原件.txt"),
    new File(["2"], "重复.txt"),
  ];
  const { files, skipped } = await addFiles(original, batch);
  assert.equal(skipped, 2);
  assert.equal(files.length, 2);
  assert.equal(files[0], original[0]);
  assert.equal(await (await originalBlob([files[1]])).text(), "2");
  assert.ok(validFiles(files));
  await assert.rejects(
    addFiles(original, [...batch, new File(["文本"], "伪装.pdf")]),
    /扩展名/,
  );
  assert.deepEqual(original, [row("原件.txt", "1")]);
  const eight = Array.from(
    { length: 8 },
    (_, i) => new File(["x" + i], i + ".txt"),
  );
  const full = (await addFiles([], eight)).files;
  assert.ok(validFiles(full));
  assert.equal(validFiles([...full, ...original]), false);
  await assert.rejects(addFiles(original, eight), /每条最多/);
  await assert.rejects(addFiles([], [...eight, eight[0]]), /每次最多/);
});

test("附件清单按原件大小排序，同内容仅计一次大小并保留每个来源和原名", () => {
  const a = { id: "a", files: [row("短.txt", "1"), row("长.md", "中文")] };
  const b = { id: "b", files: [row("副本.txt", "中文")] };
  const { rows, count, size } = fileInventory([a, { id: "empty" }, b]);
  assert.equal(count, 2);
  assert.equal(size, 7);
  assert.deepEqual(
    rows.map(({ owner, file }) => [owner.id, file.name]),
    [
      ["a", "长.md"],
      ["b", "副本.txt"],
      ["a", "短.txt"],
    ],
  );
});

import { localCache, originalChanges } from "../apps/client/src/files.ts";
import { statusOf } from "../apps/client/src/attachmentCenter.ts";
import { withRemoteFiles } from "../apps/client/src/sync.ts";
import { seed, make } from "../apps/client/src/model.ts";
import { snapshot, checkpoint } from "../apps/client/src/backup.ts";
import { decode } from "../apps/client/src/validate.ts";

test("按需下载只排除已确认的本机副本，回收站共享引用，重新添加相同内容恢复离线存储", async () => {
  const { files } = await addFiles([], [new File(["sample"], "例子.txt")]);
  const key = files[0].sha256;
  const item = make("收件箱", "例子", { files: structuredClone(files) });
  const base = snapshot({ ...seed(), items: [item] });
  const point = {
    base,
    space: "test",
    endpoint: "https://example.org",
    revision: 2,
  };
  const data = checkpoint(
    { ...seed(), cache: { onDemand: true, remote: {} } },
    base,
    point,
  );
  const cloud = withRemoteFiles(data, {
    revision: 2,
    deferred: [key],
    data: base,
  });
  assert.equal(
    statusOf(item.files[0], undefined, new Map(), true, cloud.cache.remote),
    "未下载",
  );
  assert.equal(statusOf(item.files[0], undefined, new Map(), true), "缺件");
  assert.deepEqual(originalChanges(cloud).keep, []);
  assert.equal(snapshot(cloud).cache, undefined);
  const trashed = { ...cloud, items: [], local: undefined, trash: [{ item }] };
  assert.deepEqual(localCache(trashed).cache.remote, { [key]: 2 });
  assert.deepEqual(localCache({ ...trashed, trash: [] }).cache.remote, {});
  const readded = localCache({ ...cloud, items: [{ ...item, files }] });
  assert.deepEqual(readded.cache.remote, {});
  assert.deepEqual(originalChanges(readded).keep, [key]);
  assert.equal(originalChanges(readded).writes.size, 1);
});
test("拒绝没有同步空间的未下载标记", () => {
  const data = {
    ...seed(),
    cache: { onDemand: true, remote: { ["a".repeat(64)]: 1 } },
  };
  assert.throws(() => decode(JSON.stringify(data)), /缓存/);
});
