/**
 * Tool packs page.
 *
 * Shows a table of the 6 optional tool packs, their status and actions.
 * Installable packs (uv, kiro, drawio) show an Install button that opens
 * an SSE log panel streaming install progress.
 */

import { useState, useEffect, useRef } from 'react';
import { api } from '../../lib/api.js';

const PACK_NOTES = {
  uv: {
    what: 'AWS integration in agent runs; custom uvx-based MCP servers',
    installNote: null,
    docsNote: null,
  },
  kiro: {
    what: 'Kiro CLI for agent runs (separate from the Kiro desktop editor)',
    installNote: 'After installing, configure your sign-in under My sign-ins › AI engines.',
    docsNote: null,
  },
  browser: {
    what: 'Web browser integration in agent runs (/browser on)',
    installNote: null,
    docsNote: 'docker compose --profile browser up -d',
  },
  drawio: {
    what: 'Icon-style architecture diagrams with official AWS / Azure / Google Cloud / Kubernetes icons',
    installNote: null,
    docsNote: null,
  },
  docs: {
    what: 'Upload PDF files; generate Word (.docx), Excel (.xlsx) and PowerPoint (.pptx) files',
    installNote: null,
    docsNote: 'npm install pdfjs-dist docx exceljs pptxgenjs',
  },
  video: {
    what: 'AI director videos (Library › Decks and video): Python packages for scene, cartoon and free-form shots, and the voice-over',
    installNote: 'Installs for the Python the portal renders with. Restart is not needed.',
    docsNote: null,
  },
  headroom: {
    what: 'Anthropic API proxy for rate-limit management',
    installNote: null,
    docsNote: 'Set HEADROOM_PROXY_URL environment variable',
  },
};

