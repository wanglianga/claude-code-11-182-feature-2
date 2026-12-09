import { useCrossSnapshot, useCrossT } from './useCross';

function fmtTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** #/cross/history：转位历史独立页（种子 4 条 + 本次完成的记录实时置顶）。 */
export default function HistoryView() {
  const t = useCrossT();
  const s = useCrossSnapshot();
  const records = [...s.transfers].sort((a, b) => b.atMs - a.atMs);

  return (
    <div className="card cross-history-view" data-testid="cross-history-view">
      <div className="cross-view-head">
        <div>
          <h1 className="cross-view-title" data-testid="history-title">📜 {t('history.title')}</h1>
          <p className="small muted" style={{ marginTop: 4 }} data-testid="history-count">{t('history.count', { n: records.length })}</p>
        </div>
      </div>

      {records.length === 0 ? (
        <div className="queue-empty" data-testid="cross-history-empty">{t('history.empty')}</div>
      ) : (
        <div className="table-scroll">
          <table className="r-table cross-history-table" data-testid="cross-history-table">
            <thead>
              <tr>
                <th>{t('history.col.time')}</th>
                <th>{t('history.col.order')}</th>
                <th>{t('history.col.bike')}</th>
                <th>{t('history.col.route')}</th>
                <th>{t('history.col.move')}</th>
                <th>{t('history.col.dispatcher')}</th>
                <th>{t('history.col.note')}</th>
              </tr>
            </thead>
            <tbody data-testid="cross-history-list">
              {records.map((r) => (
                <tr key={r.id} className={r.id.startsWith('TR-NEW') ? 'is-new' : ''} data-testid="cross-history-item" data-transfer-id={r.id} data-order-id={r.orderId} data-new={r.id.startsWith('TR-NEW') ? 'true' : 'false'}>
                  <td className="rect-code" data-testid={`history-time-${r.id}`}>{fmtTime(r.atMs)}</td>
                  <td className="rect-code" data-testid={`history-order-${r.id}`}>{r.orderId}</td>
                  <td className="rect-code">{r.bikeId}<br /><span className="small muted">{r.plate}</span></td>
                  <td className="cross-route-cell">A 站 → B 站</td>
                  <td className="rect-code cross-move-cell" data-testid={`history-move-${r.id}`}>
                    <span className="cross-from-slot">{r.fromSlotId}</span>
                    <span className="cross-move-arrow">→</span>
                    <span className="cross-to-slot">{r.toSlotId}</span>
                  </td>
                  <td>{r.dispatcherName}</td>
                  <td className="cross-note-cell">{r.note || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
