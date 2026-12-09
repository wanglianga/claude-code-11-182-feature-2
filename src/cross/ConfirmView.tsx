import { useCallback, useEffect, useState } from 'react';
import { crossHref, navigateCross } from './router';
import { CrossSlotConflictError, type Slot, type TransferRecord } from './types';
import { crossEngine, useCrossSnapshot, useDrafts, useCrossT } from './useCross';
import { useSession } from '../state/store';
import OriginLendPanel from './OriginLendPanel';

interface ConfirmViewProps {
  orderId?: string;
}

interface LatestCheck {
  phase: 'checking' | 'fresh';
  ms: number | null;
  latest: Slot | null;
}

export default function ConfirmView({ orderId }: ConfirmViewProps) {
  const t = useCrossT();
  const s = useCrossSnapshot();
  const drafts = useDrafts();
  const { session } = useSession();
  const [check, setCheck] = useState<LatestCheck>({ phase: 'checking', ms: null, latest: null });
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<TransferRecord | null>(null);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState(false);

  const order = orderId ? s.orders.find((o) => o.id === orderId) : undefined;
  const draft = orderId ? drafts[orderId] : undefined;
  const targetStationId = draft?.targetStationId ?? 'ST-B';
  const targetSlotId = draft?.targetSlotId ?? null;
  const chosenSlot = targetSlotId ? s.slots.find((x) => x.id === targetSlotId) ?? null : null;
  const bike = order ? s.bikes.find((b) => b.id === order.bikeId) : undefined;

  /** 确认前强制拉取一次最新车位状态（真实 100ms 往返层），以返回值而非旧渲染判定。 */
  const runLatestCheck = useCallback(async () => {
    if (!orderId || !targetSlotId) {
      setCheck({ phase: 'fresh', ms: null, latest: null });
      return;
    }
    setCheck({ phase: 'checking', ms: null, latest: null });
    const t0 = performance.now();
    const latestSlots = await crossEngine.fetchSlots(targetStationId);
    const ms = Math.round((performance.now() - t0) * 100) / 100;
    const latest = latestSlots.find((x) => x.id === targetSlotId) ?? null;
    setCheck({ phase: 'fresh', ms, latest });
    return latest;
  }, [orderId, targetSlotId, targetStationId]);

  useEffect(() => {
    setResult(null);
    setCommitError(null);
    setConflictNotice(false);
    void runLatestCheck();
  }, [runLatestCheck]);

  // 无单号：独立确认入口，提供 30 单选择器
  if (!orderId) {
    return (
      <div className="card cross-confirm-view" data-testid="cross-confirm-view">
        <h1 className="cross-view-title" data-testid="confirm-title">{t('confirm.title')}</h1>
        <p className="small muted" style={{ margin: '8px 0 14px' }}>{t('confirm.noOrder')}</p>
        <label className="cross-picker">
          <span className="field-label">{t('confirm.selectLabel')}</span>
          <select
            className="select"
            data-testid="confirm-order-select"
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) navigateCross(crossHref.confirm(e.target.value));
            }}
          >
            <option value="" disabled>— {t('confirm.selectLabel')} —</option>
            {s.orders.map((o) => (
              <option key={o.id} value={o.id}>{o.id} · {o.bikeId} · {o.status === 'transferred' ? t('queue.transferred') : 'todo'}</option>
            ))}
          </select>
        </label>
      </div>
    );
  }

  if (!order) {
    return <div className="card queue-empty" data-testid="cross-confirm-view">未找到单号 {orderId}</div>;
  }

  const latestOccupied = check.phase === 'fresh' && !!check.latest && check.latest.status === 'occupied';
  const latestFree = check.phase === 'fresh' && !!check.latest && check.latest.status === 'free';
  const alreadyTransferred = order.status === 'transferred';
  const canSubmit = latestFree && !submitting && !alreadyTransferred;

  const onSubmit = async () => {
    if (!targetSlotId || !canSubmit) return;
    setSubmitting(true);
    setCommitError(null);
    setConflictNotice(false);
    try {
      const rec = await crossEngine.commitTransfer({
        orderId: order.id,
        targetStationId,
        targetSlotId,
        note: draft?.note ?? '',
        dispatcherUsername: session?.username ?? 'dispatch01',
        dispatcherName: session?.displayName ?? '调度员 · 陈屿',
      });
      setResult(rec);
    } catch (err) {
      if (err instanceof CrossSlotConflictError) {
        setConflictNotice(true);
        await runLatestCheck();
      } else {
        setCommitError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="card detail-panel cross-confirm-view" data-testid="cross-confirm-view" data-order-id={order.id}>
      <div className="cross-view-head">
        <div>
          <div className="cross-eyebrow">A 站 → B 站 · 异站还车</div>
          <h1 className="cross-view-title" data-testid="confirm-title">{t('confirm.title')} · <span className="rect-code">{order.id}</span></h1>
        </div>
        <span className={`badge ${alreadyTransferred ? 'released' : 'handed_over'}`}>{alreadyTransferred ? t('queue.transferred') : '待确认'}</span>
      </div>

      <div className="detail-meta-grid">
        <div><div className="dm-k">{t('order.bike')}</div><div className="dm-v rect-code" data-testid="confirm-bike">{order.bikeId} · {bike?.plate}</div></div>
        <div><div className="dm-k">{t('order.location')}</div><div className="dm-v rect-code" data-testid="confirm-from">{order.stagingSlotId}（{t('order.buffer')}）</div></div>
        <div><div className="dm-k">{t('order.targetLabel')}</div><div className="dm-v rect-code" data-testid="confirm-chosen-target">{targetSlotId ?? '—'}</div></div>
        <div><div className="dm-k">{t('order.noteLabel')}</div><div className="dm-v" data-testid="confirm-note-preview">{draft?.note ? `“${draft.note}”` : '—'}</div></div>
      </div>

      {/* 最新车位状态闸门 */}
      <section className={`cross-latest-card ${latestOccupied ? 'is-blocked' : latestFree ? 'is-ok' : ''}`} data-testid="confirm-latest-card">
        <div className="cross-latest-head">
          <h2 className="section-title" style={{ fontSize: 15 }}>🛰 最新车位状态（确认前强制拉取）</h2>
          <button type="button" className="btn btn-ghost cross-mini-btn" data-testid="confirm-refresh-latest" onClick={() => void runLatestCheck()} disabled={check.phase === 'checking'}>
            ↻ 重新获取
          </button>
        </div>

        {!targetSlotId && (
          <div className="notice-banner warn" role="alert" data-testid="confirm-no-target">
            ⚠ {t('confirm.noTarget')}
            <a className="btn btn-primary" style={{ marginInlineStart: 'auto', minHeight: 38, paddingInline: 14 }} href={crossHref.map('ST-B', order.id)} data-testid="confirm-goto-map">
              🗺 {t('confirm.gotoMap')}
            </a>
          </div>
        )}

        {targetSlotId && check.phase === 'checking' && (
          <div className="cross-checking" data-testid="confirm-checking">
            <span className="phase-dot loading" /> {t('confirm.checking', { rtt: crossEngine.rttMs })}
          </div>
        )}

        {targetSlotId && check.phase === 'fresh' && check.latest && (
          <div
            className={`cross-latest-slot ${check.latest.status === 'occupied' ? 'is-occupied' : 'is-free'}`}
            data-testid="confirm-latest-slot"
            data-slot={check.latest.id}
            data-state={check.latest.status}
          >
            <span className="rect-code cross-latest-slot-id">{check.latest.id}</span>
            {check.latest.status === 'free' ? (
              <span className="cross-latest-msg">✓ {t('confirm.latestFree', { slot: check.latest.id, ms: check.ms ?? 0 })}</span>
            ) : (
              <span className="cross-latest-msg">
                ⛔ {t('confirm.latestOccupied', { slot: check.latest.id, plate: check.latest.occupant?.plate ?? '其他车辆' })}
                <span className="rect-code cross-latest-occupant" data-testid="confirm-latest-occupant">{check.latest.occupant?.bikeId} · {check.latest.occupant?.plate}</span>
              </span>
            )}
          </div>
        )}

        {latestOccupied && (
          <div className="notice-banner warn" role="alert" data-testid="confirm-slot-conflict" data-slot={targetSlotId ?? ''} style={{ marginTop: 10 }}>
            ⚠ 目标位 {targetSlotId} 已被占用，不能拿旧空位确认。
            <a className="btn btn-danger" style={{ marginInlineStart: 'auto', minHeight: 38, paddingInline: 14 }} href={crossHref.map('ST-B', order.id)} data-testid="confirm-back-map">
              🗺 {t('confirm.backMap')}
            </a>
          </div>
        )}

        {conflictNotice && (
          <div className="notice-banner warn" role="alert" data-testid="confirm-commit-conflict" style={{ marginTop: 10 }}>
            {t('confirm.conflict')}
          </div>
        )}
        {commitError && (
          <div className="notice-banner warn" role="alert" data-testid="confirm-commit-error" style={{ marginTop: 10 }}>
            ⚠ {commitError}
          </div>
        )}
      </section>

      {/* 提交区 */}
      {!result && !alreadyTransferred && (
        <div className="action-row">
          <button
            type="button"
            className="btn btn-primary btn-lg"
            data-testid="cross-confirm-submit"
            onClick={() => void onSubmit()}
            disabled={!canSubmit}
            data-disabled={canSubmit ? 'false' : 'true'}
          >
            {submitting ? `⏳ ${t('confirm.submitting')}` : `✓ ${t('confirm.submit')}`}
          </button>
          <a className="btn btn-ghost btn-lg" href={crossHref.order(order.id)} data-testid="confirm-back-order">
            ← {t('map.backOrder')}
          </a>
        </div>
      )}
      {submitting && <div className="cross-submitting" data-testid="confirm-submitting" role="status">{t('confirm.submitting')}</div>}

      {/* 成功结果 */}
      {result && (
        <div className="cross-result card" data-testid="cross-transfer-result" data-transfer-id={result.id} data-order-id={result.orderId}>
          <h2 className="cross-result-title" data-testid="cross-result-title">{t('confirm.resultTitle')}</h2>
          <p className="cross-result-body" data-testid="cross-result-body">
            {t('confirm.resultBody', { bike: result.bikeId, plate: result.plate, from: result.fromSlotId, to: result.toSlotId })}
          </p>
          <div className="detail-meta-grid" style={{ marginTop: 10 }}>
            <div><div className="dm-k">转位凭证</div><div className="dm-v rect-code" data-testid="result-transfer-id">{result.id}</div></div>
            <div><div className="dm-k">来源 → 目标</div><div className="dm-v rect-code" data-testid="result-move">{result.fromSlotId} → {result.toSlotId}</div></div>
            <div><div className="dm-k">提交往返实测</div><div className="dm-v rect-code" data-testid="result-service-ms">{result.serviceMs} ms</div></div>
            <div><div className="dm-k">调度员</div><div className="dm-v">{result.dispatcherName}</div></div>
          </div>
          <div className="action-row" style={{ marginTop: 12 }}>
            <a className="btn btn-primary" href={crossHref.history()} data-testid="result-view-history">📜 {t('confirm.viewHistory')}</a>
            <a className="btn btn-ghost" href={crossHref.order(order.id)} data-testid="result-back-order">↩ {t('confirm.backOrder')}</a>
          </div>
        </div>
      )}

      {alreadyTransferred && !result && (
        <div className="notice-banner ok" data-testid="confirm-already-transferred">
          ✓ 本单已完成转位至 <span className="rect-code">{order.finalTargetSlotId}</span>（{order.transferId}）
          <a className="btn btn-ghost" style={{ marginInlineStart: 'auto', minHeight: 34, paddingInline: 12 }} href={crossHref.history()} data-testid="confirm-view-history">
            {t('tab.history')}
          </a>
        </div>
      )}

      {/* 转位后原站 A 可借校验（成功后面板实时变为不可借） */}
      <OriginLendPanel bikeId={order.bikeId} />
    </div>
  );
}
