# 共享车辆取还车工作台 · محطة السيارات المشتركة

面向共享车辆站点的**中文 / 阿拉伯语（RTL）取还车工作台**，使用 **React 18 + TypeScript + Vite 6** 交付，纯前端、可重建、可容器化一键启动。

业务闭环：

1. **顾客核对（手机端 390×844）**：在手机上逐项核对两辆车的**车辆编号、钥匙柜号、押金、使用费**（两车费用并列），支持按 A/B 交错顺序核对；选择字体入口后生成**核对确认单**并打印，交给站员。
2. **站员交接**：凭回执编号选择顾客确认单，登记每辆车的**钥匙交付、钥匙标签、五项车况检查（正常/异常/不适用）与损伤备注**。
3. **调度员放行**：复核金额与车况记录，填写闸口与备注后**放行**或**驳回**。
4. **异站还车接收与实际转位（本题新增）**：A 站调度员从 **30 条异站还车待办**打开一单，打开 **B 站位图**查看停车目标位与**临时缓冲区**的**真实占用**；查图往返三次期间所选空位可能被其他车抢占，**确认前强制拉取最新车位状态**、提交时再做原子校验，绝不拿旧空位确认；确认后执行**实际转位**（缓冲区腾空、目标位真实占车、车辆可借站由 A 翻转为 B），并校验**原站 A 不可再借该车**。位图 / 办理 / 确认 / 历史均为独立 hash 路由，可后退（保留说明与焦点，≤300ms 恢复）、可收藏书签直开另一条单（≤1.3s 可办）、可刷新恢复。

数据保存在浏览器 `localStorage`（含两条种子演示回执），无需后端与数据库。

---

## 技术栈

- React 18 + TypeScript（strict）+ Vite 6（生产构建单包，JS gzip ≈ 68 KB、CSS gzip ≈ 5.4 KB）
- 零运行时 UI/路由依赖：视图状态机 + Context + `localStorage`
- 阿拉伯字体自托管（`public/fonts/`，woff2）：
  - 备用字体 **Noto Sans Arabic**（400/700，阿拉伯文子集，覆盖页面全部 46 个阿语字符）
  - 细节字体 **Noto Kufi Arabic**（400/700，晚到加载；字体 cmap 含 1030 个当前页未使用的阿拉伯区块字符）
- 验证：Node + Playwright（复用环境预装 `playwright@1.65.1` 与缓存的 Chromium 1255 headless-shell）
  - `scripts/verify.mjs`：CDP 模拟 390×844 / 3 Mbps / 120 ms RTT 冷开，中阿双语 + 字体布局 + 顾客→站员→调度全链路（47 项断言）；
  - `scripts/verify-cross.mjs`：CDP 施加 **100 ms 往返延迟**的 Chromium，编排 30 待办 → 开单 → B 位图往返三次（含查图抢位）→ 书签直开另一条 → 刷新恢复 → 确认前最新车位闸门 → 实际转位 → 原站 A 冻结借车（59 项断言，产出 `reports/cross-verification-report.*` 与 `cross-*.png`）。
- 容器：多阶段 `Dockerfile`（node:22-alpine 构建 + 运行）+ `docker-compose.yml`

## 目录结构

