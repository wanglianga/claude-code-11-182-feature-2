/**
 * 异站还车演示数据（确定性种子，无随机数，保证自动化编排可重复）。
 *
 * 布局约定（脚本与 UI 共用这些稳定 ID）：
 * - ST-A「A 站 · 东湖枢纽」是 30 条异站还车单的原站 / 资产归属站；
 *   A-01..A-18 为 A 站停车槽，A-01..A-12 停有 A 站自有车。
 * - ST-B「B 站 · 海湾中心」是接收站：
 *   - B-01..B-24 为停车目标位（4 行 × 6 列）；其中 B-08、B-12、B-20 等
 *     在种子里保持空闲，供“查图 → 被抢 → 改选”编排使用；
 *   - B-BUF-01..B-BUF-30 为临时缓冲区（与 30 条待办一一对应），
 *     第 7 单 CR-20261209-007 的车 CB-2048（京A·E2048）暂存在 B-BUF-07。
 */
import type {
  Bike,
  CrossOrder,
  CrossSnapshot,
  Slot,
  Station,
  TransferRecord,
} from './types';

export const CROSS_DATE_PREFIX = 'CR-20261209';
export const FEATURED_ORDER_SEQ = 7;
export const BOOKMARK_ORDER_SEQ = 15;
export const FEATURED_ORDER_ID = `${CROSS_DATE_PREFIX}-${String(FEATURED_ORDER_SEQ).padStart(3, '0')}`;
export const BOOKMARK_ORDER_ID = `${CROSS_DATE_PREFIX}-${String(BOOKMARK_ORDER_SEQ).padStart(3, '0')}`;
export const FEATURED_BIKE_ID = 'CB-2048';
export const FEATURED_BIKE_PLATE = '京A·E2048';
export const FEATURED_BUFFER_SLOT = `B-BUF-${String(FEATURED_ORDER_SEQ).padStart(2, '0')}`;

/** 种子中 B 站停车目标位被占用的槽号（其余空闲；刻意不含 08/12/16/20）。 */
const B_PARK_OCCUPIED = new Set([1, 2, 3, 5, 6, 7, 10, 11, 13, 14, 15, 17, 18, 21, 22]);
/** A 站被自有车占用的槽号 1..12。 */
const A_PARK_OCCUPIED_COUNT = 12;

const CUSTOMER_NAMES = [
  '顾客 · 周野', '顾客 · 林舟', '顾客 · 苏晴', '顾客 · 陈默', '顾客 · 韩雪',
  '顾客 · 许巍', '顾客 · 何欢', '顾客 · 高翔', '顾客 · 罗琳', '顾客 · 郑凯',
  '顾客 · 梁溪', '顾客 · 谢楠', '顾客 · 宋佳', '顾客 · 唐糖', '顾客 · 许安',
  '顾客 · 冯远', '顾客 · 于蓝', '顾客 · 董策', '顾客 · 萧然', '顾客 · 程曦',
  '顾客 · 曹阳', '顾客 · 袁梦', '顾客 · 邓超', '顾客 · 叶问', '顾客 · 蒋欣',
  '顾客 · 沈括', '顾客 · 韩梅', '顾客 · 杨烁', '顾客 · 朱珠', '顾客 · 秦朗',
];

export const CROSS_STATIONS: Station[] = [
  {
    id: 'ST-A',
    code: 'A',
    nameZh: 'A 站 · 东湖枢纽',
    nameAr: 'المحطة A · محور دونغهو',
    role: 'origin',
  },
  {
    id: 'ST-B',
    code: 'B',
    nameZh: 'B 站 · 海湾中心',
    nameAr: 'المحطة B · مركز الخليج',
    role: 'receive',
  },
];

