import { useCallback, useEffect, useState } from 'react';
import { crossHref } from './router';
import { crossEngine, draftStore, useCrossSnapshot, useDrafts, useCrossT } from './useCross';
import type { Slot, StationId } from './types';

interface MapViewProps {
  stationId: StationId;
  orderId?: string;
}

type SyncState = 'syncing' | 'fresh';

export default function MapView({ stationId, orderId }: MapViewProps) {
  const t = useCrossT();
  const s = useCrossSnapshot();
  const drafts = useDrafts();
  const [sync, setSync] = useState<SyncState>('syncing');
  const [fetchMs, setFetchMs] = useState<number | null>(null);
  const [fetchCount, setFetchCount] = useState(0);

  const slots = s.slots.filter((x) => x.stationId === stationId);
  const parkSlots = slots.filter((x) => x.kind === 'park').sort((a, b) => a.row - b.row || a.col - b.col);
  const bufferSlots = slots.filter((x) => x.kind === 'buffer').sort((a, b) => a.row - b.row || a.col - b.col);

  const draft = orderId ? drafts[orderId] : undefined;
  const selectedId = draft?.targetSlotId ?? null;
  const selectedSlot: Slot | null = selectedId ? s.slots.find((x) => x.id === selectedId) ?? null : null;
  const selectionConflict = !!selectedSlot && selectedSlot.status === 'occupied';

  const refresh = useCallback(async () => {
    setSync('syncing');
    const t0 = performance.now();
    try {
      await crossEngine.fetchSlots(stationId);
      setFetchMs(Math.round((performance.now() - t0) * 100) / 100);
      setSync('fresh');
      setFetchCount((c) => c + 1);
      crossEngine.markMapPainted(stationId);
    } catch {
      setSync('fresh');
    }
  }, [stationId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const choose = (slot: Slot) => {
    if (!orderId) return; // 独立位图浏览：不写草稿
    if (slot.kind !== 'park' || slot.status !== 'free') return;
    draftStore.patch(orderId, { targetStationId: stationId, targetSlotId: slot.id });
    crossEngine.event(`map-select:${slot.id}:${orderId}`);
  };

  const stationLabel = stationId === 'ST-A' ? t('map.stationA') : t('map.stationB');

  const renderSlot = (slot: Slot) => {
    const selectable = !!orderId && slot.kind === 'park' && slot.status === 'free';
    const selected = slot.id === selectedId;
    const conflicted = selected && slot.status === 'occupied';
    const isBuffer = slot.kind === 'buffer';
    return (
      <button
        key={slot.id}
        type="button"
        className={[
          'map-slot',
          isBuffer ? 'map-slot-buffer' : 'map-slot-park',
          slot.status === 'occupied' ? 'is-occupied' : 'is-free',
          selected ? 'is-selected' : '',
          conflicted ? 'is-conflict' : '',
        ].join(' ')}
        data-testid={`map-slot-${slot.id}`}
        data-slot-id={slot.id}
        data-state={slot.status}
        data-kind={slot.kind}
        data-selected={selected ? 'true' : 'false'}
        data-selection-conflict={conflicted ? 'true' : 'false'}
        data-occupant-bike={slot.occupant?.bikeId ?? ''}
        data-occupant-plate={slot.occupant?.plate ?? ''}
        data-occupant-kind={slot.occupant?.kind ?? ''}
        disabled={!selectable}
        aria-pressed={selected}
        onClick={() => choose(slot)}
        title={slot.occupant ? `${slot.id}：${slot.occupant.plate}（${slot.occupant.noteZh}）` : `${slot.id}：${t('map.cellFree')}`}
      >
        <span className="ms-id rect-code">{slot.id.replace('B-BUF-', 'BUF·').replace('B-', '').replace('A-', 'A')}</span>
        <span className="ms-state">
          {slot.status === 'free' ? (
            <span className="ms-free-text">{t('map.cellFree')}</span>
          ) : (
            <span className="ms-occ-text">
              <span className="ms-plate rect-code">{slot.occupant?.plate}</span>
              {isBuffer ? <span className="ms-bike rect-code">{slot.occupant?.bikeId}</span> : null}
            </span>
          )}
        </span>
        {conflicted && <span className="ms-race-flag" data-testid={`map-race-flag-${slot.id}`}>⚠ {t('map.raceTag')}</span>}
      </button>
    );
  };

  return (
    <div className="card cross-map-view" data-testid="cross-map-view" data-station-id={stationId} data-sync={sync} data-fetch-ms={fetchMs ?? ''} data-fetch-count={fetchCount}>
      <div className="cross-view-head">
        <div>
          <h1 className="cross-view-title" data-testid="map-title">{t('map.title', { station: stationCode(stationId) })}</h1>
          <p className="small muted" style={{ marginTop: 4 }}>{stationLabel} · {s.stations.find((x) => x.id === stationId)?.nameZh}</p>
        </div>
        <div className="map-station-switch" role="group" aria-label="station">
          <a className={`map-station-tab${stationId === 'ST-A' ? ' is-active' : ''}`} href={crossHref.map('ST-A', orderId)} data-testid="map-station-ST-A" aria-current={stationId === 'ST-A'}>
            A 站
          </a>
          <a className={`map-station-tab${stationId === 'ST-B' ? ' is-active' : ''}`} href={crossHref.map('ST-B', orderId)} data-testid="map-station-ST-B" aria-current={stationId === 'ST-B'}>
            B 站
          </a>
        </div>
      </div>

      <div className="map-toolbar">
        <span className={`map-sync-pill ${sync === 'fresh' ? 'is-fresh' : 'is-syncing'}`} data-testid="map-sync-status" data-sync={sync}>
          {sync === 'syncing' ? (
            <>⏳ {t('map.syncing', { rtt: crossEngine.rttMs })}</>
          ) : (
            <>✓ {t('map.fresh', { ms: fetchMs ?? 0, v: s.version })}</>
          )}
        </span>
        <span className="map-version rect-code" data-testid="map-version">{t('map.version', { v: s.version })}</span>
        <button type="button" className="btn btn-ghost cross-mini-btn" data-testid="map-refresh" onClick={() => void refresh()}>
          ↻ {t('map.refresh')}
        </button>
      </div>

      <div className="map-legend" data-testid="map-legend">
        <span><i className="legend-swatch is-free" />{t('map.legendFree')}</span>
        <span><i className="legend-swatch is-occupied" />{t('map.legendOccupied')}</span>
        <span><i className="legend-swatch is-selected" />{t('map.legendSelected')}</span>
        <span className="map-rtt-hint">RTT {crossEngine.rttMs}ms · Chromium 网络节流</span>
      </div>

      {selectionConflict && selectedSlot && (
        <div className="notice-banner warn map-conflict-banner" role="alert" data-testid="map-selection-conflict" data-slot={selectedSlot.id}>
          ⚠ {t('map.selectionConflict', { slot: selectedSlot.id, plate: selectedSlot.occupant?.plate ?? '其他车辆' })}
        </div>
      )}

      <section className="map-zone" data-testid="map-zone-park">
        <h2 className="section-title map-zone-title"><span className="num">P</span>{t('map.zonePark')}（{parkSlots.filter((x) => x.status === 'free').length}/{parkSlots.length} {t('map.legendFree')}）</h2>
        <div className="map-grid map-grid-park" data-testid="map-grid-park">
          {parkSlots.map(renderSlot)}
        </div>
      </section>

      {stationId === 'ST-B' && (
        <section className="map-zone map-zone-buffer" data-testid="map-zone-buffer">
          <h2 className="section-title map-zone-title"><span className="num">缓</span>{t('map.zoneBuffer')}（{bufferSlots.filter((x) => x.status === 'occupied').length}/{bufferSlots.length} 占用）</h2>
          <div className="map-grid map-grid-buffer" data-testid="map-grid-buffer">
            {bufferSlots.map(renderSlot)}
          </div>
        </section>
      )}

      <p className="small muted map-select-hint" data-testid="map-select-hint">ℹ️ {orderId ? t('map.selectHint') : t('map.browseOnly')}</p>

      {orderId && (
        <div className="action-row map-footer-actions">
          <a className="btn btn-ghost btn-lg" href={crossHref.order(orderId)} data-testid="map-back-order">
            ← {t('map.backOrder')}
          </a>
          <a
            className={`btn btn-primary btn-lg${selectedId && !selectionConflict ? '' : ' is-muted-link'}`}
            href={crossHref.confirm(orderId)}
            data-testid="map-to-confirm"
            aria-disabled={!selectedId || selectionConflict}
          >
            {t('map.toConfirm')}
          </a>
        </div>
      )}
    </div>
  );
}

function stationCode(id: StationId): string {
  return id === 'ST-A' ? 'A' : 'B';
}