```
.
├── index.html                 # 首帧前确定 lang/dir（?lang= 优先），防 RTL 闪烁
├── vite.config.ts
├── tsconfig.json
├── server.mjs                 # 零依赖生产静态服务器（gzip/MIME/健康检查/SPA 回退），容器 CMD
├── Dockerfile / docker-compose.yml / .dockerignore
├── .npmrc                     # npmmirror 镜像源
├── public/
│   ├── favicon.svg
│   └── fonts/                 # 4 个自托管阿拉伯 woff2（备用×2、细节×2）
├── scripts/
│   ├── verify.mjs             # 冷启动性能 + 双语 + 全链路 + 字体/布局审计 E2E（47 项）
│   ├── verify-cross.mjs       # 异站还车 100ms RTT 编排 E2E（59 项：往返/书签/刷新/抢位/转位/原站冻结）
│   └── font-audit.py          # 字体 cmap 覆盖与“页外字符”证据（fontTools）
├── reports/                   # 验证产物（报告 JSON/MD、回执 JSON/PDF、截图、字体覆盖 JSON、cross-* 证据）
└── src/
    ├── main.tsx / App.tsx / styles.css
    ├── types.ts
    ├── i18n/strings.ts        # 中阿词典、车况/字段元数据
    ├── data/seed.ts           # 两辆车数据、测试账号、种子回执
    ├── state/store.tsx        # Lang/Session/Store 三个 Provider 与工作流状态机
    ├── lib/audit.ts           # ResourceTiming 资源量 + CTA 矩形采样 + 双入口审计报告
    ├── lib/fonts.ts           # 备用字体即时加载 / 细节字体延迟调度与等待
    ├── cross/                 # 【本题新增】异站还车接收与实际转位
    │   ├── types.ts           # 站点/槽位/车辆/30 单/转位记录/草稿/时序类型
    │   ├── seed.ts            # A/B 站槽位图（A 18 槽；B 24 目标位 + 30 缓冲区）、30 单、4 条历史
    │   ├── engine.ts          # 权威状态 + 100ms 往返延迟服务层 + 抢位注入 + 原子转位 + 借车守卫 + window.__CROSS__
    │   ├── drafts.ts          # 按单号持久化的说明/目标位草稿（后退/刷新/书签恢复）
    │   ├── router.ts          # 零依赖 hash 路由（order/map/confirm/history 独立可开、可收藏）
    │   ├── crossStrings.ts    # 跨站模块中阿文案
    │   ├── useCross.ts        # useSyncExternalStore 订阅与翻译 hooks
    │   ├── CrossWorkbench.tsx # 工作台外壳：标签页 + 统计 + 队列/视图布局 + 登录闸门
    │   ├── CrossQueue.tsx / CrossOverview.tsx
    │   ├── OrderView.tsx      # 办理单：说明（焦点恢复）、目标态、原站校验入口
    │   ├── MapView.tsx        # B 站位图：真实占用/选择/抢位冲突/最新同步计时
    │   ├── ConfirmView.tsx    # 确认：确认前最新车位闸门 + 原子提交 + 结果
    │   ├── HistoryView.tsx    # 转位历史
    │   └── OriginLendPanel.tsx# 原站 A 可借校验面板
    ├── components/            # Header、ReceiptSheet、StatusBadge
    └── pages/                 # CustomerPage、LoginPage、StaffPage、DispatcherPage（含异站入口）
```

## 本地启动

运行时使用容器内预装的 Node 22（`/opt/node-22/bin/node`，PATH 已指向）。

### 方式 A：开发模式（热更新）

```bash
npm install            # 已配置 registry=https://registry.npmmirror.com
npm run dev            # http://0.0.0.0:5173 ，手机尺寸建议用浏览器设备模拟 390×844
```

### 方式 B：生产构建 + 静态服务器（与容器内运行方式一致）

```bash
npm run build          # tsc --noEmit && vite build，产物在 dist/
npm start              # 等价于 node server.mjs，监听 http://0.0.0.0:8080
# 或：npm run preview （Vite 预览，端口 4173）
```

`server.mjs` 提供 gzip 压缩、正确 MIME、哈希资源不可变缓存、`/health` 健康检查与 SPA 回退。

### 方式 C：Docker Compose 一键启动（推荐交付方式）

```bash
docker compose up --build -d
# 打开 http://localhost:8080
docker compose logs -f
docker compose down
```

> 说明：本交付沙箱内没有 docker CLI / daemon，因此未在沙箱内实际构建镜像；但镜像的启动命令就是上面已实测通过的 `node server.mjs`（`npm run build && node server.mjs` 已由验证脚本完整跑通）。Dockerfile 使用 `node:22-alpine` 多阶段构建，`docker compose` 已配置 8080 端口映射与 healthcheck。

