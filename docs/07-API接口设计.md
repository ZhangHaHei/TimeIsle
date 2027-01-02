# 07 · API接口设计

[目录](../README.md) · 时光屿 TimeIsle · 需求基线 1

## 协议约定

当前客户端接入 GET 和 PUT /api/v1/workspace，以及同样鉴权的 GET /api/v1/workspace/revision。后者只返回 space 和 revision，用于检查变化。Bearer 设备令牌决定所属空间。GET 取得 space、revision、data。空空间版本为 0，data 为 null。PUT 发送相同结构与拟写入的完整内容，需要匹配空间及当前版本。相同内容不产生新版本。响应 401 表示令牌失效，409 需重新预览，413 表示请求、暂存或归档容量超限，422 表示结构错误。下方业务记录增量协议仍是目标设计。

客户端可发送 `Accept: application/vnd.timeisle.image-parts-v1+json`。工作区和单个历史版本的响应带 `parts: image-v1` 时，items 的 note 和 image 可以是文字与 {sha} 引用组成的数组。无标识时使用原始快照。请求和响应保留 space 与 revision。POST /api/v1/workspace/parts 以 action 指定 missing、stage 或 read，分别查询缺片、暂存分片、按已提交版本读取分片。上传后带同样的 parts 标记和清单 PUT 工作区。版本变化或分片缺失返回 409，需重新预览。

0.2 首批内嵌文件通过 `Accept: application/vnd.timeisle.file-parts-v1+json` 声明可读附件，服务返回 `X-TimeIsle-Files: 1`。缺少此响应头时客户端不会暂存或提交含文件的工作区。存储与单个历史快照均在条目上使用可选的 `files` 数组，每个元素含 `name` 和规范 Base64 的 `body`，无数据网址前缀。分片模式沿用 `parts: image-v1`，将每个 body 按 256 KiB 编码字符切分，替换成有序的 `{sha}` 数组。每个引用取回后校验，全部通过再应用快照。旧客户端访问含附件版本、向该版本写入或尝试提交附件时返回 426。未含附件的工作区继续接受旧请求。

0.2 第二批新增独立原件类型，客户端在同一 Accept 中追加 `application/vnd.timeisle.originals-v1+json`，服务声明 `X-TimeIsle-Originals: 1`。条目 files 中的独立引用包含 name、size 与 sha256，size 为正整数字节数，sha256 为原始字节的 64 位小写十六进制摘要。内嵌文件和新引用可以共存。

