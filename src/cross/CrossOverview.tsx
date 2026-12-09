import { crossHref } from './router';
import { FEATURED_ORDER_ID } from './seed';
import { useCrossT } from './useCross';

/** #/cross 总览：流程说明 + 直达演练单 + 独立路由提示。 */
export default function CrossOverview() {
  const t = useCrossT();
  const steps = ['overview.step1', 'overview.step2', 'overview.step3', 'overview.step4', 'overview.step5'] as const;
  return (
    <div className="card cross-overview" data-testid="cross-overview">
      <h2 className="section-title"><span className="num">★</span>{t('overview.title')}</h2>
      <ol className="cross-steps" data-testid="cross-steps">
        {steps.map((k, i) => (
          <li key={k} data-testid={`cross-step-${i + 1}`}>
            <span className="cross-step-num">{i + 1}</span>
            <span>{t(k)}</span>
          </li>
        ))}
      </ol>
      <div className="cross-overview-actions">
        <a className="btn btn-primary btn-lg" href={crossHref.order(FEATURED_ORDER_ID)} data-testid="overview-open-featured">
          {t('overview.featured', { id: FEATURED_ORDER_ID })}
        </a>
        <a className="btn btn-outline btn-lg" href={crossHref.map('ST-B')} data-testid="overview-open-map">
          🗺 {t('tab.map')}
        </a>
        <a className="btn btn-ghost btn-lg" href={crossHref.history()} data-testid="overview-open-history">
          📜 {t('tab.history')}
        </a>
      </div>
      <p className="small muted" style={{ marginTop: 12 }} data-testid="cross-independent-note">ℹ️ {t('overview.independent')}</p>
    </div>
  );
}