## 测试账号

顾客核对端**无需登录**，打开即为顾客工作台（可直接访问 `/?lang=zh` 或 `/?lang=ar` 预置语言）。
站员 / 调度员通过右上角「站员 / 调度员入口」登录，也可使用登录页的一键登录按钮：

| 角色 | 账号 | 密码 | 显示名 | 工作台 |
| --- | --- | --- | --- | --- |
| 站员 | `staff01` | `staff1234` | 站员 · 王磊 | 交钥匙 + 车况登记 |
| 调度员 | `dispatch01` | `disp1234` | 调度员 · 陈屿 | 复核 + 放行/驳回 |

登录为前端演示鉴权（账号表见 `src/data/seed.ts`），会话与业务数据均持久化在 localStorage。

---

## 异站还车接收与实际转位（本题新增）

针对题面场景——**A 站调度员处理异站还车时要打开 B 站位图查空格，再后退回原单继续填；查图期间该空格可能已被另一辆车占用**——在调度员工作台内新增了独立的 hash 路由工作台（调度放行页顶部「异站还车接收 · 实际转位（30 单）」入口，或直接访问 `http://localhost:8080/#/cross`，需用 `dispatch01 / disp1234` 登录）。

### 路由（位图 / 办理 / 确认 / 历史均可独立打开、可收藏书签）

| 路由 | 视图 | 可独立打开的证据 |
| --- | --- | --- |
| `#/cross` | 30 条待办队列 + 五步流程总览 | E2E 直开断言 30 条 |
| `#/cross/order/CR-20261209-007` | 某单办理：说明、车辆/位置、已选目标、原站可借面板 | 后退/书签/刷新恢复的落点 |
| `#/cross/map/ST-B?order=CR-...-007` | B 站位图（24 个停车目标位 + 30 个临时缓冲区槽），A 站图为 `ST-A` | 直开断言 54 槽与真实占用 |
| `#/cross/confirm/CR-20261209-007` | 确认前最新车位闸门 + 原子转位提交 + 结果 | 未选位/被抢均禁用提交 |
| `#/cross/history` | 转位历史（4 条种子 + 本次记录实时置顶） | 直开断言记录数与路径 |

### 状态与安全设计（对应题面每一条约束）

