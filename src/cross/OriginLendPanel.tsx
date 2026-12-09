import { useState } from 'react';
import { crossEngine, useCrossSnapshot, useCrossT } from './useCross';
import type { LendCheckResult } from './types';

/**
 * 原站 A 可借校验面板：实时反映车辆 borrowStationId。
 * 转位成功前 data-lendable="true"（A 名册仍含该车）；成功后为 "false"，
 * 点击校验会调用引擎借出守卫，返回 not_at_station 拦截结果。
 */
export default function OriginLendPanel({ bikeId, compact = false }: { bikeId: string; compact?: boolean }) {
  const t = useCrossT();
  const s = useCrossSnapshot();
  const [result, setResult] = useState<LendCheckResult | null>(null);
  const bike = s.bikes.find((b) => b.id === bikeId);
  const lendableAtA = crossEngine.canLendAt('ST-A', bikeId);

  return (
    <section
      className={`card cross-origin-panel ${compact ? 'is-compact' : ''}`}
      data-testid="origin-lend-panel"
      data-bike-id={bikeId}
      data-lendable={lendableAtA ? 'true' : 'false'}
    >
      <div className="cross-origin-head">
        <h2 className="section-title"><span className="num">A</span>{t('origin.title')}</h2>
        <span className={`badge ${lendableAtA ? 'confirmed' : 'released'}`} data-testid="origin-lend-badge">
          {lendableAtA ? 'A 站可借' : 'A 站不可借'}
        </span>
      </div>
      <p className="small" style={{ marginTop: 8, color: 'var(--ink-700)' }} data-testid="origin-lend-text">
        {lendableAtA ? t('origin.still') : t('origin.blocked')}
      </p>
      {bike && (
        <p className="small muted rect-code" style={{ marginTop: 4 }}>
          {bike.id} · {bike.plate} · 可借站：{bike.borrowStationId === 'ST-A' ? 'A 站 · 东湖枢纽' : 'B 站 · 海湾中心'}
        </p>
      )}
      <div className="action-row" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="btn btn-outline"
          data-testid="cross-origin-lend-attempt"
          onClick={() => setResult(crossEngine.attemptLend('ST-A', bikeId))}
        >
          🔑 {t('origin.check')}
        </button>
      </div>
      {result && (
        <div
          className={`notice-banner ${result.ok ? 'warn' : 'ok'}`}
          style={{ marginTop: 10 }}
          role="status"
          data-testid="origin-lend-result"
          data-ok={result.ok ? 'true' : 'false'}
          data-code={result.code}
        >
          {result.ok ? '✅' : '⛔'} {result.messageZh}
        </div>
      )}
    </section>
  );
}
