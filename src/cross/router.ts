/**
 * 零依赖 hash 路由：位图 / 订单办理 / 确认 / 历史均可独立打开、可收藏为书签。
 * 形如：
 *   #/cross                         待办队列（总览）
 *   #/cross/order/CR-...-007        某条异站还车单办理（说明 + 目标位）
 *   #/cross/map/ST-B?order=CR-...   B 站位图（可带 order 上下文写草稿）
 *   #/cross/confirm/CR-...-007       确认转位（确认前拉取最新车位）
 *   #/cross/history                 转位历史
 * hash 变化不触发整页加载，浏览器后退走 hashchange，配合持久化草稿实现毫秒级恢复。
 */
import { useEffect, useState } from 'react';
import type { StationId } from './types';

export type CrossRoute =
  | { name: 'queue' }
  | { name: 'order'; orderId: string }
  | { name: 'map'; stationId: StationId; orderId?: string }
  | { name: 'confirm'; orderId?: string }
  | { name: 'history' };

export const CROSS_HASH_PREFIX = '#/cross';

export function isCrossHash(hash: string): boolean {
  return hash.startsWith(CROSS_HASH_PREFIX) || hash === '#/cross/';
}

export function parseCrossHash(hash: string): CrossRoute | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw.startsWith('/cross')) return null;
  const rest = raw.slice('/cross'.length); // '' 或 '/order/xxx?...'
  const [pathPart, queryPart = ''] = rest.split('?');
  const segs = pathPart.split('/').filter(Boolean);
  const query = new URLSearchParams(queryPart);

  if (segs.length === 0) return { name: 'queue' };
  const [head, arg] = segs;
  if (head === 'order' && arg) return { name: 'order', orderId: decodeURIComponent(arg) };
  if (head === 'map') {
    const stationId = (arg === 'ST-A' || arg === 'ST-B' ? arg : 'ST-B') as StationId;
    const order = query.get('order') ?? undefined;
    return { name: 'map', stationId, orderId: order ? decodeURIComponent(order) : undefined };
  }
  if (head === 'confirm') {
    const order = arg ? decodeURIComponent(arg) : query.get('order') ?? undefined;
    return { name: 'confirm', orderId: order || undefined };
  }
  if (head === 'history') return { name: 'history' };
  return { name: 'queue' };
}

export const crossHref = {
  queue: () => `${CROSS_HASH_PREFIX}`,
  order: (orderId: string) => `${CROSS_HASH_PREFIX}/order/${encodeURIComponent(orderId)}`,
  map: (stationId: StationId = 'ST-B', orderId?: string) =>
    `${CROSS_HASH_PREFIX}/map/${stationId}${orderId ? `?order=${encodeURIComponent(orderId)}` : ''}`,
  confirm: (orderId?: string) =>
    orderId ? `${CROSS_HASH_PREFIX}/confirm/${encodeURIComponent(orderId)}` : `${CROSS_HASH_PREFIX}/confirm`,
  history: () => `${CROSS_HASH_PREFIX}/history`,
};

/** 订阅当前 hash 并解析为跨站路由（非 cross 哈希返回 null）。 */
export function useCrossRoute(): CrossRoute | null {
  const [hash, setHash] = useState<string>(() => (typeof window === 'undefined' ? '' : window.location.hash));
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return parseCrossHash(hash);
}

/** 供 App Shell 判断当前是否处于跨站工作台。 */
export function useIsCrossRoute(): boolean {
  const [hash, setHash] = useState<string>(() => (typeof window === 'undefined' ? '' : window.location.hash));
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return isCrossHash(hash);
}

/** 编程式跳转（复用 hash 历史，浏览器后退可回到上一视图）。 */
export function navigateCross(href: string): void {
  if (window.location.hash === href) {
    // 同 hash 时强制触发一次刷新式更新由各视图自行处理；这里改 hash 即可
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    window.location.hash = href;
  }
}
