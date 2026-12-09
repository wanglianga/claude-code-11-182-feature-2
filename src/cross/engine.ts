/**
 * 异站还车领域引擎（浏览器内权威状态 + 可配置往返延迟的“车位服务”层）。
 *
 * 设计要点：
 * - CrossSnapshot 是车位 / 车辆 / 订单 / 历史的唯一权威状态，持久化到
 *   localStorage（刷新与书签整页进入后状态连续）；
 * - 所有“取车位 / 提交转位”都经过 roundTrip()：按 rttMs（默认 100ms，
 *   与验证脚本对 Chromium 施加的 100ms RTT 对应）模拟一次后端往返，
 *   并记录真实耗时到 timing.calls，供验证报告核对“实际等待”；
 * - 占用变化（含验证脚本注入的“并发抢位”）立即更新权威快照，位图实时反映；
 * - commitTransfer 在提交时做原子校验：目标位必须仍为 free，否则抛
 *   CrossSlotConflictError 并带回最新槽位——UI 绝不能拿旧空位确认；
 * - 转位成功后：来源缓冲区腾空、目标位被本车占用、车辆可借站 A→B，
 *   原站 A 的 lendable 清单立即移除该车（canLendAt('ST-A', ...) === false）。
 *
 * 自动化通过 window.__CROSS__ 驱动 / 断言；window.__CROSS_TIMING__ 读取时序。
 */
import { buildCrossSnapshot, FEATURED_ORDER_ID } from './seed';
import { draftStore } from './drafts';
import {
  CrossSlotConflictError,
  type CrossDraft,
  type CrossSnapshot,
  type CrossTiming,
  type LendCheckResult,
  type ServiceCallLog,
  type Slot,
  type SlotOccupant,
  type StationId,
  type TransferRequest,
  type TransferRecord,
} from './types';

const STATE_KEY = 'cross-station-state-v2';
const RTT_KEY = 'cross-rtt-ms';
export const DEFAULT_RTT_MS = 100;

function resolveRttMs(): number {
  try {
    const q = new URLSearchParams(window.location.search).get('rtt');
    if (q && /^\d+$/.test(q)) return Math.max(0, Number(q));
    const saved = window.localStorage.getItem(RTT_KEY);
    if (saved && /^\d+$/.test(saved)) return Math.max(0, Number(saved));
  } catch {
    /* ignore */
  }
  return DEFAULT_RTT_MS;
}

function loadSnapshot(): CrossSnapshot {
  try {
    const raw = window.localStorage.getItem(STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CrossSnapshot;
      if (parsed && Array.isArray(parsed.slots) && parsed.slots.length > 0 && Array.isArray(parsed.orders) && parsed.orders.length === 30) {
        return parsed;
      }
    }
  } catch {
    /* 损坏则重建种子 */
  }
  return buildCrossSnapshot();
}

type Listener = () => void;

export interface CrossDebugApi {
  snapshot: () => CrossSnapshot;
  getState: () => CrossSnapshot;
  timing: CrossTiming;
  rttMs: number;
  fetchSlots: (stationId: StationId) => Promise<Slot[]>;
  bootstrap: () => Promise<CrossSnapshot>;
  commitTransfer: (req: TransferRequest) => Promise<TransferRecord>;
  debugOccupy: (stationId: StationId, slotId: string, occupant?: Partial<SlotOccupant>) => Slot;
  debugReset: () => void;
  resetForTest: () => void;
  pickFreeParkSlot: (stationId: StationId, exclude?: string[]) => string | null;
  canLendAt: (stationId: StationId, bikeId: string) => boolean;
  lendableBikes: (stationId: StationId) => { id: string; plate: string }[];
  attemptLend: (stationId: StationId, bikeId: string) => LendCheckResult;
  getDraft: (orderId: string) => CrossDraft | undefined;
  saveDraft: (draft: CrossDraft) => void;
  featuredOrderId: string;
}

declare global {
  interface Window {
    __CROSS__?: CrossDebugApi;
    __CROSS_TIMING__?: CrossTiming;
  }
}

