#!/usr/bin/env node
/**
 * 异站还车接收与实际转位 · 端到端验证（题目指定编排）。
 *
 * 复现条件：Chromium（复用环境预装 Playwright 1.65.1 + 缓存 Chromium 1255），
 * 通过 CDP 施加 **100ms 往返延迟**（带宽放宽，隔离 RTT），桌面视口 1366×820；
 * 另跑 390×844 移动视口横向溢出探针。
 *
 * 编排（与题面一一对应）：
 *  1. 冷开 #/cross（全新上下文 + 禁缓存 + 100ms RTT），实测资源与队列可办时刻；
 *  2. 位图 / 确认 / 历史 / 队列四个 hash 路由独立直开；
 *  3. 从 30 条待办打开 CR-20261209-007，先写说明；B 位图往返三次：
 *     - 第 1 次选中 B-08 后注入“并发抢位”，位图实时显示 B-08 被京B·T9090 占用；
 *     - 第 2 次改选 B-12；第 3 次刷新复核 B-12；
 *     - 每次浏览器后退都断言说明保留、焦点回到说明框、恢复 ≤ 300ms；
 *  4. 用 #15 的书签 URL 整页直开另一条单，断言草稿（说明 + B-16）恢复、≤ 1.3s 可办；
 *  5. 对 #7 刷新恢复，断言说明与状态连续并采集刷新资源/等待；
 *  6. 注入 B-12 被抢 → 确认页强制拉取最新车位，拦截旧空位（提交按钮禁用 + CAS 409）；
 *  7. 改选最新空闲位 → 确认前最新状态 free → 完成实际转位：
 *     B-BUF-07 腾空、目标位被 CB-2048 占用、可借站 A→B；
 *  8. 校验原站 A 不可再借 CB-2048（面板 + 借出守卫 + A 可借清单计数 -1）；
 *  9. 历史出现新记录、位图终态真实；移动视口无横向溢出；全程无 pageerror。
 *
 * 运行：node scripts/verify-cross.mjs（先 npm run build）；
 * 可选：CROSS_BASE_URL=http://127.0.0.1:8080 复用已启动服务；CROSS_VERIFY_PORT=8100。
 * 产物：reports/cross-verification-report.json|.md 与 cross-*.png 截图。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT_DIR = path.join(ROOT, 'reports');
mkdirSync(REPORT_DIR, { recursive: true });

const RTT_MS = 100;
const VIEWPORT = { width: 1366, height: 820 };
const MOBILE_VIEWPORT = { width: 390, height: 844 };
const LIMITS = { backRestoreMs: 300, bookmarkMs: 1300, refreshMs: 1300, coldQueueMs: 2500 };

const FEATURED_ID = 'CR-20261209-007';
const BOOKMARK_ID = 'CR-20261209-015';
const FEATURED_BIKE = 'CB-2048';
const FEATURED_BUFFER = 'B-BUF-07';
const RACE1_SLOT = 'B-08';
const RACE1_PLATE = '京B·T9090';
const RACE2_SLOT = 'B-12';
const RACE2_PLATE = '京B·T1212';
const BOOKMARK_TARGET = 'B-16';
const ROUND_NOTE = '三轮往返保留说明-007：B站晚高峰，已核对最新空位，转位后冻结A站借车。';
const BOOKMARK_NOTE = '书签恢复草稿-CR015：早前已选 B-16，刷新/书签后说明与目标位必须回来。';
const DISPATCH_SESSION = { username: 'dispatch01', role: 'dispatcher', displayName: '调度员 · 陈屿' };

const checks = [];
const artifacts = [];
function check(name, pass, detail = '') {
  checks.push({ name, pass: !!pass, detail: String(detail) });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}
function artifact(file) {
  const p = path.join(REPORT_DIR, file);
  artifacts.push({ file, exists: existsSync(p), bytes: existsSync(p) ? statSync(p).size : 0 });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    /* fall through to global */
  }
  const globalPw = '/opt/node-22/lib/node_modules/playwright/index.mjs';
  if (existsSync(globalPw)) return import(globalPw);
  throw new Error('找不到 playwright：请在项目内 npm i -D playwright，或使用预装全局 playwright@1.65.1');
}

function findChromiumExecutable() {
  if (process.env.CHROMIUM_EXECUTABLE && existsSync(process.env.CHROMIUM_EXECUTABLE)) return process.env.CHROMIUM_EXECUTABLE;
  const home = process.env.HOME || '/home/node';
  const base = path.join(home, '.cache', 'ms-playwright');
  if (existsSync(base)) {
    const shells = readdirSync(base).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse();
    for (const d of shells) {
      for (const rel of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell']) {
        const p = path.join(base, d, rel);
        if (existsSync(p)) return p;
      }
    }
    const chromes = readdirSync(base).filter((d) => d.startsWith('chromium-') && !d.includes('headless')).sort().reverse();
    for (const d of chromes) {
      const p = path.join(base, d, 'chrome-linux64', 'chrome');
      if (existsSync(p)) return p;
    }
  }
  return undefined;
}

function startServer() {
  return new Promise((resolve, reject) => {
    const port = Number(process.env.CROSS_VERIFY_PORT || 8100);
    const child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (d) => process.stdout.write(`[cross-server] ${d}`));
    child.stderr.on('data', (d) => process.stderr.write(`[cross-server-err] ${d}`));
    const deadline = Date.now() + 20000;
    const tick = async () => {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/health`);
        if (r.ok) return resolve({ child, base: `http://127.0.0.1:${port}` });
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) return reject(new Error('cross server did not start'));
      setTimeout(tick, 200);
    };
    tick();
  });
}