- **真实占用，单一权威状态**：`src/cross/engine.ts` 维护站点/槽位/车辆/30 单/历史快照并持久化到 `localStorage`（`cross-station-state-v2`）。位图每个槽位的 `data-state / data-occupant-bike / data-occupant-plate` 直接来自权威态；种子里 `CR-20261209-007` 的车 `CB-2048（京A·E2048）` 真实停在 B 站临时缓冲区 `B-BUF-07`，B-08/B-12/B-04 等目标位空闲分布固定、可重复编排。
- **100 ms 往返延迟层**：所有 `fetchSlots / commitTransfer` 都经 `roundTrip()` 按 `rttMs=100`（可用 `?rtt=` 或 `localStorage['cross-rtt-ms']` 调整）模拟一次后端往返，并把实测耗时写入 `window.__CROSS_TIMING__.calls`；验证脚本同时对 Chromium 施加 CDP `latency: 100`，静态资源与该服务等待都被实测。
- **查图抢位与“不能拿旧空位确认”**：验证脚本通过 `window.__CROSS__.debugOccupy('ST-B','B-08',…)` 注入并发抢位，位图**实时**把 B-08 变为占用并亮出冲突横幅；确认页挂载时**强制重新拉取最新槽位**，若所选位已占用则显示 `confirm-slot-conflict` 并禁用提交；`commitTransfer` 提交瞬间再做一次原子校验，目标非 free 即抛 `CrossSlotConflictError(code='slot-occupied')` 并带回最新槽位（E2E 直接调用也被拒绝、订单仍 `todo`）。
- **后退保留说明与焦点、300 ms 内可操作**：说明与目标位按单号存入 `cross-drafts-v1`（每次输入即写）；`OrderView` 用 `useLayoutEffect` 在挂载后把焦点恢复到 `[data-testid="cross-order-note"]` 并把光标移到末尾，`data-restore-ms` 记录 capture 阶段 hashchange → 布局效果耗时。三次浏览器后退实测应用内恢复 **2.1–3.8 ms**、脚本墙钟 **15–24 ms**，说明文本与焦点每次都断言通过。
- **书签直开恢复同一办理、1.3 s 内可办**：队列每条都是真实 `<a href="#/cross/order/…">`；验证在同一上下文新开一页对 `#/cross/order/CR-20261209-015` 做**真实整页导航**，此前为 #15 保存的说明与 `B-16` 草稿从 localStorage 恢复，实测新文档 `orderInteractiveAt≈146.5 ms`、墙钟 `152 ms`（阈值 1300 ms），焦点回到说明框。
- **刷新恢复**：在 #7 办理页 `page.reload()`，说明（三轮往返文本）与目标选择恢复，实测 `orderInteractiveAt≈126.3 ms`、墙钟 146 ms。
- **实际转位与原站冻结**：确认 `B-04`（动态选取的最新空闲位）后，引擎原子完成：`B-BUF-07` 腾空、`B-04` 被 `CB-2048` 真实占用、车辆 `borrowStationId A→B / state=positioned`、订单 `transferred`、历史新增 `TR-NEW-005`（记录 `B-BUF-07 → B-04` 与调度说明，提交往返实测 101.8 ms）。随后 `canLendAt('ST-A','CB-2048')===false`、A 站可借清单 **42 → 41**，界面「原站 A · 可借校验」面板变为 `data-lendable="false"`，点击借出校验返回 `not_at_station` 拦截；历史页与位图终态（B-BUF-07 空、B-04 占 CB-2048、两次抢位 B-08/B-12 仍被占）均断言通过。
- **独立打开与响应式**：四个视图均为 hash 路由，E2E 逐一整页/哈希直开；1366×820 桌面双栏（350 px 队列 + 视图），390×844 下单列且当前路由视图排在队列之前，`document.scrollWidth=390` 无横向溢出。
- **自动化钩子**：浏览器内 `window.__CROSS__` 暴露 `snapshot/fetchSlots/commitTransfer/debugOccupy/resetForTest/pickFreeParkSlot/canLendAt/lendableBikes/attemptLend/getDraft/saveDraft`，`window.__CROSS_TIMING__` 暴露时序与服务调用日志，便于外部驱动与复核。

### 本题验证命令与实测结果（最后一次 `npm run verify`，退出码 0）

```bash
npm run build
npm run verify:cross     # 或直接 npm run verify 同时跑原 47 项 + 本题 59 项
```

`scripts/verify-cross.mjs` 自动在 `127.0.0.1:8100` 拉起 `server.mjs`（可用 `CROSS_BASE_URL` 复用），使用缓存的 Chromium 1255 headless-shell 与全局 Playwright 1.65.1，CDP 施加 **100 ms RTT**（带宽放宽至 10 MB/s 以隔离往返延迟；冷开上下文另设禁缓存）。本次运行 **59 项断言全部 PASS、0 个 pageerror**，关键实测：

