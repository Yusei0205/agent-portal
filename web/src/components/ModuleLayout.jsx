import { useEffect, useRef, useState } from 'react';
import { PageHeader } from './PageHeader.jsx';

// The same width as the stylesheet's one-column breakpoint.
const NARROW = '(max-width: 900px)';

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const query = window.matchMedia(NARROW);
    const update = () => setNarrow(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return narrow;
}

/** The fields of a short form that are not needed, closed until asked for, with their names visible. */
export function MoreOptions({ names, children }) {
  return (
    <details className="more-options">
      <summary>More options: {names.join(', ')}</summary>
      <div className="stack">{children}</div>
    </details>
  );
}

/**
 * The layout every module shares: heading and one main button, filters, a list on the left and the open row's details on
 * the right (under the list on a phone), and the loading, failed, no-access and empty states.
 * Without `selectedId` a wide screen shows the first item's details; a narrow one shows only the list.
 */
export function ModuleLayout({ title, help, action, filters, items, selectedId, onSelect, renderRow, renderDetails, state, error, onRetry, empty }) {
  const narrow = useNarrow();
  const detailsRef = useRef(null);
  const focusId = useRef(null);
  const ready = state === 'ready';
  const open = !ready ? undefined : selectedId ? items.find((i) => i.id === selectedId) : narrow ? undefined : items[0];

  const showDetails = () => {
    detailsRef.current.scrollIntoView({ block: 'start' });
    detailsRef.current.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!focusId.current || focusId.current !== open?.id) return;
    focusId.current = null;
    showDetails();
  });
  const choose = (id) => {
    if (narrow && id === open?.id) return showDetails();
    focusId.current = narrow ? id : null;
    onSelect(id);
  };

  return (
    <div className="module">
      <PageHeader title={title} description={help}>
        {ready && action && <button type="button" className="btn btn-primary" onClick={action.onClick}>{action.label}</button>}
      </PageHeader>

      {state === 'loading' && <div className="spinner-wrap"><div className="spinner" aria-label="Loading…" /></div>}
      {state === 'denied' && <p className="error-note" role="alert">{error || 'You do not have access to this.'}</p>}
      {state === 'error' && (
        <div className="stack">
          <p className="error-note" role="alert">{error}</p>
          <div><button type="button" className="btn" onClick={onRetry}>Try again</button></div>
        </div>
      )}

      {ready && filters}
      {ready && items.length === 0 && (
        <div className="card module-empty">
          <h2>{empty.title}</h2>
          <p className="muted">{empty.body}</p>
          {empty.action && <button type="button" className="btn" onClick={empty.action.onClick}>{empty.action.label}</button>}
        </div>
      )}
      {ready && items.length > 0 && (
        <div className="module-split">
          <ul className="module-list" aria-label={title}>
            {items.map((item) => {
              const row = renderRow(item);
              return (
                <li key={item.id}>
                  <button type="button" className="module-row" aria-current={item.id === open?.id ? 'true' : undefined} onClick={() => choose(item.id)}>
                    <span className="module-row-text">
                      <strong>{row.title}</strong>
                      <span className="muted small">{row.line}</span>
                    </span>
                    <span>{row.status}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {open && (
            <section key={open.id} ref={detailsRef} tabIndex={-1} className="card module-details" aria-label={renderRow(open).title}>
              {renderDetails(open)}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