async function makeContext(browser, { mobile = false, cold = false, seedSession = false } = {}) {
  const context = await browser.newContext({ viewport: mobile ? MOBILE_VIEWPORT : VIEWPORT, locale: 'zh-CN' });
  if (seedSession) {
    await context.addInitScript((s) => {
      try {
        localStorage.setItem('station-session-v1', JSON.stringify(s));
      } catch {
        /* ignore */
      }
    }, DISPATCH_SESSION);
  }
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  if (cold) await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  // 题目条件：100ms 往返延迟；带宽给足，使 RTT 成为主导等待。
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    downloadThroughput: 10_000_000,
    uploadThroughput: 10_000_000,
    latency: RTT_MS,
  });
  const requests = [];
  const pageErrors = [];
  page.on('request', (req) => requests.push({ url: req.url(), type: req.resourceType(), method: req.method() }));
  page.on('pageerror', (e) => pageErrors.push(e.message));
  return { context, page, cdp, requests, pageErrors };
}

function classify(file, initiator) {
  const u = file.toLowerCase();
  if (u.endsWith('.woff2') || u.endsWith('.woff') || u.endsWith('.ttf')) return 'font';
  if (u.endsWith('.js') || u.endsWith('.mjs')) return 'script';
  if (u.endsWith('.css')) return 'stylesheet';
  if (/\.(png|jpg|jpeg|svg|webp|ico)(\?|$)/.test(u)) return 'image';
  if (initiator === 'navigation' || u === '' || u.endsWith('.html')) return 'document';
  return 'other';
}

async function resourceSnapshot(page) {
  return page.evaluate(() => {
    const rows = performance.getEntriesByType('resource').map((e) => ({
      file: (e.name.split('/').pop() || e.name).split('?')[0],
      url: e.name,
      kind: (() => {
        const f = (e.name.split('/').pop() || e.name).split('?')[0].toLowerCase();
        if (f.endsWith('.js') || f.endsWith('.mjs')) return 'script';
        if (f.endsWith('.css')) return 'stylesheet';
        if (f.endsWith('.woff2') || f.endsWith('.woff')) return 'font';
        if (/\.(png|jpg|jpeg|svg|webp|ico)/.test(f)) return 'image';
        return e.initiatorType === 'navigation' ? 'document' : 'other';
      })(),
      initiatorType: e.initiatorType,
      startTime: Math.round(e.startTime * 100) / 100,
      duration: Math.round(e.duration * 100) / 100,
      transferSize: e.transferSize || 0,
      decodedBodySize: e.decodedBodySize || 0,
    }));
    const nav = performance.getEntriesByType('navigation')[0];
    return {
      rows,
      totalTransferBytes: rows.reduce((s, r) => s + r.transferSize, 0),
      counts: rows.reduce((acc, r) => ((acc[r.kind] = (acc[r.kind] || 0) + 1), acc), {}),
      nav: nav
        ? {
            domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd * 100) / 100,
            loadEventMs: Math.round(nav.loadEventEnd * 100) / 100,
            responseStartMs: Math.round(nav.responseStart * 100) / 100,
            transferSize: nav.transferSize || 0,
          }
        : null,
    };
  });
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(REPORT_DIR, `${name}.png`) }).catch(() => {});
  artifact(`${name}.png`);
}

/** 轮询等待“后退恢复完成”：返回起点到条件满足的墙钟毫秒。 */
async function pollBackRestored(page, expectedNote, startT, timeoutMs = 1500) {
  while (Date.now() - startT < timeoutMs) {
    const st = await page
      .evaluate((note) => {
        const root = document.querySelector('[data-testid="cross-order-view"]');
        const ta = document.querySelector('[data-testid="cross-order-note"]');
        const active = document.activeElement?.getAttribute?.('data-testid') ?? null;
        return {
          returning: root?.getAttribute('data-returning-from-map') === 'true',
          ready: root?.getAttribute('data-restore-ready') === 'true',
          noteOk: ta?.value === note,
          focus: active === 'cross-order-note',
          appMs: root?.getAttribute('data-restore-ms') ?? null,
        };
      }, expectedNote)
      .catch(() => null);
    if (st && st.returning && st.ready && st.noteOk && st.focus) {
      return { wallMs: Date.now() - startT, ...st };
    }
    await sleep(8);
  }
  const last = await page
    .evaluate((note) => {
      const root = document.querySelector('[data-testid="cross-order-view"]');
      const ta = document.querySelector('[data-testid="cross-order-note"]');
      return {
        returning: root?.getAttribute('data-returning-from-map'),
        ready: root?.getAttribute('data-restore-ready'),
        noteOk: ta?.value === note,
        active: document.activeElement?.getAttribute?.('data-testid') ?? null,
        appMs: root?.getAttribute('data-restore-ms'),
        noteValue: ta?.value,
      };
    }, expectedNote)
    .catch(() => null);
  return { wallMs: Date.now() - startT, timeout: true, last };
}

async function pollOrderReady(page, orderId, expectedNote, startT, timeoutMs = 2500) {
  while (Date.now() - startT < timeoutMs) {
    const st = await page
      .evaluate(({ id, note }) => {
        const root = document.querySelector('[data-testid="cross-order-view"]');
        const ta = document.querySelector('[data-testid="cross-order-note"]');
        return {
          orderOk: root?.getAttribute('data-order-id') === id && root?.getAttribute('data-restore-ready') === 'true',
          noteOk: note == null || ta?.value === note,
          appMs: root?.getAttribute('data-restore-ms') ?? null,
          interactiveAt: window.__CROSS_TIMING__?.orderInteractiveAt?.[id] ?? null,
        };
      }, { id: orderId, note: expectedNote })
      .catch(() => null);
    if (st && st.orderOk && st.noteOk) return { wallMs: Date.now() - startT, ...st };
    await sleep(8);
  }
  return { wallMs: Date.now() - startT, timeout: true };
}

