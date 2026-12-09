import { useRef } from 'react';
import LoginPage from '../pages/LoginPage';
import { useSession } from '../state/store';
import { crossEngine } from './engine';
import { crossHref, useCrossRoute, type CrossRoute } from './router';
import { useCrossSnapshot, useCrossT } from './useCross';
import CrossQueue from './CrossQueue';
import CrossOverview from './CrossOverview';
import OrderView from './OrderView';
import MapView from './MapView';
import ConfirmView from './ConfirmView';
import HistoryView from './HistoryView';

function CrossTabs({ route }: { route: CrossRoute }) {
  const t = useCrossT();
  const tabs: Array<{ key: CrossRoute['name']; testid: string; href: string; label: string }> = [
    { key: 'queue', testid: 'cross-tab-queue', href: crossHref.queue(), label: t('tab.queue') },
    { key: 'map', testid: 'cross-tab-map', href: crossHref.map('ST-B'), label: t('tab.map') },
    { key: 'confirm', testid: 'cross-tab-confirm', href: crossHref.confirm(), label: t('tab.confirm') },
    { key: 'history', testid: 'cross-tab-history', href: crossHref.history(), label: t('tab.history') },
  ];
  return (
    <nav className="cross-tabs" data-testid="cross-tabs" aria-label="cross views">
      {tabs.map((tab) => (
        <a
          key={tab.key}
          href={tab.href}
          className={`cross-tab${route.name === tab.key ? ' is-active' : ''}`}
          data-testid={tab.testid}
          aria-current={route.name === tab.key ? 'page' : undefined}
        >
          {tab.label}
        </a>
      ))}
    </nav>
  );
}

function CrossStats() {
  const t = useCrossT();
  const s = useCrossSnapshot();
  const todo = s.orders.filter((o) => o.status === 'todo').length;
  const transferred = s.orders.filter((o) => o.status === 'transferred').length;
  const bParkFree = s.slots.filter((x) => x.stationId === 'ST-B' && x.kind === 'park' && x.status === 'free').length;
  const bBufFree = s.slots.filter((x) => x.stationId === 'ST-B' && x.kind === 'buffer' && x.status === 'free').length;
  const cards = [
    { testid: 'cross-stat-todo', value: todo, label: t('stat.todo') },
    { testid: 'cross-stat-transferred', value: transferred, label: t('stat.transferred') },
    { testid: 'cross-stat-b-free', value: bParkFree, label: t('stat.bFree') },
    { testid: 'cross-stat-b-buf-free', value: bBufFree, label: t('stat.bBufFree') },
  ];
  return (
    <div className="stats-row cross-stats" data-testid="cross-stats">
      {cards.map((c) => (
        <div className="stat-card" key={c.testid}>
          <div className="stat-num" data-testid={c.testid} data-value={c.value}>{c.value}</div>
          <div className="stat-label">{c.label}</div>
        </div>
      ))}
    </div>
  );
}

function CrossShell() {
  const t = useCrossT();
  const route = useCrossRoute();
  // 记录上一个路由名：用于判定 OrderView 是否由“位图后退”挂载（恢复计时/焦点）。
  const prevRouteRef = useRef<CrossRoute | null>(null);
  const returningFromMap = route?.name === 'order' && prevRouteRef.current?.name === 'map';
  prevRouteRef.current = route;

  const activeOrderId =
    route?.name === 'order'
      ? route.orderId
      : route?.name === 'confirm'
        ? route.orderId
        : route?.name === 'map'
          ? route.orderId
          : undefined;

  return (
    <main className="work-page cross-page" data-testid="cross-workbench" data-rtt-ms={crossEngine.rttMs}>
      <div className="container">
        <div className="work-head cross-head">
          <div>
            <h1 data-testid="cross-title">{t('cross.title')}</h1>
            <p>{t('cross.subtitle')}</p>
          </div>
          <a className="btn btn-ghost cross-back-dispatch" href="#/dispatch" data-testid="cross-back-dispatch">
            {t('cross.backDispatch')}
          </a>
        </div>

        <CrossTabs route={route ?? { name: 'queue' }} />
        <CrossStats />

        <div className="cross-grid">
          <aside className="cross-aside">
            <CrossQueue activeOrderId={activeOrderId} />
          </aside>
          <section className="cross-main">
            {route === null || route.name === 'queue' ? (
              <CrossOverview />
            ) : route.name === 'order' ? (
              <OrderView key={route.orderId} orderId={route.orderId} returningFromMap={returningFromMap} />
            ) : route.name === 'map' ? (
              <MapView key={`${route.stationId}:${route.orderId ?? 'none'}`} stationId={route.stationId} orderId={route.orderId} />
            ) : route.name === 'confirm' ? (
              <ConfirmView key={route.orderId ?? 'pick'} orderId={route.orderId} />
            ) : (
              <HistoryView />
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

export default function CrossWorkbench() {
  const { session } = useSession();
  // 跨站工作台仅调度员办理；未登录 / 其他角色直接在路由内呈现登录页（一键调度登录）。
  if (!session || session.role !== 'dispatcher') {
    return (
      <LoginPage
        onBack={() => {
          window.location.hash = '#/dispatch';
        }}
      />
    );
  }
  return <CrossShell />;
}