| 环节 | 阈值 | 实测 |
| --- | --- | --- |
| 冷开 `#/cross` 30 单可办（全新上下文 + 禁缓存 + 100ms RTT） | ≤ 2500 ms | `queueReadyAt=251.4 ms`；导航 DCL 234.1 ms、`responseStart=102 ms` |
| 冷开实际资源 | 文档/JS/CSS 齐备 | 合计 **93 199 B**（JS gzip `index-*.js` 85 169 B、ResourceTiming duration 114.6 ms 含 100 ms RTT；CSS 约 8 KB；文档 1 103 B） |
| 第 1/2/3 次后退恢复（墙钟 / 应用内） | ≤ 300 ms | 墙钟 **18 / 24 / 17 ms**；应用内 **2.7 / 2.4 / 2.5 ms**；说明保留、焦点=说明框 |
| 书签整页直开 #15（新文档） | ≤ 1300 ms | 墙钟 **152 ms**；`orderInteractiveAt=146.5 ms`；说明 + `B-16` 恢复、焦点恢复 |
| 刷新恢复 #7 | ≤ 1300 ms | 墙钟 **146 ms**；`orderInteractiveAt=126.3 ms`；三轮说明保留 |
| 车位服务往返（地图拉取 / 转位提交） | 配置 100 ms RTT | 各调用 duration **≈100.1–101.8 ms**；转位凭证 `serviceMs=101.8` |
| 抢位闸门 | 旧空位不得确认 | B-08 查图中被 `京B·T9090` 抢占（位图实时）；B-12 确认前被 `京B·T1212` 抢占 → 确认页拦截、提交禁用、直接提交返回 `slot-occupied` 且订单仍 `todo` |
| 完成转位 + 原站冻结 | 业务终态 | `B-BUF-07→B-04`；B-BUF-07 腾空、B-04 占 `CB-2048`；`borrowStation A→B`；`canLendAt('ST-A',CB-2048)=false`；A 可借清单 42→41；借出守卫 `not_at_station`；历史 4→5 条 |
| 390×844 移动视口 | 无横向溢出 | 位图与队列页 `scrollWidth=390=innerWidth` |

产物：`reports/cross-verification-report.json` / `.md`（59 项逐条 PASS/FAIL 与全部指标）、`reports/cross-*.png`（冷开队列、独立位图/历史、第 1 次抢位、后退、书签 #15、刷新、旧位拦截、新位 free、转位结果、A 站拦截、历史终态、位图终态、移动位图/队列共 16 张截图）。

> 时序为该容器、该次运行在 CDP 100 ms RTT 下的实测，不同机器会有波动，但相对 300 ms / 1300 ms 阈值有数量级余量（后退应用内约 3 ms、书签约 0.15 s）。原 `scripts/verify.mjs` 的 47 项中阿双语/字体/全链路断言在同一最终构建上仍全部 PASS（`reports/verification-report.json`），未受新模块影响。

## 验证方式与实测结论

### 一键自动化验证

```bash
npm run verify          # 先 npm run build，再依次运行 scripts/verify.mjs（原全链路）与 scripts/verify-cross.mjs（异站还车）
npm run verify:legacy   # 仅原中阿双语 + 字体 + 顾客→站员→调度全链路（scripts/verify.mjs，47 项）
npm run verify:cross    # 仅异站还车 100ms RTT 编排（scripts/verify-cross.mjs，59 项；需先 npm run build）
```

`npm run verify:legacy` 的脚本会自动在 `127.0.0.1:8099` 拉起 `server.mjs`（也可用 `BASE_URL=http://127.0.0.1:8080` 复用已启动服务），并：

- 启动 **Chromium 1255（chrome-headless-shell）**，视口 **390×844**；
- 通过 CDP `Network.emulateNetworkConditions` 施加 **3 Mbps（375000 B/s）+ 120 ms 延迟**，每场景全新上下文并禁用缓存（冷开）；
- 跑三个场景：**中文**、**阿语·入口一（备用字形即办）**、**阿语·入口二（等待细节字体）**；
- 每个阿语场景按固定交错序列点击 8 个核对项（A车车辆 → B车柜号 → A车押金 → B车使用费 → …，顺序为 `ABABABAB`），生成回执、触发打印、导出 PDF，并继续走通「站员交接 → 调度放行」全链路；中文场景同样走完整链路；
- 断言时序阈值、字体请求、金额、核对顺序、CTA 位移、资源字节、布局矩形、状态流转与页面运行时错误；
- 产出：
  - `reports/verification-report.json` / `verification-report.md`（逐项 PASS/FAIL 与指标表）
  - `reports/receipt-zh.json/.pdf`、`reports/receipt-ar-fallback.json/.pdf`、`reports/receipt-ar-detail.json/.pdf`
  - 各场景顾客页、回执顶部/审计区、站员、调度截图，以及 `reports/font-coverage.json`