class CrossEngine {
  state: CrossSnapshot = loadSnapshot();
  readonly rttMs: number = resolveRttMs();
  readonly timing: CrossTiming = {
    bootAt: typeof performance !== 'undefined' ? Math.round(performance.now() * 100) / 100 : 0,
    queueReadyAt: null,
    orderInteractiveAt: {},
    mapPaintedAt: {},
    lastHashChangeAt: null,
    lastBackRestoreMs: null,
    backRestores: [],
    lastBookmarkInteractiveAt: null,
    calls: [],
    events: [],
  };

  private listeners = new Set<Listener>();

  constructor() {
    this.persist();
    this.installDebugHook();
    if (typeof window !== 'undefined') {
      window.__CROSS_TIMING__ = this.timing;
      // 捕获阶段最早记录 hash 导航起点，保证后退恢复计时 t0 不晚于任何 React 监听。
      window.addEventListener(
        'hashchange',
        () => {
          this.timing.lastHashChangeAt = Math.round(performance.now() * 100) / 100;
        },
        true,
      );
    }
  }

  /* ---------- 订阅（useSyncExternalStore） ---------- */
  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = (): CrossSnapshot => this.state;

  private commit(): void {
    // 顶层替换引用，保证 useSyncExternalStore / React 重渲染
    this.state = { ...this.state };
    this.persist();
    this.listeners.forEach((fn) => fn());
  }

  private persist(): void {
    try {
      window.localStorage.setItem(STATE_KEY, JSON.stringify(this.state));
    } catch {
      /* 存储不可用仅内存态 */
    }
  }

  event(name: string): void {
    this.timing.events.push({ t: Math.round(performance.now() * 100) / 100, name });
    if (this.timing.events.length > 120) this.timing.events.shift();
  }

  /** 记录一次 hash 导航起点（用于测量后退恢复耗时）。 */
  noteHashChange(): void {
    this.timing.lastHashChangeAt = Math.round(performance.now() * 100) / 100;
  }

  markQueueReady(): void {
    if (this.timing.queueReadyAt == null) {
      this.timing.queueReadyAt = Math.round(performance.now() * 100) / 100;
      this.event('queue-ready');
    }
  }

  markOrderInteractive(orderId: string): number {
    const at = Math.round(performance.now() * 100) / 100;
    if (this.timing.orderInteractiveAt[orderId] == null) this.timing.orderInteractiveAt[orderId] = at;
    this.event(`order-interactive:${orderId}`);
    return at;
  }

  markMapPainted(stationId: StationId): number {
    const at = Math.round(performance.now() * 100) / 100;
    this.timing.mapPaintedAt[stationId] = at;
    this.event(`map-painted:${stationId}`);
    return at;
  }

  recordBackRestore(ms: number): number {
    const rounded = Math.round(ms * 100) / 100;
    this.timing.lastBackRestoreMs = rounded;
    this.timing.backRestores.push(rounded);
    this.event(`back-restore:${rounded}ms`);
    return rounded;
  }

  markBookmarkInteractive(orderId: string): number {
    const at = this.markOrderInteractive(orderId);
    this.timing.lastBookmarkInteractiveAt = at;
    return at;
  }

  /* ---------- 延迟往返层 ---------- */
  private roundTrip<T>(name: string, producer: () => T): Promise<T> {
    const rtt = this.rttMs;
    const start = performance.now();
    return new Promise<T>((resolve, reject) => {
      window.setTimeout(() => {
        try {
          const value = producer();
          const durationMs = Math.round((performance.now() - start) * 100) / 100;
          this.logCall({ name, atMs: Math.round(start), durationMs, rttMs: rtt, ok: true });
          resolve(value);
        } catch (err) {
          const durationMs = Math.round((performance.now() - start) * 100) / 100;
          this.logCall({
            name,
            atMs: Math.round(start),
            durationMs,
            rttMs: rtt,
            ok: false,
            detail: err instanceof Error ? err.message : String(err),
          });
          reject(err);
        }
      }, rtt);
    });
  }

  private logCall(row: ServiceCallLog): void {
    this.timing.calls.push(row);
    if (this.timing.calls.length > 80) this.timing.calls.shift();
  }

  /** 拉取某站最新槽位（一次模拟往返）。返回克隆，避免调用方改到权威态。 */
  fetchSlots(stationId: StationId): Promise<Slot[]> {
    return this.roundTrip(`slots:${stationId}`, () =>
      this.state.slots
        .filter((s) => s.stationId === stationId)
        .map((s) => ({ ...s, occupant: s.occupant ? { ...s.occupant } : null })),
    );
  }

