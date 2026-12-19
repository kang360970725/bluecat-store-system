# Data Collection Service Boundary

## 2026-12-18 交班商品明细

手动查日报仅走 Bridge 读取接口。班次同步发现已交班门店后，后台经 `POST /bridge/bluecat/v1/tasks/sync` 提交 handover_products，使用现有 products 任务权限。限定外部门店及上海当天，键包含日期、门店、交班时刻和重试时点。停采门店由采集端拒绝，已关闭、筹备中、映射不符的门店由门店端跳过。

仅交班日报对 `GET /bridge/bluecat/v1/products/sales` 增加 `handover=true`。范围末日可由采集端提供临时明细，记录 handoverSnapshot 的 through、sourceHash 及 ruleVersion。已结束自然日的正式明细就绪后取代临时版本。自然日、周、月及财务数据继续读取原口径。门店系统不连接采集端数据库，不调用其内部采集状态管理接口。

## 2026-12-17 硬件报价接口退役

门店应用不再请求硬件报价或触发刷新。DATAN 已停止自动采集，原刷新接口鉴权后返回 410，历史只读快照保留。

Last updated: 2026-10-10

## Repository ownership

- Business system: `kang360970725/bluecat-store-system-v2`.
- Collection service: `kang360970725/DATAN-platform`.
- Current collector integration branch: `dev`.

The repositories have independent dependencies, databases, release cycles, CI, secrets, and production processes.

The business-system repository must not reference or contain `DATAN-platform` through a Git submodule, subtree, vendored copy, deployment directory, package dependency, or runtime checkout. Developers clone the repositories as siblings when both are needed locally; production deploys and rolls them back independently.

## Responsibility split

`DATAN-platform` owns:

- third-party login, QR login, cookies, browser storage state, and session health;
- Playwright/API collection and scheduling;
- immutable/versioned raw source records;
- normalization needed to expose a stable Bridge contract;
- the collection database and collection operations dashboard.

`bluecat-store-system-v2` owns:

- external-store to business-store mappings;
- pulling versioned Bridge responses;
- idempotent business snapshots and facts;
- business classifications, permissions, finance, payroll, and user-facing operations;
- data freshness and synchronization-health presentation.

## Integration contract

The business system calls the collector over a private network. The current Bridge endpoints are:

- `GET /bridge/bluecat/v1/stores`
- `GET /bridge/bluecat/v1/revenue/settled?date=YYYY-MM-DD`
- `GET /bridge/bluecat/v1/shifts?start=YYYY-MM-DD&end=YYYY-MM-DD`
- `GET /bridge/bluecat/v1/ota/daily?date=YYYY-MM-DD`
- `GET /bridge/bluecat/v1/ota/redemptions?date=YYYY-MM-DD`
- `GET /bridge/bluecat/v1/ota/products`
- `GET /bridge/bluecat/v1/revenue/live?date=YYYY-MM-DD`
- `GET /bridge/bluecat/v1/recharge/flows?...`
- `GET /bridge/bluecat/v1/products/categories?...`
- `GET /bridge/bluecat/v1/products/catalog?...`
- `GET /bridge/bluecat/v1/products/sales?...`
- `GET /bridge/bluecat/v1/session/status`
- `POST /bridge/bluecat/v1/tasks/sync`

No Store runtime code may call unversioned Bridge, `/tasks/*`, `/v2/x-manager/*`, collector authentication endpoints, or collector database tables. Read and task-control tokens are separate secrets. Task requests carry request ID, idempotency key and operator identity; DATAN persists status, counts and errors and rejects same-scope concurrency.

Bridge consumers must upsert by stable business identity and must never accumulate repeated responses blindly.

The Bridge `v1` path is the current integration contract version, not the removed legacy Store business implementation. OTA product catalog and recharge bill-flow capability still return explicit warnings until their source collectors exist; values are never fabricated.

### Offline recharge amount bins