export default function Secrets() {
  const [packs, setPacks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [freeformError, setFreeformError] = useState('');
  const [installingId, setInstallingId] = useState(null);
  const [logLines, setLogLines] = useState([]);
  const [logStatus, setLogStatus] = useState('idle');
  const logRef = useRef(null);
  const streamRef = useRef(null);
  const attemptRef = useRef(0);
  const logDone = ['done', 'failed', 'interrupted'].includes(logStatus);

  useEffect(() => {
    load();
    return () => { attemptRef.current++; streamRef.current?.close(); };
  }, []);

  // Its own error line: the page-wide error replaces the whole table.
  async function setFreeform(enabled) {
    setFreeformError('');
    try {
      await api.put('/api/settings/packs/video/freeform', { enabled });
      setPacks((all) => all.map((p) => (p.id === 'video' ? { ...p, freeform: enabled } : p)));
    } catch (e) {
      setFreeformError(e.message);
    }
  }

  async function load(refresh = false) {
    setLoading(true);
    setError(null);
    try {
      const data = await api.get(`/api/settings/packs${refresh ? '?refresh=1' : ''}`);
      setPacks(data.packs ?? []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // Scroll log to bottom on new lines
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logLines]);

  const startInstall = async (packId) => {
    const attempt = ++attemptRef.current;
    streamRef.current?.close();
    setInstallingId(packId);
    setLogLines([]);
    setLogStatus('running');

    try {
      // Start the install
      await api.post(`/api/settings/packs/${packId}/install`);
    } catch (e) {
      if (attemptRef.current !== attempt) return;
      if (e.status !== 409) {
        // 409 = already in progress, which is fine
        setLogLines((l) => [...l, `Error: ${e.message}`]);
        setLogStatus('failed');
        return;
      }
    }
    if (attemptRef.current !== attempt) return;

    // Stream the log
    const es = new EventSource(`/api/settings/packs/${packId}/install/log`);
    streamRef.current = es;
    let settled = false;
    const finish = (status) => {
      if (settled || attemptRef.current !== attempt) return;
      settled = true;
      es.close();
      setLogStatus(status);
      load(true);
    };
    es.addEventListener('result', (ev) => {
      if (attemptRef.current !== attempt) return;
      try {
        const result = JSON.parse(ev.data);
        if (result.status === 'done' || result.status === 'failed') {
          if (result.error) setLogLines((lines) => [...lines, `Error: ${result.error}`]);
          finish(result.status);
        } else finish('interrupted');
      } catch { finish('interrupted'); }
    });
    es.onmessage = (ev) => {
      if (settled || attemptRef.current !== attempt) return;
      let line;
      try {
        line = JSON.parse(ev.data);
      } catch {
        line = ev.data;
      }
      if (line === '\x00done') {
        // Stream completion alone is not proof of a successful install.
        finish('interrupted');
        return;
      }
      setLogLines((l) => [...l, line]);
    };
    es.onerror = () => {
      finish('interrupted');
    };
  };

  const closeLog = () => {
    setInstallingId(null);
    setLogLines([]);
    setLogStatus('idle');
  };

  if (loading) return <div className="spinner" aria-label="Loading tool packs…" />;
  if (error) return <p className="error-note">{error}</p>;

  return (
    <section aria-label="Tool packs">
      <h2>Tool packs</h2>
      <p className="muted">
        Optional packs extend what agents can do. Availability is checked on the portal server, not just your browser’s computer.
      </p>
      <button type="button" className="btn btn-sm btn-outline" onClick={() => load(true)}>Refresh status</button>

      <table className="data-table" aria-label="Tool packs">
        <thead>
          <tr>
            <th scope="col">Pack</th>
            <th scope="col">Status</th>
            <th scope="col">What it enables</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {packs.map((pack) => {
            const note = PACK_NOTES[pack.id] ?? { what: pack.description };
            const isInstalling = (installingId === pack.id && logStatus === 'running') || pack.status === 'installing';
            return (
              <tr key={pack.id}>
                <td>
                  <strong>{pack.name}</strong>
                </td>
                <td>
                  <PackStatus status={pack.status} />
                </td>
                <td className="muted small">{note.what}
                  {pack.id === 'video' && pack.freeform !== undefined && (
                    <label className="choice">
                      <input type="checkbox" checked={pack.freeform} onChange={(e) => setFreeform(e.target.checked)} />
                      Allow free-form scripts (admins only). This also allows Cinetic films. The AI writes a whole Python program that runs on this server;
                      its checks are not a security boundary, so allow it only if you trust everyone who is an admin here.
                    </label>
                  )}
                  {pack.id === 'video' && freeformError && <p className="error-note" role="alert">{freeformError}</p>}
                </td>
                <td>
                  <PackAction
                    pack={pack}
                    note={note}
                    isInstalling={isInstalling}
                    onInstall={() => startInstall(pack.id)}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Install log panel */}
      {installingId && (
        <div className="install-log-panel" aria-label="Install log" aria-live="polite">
          <div className="install-log-header">
            <strong>{logDone ? 'Install result: ' : 'Installing '}{packs.find((p) => p.id === installingId)?.name ?? installingId}{logDone ? '' : '…'}</strong>
            {logDone && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={closeLog}>
                Close
              </button>
            )}
          </div>
          <div className="install-log-body" ref={logRef}>
            {logLines.map((line, i) => (
              <div key={i} className="install-log-line">
                {line}
              </div>
            ))}
            {!logDone && (
              <div className="install-log-line muted">
                <span className="spinner-inline" aria-hidden="true" /> Waiting for output…
              </div>
            )}
            {logStatus === 'done' && (
              <div className="install-log-line success-note">
                ✓ Installed successfully.
              </div>
            )}
            {logStatus === 'failed' && <div className="install-log-line error-note" role="alert">Installation failed. Check the error above before trying again.</div>}
            {logStatus === 'interrupted' && <div className="install-log-line error-note" role="alert">Connection closed before an install result was confirmed. Refresh status to check availability.</div>}
          </div>
        </div>
      )}
    </section>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function PackStatus({ status }) {
  const map = {
    'available':     { label: 'Available',     className: 'badge badge-ok' },
    'not-available': { label: 'Not available', className: 'badge badge-neutral' },
    'installing':    { label: 'Installing…',   className: 'badge badge-info' },
    'error':         { label: 'Error',         className: 'badge badge-danger' },
  };
  const info = map[status] ?? map['not-available'];
  return <span className={info.className}>{info.label}</span>;
}

function PackAction({ pack, note, isInstalling, onInstall }) {
  if (pack.installable) {
    return (
      <div className="stack-h">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onInstall}
          disabled={isInstalling || pack.status === 'available'}
          aria-label={`Install ${pack.name}`}
        >
          {isInstalling ? 'Installing…' : pack.status === 'available' ? 'Installed' : 'Install'}
        </button>
        {note.installNote && (
          <span className="muted small">{note.installNote}</span>
        )}
        {pack.detail && <span className="muted small">{pack.detail}</span>}
      </div>
    );
  }

  // Non-installable packs: show instruction
  if (note.docsNote) {
    return (
      <span className="muted small">
        <code>{note.docsNote}</code>
      </span>
    );
  }

  if (pack.detail) {
    return <span className="muted small">{pack.detail}</span>;
  }

  return null;
}