  bootstrap(): Promise<CrossSnapshot> {
    return this.roundTrip('bootstrap', () => this.state);
  }

  /* ---------- 查询 / 业务判据 ---------- */
  getOrder(orderId: string) {
    return this.state.orders.find((o) => o.id === orderId);
  }

  getSlot(slotId: string): Slot | undefined {
    return this.state.slots.find((s) => s.id === slotId);
  }

  /** 按位图网格顺序返回某站第一个空闲停车目标位（可排除已被抢的候选）。 */
  pickFreeParkSlot(stationId: StationId, exclude: string[] = []): string | null {
    const excluded = new Set(exclude);
    const found = this.state.slots.find(
      (s) => s.stationId === stationId && s.kind === 'park' && s.status === 'free' && !excluded.has(s.id),
    );
    return found?.id ?? null;
  }

  /** 某车当前是否可在某站借出：转位确认前 CB-2048 的 borrowStation 仍是 ST-A。 */
  canLendAt(stationId: StationId, bikeId: string): boolean {
    const bike = this.state.bikes.find((b) => b.id === bikeId);
    return !!bike && bike.borrowStationId === stationId;
  }

  lendableBikes(stationId: StationId) {
    return this.state.bikes
      .filter((b) => b.borrowStationId === stationId)
      .map((b) => ({ id: b.id, plate: b.plate }));
  }

  attemptLend(stationId: StationId, bikeId: string): LendCheckResult {
    const bike = this.state.bikes.find((b) => b.id === bikeId);
    const stationLabel = stationId === 'ST-A' ? 'A 站' : 'B 站';
    if (!bike) {
      return { ok: false, code: 'bike_not_found', messageZh: `未找到车辆 ${bikeId}` };
    }
    if (bike.borrowStationId !== stationId) {
      const nowAt = bike.borrowStationId === 'ST-A' ? 'A 站' : 'B 站';
      return {
        ok: false,
        code: 'not_at_station',
        messageZh: `车辆 ${bikeId}（${bike.plate}）已完成异站转位，当前可借站为 ${nowAt}；${stationLabel}不可再借该车。`,
      };
    }
    return {
      ok: true,
      code: 'lendable',
      messageZh: `车辆 ${bikeId}（${bike.plate}）仍在 ${stationLabel} 可借名册内，可办理借出。`,
    };
  }

  /* ---------- 测试 / 并发注入 ---------- */
  /**
   * 模拟“查图期间另一辆车抢先占用某槽位”。立即写权威态并通知 UI，
   * 位图随之真实变化；下一次 fetchSlots / commit 都能读到最新占用。
   */
  debugOccupy(stationId: StationId, slotId: string, occupant?: Partial<SlotOccupant>): Slot {
    const slot = this.state.slots.find((s) => s.stationId === stationId && s.id === slotId);
    if (!slot) throw new Error(`unknown slot ${stationId}/${slotId}`);
    slot.status = 'occupied';
    slot.occupant = {
      bikeId: occupant?.bikeId ?? 'CB-RACE-09',
      plate: occupant?.plate ?? '京B·T9090',
      kind: occupant?.kind ?? 'race',
      noteZh: occupant?.noteZh ?? '并发还车抢先占用',
    };
    this.state.version += 1;
    this.event(`debug-occupy:${slotId}`);
    this.commit();
    return { ...slot, occupant: { ...slot.occupant } };
  }

  resetForTest(): void {
    this.state = buildCrossSnapshot();
    this.state.version = 1;
    draftStore.clear();
    this.timing.calls.length = 0;
    this.timing.events.length = 0;
    this.timing.backRestores.length = 0;
    this.timing.lastHashChangeAt = null;
    this.timing.lastBackRestoreMs = null;
    this.timing.lastBookmarkInteractiveAt = null;
    this.timing.orderInteractiveAt = {};
    this.timing.mapPaintedAt = {};
    this.timing.queueReadyAt = null;
    this.commit();
  }

  /* ---------- 核心：确认转位（原子校验 + 实际转位） ---------- */
  async commitTransfer(req: TransferRequest): Promise<TransferRecord> {
    const started = performance.now();
    const record = await this.roundTrip(`transfer:${req.orderId}`, () => this.applyTransfer(req));
    // 用包含往返等待的真实总耗时回填凭证
    record.serviceMs = Math.max(1, Math.round((performance.now() - started) * 100) / 100);
    this.persist();
    return record;
  }