> 脚本优先使用项目内 `playwright`，缺失时回退到环境预装的 `/opt/node-22/lib/node_modules/playwright`，并自动发现 `~/.cache/ms-playwright` 下的 `chrome-headless-shell-*`。本机若另装 Playwright，可 `npm i -D playwright` 后 `npx playwright install chromium`。

### 字体覆盖审计

```bash
/opt/python-3.12/bin/python3 -m pip install --target /tmp/pylibs fonttools brotli \
  -i https://pypi.tuna.tsinghua.edu.cn/simple
PYTHONPATH=/tmp/pylibs python3 scripts/font-audit.py
```

本次实测（`reports/font-coverage.json`）：

- 页面阿语字符共 **46** 个；备用字体 Noto Sans Arabic 覆盖 **46/46，缺失 0**（保证完整字形）；
- 细节字体 Noto Kufi Arabic 的 cmap 含 **1030** 个当前页未使用的阿拉伯区块字符（满足“细节字体含当前页不用字符”）。

### 原双语/字体/全链路套件实测结果（最终一次 `npm run verify` 中的 `verify.mjs`，退出码 0，47 项断言全部 PASS）

> 合入异站还车模块后主包含该模块（生产 JS gzip ≈ **84.9 KB**、CSS gzip ≈ **7.7 KB**，原为 ≈68 KB / 5.4 KB），在原 3 Mbps + 120 ms RTT 冷开节流下列首办时刻较基线略有上升，但仍全部远低于 1200 ms 阈值；字体文件、位移与全链路断言不变。异站套件的 59 项结果见上文专节。

| 场景（节流冷开） | 首次可办 `cta-interactive` | 正式说明可读 `formal-readable` | 确认入口字体前后最大位移 | 细节字体到达标记 |
| --- | --- | --- | --- | --- |
| 中文 `?lang=zh` | **806.9 ms**（限 1200） | **807.1 ms**（限 2500） | —（中文不加载阿语字体） | — |
| 阿语·备用即办 | **628.7 ms** | **628.7 ms** | **0 px**（限 6） | 3128.1 ms |
| 阿语·等待细节 | **585.0 ms** | **585.1 ms** | **0 px**（限 6） | 2489.4 ms（并观察到“等待细节字体”状态） |

- **中文会话网络请求中无任何 `.woff2` / 阿拉伯字体请求**（断言通过）；阿语会话请求备用字体 400/700 各 1 个且 `document.fonts` 就绪。
- **两种入口资源量**（ResourceTiming `transferSize` 实测，阿语会话；含已增大的主包）：
  - 入口一「备用字形先行」合计 **193 970 B**，其中备用阿拉伯字体 **99 668 B**（2 个 woff2，字体体积不变），资源 5 条（文档/JS gzip/CSS gzip/2 字体）；
  - 入口二「等待细节字体」合计 **282 382 B**，其中阿拉伯字体合计 **188 080 B**（备用 2 + 细节 2，字体体积不变），资源 7 条；细节字体两个文件实测各 44 240 / 44 172 B。
- **字体到达前后布局**：确认入口按钮矩形在到达前/后均为 `x16 y778 w358 h56`（CSS px），`Δ=(0,0,0,0)`，最大位移 **0 px ≤ 6 px**；回执 `receipt-audit` 表与 `verification-report.json` 保留了两种入口各自的前后矩形与位移。
- **金额核对**：VH-101 柜号 `L-07-12`、押金 `¥500.00`、使用费 `¥48.00`；VH-202 柜号 `L-12-08`、押金 `¥800.00`、使用费 `¥64.00`；合计押金 1300 / 使用费 112 / 应收 1412，与回执 JSON、PDF 一致；回执同时保留确认语言（`zh` / `ar`）与原始数值。
- **交错核对与打印**：8 个字段按 `VH-101→VH-202` 交替顺序点击，回执 `checks` 顺序模式 `ABABABAB`，每项带相对毫秒时间；打印按钮触发 `window.print` 计数 ≥1，并通过 Chromium 打印生成 A4 PDF（`receipt-zh.pdf` 2 页、阿语回执各 1 份）。
- **全链路状态**：中文与两个阿语场景的回执均依次完成 `confirmed → handed_over（站员登记钥匙/车况）→ released（调度员闸口 G-07）`，localStorage 状态断言通过；三场景均无 `pageerror`。
- **390 px 横向溢出**：对顾客回执、阿语站员、阿语调度页做了 `scrollWidth` 探针，`document.scrollWidth = 390`，无横向溢出（车况分段控件窄屏纵向堆叠、工作台表格在卡片内横向滚动、顶栏紧凑化）。