function buildSlots(): Slot[] {
  const slots: Slot[] = [];

  // A 站停车槽 3 行 × 6 列
  for (let n = 1; n <= 18; n += 1) {
    const row = Math.floor((n - 1) / 6);
    const col = (n - 1) % 6;
    const occupied = n <= A_PARK_OCCUPIED_COUNT;
    slots.push({
      id: `A-${String(n).padStart(2, '0')}`,
      stationId: 'ST-A',
      kind: 'park',
      row,
      col,
      status: occupied ? 'occupied' : 'free',
      occupant: occupied
        ? {
            bikeId: `CA-${String(n).padStart(2, '0')}`,
            plate: `京A·D${1000 + n}`,
            kind: 'station',
            noteZh: 'A 站自有车辆',
          }
        : null,
    });
  }

  // B 站停车目标位 4 行 × 6 列
  for (let n = 1; n <= 24; n += 1) {
    const row = Math.floor((n - 1) / 6);
    const col = (n - 1) % 6;
    const occupied = B_PARK_OCCUPIED.has(n);
    slots.push({
      id: `B-${String(n).padStart(2, '0')}`,
      stationId: 'ST-B',
      kind: 'park',
      row,
      col,
      status: occupied ? 'occupied' : 'free',
      occupant: occupied
        ? {
            bikeId: `BB-${String(n).padStart(2, '0')}`,
            plate: `京B·D${2000 + n}`,
            kind: 'station',
            noteZh: 'B 站自有车辆',
          }
        : null,
    });
  }

  // B 站临时缓冲区 5 行 × 6 列 = 30 个暂存位，与 30 条异站还车单一一对一一对应
  for (let n = 1; n <= 30; n += 1) {
    const row = Math.floor((n - 1) / 6);
    const col = (n - 1) % 6;
    const isFeatured = n === FEATURED_ORDER_SEQ;
    const bikeId = isFeatured ? FEATURED_BIKE_ID : `CB-${2100 + n}`;
    const plate = isFeatured ? FEATURED_BIKE_PLATE : `京A·E${2100 + n}`;
    slots.push({
      id: `B-BUF-${String(n).padStart(2, '0')}`,
      stationId: 'ST-B',
      kind: 'buffer',
      row,
      col,
      // 种子里缓冲区全部被异站还车车辆真实占用
      status: 'occupied',
      occupant: {
        bikeId,
        plate,
        kind: 'cross-pending',
        noteZh: `异站还车待转位 · ${CROSS_DATE_PREFIX}-${String(n).padStart(3, '0')}`,
      },
    });
  }

  return slots;
}

function buildBikes(): Bike[] {
  const bikes: Bike[] = [];

  // A 站自有车（停在 A 槽，可在 A 借）
  for (let n = 1; n <= A_PARK_OCCUPIED_COUNT; n += 1) {
    bikes.push({
      id: `CA-${String(n).padStart(2, '0')}`,
      plate: `京A·D${1000 + n}`,
      nameZh: `东湖通勤车 ${n} 号`,
      nameAr: `دراجة دونغهو ${n}`,
      homeStationId: 'ST-A',
      physicalStationId: 'ST-A',
      physicalSlotId: `A-${String(n).padStart(2, '0')}`,
      borrowStationId: 'ST-A',
      state: 'at-home',
    });
  }

  // B 站自有车（停在 B 目标位）
  for (const n of B_PARK_OCCUPIED) {
    bikes.push({
      id: `BB-${String(n).padStart(2, '0')}`,
      plate: `京B·D${2000 + n}`,
      nameZh: `海湾中心车 ${n} 号`,
      nameAr: `دراجة الخليج ${n}`,
      homeStationId: 'ST-B',
      physicalStationId: 'ST-B',
      physicalSlotId: `B-${String(n).padStart(2, '0')}`,
      borrowStationId: 'ST-B',
      state: 'at-home',
    });
  }

  // 30 条异站还车单对应的车：实物在 B 缓冲区，资产/可借站在转位确认前仍挂 A
  for (let n = 1; n <= 30; n += 1) {
    const isFeatured = n === FEATURED_ORDER_SEQ;
    bikes.push({
      id: isFeatured ? FEATURED_BIKE_ID : `CB-${2100 + n}`,
      plate: isFeatured ? FEATURED_BIKE_PLATE : `京A·E${2100 + n}`,
      nameZh: isFeatured ? '星航纯电轿车 A（异站还车）' : `异站还车车辆 ${n} 号`,
      nameAr: isFeatured ? 'سيارة ستار A (إرجاع لمحطة أخرى)' : `مركبة إرجاع ${n}`,
      homeStationId: 'ST-A',
      physicalStationId: 'ST-B',
      physicalSlotId: `B-BUF-${String(n).padStart(2, '0')}`,
      // 关键：转位确认前 borrowStation 仍是原站 A
      borrowStationId: 'ST-A',
      state: 'cross-pending',
    });
  }

  return bikes;
}