async function scenarioCold(browser, base, metrics) {
  console.log('\n=== 场景 A：冷开（全新上下文 + 禁缓存 + 100ms RTT）===');
  const sc = await makeContext(browser, { cold: true, seedSession: true });
  const { page, pageErrors } = sc;
  const t0 = Date.now();
  await page.goto(`${base}/?lang=zh#/cross`, { waitUntil: 'load', timeout: 30000 });
  await page.waitForSelector('[data-testid="cross-queue"] [data-testid="cross-order-item"]', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="cross-order-item"]').length === 30, null, { timeout: 10000 });
  // 等一个帧让队列就绪打点落盘
  await page.waitForTimeout(120);
  const queueReadyAt = await page.evaluate(() => window.__CROSS_TIMING__?.queueReadyAt ?? null);
  const res = await resourceSnapshot(page);
  metrics.cold = { gotoWallMs: Date.now() - t0, queueReadyAtMs: queueReadyAt, resources: res.rows, totalTransferBytes: res.totalTransferBytes, counts: res.counts, nav: res.nav };
  check('冷开 30 条待办渲染', (await page.locator('[data-testid="cross-order-item"]').count()) === 30);
  check(`冷开队列可办 ≤ ${LIMITS.coldQueueMs}ms（实测 app queueReady）`, queueReadyAt != null && queueReadyAt <= LIMITS.coldQueueMs, `queueReadyAt=${queueReadyAt}ms`);
  check('冷开实际加载文档/JS/CSS 资源', !!res.nav && res.rows.some((r) => r.kind === 'script') && res.rows.some((r) => r.kind === 'stylesheet'),
    `nav DCL=${res.nav?.domContentLoadedMs}ms load=${res.nav?.loadEventMs}ms counts=${JSON.stringify(res.counts)} total=${res.totalTransferBytes}B`);
  const js = res.rows.filter((r) => r.kind === 'script');
  check('冷开 JS 经 100ms RTT 实际等待（duration ≥ ~90ms）', js.every((r) => r.duration >= 80), js.map((r) => `${r.file}:${r.duration}ms/${r.transferSize}B`).join(' | '));
  check('冷开无页面运行时错误', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 300));
  await shot(page, 'cross-cold-queue');
  await sc.context.close();
}