  private applyTransfer(req: TransferRequest): TransferRecord {
    const s = this.state;
    const order = s.orders.find((o) => o.id === req.orderId);
    if (!order) throw new Error(`order not found: ${req.orderId}`);
    if (order.status === 'transferred') throw new Error(`order ${order.id} already transferred`);

    const target = s.slots.find((x) => x.id === req.targetSlotId);
    if (!target || target.stationId !== req.targetStationId) {
      throw new Error(`target slot not found: ${req.targetStationId}/${req.targetSlotId}`);
    }
    if (target.kind !== 'park') throw new Error(`目标 ${target.id} 是缓冲区，不能作为停车目标位`);
    // 关键并发闸门：提交瞬间再次校验最新占用，旧空位一律不得确认
    if (target.status !== 'free' || target.occupant) {
      throw new CrossSlotConflictError(target);
    }

    const bike = s.bikes.find((b) => b.id === order.bikeId);
    if (!bike) throw new Error(`bike not found: ${order.bikeId}`);
    const fromSlot = s.slots.find((x) => x.id === order.stagingSlotId) ?? null;

    const nowMs = Date.now();
    const rec: TransferRecord = {
      id: `TR-NEW-${String(s.transfers.length + 1).padStart(3, '0')}`,
      orderId: order.id,
      seq: order.seq,
      bikeId: bike.id,
      plate: bike.plate,
      originStationId: order.originStationId,
      receiveStationId: order.receiveStationId,
      fromSlotId: order.stagingSlotId,
      toSlotId: target.id,
      dispatcherUsername: req.dispatcherUsername,
      dispatcherName: req.dispatcherName,
      note: req.note.trim(),
      atMs: nowMs,
      atIso: new Date(nowMs).toISOString(),
      serviceMs: this.rttMs,
      slotVersion: s.version + 1,
    };

    // 1) 目标位真实占用为本车
    target.status = 'occupied';
    target.occupant = {
      bikeId: bike.id,
      plate: bike.plate,
      kind: 'cross-pending',
      noteZh: `异站还车转入 · ${order.id}`,
    };
    // 2) 来源临时缓冲区腾空
    if (fromSlot) {
      fromSlot.status = 'free';
      fromSlot.occupant = null;
    }
    // 3) 车辆实物与可借站同步到接收站 B → 原站 A 不可再借
    bike.physicalStationId = req.targetStationId;
    bike.physicalSlotId = target.id;
    bike.borrowStationId = req.targetStationId;
    bike.state = 'positioned';
    // 4) 订单闭环 + 历史
    order.status = 'transferred';
    order.finalTargetSlotId = target.id;
    order.transferId = rec.id;
    order.dispatcherName = req.dispatcherName;
    s.transfers.unshift(rec);
    s.version += 1;
    this.event(`transfer-done:${order.id}->${target.id}`);
    this.commit();
    return rec;
  }

  /* ---------- 调试 / 验证钩子 ---------- */
  private installDebugHook(): void {
    const api: CrossDebugApi = {
      snapshot: () => this.state,
      getState: () => this.state,
      timing: this.timing,
      rttMs: this.rttMs,
      fetchSlots: (sid) => this.fetchSlots(sid),
      bootstrap: () => this.bootstrap(),
      commitTransfer: (req) => this.commitTransfer(req),
      debugOccupy: (sid, slotId, occupant) => this.debugOccupy(sid, slotId, occupant),
      debugReset: () => this.resetForTest(),
      resetForTest: () => this.resetForTest(),
      pickFreeParkSlot: (sid, exclude) => this.pickFreeParkSlot(sid, exclude),
      canLendAt: (sid, bikeId) => this.canLendAt(sid, bikeId),
      lendableBikes: (sid) => this.lendableBikes(sid),
      attemptLend: (sid, bikeId) => this.attemptLend(sid, bikeId),
      getDraft: (oid) => draftStore.get(oid),
      saveDraft: (d) => draftStore.upsert(d),
      featuredOrderId: FEATURED_ORDER_ID,
    };
    window.__CROSS__ = api;
  }
}

/** 浏览器内单例（模块求值即安装 window.__CROSS__）。 */
export const crossEngine = new CrossEngine();

export { draftStore };