function isoMinutesAgo(min: number): string {
  return new Date(Date.now() - min * 60_000).toISOString();
}
function msAgo(min: number): number {
  return Date.now() - min * 60_000;
}

function buildOrders(): CrossOrder[] {
  const orders: CrossOrder[] = [];
  for (let n = 1; n <= 30; n += 1) {
    const id = `${CROSS_DATE_PREFIX}-${String(n).padStart(3, '0')}`;
    const isFeatured = n === FEATURED_ORDER_SEQ;
    orders.push({
      id,
      seq: n,
      createdAtMs: msAgo(40 - n), // 序号越大越早进入队列一点，保证列表稳定
      customerName: CUSTOMER_NAMES[n - 1],
      customerPhone: `138****${String(1000 + n).slice(1)}`,
      originStationId: 'ST-A',
      receiveStationId: 'ST-B',
      bikeId: isFeatured ? FEATURED_BIKE_ID : `CB-${2100 + n}`,
      stagingSlotId: `B-BUF-${String(n).padStart(2, '0')}`,
      status: 'todo',
    });
  }
  return orders;
}

/** 历史区预置 4 条已完成转位，使“历史可独立打开”时有真实数据。 */
function buildHistory(): TransferRecord[] {
  const seeds: Array<{ seq: number; to: string; mins: number; bike: string; plate: string }> = [
    { seq: 31, to: 'B-04', mins: 180, bike: 'CB-2031', plate: '京A·E2031' },
    { seq: 32, to: 'B-09', mins: 150, bike: 'CB-2032', plate: '京A·E2032' },
    { seq: 33, to: 'B-16', mins: 96, bike: 'CB-2033', plate: '京A·E2033' },
    { seq: 34, to: 'B-19', mins: 42, bike: 'CB-2034', plate: '京A·E2034' },
  ];
  return seeds.map((s, i) => ({
    id: `TR-SEED-${String(i + 1).padStart(3, '0')}`,
    orderId: `${CROSS_DATE_PREFIX}-${String(s.seq).padStart(3, '0')}`,
    seq: s.seq,
    bikeId: s.bike,
    plate: s.plate,
    originStationId: 'ST-A',
    receiveStationId: 'ST-B',
    fromSlotId: `B-BUF-${String((s.seq % 30) + 1).padStart(2, '0')}`,
    toSlotId: s.to,
    dispatcherUsername: 'dispatch01',
    dispatcherName: '调度员 · 陈屿',
    note: '早高峰异站还车，按位图空位完成转位。',
    atMs: msAgo(s.mins),
    atIso: isoMinutesAgo(s.mins),
    serviceMs: 100 + i * 7,
    slotVersion: 100 + i,
  }));
}

export function buildCrossSnapshot(): CrossSnapshot {
  return {
    version: 1,
    seededAtMs: Date.now(),
    stations: CROSS_STATIONS,
    slots: buildSlots(),
    bikes: buildBikes(),
    orders: buildOrders(),
    transfers: buildHistory(),
  };
}
