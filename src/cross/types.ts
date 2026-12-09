/**
 * 异站还车接收与实际转位 · 领域模型。
 *
 * 业务场景：A 站（原站 / 资产归属站）调度员处理一条异站还车单——顾客把
 * 归属 A 站的车骑到 B 站（接收站），车暂存在 B 站临时缓冲区；调度员打开
 * B 站位图选择真实空闲的停车目标位，确认前必须拉取最新车位状态（查图期间
 * 该位可能已被其他车占用），确认后执行实际转位：缓冲区腾空、目标位被本车
 * 占用、车辆可借站由 A 翻转为 B，A 站随即不可再借该车。
 */

export type CrossLang = 'zh' | 'ar';

export type StationId = 'ST-A' | 'ST-B';

export interface Station {
  id: StationId;
  /** 站点代号 A / B */
  code: 'A' | 'B';
  nameZh: string;
  nameAr: string;
  /** 角色：A=原站（资产/可借归属），B=异站还车接收站 */
  role: 'origin' | 'receive';
}

export type SlotKind = 'park' | 'buffer';
export type SlotStatus = 'free' | 'occupied';

export type OccupantKind = 'station' | 'cross-pending' | 'race';

export interface SlotOccupant {
  bikeId: string;
  plate: string;
  kind: OccupantKind;
  /** 占用说明（中文，便于自动化断言与截图核对） */
  noteZh: string;
}

export interface Slot {
  /** 全局唯一槽位号，如 B-08（停车目标位）、B-BUF-07（临时缓冲区）、A-07 */
  id: string;
  stationId: StationId;
  kind: SlotKind;
  /** 网格行/列，用于位图布局 */
  row: number;
  col: number;
  status: SlotStatus;
  occupant: SlotOccupant | null;
}

/**
 * 车辆资产记录。
 * - physical*：实物当前所在（位图真实占用据此渲染）；
 * - borrowStationId：当前可借站。异站还车“转位确认”前仍挂原站 A 名册，
 *   确认转位成功后翻转为接收站 B —— 这正是“原站不可再借该车”的状态判据。
 */
export interface Bike {
  id: string;
  plate: string;
  nameZh: string;
  nameAr: string;
  homeStationId: StationId;
  physicalStationId: StationId;
  physicalSlotId: string | null;
  borrowStationId: StationId;
  state: 'at-home' | 'cross-pending' | 'positioned';
}

export type CrossOrderStatus = 'todo' | 'transferred' | 'cancelled';

export interface CrossOrder {
  /** CR-YYYYMMDD-NNN，固定业务日期前缀，便于书签与自动化断言 */
  id: string;
  /** 1..30，待办序号（也是缓冲区槽位序号） */
  seq: number;
  createdAtMs: number;
  customerName: string;
  customerPhone: string;
  originStationId: StationId;
  receiveStationId: StationId;
  bikeId: string;
  /** 异站还车到达后暂存的 B 站临时缓冲区槽位（转位“来源位”） */
  stagingSlotId: string;
  status: CrossOrderStatus;
  /** 转位完成后的最终目标停车位 */
  finalTargetSlotId?: string;
  transferId?: string;
  dispatcherName?: string;
}

export interface TransferRecord {
  id: string;
  orderId: string;
  seq: number;
  bikeId: string;
  plate: string;
  originStationId: StationId;
  receiveStationId: StationId;
  fromSlotId: string;
  toSlotId: string;
  dispatcherUsername: string;
  dispatcherName: string;
  note: string;
  atMs: number;
  atIso: string;
  /** 提交转位这一次“往返”实测耗时（含模拟 RTT） */
  serviceMs: number;
  /** 提交时的占用版本号（乐观并发依据） */
  slotVersion: number;
}

/** 跨站办理草稿：按单号持久化，后退 / 刷新 / 书签直开都能恢复说明与目标位。 */
export interface CrossDraft {
  orderId: string;
  note: string;
  targetStationId: StationId | null;
  targetSlotId: string | null;
  updatedAt: number;
}

export interface CrossSnapshot {
  /** 占用版本：任何槽位占用变化 +1，确认时做并发校验 */
  version: number;
  seededAtMs: number;
  stations: Station[];
  slots: Slot[];
  bikes: Bike[];
  orders: CrossOrder[];
  transfers: TransferRecord[];
}

export interface ServiceCallLog {
  name: string;
  atMs: number;
  durationMs: number;
  rttMs: number;
  ok: boolean;
  detail?: string;
}

export interface CrossTiming {
  /** 引擎模块初始化（≈ 应用启动）到该时刻的 performance.now() 基准 */
  bootAt: number;
  queueReadyAt: number | null;
  /** 各路由首帧可交互时刻（相对 navigation start / 文档起点） */
  orderInteractiveAt: Record<string, number>;
  mapPaintedAt: Record<string, number>;
  /** 最近一次 hashchange 的 performance.now() 时间戳（后退恢复计时起点） */
  lastHashChangeAt: number | null;
  /** 最近一次浏览器后退 hashchange → 订单视图可交互的毫秒数 */
  lastBackRestoreMs: number | null;
  backRestores: number[];
  /** 最近一次书签整页直开订单的可交互时刻（performance.now 毫秒） */
  lastBookmarkInteractiveAt: number | null;
  calls: ServiceCallLog[];
  events: { t: number; name: string; }[];
}

export interface TransferRequest {
  orderId: string;
  targetStationId: StationId;
  targetSlotId: string;
  note: string;
  dispatcherUsername: string;
  dispatcherName: string;
}

export interface LendCheckResult {
  ok: boolean;
  code: 'lendable' | 'not_at_station' | 'bike_not_found';
  messageZh: string;
}

/** 确认时目标位已被抢占：携带最新槽位状态，UI 必须改选而不能拿旧空位确认。 */
export class CrossSlotConflictError extends Error {
  code = 'slot-occupied' as const;
  slot: Slot;
  constructor(slot: Slot) {
    super(`目标位 ${slot.id} 已被占用`);
    this.name = 'CrossSlotConflictError';
    this.slot = slot;
  }
}
