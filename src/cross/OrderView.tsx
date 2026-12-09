import { useLayoutEffect, useRef, useState } from 'react';
import { crossHref } from './router';
import { crossEngine, draftStore, useCrossSnapshot, useDrafts, useCrossT } from './useCross';
import OriginLendPanel from './OriginLendPanel';
import type { Slot } from './types';

interface OrderViewProps {
  orderId: string;
  /** 本次挂载是否由“位图 → 后退”触发（用于记录 300ms 恢复指标与焦点恢复）。 */
  returningFromMap?: boolean;
}

export default function OrderView({ orderId, returningFromMap = false }: OrderViewProps) {
  const t = useCrossT();
  const s = useCrossSnapshot();
  const drafts = useDrafts();
  const rootRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const [fetchMs, setFetchMs] = useState<number | null>(null);
  const [fetching, setFetching] = useState(false);

  const order = s.orders.find((o) => o.id === orderId);
  const draft = drafts[orderId];
  const note = draft?.note ?? '';
  const targetSlot: Slot | null = draft?.targetSlotId ? s.slots.find((x) => x.id === draft.targetSlotId) ?? null : null;
  const targetConflict = !!targetSlot && targetSlot.status === 'occupied';
  const bike = order ? s.bikes.find((b) => b.id === order.bikeId) : undefined;
  const stationName = (id: string) => (id === 'ST-A' ? 'A 站 · 东湖枢纽' : 'B 站 · 海湾中心');

  // 挂载（含浏览器后退后重新挂载）：打点可交互、恢复焦点到说明框、测量恢复耗时。
  // 用 layout effect 在 DOM 提交后、绘制前完成属性打点与焦点恢复，计时更真实。
  useLayoutEffect(() => {
    crossEngine.markOrderInteractive(orderId);
    const start = crossEngine.timing.lastHashChangeAt ?? crossEngine.timing.bootAt;
    const ms = Math.max(0, Math.round((performance.now() - start) * 100) / 100);
    if (rootRef.current) {
      rootRef.current.setAttribute('data-restore-ms', String(ms));
      rootRef.current.setAttribute('data-restore-ready', 'true');
      rootRef.current.setAttribute('data-returning-from-map', returningFromMap ? 'true' : 'false');
    }
    if (returningFromMap) crossEngine.recordBackRestore(ms);
    // 焦点恢复到说明输入框并把光标移到末尾，保证调度员可直接继续填写
    const raf = requestAnimationFrame(() => {
      const el = noteRef.current;
      if (el) {
        el.focus({ preventScroll: true });
        const len = el.value.length;
        try {
          el.setSelectionRange(len, len);
        } catch {
          /* 某些输入类型不支持 */
        }
      }
    });
    return () => cancelAnimationFrame(raf);
    // 仅在单号变化 / 挂载时执行；returningFromMap 随挂载传入
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  if (!order) {
    return (
      <div className="card queue-empty" data-testid="cross-order-view" data-order-id={orderId}>
        未找到单号 {orderId}
      </div>
    );
  }

  const refreshTarget = async () => {
    setFetching(true);
    const t0 = performance.now();
    try {
      await crossEngine.fetchSlots('ST-B');
      setFetchMs(Math.round((performance.now() - t0) * 100) / 100);
    } finally {
      setFetching(false);
    }
  };

  return (
    <div className="card detail-panel cross-order-view" ref={rootRef} data-testid="cross-order-view" data-order-id={order.id}>
      <div className="cross-view-head">
        <div>
          <div className="cross-eyebrow" data-testid="cross-order-route">
            {stationName(order.originStationId)} <span className="cross-arrow">→</span> {stationName(order.receiveStationId)}
          </div>
          <h1 className="cross-view-title" data-testid="cross-order-title">{t('order.title')} · <span className="rect-code">{order.id}</span></h1>
        </div>
        <span className={`badge ${order.status === 'transferred' ? 'released' : 'handed_over'}`} data-testid="cross-order-status">
          {order.status === 'transferred' ? t('queue.transferred') : '待办理'}
        </span>
      </div>

      <div className="detail-meta-grid">
        <div><div className="dm-k">{t('order.id')}</div><div className="dm-v rect-code" data-testid="cross-order-id">{order.id}</div></div>
        <div><div className="dm-k">{t('order.customer')}</div><div className="dm-v">{order.customerName} · {order.customerPhone}</div></div>
        <div><div className="dm-k">{t('order.bike')}</div><div className="dm-v rect-code" data-testid="cross-order-bike">{order.bikeId}</div></div>
        <div><div className="dm-k">{t('order.plate')}</div><div className="dm-v rect-code" data-testid="cross-bike-plate">{bike?.plate ?? '—'}</div></div>
        <div>
          <div className="dm-k">{t('order.location')}</div>
          <div className="dm-v" data-testid="cross-bike-location">
            {stationName(bike?.physicalStationId ?? order.receiveStationId)} ·{' '}
            <span className="rect-code" data-testid="cross-bike-slot">{order.stagingSlotId}</span>
            <span className="cross-location-tag">{t('order.buffer')}</span>
          </div>
        </div>
        <div>
          <div className="dm-k">{t('order.assetStation')}</div>
          <div className="dm-v" data-testid="cross-asset-station">
            {bike?.borrowStationId === 'ST-A' ? 'A 站（原站 · 转位确认前）' : 'B 站（接收站）'}
          </div>
        </div>
      </div>

      <label className="cross-note-field">
        <span className="field-label">
          {t('order.noteLabel')}
          <span className="cross-autosave" data-testid="cross-note-saved">✓ {t('order.saved')}</span>
        </span>
        <textarea
          ref={noteRef}
          className="textarea cross-note-input"
          data-testid="cross-order-note"
          value={note}
          placeholder={t('order.notePlaceholder')}
          rows={3}
          onChange={(e) => draftStore.patch(order.id, { note: e.target.value })}
          onFocus={() => crossEngine.event(`note-focus:${order.id}`)}
        />
      </label>

      <section className="cross-target-card" data-testid="cross-target-card">
        <div className="cross-target-head">
          <h2 className="section-title" style={{ fontSize: 14.5 }}>🎯 {t('order.targetLabel')}</h2>
          <button type="button" className="btn btn-ghost cross-mini-btn" data-testid="cross-order-refresh" onClick={refreshTarget} disabled={fetching}>
            {fetching ? '…' : `↻ ${t('order.refresh')}${fetchMs != null ? `（${fetchMs}ms）` : ''}`}
          </button>
        </div>
        {draft?.targetSlotId ? (
          <div
            className={`cross-target-pill ${targetConflict ? 'is-conflict' : 'is-ok'}`}
            data-testid="cross-target-summary"
            data-target-slot={draft.targetSlotId}
            data-state={targetSlot?.status ?? 'missing'}
          >
            <span className="rect-code cross-target-slot-id" data-testid="cross-target-slot-id">{draft.targetSlotId}</span>
            {targetConflict ? (
              <span className="cross-target-state" data-testid="cross-target-conflict">
                ⚠ {t('order.targetStale')}（{targetSlot?.occupant?.plate ?? '已被占用'}）
              </span>
            ) : (
              <span className="cross-target-state">✓ 最新状态：空闲（{targetSlot?.stationId === 'ST-B' ? 'B 站停车目标位' : ''}）</span>
            )}
          </div>
        ) : (
          <div className="cross-target-empty" data-testid="cross-target-empty">{t('order.targetEmpty')}</div>
        )}
      </section>

      <div className="action-row cross-order-actions">
        <a className="btn btn-amber btn-lg" href={crossHref.map('ST-B', order.id)} data-testid="cross-open-map">
          🗺 {t('order.openMap')}
        </a>
        <a
          className={`btn btn-primary btn-lg${draft?.targetSlotId ? '' : ' is-muted-link'}`}
          href={crossHref.confirm(order.id)}
          data-testid="cross-go-confirm"
          aria-disabled={!draft?.targetSlotId}
        >
          ✓ {t('order.goConfirm')}
        </a>
      </div>

      {order.status === 'transferred' ? (
        <div className="notice-banner ok" data-testid="order-transferred-banner">
          ✓ 本单已转位至 <span className="rect-code">{order.finalTargetSlotId}</span>（{order.transferId}）
          <a className="btn btn-ghost" style={{ marginInlineStart: 'auto', minHeight: 34, paddingInline: 12 }} href={crossHref.history()} data-testid="order-view-history">
            {t('tab.history')}
          </a>
        </div>
      ) : (
        <OriginLendPanel bikeId={order.bikeId} />
      )}
    </div>
  );
}