> 时序数值为该容器、该次运行在 CDP 节流条件下的实测，不同机器会有波动，但均有充足余量（原套件首办约为阈值的 49%–67%；异站后退约 3 ms、书签约 0.15 s，相对 300 ms / 1.3 s 阈值余量更大）。

## 字体与性能设计（对照题目约束）

- **双字体策略 + 双入口**：阿语界面字体栈为 `'StationDetailArabic','StationFallbackArabic','Noto Sans Arabic','Geeza Pro','Tahoma','Segoe UI','WenQuanYi Zen Hei','Unifont',sans-serif`。备用字体通过带 `unicode-range` 的 `@font-face` 随阿语首屏立即加载，保证任何环境下阿拉伯字形完整；细节字体通过 `FontFace` API 在挂载后延迟 2200 ms 调度加载（模拟“晚到”），入口二点击时 `await` 其就绪（带 12 s 超时兜底）。
- **中文不取阿语字体**：中文会话不调用阿语字体加载器；阿语 `@font-face` 带阿拉伯 `unicode-range`，中文/拉丁字符不匹配，浏览器不会发起请求（E2E 网络断言零字体请求）。
- **位移 ≤ 6 px 的结构性保证**：确认入口位于 `position: fixed` 底栏，按钮固定高 56 px、单行 `nowrap`、底栏内边距锁定；字体切换只改变字形，不改变入口矩形。审计模块用 rAF + Resize 采样记录 CTA 历史矩形，并在细节字体 ready 后双帧采样前后布局，写入回执与报告。
- **1.2 s / 2.5 s 预算**：仅依赖 React 运行时；异站模块合入后生产 JS gzip ≈ **84.9 KB**、CSS gzip ≈ **7.7 KB**（原字体任务基线为 ≈68 KB / 5.4 KB），服务器对文本开启 gzip；关键标记 `cta-interactive` / `formal-readable` 在 React 首帧后立即打点，最终集成运行在 3 Mbps + 120 ms RTT 下三场景实测约 **0.585–0.807 s**，仍低于 1.2 s。
- **回执即审计凭证**：`ReceiptSheet` 订阅审计单例，细节字体晚到后回执中的资源量与“到达后布局”会实时补全；打印样式 `@media print` 仅输出 `#print-sheet`（隐藏顶栏、固定底栏与操作按钮），可直接打印为确认单/PDF。

## 说明

- 本工程为前端演示/交付工程：登录为前端校验，业务数据在浏览器本地；原回执种子含 2 条回执（1 条待站员交接、1 条待调度放行），刷新不丢、可在浏览器中清除站点数据重置。
- 异站还车模块同样为纯前端权威状态：车位/车辆/30 单/历史存于 `localStorage` 键 `cross-station-state-v2`，办理草稿存于 `cross-drafts-v1`，会话沿用 `station-session-v1`；在控制台执行 `window.__CROSS__.resetForTest()` 可恢复确定性种子（验证脚本每次运行即调用）。它不依赖任何后端进程，`node server.mjs` / Docker 镜像同时托管静态资源与该工作台。
- 任务约束要求不调用任何 Skill、不做 Git 提交；工作区保持初始基线之上的工程文件与 `reports/` 验证证据（`verification-report.*` 为原套件、`cross-verification-report.*` 为本任务套件）。