DATAN feature commit `1246560` defines authenticated, read-only `GET /bridge/bluecat/v1/recharge/amount-bins?externalStoreId=…&start=YYYY-MM-DD&end=YYYY-MM-DD`. Responses contain complete daily confirmed-counter amount bins, integer `principalFen`, transaction counts, source/rule version references and explicit date coverage. Check `missingDays` and `unknownChannelDays`; a captured day with zero bins is a valid zero. Sum all daily bins by principal amount before taking a period top five. Store report reads use persisted results and never trigger collection. The producer was released first on December 9, 2026, then the Store weekly and monthly consumer. Incomplete coverage withholds the ranked rows. The existing persisted-report read path does not invoke the Bridge.

## Mapping migration and rollback

Migration `20261011110000_consolidate_external_store_mappings` first records all legacy external IDs as V2 candidates, copies only resolvable confirmed mappings into `V2DataSourceConnection` without overwriting existing V2 bindings, then renames the old table to `legacy_store_external_mappings_archive`. Unmatched, closed-store, duplicate, or otherwise conflicting rows remain reviewable and are not auto-bound. Rollback is code rollback plus renaming the archive table back; production execution requires a separate approval and verified backup.

## Change protocol

1. Make collection implementation changes in `DATAN-platform`.
2. For breaking response changes, introduce a versioned endpoint or maintain backward compatibility.
3. Update the collector contract and fixtures first.
4. Update this repository's client, shared types, mapping, and regression checks in a separate PR.
5. Deploy the backward-compatible producer before the consumer; remove old contract support only after both sides are verified.

## Security boundary

Never copy collector `.env` files, credentials, cookies, signed parameters, storage state, database files, raw employee/customer data, virtual environments, or browser profiles into this repository. Exchange production configuration only through an approved secure channel.

## Local development

Developers clone the repositories as siblings and start them independently. The business system points its Bridge base URL to the local collector, normally `http://127.0.0.1:8001`.

### Verified new-member attribution

The authenticated read endpoint is `GET /bridge/bluecat/v1/operations/member-attribution?externalStoreId=…&start=YYYY-MM-DD&end=YYYY-MM-DD`. It returns only per-store natural-day aggregates for at most 63 inclusive Shanghai dates. Coverage describes days with a saved snapshot. Each row includes the opening cohort start, verified first visits, confirmed first online recharges, unknown and failed verification counts, counts for confirmed online recharges without a verified product, product counts and a rule version/source hash. No member identity or raw record is transferred. Store daily reports use the matching date; period rankings aggregate by platform and external product ID, apply existing brush-product configuration and require coverage for every date. The preceding historical snapshot path remains separate.

### Store area layout and rates

The staged authenticated `GET /bridge/bluecat/v1/stores/machine-layout?externalStoreId=…` returns the requested store's configured areas, machine numbers and the projected base hourly and discount package rate calendars. Machine numbers are opaque strings with their leading zeroes retained. Area pricing records store their original capture timestamp separately and missing coverage is explicit. A detailed refresh uses the existing task-control contract with module `machine_layout`. Store hardware assignments are local operational data and never enter the Bridge or the separate hardware procurement database.

### Dining insights (local)

GET /bridge/bluecat/v1/operations/dining-attribution uses externalStoreId, start and end (inclusive, up to 31 days). The authenticated Store API validates the store, dates, rule dining-session-v1 and count reconciliation, then projects only aggregate fields. The independent producer matches on store, terminal, unique active session and consistent masked card. No account keys are exchanged. Repeated purchases use distinct payment dates and may span one overnight visit. Sales and session coverage count dates with records. Missing dates do not establish zero activity.

GET /bridge/bluecat/v1/operations/guest-replay uses externalStoreId and at (Shanghai local minute, YYYY-MM-DDTHH:mm, yesterday or earlier). Only mode=replay and ruleVersion=guest-replay-v1 are accepted. The Store API checks store scope and projects allowlisted seat, area, elapsed minutes and anonymous 30-day summaries. No raw session, masked card, encrypted key or contact fields are exposed. Missing or overlapping identities have no profile. Missing seats are not evidence of vacancy. Real-time integration remains pending.