- 客户端把空间和版本号随请求发到 `POST /api/v1/workspace/parts`。checkFiles 按文件摘要查缺件，missingBlocks 按暂存分片摘要查缺片，均通过 hashes 列表传入，每批最多 2048 项。单个原件以 192 KiB 原始字节为一片，最后一片可更短。每片使用规范 Base64 编码，分片摘要取编码字符的 SHA-256。stage 沿用原上传接口。
- PUT 顶层可附 originals 对象，按缺失原件摘要列出有序分片摘要列表。服务校验引用、原件和快照，在同一事务中提交版本并清理用过的暂存。无效原件返回 422，版本变化或缺片返回 409，失败不发布任何新引用。
- readFile 传入 file 摘要与从零开始的 offset，按 768 KiB 对齐。返回 sha256、offset、size 与 Base64 的 body。只允许下载该空间所选版本引用的文件。预览先取回本机缺少的原件，摘要校验通过后才可应用。容量与回退见[服务端说明](../apps/server/README.md#小文件附件与图片传输)。

设备接口使用 POST /api/v1/devices/{action} 和 JSON 请求体，上限 2 KiB。原始令牌调用 create 生成三分钟邀请。新设备用 claim 提交 invite、label，取得待授权令牌和六位确认码。发起令牌调用 approve 提交 invite、code，或用 cancel 取消邀请。新设备以待授权令牌调用 poll，授权前无法访问工作区。原始令牌用 list 查看同空间已配对设备，revoke 按 id 撤销。403 表示无管理权限，409 表示确认码不匹配，410 表示邀请不可用。二维码只在 URL 片段携带一次性邀请。

以下是计划中的接口契约。所有路径以 /api/v1 为前缀，JSON 字段使用 snake_case，时间点带偏移，纯日期无时区。凭据放在 Authorization 请求头，服务端从登录身份派生 owner。列表用 limit（建议 50，最大 200）和 cursor，返回 items、next_cursor。版本冲突提供当前版本和可见的差异信息。修改带 Idempotency-Key，编辑带 If-Match 版本。相同键及内容重试返回原结果，键相同内容不同返回 409。

| 方法 | 路径 | 契约 |
|---|---|---|
| POST | /auth/sessions、/auth/refresh | 登录或轮换会话，绑定设备 |
| GET / DELETE | /devices、/devices/{id} | 查看活动设备或撤销 |
| GET / POST | /items | kind、q、tag、state 筛选；保存 title、body_md、url、privacy |
| PATCH / DELETE | /items/{id} | 修改允许字段或软删除，保留可恢复版本 |
| POST | /items/{id}/convert | target_kind、title、project_id；返回 source 和 target，对应 INBOX-002 |
| GET / POST | /tasks、/projects、/pools、/directions | 资源列表与创建。任务带 pool_ids、planned_day、estimated_min |
| PATCH | /tasks/{id} | 校验项目和池归属、状态、参与抽取条件 |
| POST | /tasks/{id}/complete、/tasks/{id}/restore | 返回状态和可能的新周期实例 |
| POST | /sessions | task_id、started_at、zone，冲突返回 active_session_id |
| POST | /sessions/{id}/pause、/resume、/finish、/discard | 后三项沿用相同会话前缀。计时版本控制状态机 |
| POST / PATCH | /records、/records/{id} | 补记或修正区间，重叠先返回冲突候选 |
| GET | /stats | from、until、zone、day_boundary、group_by；返回秒、次数、可查的 record_ids |
| POST / GET | /sync/push、/sync/pull | 批量操作回执；按游标增量拉取 |
| POST | /uploads、/uploads/{id}/complete | 预留上传和分片，核验大小、所有者、摘要后可引用 |
| GET / POST | /search、/ai/drafts、/ai/drafts/{id}/confirm | 返回获准来源、变更预览、确认结果 |
| POST | /imports/preview、/imports/{id}/apply、/exports | 预览、版本确认、异步导出 |
| POST | /trash/{id}/restore、/shares、/tokens | 恢复、授权和签发最小权限凭据 |

### 0.3 计划与习惯

新版客户端的 Accept 追加 `application/vnd.timeisle.plan-v1+json`。服务返回并跨域公开 `X-TimeIsle-Planning: 1`。当快照包含高级周期、跳过、单次例外、推迟提醒或习惯扩展时，旧客户端读取、写入或覆盖该版本均返回 426。新版客户端遇到未声明能力的服务时在上传前阻止提交含新字段的数据。原日、周、月和旧打卡工作区可继续按原协议同步。

| 字段 | 语义 |
|---|---|
| cadence、weekdays、intervalDays | 新增 weekdays、custom、interval。custom 指定不重复的 1–7，interval 指定 1–365 天 |
| cycleBase | 仅本次调整前的 date、due、remind，供下期恢复原日程 |
| skipped | 只在已跳过的周期实例保存 true，此时不能同时完成或正在计时 |
| snoozedUntil | 推迟后的 Unix 毫秒，只允许有提醒且未完成、未跳过、未确认的待办 |
| habit、habitEntries、habitPauses | 目标、按日期和单位区分的手记、休假起止毫秒。结束为 0 表示休假中。原有 checks 保留按天打卡 |

### 开发预览 · 扩展周期（T05c）

保留 plan-v1，客户端 Accept 同时声明 `application/vnd.timeisle.plan-v2+json`，服务通过跨域可读响应头 `X-TimeIsle-Plan-Extended: 1` 声明支持。仅根据能力判断，不能依赖预览包的 0.5.1 版本号。

- `cadence` 新增 `monthEnd` 和 `lastWeekday`。后者按周一至周五计算。
- `repeatEvery` 仅用于 `custom` 的周数和 `monthly`、`monthEnd`、`lastWeekday` 的月数。字段缺省表示 1，显式值为 2 至 365 的整数。旧周期可沿用原格式。
- 含任一扩展规则时，缺少能力的客户端读取、取历史或覆盖当前工作区会收到 426。新版客户端连接旧服务时在上传前阻止提交。未来日期预览在本机推算，不参与传输。

## 0.5 · 专注计时（A04b）

工作区沿用现有结构。正计时省略 `timer.focus`。倒计时和番茄钟使用以下对象，所有数值均为整数。

| 字段 | 含义 |
|---|---|
| `mode` | `countdown` 或 `pomodoro` |
| `minutes`、`rest` | 本轮专注 1–1440 分钟。倒计时休息固定为 0，番茄钟为 1–60 分钟 |
| `round`、`base` | 轮次从 1 开始，基准为本轮开始之前已累计的有效毫秒数，不能超过 `timer.ms` |
| `overtime` | 仅允许倒计时带 `true`，表示归零后继续计入。自动暂停省略此字段 |
| `finishedAt` | 仅在自动暂停到点时填写 UTC 时间戳毫秒数。此时 `timer.start` 为 0，最后一个有效段存在时其结束时间必须一致 |

自动暂停的累计目标为 `base + minutes × 60000`。结算时用运行段开始时间加尚缺的毫秒数，延迟刷新不会延长跨度。休息剩余时间由完成时刻推算，不写入有效段。切换方式、设备接力、进入下一轮均保留会话的任务和最初开始时间。结束后按既有日志协议写入。

客户端在原有 `Accept` 列表附加 `application/vnd.timeisle.focus-v1+json`，服务响应 `X-TimeIsle-Focus: 1` 并向浏览器暴露此头。未声明能力的客户端不能读取或覆盖带专注字段的版本，含历史详情，返回 426。新版客户端在未获服务声明时阻止上传带专注字段的快照。非法模式、范围或时段返回 422。

## 示例 · 保存一次续做

```http
POST /api/v1/sessions/{id}/finish
Content-Type: application/json
If-Match: "4"
Idempotency-Key: example-piano-finish-1

{"ended_at":"2026-12-18T20:23:00+08:00","result":"continue","note":"右手已顺","next_step":"第二小节左手"}
```

```json
{"state":"saved","seconds":1080,"segments":2,"practice_count":1,"version":5,"task_state":"todo"}
```

先前区间 20:00–20:10、20:15–20:23，服务端据此计算。第二台设备用另一个键结束已完成会话，返回已有结果和冲突提示，不创建新记录。

错误对象含 code、message、request_id、retryable、details。400/422 提示修正，401 暂停队列等待重新认证，403 停止对应动作，409/412 进入冲突处理，413 提示份额限制，429 按 Retry-After，网络失败与 5xx 退避重试。

---

下一篇 [离线同步与冲突处理](08-离线同步与冲突处理.md)