async function scenarioMain(browser, base, metrics) {
  console.log('\n=== 场景 B：30 待办 · 三次往返 · 书签 · 刷新 · 抢位 · 转位 · 原站冻结 ===');
  const sc = await makeContext(browser);
  const { page, pageErrors, requests } = sc;
  metrics.pageErrors = pageErrors;

  await page.goto(`${base}/?lang=zh#/cross`, { waitUntil: 'load', timeout: 30000 });
  await page.waitForSelector('[data-testid="login-page"]', { timeout: 10000 });
  await page.click('[data-testid="quick-login-dispatch"]');
  await page.waitForSelector('[data-testid="cross-workbench"]', { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="cross-order-item"]').length === 30, null, { timeout: 10000 });
  check('调度员一键登录后进入异站工作台且有 30 条待办', (await page.locator('[data-testid="cross-order-item"]').count()) === 30);

  // 确定性重置（全新上下文本就是种子；重置同时清草稿）
  await page.evaluate(() => window.__CROSS__.resetForTest());
  const aLendBefore = await page.evaluate(() => window.__CROSS__.lendableBikes('ST-A').length);
  metrics.aLendBefore = aLendBefore;
  check('种子：A 站可借名册含演练车 CB-2048', await page.evaluate((id) => window.__CROSS__.canLendAt('ST-A', id), FEATURED_BIKE), `A 可借车辆数=${aLendBefore}`);

  // 从旧调度放行页的入口进入（验证与既有工作台集成）
  await page.goto(`${base}/?lang=zh#/dispatch`, { waitUntil: 'load' });
  await page.waitForSelector('[data-testid="dispatcher-title"]', { timeout: 10000 });
  check('既有调度放行页保留异站入口', await page.locator('[data-testid="open-cross-workbench"]').count() === 1);
  await shot(page, 'cross-dispatch-entry');
  await page.click('[data-testid="open-cross-workbench"]');
  await page.waitForSelector('[data-testid="cross-workbench"]', { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="cross-order-item"]').length === 30);

  // ---- 四个视图独立直开 ----
  await page.goto(`${base}/?lang=zh#/cross/map/ST-B`, { waitUntil: 'load' });
  await page.waitForSelector('[data-testid="cross-map-view"][data-sync="fresh"]', { timeout: 10000 });
  const slotCount = await page.locator('[data-testid^="map-slot-"]').count();
  const buf07 = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="map-slot-B-BUF-07"]');
    return el ? { state: el.getAttribute('data-state'), bike: el.getAttribute('data-occupant-bike'), plate: el.getAttribute('data-occupant-plate') } : null;
  });
  const b08Seed = await page.getAttribute('[data-testid="map-slot-B-08"]', 'data-state');
  check('位图独立打开：B 站 24 目标位 + 30 缓冲区 = 54 槽', slotCount === 54, `slots=${slotCount}`);
  check('位图临时缓冲区 B-BUF-07 真实占用 CB-2048（京A·E2048）', buf07?.state === 'occupied' && buf07?.bike === FEATURED_BIKE && buf07?.plate === '京A·E2048', JSON.stringify(buf07));
  check('位图种子 B-08 为空闲目标位（供抢位编排）', b08Seed === 'free', `B-08=${b08Seed}`);
  await shot(page, 'cross-independent-map');

  await page.goto(`${base}/?lang=zh#/cross/history`, { waitUntil: 'load' });
  await page.waitForSelector('[data-testid="cross-history-view"]', { timeout: 10000 });
  const seedHistory = await page.locator('[data-testid="cross-history-item"]').count();
  check('历史独立打开：预置 4 条转位记录', seedHistory === 4, `items=${seedHistory}`);
  await shot(page, 'cross-independent-history');

  await page.goto(`${base}/?lang=zh#/cross/confirm/${FEATURED_ID}`, { waitUntil: 'load' });
  await page.waitForSelector('[data-testid="cross-confirm-view"]', { timeout: 10000 });
  await page.waitForSelector('[data-testid="confirm-no-target"]', { timeout: 6000 });
  const submitNoTargetDisabled = await page.isDisabled('[data-testid="cross-confirm-submit"]');
  check('确认页独立打开：未选目标时提示选位且提交禁用', (await page.locator('[data-testid="confirm-no-target"]').count()) === 1 && submitNoTargetDisabled, `disabled=${submitNoTargetDisabled}`);

  await page.goto(`${base}/?lang=zh#/cross`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="cross-order-item"]').length === 30);
  check('队列路由独立打开：30 条待办', true);

  // ---- 为书签目标 #15 预置一份在办草稿（早前办理，选了 B-16）----
  await page.click(`[data-testid="cross-order-item"][data-order-id="${BOOKMARK_ID}"]`);
  await page.waitForSelector('[data-testid="cross-order-view"][data-restore-ready="true"]', { timeout: 6000 });
  await page.fill('[data-testid="cross-order-note"]', BOOKMARK_NOTE);
  await page.click('[data-testid="cross-open-map"]');
  await page.waitForSelector('[data-testid="cross-map-view"][data-sync="fresh"]', { timeout: 10000 });
  check('#15 草稿选位前 B-16 空闲', (await page.getAttribute('[data-testid="map-slot-B-16"]', 'data-state')) === 'free');
  await page.click('[data-testid="map-slot-B-16"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="map-slot-B-16"]')?.getAttribute('data-selected') === 'true', null, { timeout: 5000 });
  const draft15 = await page.evaluate((id) => window.__CROSS__.getDraft(id), BOOKMARK_ID);
  check('#15 草稿持久化（说明 + B-16）', draft15?.note === BOOKMARK_NOTE && draft15?.targetSlotId === BOOKMARK_TARGET, JSON.stringify({ note: draft15?.note?.slice(0, 12), slot: draft15?.targetSlotId }));
  await page.click('[data-testid="cross-tab-queue"]');
  await page.waitForSelector('[data-testid="cross-queue"]');

  // ---- 打开演练单 #7，写说明 ----
  await page.click(`[data-testid="cross-order-item"][data-order-id="${FEATURED_ID}"]`);
  await page.waitForSelector('[data-testid="cross-order-view"][data-restore-ready="true"]', { timeout: 6000 });
  await page.fill('[data-testid="cross-order-note"]', ROUND_NOTE);
  await page.waitForFunction((note) => document.querySelector('[data-testid="cross-order-note"]')?.value === note, ROUND_NOTE, { timeout: 5000 });

  const bookmarkHref = await page.evaluate((id) => document.querySelector(`[data-testid="cross-order-item"][data-order-id="${id}"]`)?.href, BOOKMARK_ID);
  metrics.bookmarkHref = bookmarkHref;

  // ---- 三次往返 ----
  const backMetrics = [];
  for (let round = 1; round <= 3; round += 1) {
    await page.click('[data-testid="cross-open-map"]');
    await page.waitForSelector('[data-testid="cross-map-view"][data-sync="fresh"]', { timeout: 10000 });
    await page.waitForTimeout(60);

    if (round === 1) {
      check('第1次查图：B-08 为空闲', (await page.getAttribute('[data-testid="map-slot-B-08"]', 'data-state')) === 'free');
      await page.click('[data-testid="map-slot-B-08"]');
      await page.waitForFunction(() => document.querySelector('[data-testid="map-slot-B-08"]')?.getAttribute('data-selected') === 'true', null, { timeout: 5000 });
      // 查图期间另一辆车并发抢走 B-08
      await page.evaluate(
        ({ slot, plate }) => window.__CROSS__.debugOccupy('ST-B', slot, { bikeId: 'CB-RACE-09', plate, noteZh: '并发还车抢先占用' }),
        { slot: RACE1_SLOT, plate: RACE1_PLATE },
      );
      await page.waitForSelector(`[data-testid="map-slot-${RACE1_SLOT}"][data-state="occupied"]`, { timeout: 5000 });
      const racePlate = await page.getAttribute(`[data-testid="map-slot-${RACE1_SLOT}"]`, 'data-occupant-plate');
      await page.waitForSelector('[data-testid="map-selection-conflict"]', { timeout: 5000 });
      const conflictText = await page.textContent('[data-testid="map-selection-conflict"]');
      check('第1次查图期间 B-08 被并发车辆真实占用（位图实时更新）', racePlate === RACE1_PLATE && (conflictText || '').includes(RACE1_PLATE), `plate=${racePlate}`);
      await shot(page, 'cross-round1-map-race');
    }

    if (round === 2) {
      const b08Now = await page.getAttribute('[data-testid="map-slot-B-08"]', 'data-state');
      check('第2次查图：最新状态 B-08 已 occupied（不沿用旧图）', b08Now === 'occupied', `B-08=${b08Now}`);
      check('第2次改选前 B-12 空闲', (await page.getAttribute('[data-testid="map-slot-B-12"]', 'data-state')) === 'free');
      await page.click('[data-testid="map-slot-B-12"]');
      await page.waitForFunction(() => document.querySelector('[data-testid="map-slot-B-12"]')?.getAttribute('data-selected') === 'true', null, { timeout: 5000 });
      check('第2次往返改选 B-12 成功', (await page.getAttribute('[data-testid="map-slot-B-12"]', 'data-selected')) === 'true');
    }

    if (round === 3) {
      check('第3次查图：B-12 仍为空闲', (await page.getAttribute('[data-testid="map-slot-B-12"]', 'data-state')) === 'free');
      await page.click('[data-testid="map-slot-B-12"]');
      const countBefore = Number(await page.getAttribute('[data-testid="cross-map-view"]', 'data-fetch-count') || '0');
      await page.click('[data-testid="map-refresh"]');
      await page.waitForFunction((c) => Number(document.querySelector('[data-testid="cross-map-view"]')?.getAttribute('data-fetch-count') || '0') > c, countBefore, { timeout: 6000 });
      await page.waitForSelector('[data-testid="cross-map-view"][data-sync="fresh"]');
      check('第3次往返手动刷新车位完成（含一次 100ms 往返）', true);
    }

    // 浏览器后退（题面“后退回原单”）
    const backStart = Date.now();
    await page.goBack();
    const r = await pollBackRestored(page, ROUND_NOTE, backStart);
    backMetrics.push({ round, ...r });
    check(
      `第${round}次后退恢复 ≤ ${LIMITS.backRestoreMs}ms 且保留说明+焦点`,
      !r.timeout && r.wallMs <= LIMITS.backRestoreMs && r.noteOk && r.focus,
      `wall=${r.wallMs}ms app=${r.appMs}ms focus=${r.focus} noteOk=${r.noteOk}${r.timeout ? ' TIMEOUT ' + JSON.stringify(r.last) : ''}`,
    );
    check(`第${round}次后退应用内恢复计时 ≤ ${LIMITS.backRestoreMs}ms`, r.appMs != null && Number(r.appMs) <= LIMITS.backRestoreMs, `appRestore=${r.appMs}ms`);
    if (round === 1) await shot(page, 'cross-back-round1');
  }
  const backRestores = await page.evaluate(() => window.__CROSS_TIMING__?.backRestores ?? []);
  metrics.back = backMetrics.map((r) => ({ round: r.round, wallMs: r.wallMs, appMs: Number(r.appMs), focus: r.focus }));
  check('三次后退应用内均记录恢复值且全部 ≤300ms', backRestores.length === 3 && backRestores.every((ms) => ms <= LIMITS.backRestoreMs), JSON.stringify(backRestores));
  metrics.serviceCallsBeforeBookmark = await page.evaluate(() => window.__CROSS_TIMING__?.calls ?? []);

  // ---- 书签直开另一条 #15：在同一上下文新开一页（共享 localStorage 会话/草稿与缓存），
  //      对书签 URL 做真实整页导航（新文档、引擎与计时重置），等价于从书签栏打开。----
  const bmPage = await sc.context.newPage();
  const bmCdp = await sc.context.newCDPSession(bmPage);
  await bmCdp.send('Network.enable');
  await bmCdp.send('Network.emulateNetworkConditions', { offline: false, downloadThroughput: 10_000_000, uploadThroughput: 10_000_000, latency: RTT_MS });
  const bmErrors = [];
  bmPage.on('pageerror', (e) => bmErrors.push(e.message));
  const bmStart = Date.now();
  await bmPage.goto(bookmarkHref, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const bm = await pollOrderReady(bmPage, BOOKMARK_ID, BOOKMARK_NOTE, bmStart, 2500);
  const bmInteractiveAt = await bmPage.evaluate((id) => window.__CROSS_TIMING__?.orderInteractiveAt?.[id] ?? null, BOOKMARK_ID);
  const bmTargetText = await bmPage.textContent('[data-testid="cross-target-slot-id"]').catch(() => null);
  const bmQueueTarget = await bmPage.textContent(`[data-testid="cross-queue-target-${BOOKMARK_ID}"]`).catch(() => null);
  metrics.bookmark = { wallMs: bm.wallMs, appInteractiveAtMs: bmInteractiveAt, targetText: bmTargetText, queueTarget: bmQueueTarget, fullDocument: true };
  check(`书签直开 #15 ≤ ${LIMITS.bookmarkMs}ms 可办（整页墙钟）`, !bm.timeout && bm.wallMs <= LIMITS.bookmarkMs, `wall=${bm.wallMs}ms`);
  check(`书签直开 #15 新文档应用内可交互时刻 ≤ ${LIMITS.bookmarkMs}ms`, bmInteractiveAt != null && bmInteractiveAt <= LIMITS.bookmarkMs, `orderInteractiveAt=${bmInteractiveAt}ms`);
  check('书签进入恢复 #15 说明草稿', bm.noteOk === true, `noteOk=${bm.noteOk}`);
  check('书签进入恢复 #15 目标位 B-16（恢复同一办理上下文）', bmTargetText?.includes(BOOKMARK_TARGET) && (bmQueueTarget || '').includes(BOOKMARK_TARGET), `target=${bmTargetText} queue=${bmQueueTarget}`);
  const bmActive = await bmPage.evaluate(() => document.activeElement?.getAttribute?.('data-testid'));
  check('书签进入后焦点落在说明框（可直接继续办理）', bmActive === 'cross-order-note', `active=${bmActive}`);
  check('书签整页打开无页面运行时错误', bmErrors.length === 0, bmErrors.join(' | ').slice(0, 300));
  await shot(bmPage, 'cross-bookmark-015');
  metrics.bookmarkResources = await resourceSnapshot(bmPage);
  await bmPage.close();

  // ---- 刷新恢复 #7 ----
  await page.goto(`${base}/?lang=zh#/cross/order/${FEATURED_ID}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="cross-order-view"]', { timeout: 10000 });
  const refStart = Date.now();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
  const rf = await pollOrderReady(page, FEATURED_ID, ROUND_NOTE, refStart, 2500);
  const rfInteractiveAt = await page.evaluate((id) => window.__CROSS_TIMING__?.orderInteractiveAt?.[id] ?? null, FEATURED_ID);
  metrics.refresh = { wallMs: rf.wallMs, appInteractiveAtMs: rfInteractiveAt };
  check(`刷新恢复 #7 ≤ ${LIMITS.refreshMs}ms 且说明保留`, !rf.timeout && rf.wallMs <= LIMITS.refreshMs && rf.noteOk, `wall=${rf.wallMs} app=${rfInteractiveAt} noteOk=${rf.noteOk}`);
  check('刷新后应用内可交互时刻 ≤ 1300ms', rfInteractiveAt != null && rfInteractiveAt <= LIMITS.refreshMs, `orderInteractiveAt=${rfInteractiveAt}ms`);
  metrics.refreshResources = await resourceSnapshot(page);
  await shot(page, 'cross-refresh-007');

  // ---- 抢位 B-12：确认前最新状态闸门 ----
  await page.evaluate(
    ({ slot, plate }) => window.__CROSS__.debugOccupy('ST-B', slot, { bikeId: 'CB-RACE-12', plate, noteZh: '确认前并发抢位' }),
    { slot: RACE2_SLOT, plate: RACE2_PLATE },
  );
  await page.click('[data-testid="cross-go-confirm"]');
  await page.waitForSelector('[data-testid="cross-confirm-view"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="confirm-slot-conflict"]', { timeout: 8000 });
  const latestState = await page.getAttribute('[data-testid="confirm-latest-slot"]', 'data-state');
  const latestOcc = await page.textContent('[data-testid="confirm-latest-occupant"]').catch(() => '');
  const submitDisabled = await page.isDisabled('[data-testid="cross-confirm-submit"]');
  check('确认前强制拉取最新车位：B-12 已被抢 → 拦截旧空位', latestState === 'occupied' && (latestOcc || '').includes(RACE2_PLATE) && submitDisabled,
    `latest=${latestState} occ=${latestOcc} submitDisabled=${submitDisabled}`);
  await shot(page, 'cross-confirm-stale-blocked');

  // 引擎原子闸门：直接提交旧目标也必须被拒（不产生转位）
  const cas = await page.evaluate((req) =>
    window.__CROSS__.commitTransfer(req).then((r) => ({ ok: true, id: r.id })).catch((e) => ({ __error: e.code || e.message })),
    { orderId: FEATURED_ID, targetStationId: 'ST-B', targetSlotId: RACE2_SLOT, note: ROUND_NOTE, dispatcherUsername: 'dispatch01', dispatcherName: '调度员 · 陈屿' },
  );
  const orderStillTodo = await page.evaluate((id) => window.__CROSS__.snapshot().orders.find((o) => o.id === id)?.status, FEATURED_ID);
  check('提交时原子校验拒绝已占用 B-12（CAS slot-occupied）且订单仍 todo', cas.__error === 'slot-occupied' && orderStillTodo === 'todo', `cas=${JSON.stringify(cas)} status=${orderStillTodo}`);

  // ---- 改选最新空闲位并完成转位 ----
  await page.click('[data-testid="confirm-back-map"]');
  await page.waitForSelector('[data-testid="cross-map-view"][data-sync="fresh"]', { timeout: 10000 });
  const finalSlot = await page.evaluate(() => window.__CROSS__.pickFreeParkSlot('ST-B', ['B-08', 'B-12']));
  metrics.finalSlot = finalSlot;
  check('改选时存在最新空闲目标位', !!finalSlot, `finalSlot=${finalSlot}`);
  await page.click(`[data-testid="map-slot-${finalSlot}"]`);
  await page.waitForFunction((s) => document.querySelector(`[data-testid="map-slot-${s}"]`)?.getAttribute('data-selected') === 'true', finalSlot, { timeout: 5000 });
  await page.click('[data-testid="map-to-confirm"]');
  await page.waitForSelector('[data-testid="cross-confirm-view"]', { timeout: 8000 });
  await page.waitForFunction(
    (s) => document.querySelector('[data-testid="confirm-latest-slot"]')?.getAttribute('data-state') === 'free' &&
      document.querySelector('[data-testid="confirm-latest-slot"]')?.getAttribute('data-slot') === s,
    finalSlot,
    { timeout: 8000 },
  );
  const submitEnabled = !(await page.isDisabled('[data-testid="cross-confirm-submit"]'));
  check(`改选 ${finalSlot} 后确认页最新状态=free 且提交可用`, submitEnabled, `submitEnabled=${submitEnabled}`);
  await shot(page, 'cross-confirm-fresh-free');

  await page.click('[data-testid="cross-confirm-submit"]');
  await page.waitForSelector('[data-testid="cross-transfer-result"]', { timeout: 10000 });
  await page.waitForTimeout(150);
  const result = await page.evaluate(({ id, bikeId }) => {
    const s = window.__CROSS__.snapshot();
    const o = s.orders.find((x) => x.id === id);
    const bike = s.bikes.find((b) => b.id === bikeId);
    const from = s.slots.find((x) => x.id === 'B-BUF-07');
    const to = s.slots.find((x) => x.id === o.finalTargetSlotId);
    const rec = s.transfers.find((t) => t.id === o.transferId);
    return {
      orderStatus: o?.status,
      transferId: o?.transferId,
      finalTarget: o?.finalTargetSlotId,
      bikeBorrow: bike?.borrowStationId,
      bikePhysical: bike?.physicalSlotId,
      bikeState: bike?.state,
      fromState: from?.status,
      fromOccupant: from?.occupant,
      toState: to?.status,
      toBike: to?.occupant?.bikeId,
      rec: rec ? { id: rec.id, from: rec.fromSlotId, to: rec.toSlotId, serviceMs: rec.serviceMs, note: rec.note } : null,
      canLendA: window.__CROSS__.canLendAt('ST-A', bikeId),
      canLendB: window.__CROSS__.canLendAt('ST-B', bikeId),
      aLendCount: window.__CROSS__.lendableBikes('ST-A').length,
    };
  }, { id: FEATURED_ID, bikeId: FEATURED_BIKE });
  metrics.transfer = result;
  check('转位完成：订单状态 transferred 且生成凭证', result.orderStatus === 'transferred' && !!result.transferId && !!result.rec, JSON.stringify({ status: result.orderStatus, id: result.transferId }));
  check(`实际转位：${FEATURED_BUFFER} 腾空（free 无占用）`, result.fromState === 'free' && !result.fromOccupant, `from=${result.fromState}`);
  check(`实际转位：目标 ${finalSlot} 真实占用为 ${FEATURED_BIKE}`, result.toState === 'occupied' && result.toBike === FEATURED_BIKE, `to=${finalSlot} state=${result.toState} bike=${result.toBike}`);
  check('车辆可借站由 A 翻转为 B（实物在目标位、状态 positioned）', result.bikeBorrow === 'ST-B' && result.bikePhysical === finalSlot && result.bikeState === 'positioned', JSON.stringify({ borrow: result.bikeBorrow, physical: result.bikePhysical, state: result.bikeState }));
  check('原站 A 不可再借 CB-2048（canLendAt A=false，B=true）', result.canLendA === false && result.canLendB === true, `A=${result.canLendA} B=${result.canLendB}`);
  check(`A 站可借清单计数较转位前 -1（${aLendBefore} → ${result.aLendCount}）`, result.aLendCount === aLendBefore - 1, `before=${aLendBefore} after=${result.aLendCount}`);
  check('转位凭证记录来源→目标与调度说明', result.rec?.from === FEATURED_BUFFER && result.rec?.to === finalSlot && (result.rec?.note || '').includes('三轮往返保留说明'), JSON.stringify(result.rec));
  await shot(page, 'cross-transfer-result');

  // 结果页原站借出守卫（DOM 面板 + 点击校验）
  await page.waitForSelector('[data-testid="origin-lend-panel"][data-lendable="false"]', { timeout: 5000 });
  await page.click('[data-testid="cross-origin-lend-attempt"]');
  await page.waitForSelector('[data-testid="origin-lend-result"][data-ok="false"]', { timeout: 5000 });
  const lendResult = await page.getAttribute('[data-testid="origin-lend-result"]', 'data-code');
  const lendMsg = await page.textContent('[data-testid="origin-lend-result"]');
  check('界面执行 A 站借出校验被拦截（not_at_station）', lendResult === 'not_at_station' && (lendMsg || '').includes('A 站不可再借'), `code=${lendResult}`);
  await shot(page, 'cross-origin-blocked');

  // 历史独立页出现新记录
  await page.goto(`${base}/?lang=zh#/cross/history`, { waitUntil: 'load' });
  await page.waitForSelector('[data-testid="cross-history-view"]', { timeout: 8000 });
  await page.waitForSelector(`[data-testid="cross-history-item"][data-order-id="${FEATURED_ID}"][data-new="true"]`, { timeout: 6000 });
  const histCount = await page.locator('[data-testid="cross-history-item"]').count();
  const moveText = await page.textContent(`[data-testid="history-move-${(await page.getAttribute(`[data-testid="cross-history-item"][data-order-id="${FEATURED_ID}"]`, 'data-transfer-id'))}"]`).catch(() => '');
  check('历史页出现本次转位记录且总数 5（4 种子 + 1 新）', histCount === 5, `count=${histCount}`);
  check('历史记录实际转位路径 B-BUF-07 → 最终目标', (moveText || '').includes(FEATURED_BUFFER) && (moveText || '').includes(finalSlot), moveText.replace(/\s+/g, ' '));
  await shot(page, 'cross-history-final');

  // 位图终态
  await page.goto(`${base}/?lang=zh#/cross/map/ST-B`, { waitUntil: 'load' });
  await page.waitForSelector('[data-testid="cross-map-view"][data-sync="fresh"]', { timeout: 8000 });
  const finalMap = await page.evaluate(({ buf, target, race1, race2, bike }) => {
    const q = (id) => document.querySelector(`[data-testid="map-slot-${id}"]`);
    return {
      buf: q(buf)?.getAttribute('data-state'),
      target: { id: target, state: q(target)?.getAttribute('data-state'), bike: q(target)?.getAttribute('data-occupant-bike') },
      race1: q(race1)?.getAttribute('data-occupant-plate'),
      race2: q(race2)?.getAttribute('data-occupant-plate'),
    };
  }, { buf: FEATURED_BUFFER, target: finalSlot, race1: RACE1_SLOT, race2: RACE2_SLOT });
  check('位图终态：缓冲区 B-BUF-07 已空', finalMap.buf === 'free', `buf=${finalMap.buf}`);
  check(`位图终态：目标 ${finalSlot} 占车 CB-2048`, finalMap.target.state === 'occupied' && finalMap.target.bike === FEATURED_BIKE, JSON.stringify(finalMap.target));
  check('位图终态：两次抢位车辆仍真实占用 B-08/B-12', finalMap.race1 === RACE1_PLATE && finalMap.race2 === RACE2_PLATE, `${finalMap.race1} / ${finalMap.race2}`);
  await shot(page, 'cross-map-final');

  check('主流程无页面运行时错误', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 400));
  metrics.finalTiming = await page.evaluate(() => ({ calls: window.__CROSS_TIMING__?.calls ?? [], events: window.__CROSS_TIMING__?.events ?? [] }));
  metrics.requestCount = requests.length;
  await sc.context.close();
}

