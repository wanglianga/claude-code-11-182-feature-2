import { useLayoutEffect } from 'react';
import { crossHref } from './router';
import { crossEngine, useCrossSnapshot, useDrafts, useCrossT } from './useCross';
import { FEATURED_ORDER_ID } from './seed';

/**
 * 左侧 30 条异站还车待办。每条是真实 <a href="#/cross/order/...">，
 * 因此可复制为书签 / 被自动化读取 href 后整页直开；草稿与已选目标实时标注。
 */
export default function CrossQueue({ activeOrderId }: { activeOrderId?: string }) {
  const t = useCrossT();
  const s = useCrossSnapshot();
  const drafts = useDrafts();
  const plateOf = (bikeId: string) => s.bikes.find((b) => b.id === bikeId)?.plate ?? '';

  // 30 条待办首次渲染完成即打点（冷开队列可办时刻）。
  useLayoutEffect(() => {
    if (s.orders.length === 30) crossEngine.markQueueReady();
  }, [s.orders.length]);

  return (
    <div className="card cross-queue-card">
      <h2 className="section-title" style={{ marginBottom: 4 }}>
        <span className="num">1</span>
        {t('queue.title', { n: s.orders.length })}
      </h2>
      <p className="small muted" style={{ marginBottom: 10 }}>{t('queue.hint')}</p>
      <nav className="queue-list cross-queue-list" data-testid="cross-queue" data-count={s.orders.length} aria-label={t('queue.title', { n: s.orders.length })}>
        {s.orders.map((o) => {
          const draft = drafts[o.id];
          const active = activeOrderId === o.id;
          const transferred = o.status === 'transferred';
          return (
            <a
              key={o.id}
              href={crossHref.order(o.id)}
              className={`queue-item cross-order-item${active ? ' is-active' : ''}${o.id === FEATURED_ORDER_ID ? ' is-featured' : ''}`}
              data-testid="cross-order-item"
              data-order-id={o.id}
              data-seq={o.seq}
              data-status={o.status}
              aria-current={active ? 'true' : undefined}
              data-featured={o.id === FEATURED_ORDER_ID ? 'true' : undefined}
            >
              <span className="qi-top">
                <span className="qi-id" data-testid={`cross-order-id-${o.id}`}>{o.id}</span>
                {transferred ? (
                  <span className="badge released" data-testid={`cross-order-status-${o.id}`}>{t('queue.transferred')}</span>
                ) : (
                  <span className="badge handed_over" data-testid={`cross-order-status-${o.id}`}>待办</span>
                )}
              </span>
              <span className="qi-meta">
                <span className="rect-code" data-testid={`cross-order-bike-${o.id}`}>{o.bikeId} · {plateOf(o.bikeId)}</span>
                <span className="cross-route-chip">A → B</span>
                <span>{o.customerName}</span>
              </span>
              <span className="qi-meta cross-queue-flags">
                {draft?.note ? (
                  <span className="cross-draft-chip" data-testid={`cross-draft-chip-${o.id}`}>📝 {t('queue.draft')}</span>
                ) : null}
                {draft?.targetSlotId ? (
                  <span className="rect-code cross-target-chip" data-testid={`cross-queue-target-${o.id}`}>🎯 {draft.targetSlotId}</span>
                ) : null}
                {transferred && o.finalTargetSlotId ? (
                  <span className="rect-code cross-target-chip is-done" data-testid={`cross-queue-final-${o.id}`}>✓ {o.finalTargetSlotId}</span>
                ) : null}
                {o.id === FEATURED_ORDER_ID && !transferred ? (
                  <span className="cross-featured-tag" data-testid="cross-featured-tag">演练单 · 7</span>
                ) : null}
              </span>
            </a>
          );
        })}
      </nav>
    </div>
  );
}