GET /bridge/bluecat/v1/operations/seat-insights accepts externalStoreId, start, end within 63 inclusive Shanghai calendar days. seat-v1 provides machine-level counts, food and drink lines, first-payment delay, top products, coverage and an audit hash. Store joins these aggregates to usage-analytics by normalized machine number after store and date checks. No member identifiers cross the boundary. Occupancy and effective fee remain sourced from usage-analytics. Session counts group by start date, exclude staff and include completed sessions only. Repeat, regular and preferred count unique member accounts with at least two dates, three dates and three dates plus at least half the account's store starts respectively. Recommendation thresholds are initial heuristics and do not change financial or attendance rules.

### 单店每日时段分析

管理服务在校验经营查看权限和门店范围后，通过只读 Bridge 调用 `GET /bridge/bluecat/v1/operations/usage-window`。参数为 externalStoreId、start、end、begin、finish。日期包含首尾，最多 63 天。时刻为北京时间零点后的分钟数，起止不同，左闭右开，结束早于开始代表次日。

契约 1.0，规则 usage-window-v1。DATAN 返回范围、来源摘要、时段内开始上机的去重账号数、逐日及逐机位聚合，不传会员标识。相同机位重叠时间取并集。管理服务核对范围和总量，使用原 usage-analytics 的机位清单补齐空闲机位，按门店、日期和时刻缓存 30 分钟。缺失来源日期时隐藏周期上座率，不以全天数据替代时段数据。

Weekly hardware prices: authenticated GET /bridge/bluecat/v1/hardware/quotes (contractVersion 1.0). Read-only 13-week window of dated CNY references, asking medians and tested-unit buyback quotes. DATAN retains original evidence. Store inserts immutable hardware snapshots by Shanghai week and source, validates currency/version/dates and uses quoted dates for freshness.

Hardware workflow: GET /bridge/bluecat/v1/hardware/observations includes NEW references from existing weekly evidence and latest successful refresh versions. POST /bridge/bluecat/v1/hardware/refresh is a task-control call per allowed source with operator, request and idempotency IDs. Store keeps captured revisions, only counts the latest successful version per source/week, and isolates NEW indications from used-price and buyback medians.

### 上机完整性（2026-12-18）

保持 v1 与 contractVersion 1.0。DATAN 先发布 surf-integrity-v1。usage-analytics 的 totals、dailyTraffic 添加 recordedHours 和 occupiedSeconds，usageHours 为机位占用并集。quality 增加 ruleVersion、sourceHash、sourceRows、sourceValidHours、duplicateRows、hoursBasis、overCapacity、capacityBasis、pricingEligible。report-source 保持 usage.hours 为归属日完整会话时长，新增 usageAudit 记录来源摘要、排除前时长、重复行、异常时长计数及用途限制。Store 在生成报表时保留本期和上期审计摘要。未部署新生产方时不得据旧响应推断定价资格。使用原有权限和闭店排除范围，客户标识和原始采集行不进入 Store。

### 团购商品汇总（2026-12-18）

Bridge v1 report-source 增加 ota.byProduct。每项含 platform、externalProductId、productName、channel、packageType、count、amountCents。按核销去重及标题过滤后汇总，分为单位，不含订单和顾客标识。Store 核对两类的笔数及分值后按本店标记过滤。存在待排除商品且来源缺少必要商品汇总时停止生成，避免发布未经核对的金额。

2026-12-19 交班商品查询可附带 refunds 数组，按原单、退单及商品明细识别重叠快照，使用成功时间归班。退款证据来自 DATAN Bridge v1，缺失时沿用原核对规则。

2026-12-19 交班商品晨间快照携带 externalCategoryId。日报按同店当月销售过滤分类处理，旧快照允许按同店名称和一致过滤状态识别。

2026-12-19 机位布局 v1 的区域新增可空 isRoom 与 roomRates。仅明确标记为包间才消费整间日历，rates 仍为单机日历。