async function scenarioMobileChecks(browser, base, metrics) {
  const sc = await makeContext(browser, { mobile: true, seedSession: true });
  const { page, pageErrors } = sc;
  await page.goto(`${base}/?lang=zh#/cross/map/ST-B`, { waitUntil: 'load', timeout: 30000 });
  await page.waitForSelector('[data-testid="cross-map-view"][data-sync="fresh"]', { timeout: 12000 });
  const overflowMap = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  check('390px 位图无横向溢出', overflowMap.sw <= 390, JSON.stringify(overflowMap));
  await shot(page, 'cross-mobile-map');
  await page.goto(`${base}/?lang=zh#/cross`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="cross-order-item"]').length === 30);
  const overflowQueue = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  check('390px 队列页无横向溢出', overflowQueue.sw <= 390, JSON.stringify(overflowQueue));
  await shot(page, 'cross-mobile-queue');
  check('移动场景无页面运行时错误', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 300));
  metrics.mobile = { overflowMap, overflowQueue };
  await sc.context.close();
}

async function main() {
  if (!existsSync(path.join(ROOT, 'dist', 'index.html')) && !process.env.CROSS_BASE_URL && !process.env.BASE_URL) {
    console.error('dist 不存在，请先运行 npm run build（或 npm run verify:cross）');
    process.exit(2);
  }
  const pw = await loadPlaywright();
  const executable = findChromiumExecutable();
  console.log(`Playwright loaded; Chromium: ${executable || 'playwright 默认解析'}`);

  const browser = await pw.chromium.launch({
    executablePath: executable,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-crash-reporter', '--disable-breakpad', '--force-color-profile=srgb'],
  });

  let serverInfo = null;
  let base = process.env.CROSS_BASE_URL || process.env.BASE_URL;
  if (!base) {
    serverInfo = await startServer();
    base = serverInfo.base;
    console.log(`跨站验证服务器已启动: ${base}`);
  } else {
    console.log(`复用外部 BASE_URL=${base}`);
  }

  const metrics = {};
  const summary = {
    generatedAt: new Date().toISOString(),
    task: '异站还车接收与实际转位 · 100ms RTT Chromium 端到端验证',
    environment: {
      node: process.version,
      playwright: '/opt/node-22/lib/node_modules/playwright@1.65.1 (global)',
      chromiumExecutable: executable || 'default',
      mainViewport: VIEWPORT,
      mobileViewport: MOBILE_VIEWPORT,
      network: { latencyMs: RTT_MS, downloadThroughputBps: 10_000_000, uploadThroughputBps: 10_000_000, coldCacheDisabled: true },
      base,
    },
    limits: LIMITS,
    metrics,
    checks,
    artifacts,
  };

  try {
    await scenarioCold(browser, base, metrics);
    await scenarioMain(browser, base, metrics);
    await scenarioMobileChecks(browser, base, metrics);
  } catch (e) {
    console.error('场景执行异常:', e);
    checks.push({ name: '跨站验证完整执行（无未捕获异常）', pass: false, detail: String(e && e.stack ? e.stack : e).slice(0, 600) });
  }

  await browser.close().catch(() => {});
  if (serverInfo) serverInfo.child.kill('SIGTERM');

  const failed = checks.filter((c) => !c.pass);
  summary.pass = failed.length === 0;
  summary.failedCount = failed.length;
  writeFileSync(path.join(REPORT_DIR, 'cross-verification-report.json'), JSON.stringify(summary, null, 2));

  const md = [];
  md.push('# 异站还车 · 接收与实际转位验证报告');
  md.push('');
  md.push(`- 生成时间：${summary.generatedAt}`);
  md.push(`- 条件：Chromium ${executable ? path.basename(path.dirname(path.dirname(executable))) : 'default'}，主视口 ${VIEWPORT.width}×${VIEWPORT.height}，CDP 往返延迟 **${RTT_MS} ms**（带宽放宽）；冷开上下文禁缓存`);
  md.push(`- 服务器：${base}`);
  md.push(`- 结论：**${summary.pass ? '全部通过 ✅' : `存在 ${failed.length} 项失败 ❌`}**（${checks.length} 项断言）`);
  md.push('');
  md.push('## 关键时序（实测）');
  md.push('');
  md.push('| 环节 | 指标 | 阈值 | 实测 |');
  md.push('| --- | --- | --- | --- |');
  const c = metrics.cold || {};
  md.push(`| 冷开队列可办 | app queueReadyAt | ≤ ${LIMITS.coldQueueMs}ms | ${c.queueReadyAtMs ?? '—'} ms |`);
  for (const b of metrics.back || []) {
    md.push(`| 第${b.round}次后退恢复 | 墙钟 / app | ≤ ${LIMITS.backRestoreMs}ms | ${b.wallMs} ms / ${b.appMs} ms（焦点恢复=${b.focus}） |`);
  }
  if (metrics.bookmark) md.push(`| 书签直开 #15 | 墙钟 / app interactive | ≤ ${LIMITS.bookmarkMs}ms | ${metrics.bookmark.wallMs} ms / ${metrics.bookmark.appInteractiveAtMs} ms |`);
  if (metrics.refresh) md.push(`| 刷新恢复 #7 | 墙钟 / app interactive | ≤ ${LIMITS.refreshMs}ms | ${metrics.refresh.wallMs} ms / ${metrics.refresh.appInteractiveAtMs} ms |`);
  if (metrics.transfer) md.push(`| 转位提交往返 | serviceMs | 含 ${RTT_MS}ms RTT | ${metrics.transfer.rec?.serviceMs ?? '—'} ms |`);
  md.push('');
  md.push('## 冷开 / 刷新资源（ResourceTiming transferSize）');
  md.push('');
  md.push(`- 冷开合计传输 **${c.totalTransferBytes ?? '—'} B**，资源分类 ${JSON.stringify(c.counts ?? {})}，导航 DCL=${c.nav?.domContentLoadedMs ?? '—'}ms / load=${c.nav?.loadEventMs ?? '—'}ms。`);
  const br = metrics.bookmarkResources;
  if (br) md.push(`- 书签整页直开合计 **${br.totalTransferBytes} B**，分类 ${JSON.stringify(br.counts)}。`);
  const rf = metrics.refreshResources;
  if (rf) md.push(`- 刷新恢复合计 **${rf.totalTransferBytes} B**（哈希资源不可变缓存），分类 ${JSON.stringify(rf.counts)}。`);
  const calls = metrics.serviceCallsBeforeBookmark || [];
  if (calls.length) {
    md.push('');
    md.push('### 三次往返期间车位服务调用（引擎延迟层实测）');
    md.push('');
    md.push('| 调用 | 耗时 ms | 配置 RTT | 结果 |');
    md.push('| --- | --- | --- | --- |');
    for (const call of calls.slice(-12)) md.push(`| ${call.name} | ${call.durationMs} | ${call.rttMs} | ${call.ok ? 'ok' : 'fail'} |`);
  }
  md.push('');
  md.push('## 转位与原站冻结');
  md.push('');
  if (metrics.transfer) {
    const t = metrics.transfer;
    md.push(`- 订单 ${FEATURED_ID}：${t.orderStatus}，凭证 ${t.transferId}，路径 ${FEATURED_BUFFER} → ${t.finalTarget}。`);
    md.push(`- 来源位状态=${t.fromState}；目标位=${t.toState}（占用车 ${t.toBike}）；车辆 borrowStation=${t.bikeBorrow}，state=${t.bikeState}。`);
    md.push(`- 原站 A 可借 CB-2048：canLendAt=${t.canLendA}；A 可借清单 ${metrics.aLendBefore} → ${t.aLendCount}。`);
  }
  md.push('');
  md.push('## 检查项');
  md.push('');
  for (const ch of checks) md.push(`- [${ch.pass ? 'x' : ' '}] ${ch.name}${ch.detail ? ` — \`${ch.detail}\`` : ''}`);
  md.push('');
  md.push('## 产物');
  md.push('');
  for (const a of artifacts) md.push(`- \`reports/${a.file}\` ${a.exists ? `(${a.bytes} B)` : '（缺失）'}`);
  md.push('');
  writeFileSync(path.join(REPORT_DIR, 'cross-verification-report.md'), md.join('\n'));

  console.log(`\n报告已写入 reports/cross-verification-report.json / .md`);
  console.log(summary.pass ? 'CROSS_VERIFY_ALL_PASS' : `CROSS_VERIFY_HAS_FAILURES: ${failed.length}`);
  process.exit(summary.pass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
