/**
 * IDE Explorer panel — file tree for session working copy, uploads, and vault.
 *
 * Fixes applied:
 *  - Upload now checks res.ok and surfaces 4xx/5xx errors.
 *  - Tree nodes use role="treeitem" (not role="option") with aria-level and
 *    arrow-key navigation (Up/Down/Left/Right/Enter/ ).
 *  - "Team vault" root added alongside "My vault" (both read-only).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { Icon } from '../../components/Icon.jsx';
import { useConfirm, ConfirmDialog } from '../../components/ConfirmDialog.jsx';
import { useToast, ToastShelf } from '../../components/Toast.jsx';
import { planFolderUpload, readDroppedItems, runLimited, skippedNote } from '../../lib/upload-folder.js';
import { rawFileUrl } from './IdeEditor.jsx';

function extOf(name) {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

/** How long the explorer waits for the server before showing an error instead of a spinner. */
export const EXPLORER_TIMEOUT_MS = 15000;

/**
 * Reject when `promise` has not settled after `ms`. A request the browser never sends (all its connections to the
 * portal busy) or a server that never answers would otherwise leave the explorer spinning with no way out.
 *
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @returns {Promise<T>}
 */
export function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(
      'The file list did not load. The portal server may be busy or unreachable. Try again, or reload the page.',
    )), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// ── Confirm / toast helpers are provided by the shared components ─────────────

// ── Tree node ─────────────────────────────────────────────────────────────────

/**
 * A single node in the file tree.
 *
 * Accessibility:
 *  - role="treeitem" on every node (not role="option" which belongs in listboxes)
 *  - aria-expanded on directory nodes
 *  - aria-level derived from depth
 *  - roving-tabindex: the focused item gets tabIndex=0, siblings get -1
 *  - Arrow key navigation handled at the tree container level (see ScopeSection)
 */
// ── Right-click menu ──────────────────────────────────────────────────────────

function startDownload(url, name) {
  const a = document.createElement('a');
  a.href = url;
  if (name) a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** The menu a right-click on a file or folder opens: Open and Download (a folder downloads as a zip). */
function NodeMenu({ at, items, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    const close = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', onClose, true);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', onClose, true);
    };
  }, [onClose]);
  return (
    <div ref={ref} className="ide-node-menu" role="menu" style={{ left: at.x, top: at.y }} onClick={(e) => e.stopPropagation()}>
      {items.map((item) => (
        <button key={item.label} type="button" role="menuitem" onClick={() => { onClose(); item.run(); }}>
          <Icon name={item.icon} size={12} /> {item.label}
        </button>
      ))}
    </div>
  );
}

function TreeNode({
  entry, depth, workflowId, scope, onFileOpen, refresh, readOnly,
  isFocused, onRequestFocus,
}) {
  const [open, setOpen]                   = useState(false);
  const [children, setChildren]           = useState(null);
  const [loadingChildren, setLoadingChildren] = useState(false);
  const [renaming, setRenaming]           = useState(false);
  const [newName, setNewName]             = useState(entry.name);
  const [menuAt, setMenuAt]               = useState(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);
  const nodeRef = useRef(null);
  const { confirmState, requestConfirm } = useConfirm();
  const { toast, toasts, removeToast } = useToast();

  const indent   = (depth + 1) * 14;
  const isDir    = entry.type === 'directory';
  const isReadOnly = readOnly || entry.readOnly;

  // Roving tabindex: this node owns focus only when it is the "focused" node
  useEffect(() => {
    if (isFocused) nodeRef.current?.focus();
  }, [isFocused]);

  const loadChildren = useCallback(async () => {
    if (!isDir) return;
    setLoadingChildren(true);
    try {
      const data = await withTimeout(api.get(
        `/api/workflows/${workflowId}/ide/tree?scope=${scope}&path=${encodeURIComponent(entry.path)}`,
      ), EXPLORER_TIMEOUT_MS);
      setChildren(data.entries || []);
    } catch {
      setChildren([]);
    } finally {
      setLoadingChildren(false);
    }
  }, [workflowId, scope, entry.path, isDir]);

  const toggle = () => {
    if (!isDir) {
      onFileOpen({ scope, path: entry.path, name: entry.name, ext: extOf(entry.name) });
      return;
    }
    if (!open && !children) loadChildren();
    setOpen((o) => !o);
  };

  const handleDelete = async (e) => {
    e.stopPropagation();
    if (!await requestConfirm(`Delete "${entry.name}"?`, 'Delete', 'danger')) return;
    try {
      await api.delete(
        `/api/workflows/${workflowId}/ide/file?scope=${scope}&path=${encodeURIComponent(entry.path)}`,
      );
      refresh();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleRename = (e) => {
    e.stopPropagation();
    setRenaming(true);
    setNewName(entry.name);
  };

  const submitRename = async (e) => {
    e?.preventDefault();
    if (!newName || newName === entry.name) { setRenaming(false); return; }
    const dir = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/') + 1) : '';
    const newPath = dir + newName;
    try {
      await api.patch(`/api/workflows/${workflowId}/ide/rename`, {
        scope,
        path: entry.path,
        newPath,
      });
      setRenaming(false);
      refresh();
    } catch (err) {
      toast(err.message, 'error');
      setRenaming(false);
    }
  };

  const handleKeyDown = (e) => {
    switch (e.key) {
      case 'Enter':
      case ' ':
        e.preventDefault();
        toggle();
        break;
      case 'ArrowRight':
        if (isDir && !open) {
          e.preventDefault();
          if (!children) loadChildren();
          setOpen(true);
        }
        break;
      case 'ArrowLeft':
        if (isDir && open) {
          e.preventDefault();
          setOpen(false);
        }
        break;
      default:
        // ArrowUp/Down handled at the tree container via focus management
        break;
    }
  };

  return (
    <div>
      <ConfirmDialog state={confirmState} />
      <ToastShelf toasts={toasts} onRemove={removeToast} />
      <div
        ref={nodeRef}
        className={`ide-tree-node${entry.ignored ? ' is-ignored' : ''}`}
        style={{ paddingLeft: indent }}
        onClick={toggle}
        onContextMenu={(e) => {
          if (isDir && scope.startsWith('vault')) return; // nothing to offer: Vault folders are not downloadable as one zip
          e.preventDefault(); e.stopPropagation(); setMenuAt({ x: e.clientX, y: e.clientY });
        }}
        onFocus={() => onRequestFocus && onRequestFocus()}
        role="treeitem"
        aria-expanded={isDir ? open : undefined}
        aria-level={depth + 1}
        aria-label={entry.name}
        tabIndex={isFocused ? 0 : -1}
        onKeyDown={handleKeyDown}
      >
        <span className="ide-tree-node-icon" aria-hidden="true">
          {isDir
            ? <Icon name={open ? 'chevron-down' : 'chevron-right'} size={13} />
            : <Icon name="file" size={13} />}
        </span>

        {renaming ? (
          <form
            onSubmit={submitRename}
            style={{ display: 'flex', gap: 4, flex: 1 }}
            onClick={(e) => e.stopPropagation()}
          >
            <input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onBlur={() => setRenaming(false)}
              onKeyDown={(e) => { if (e.key === 'Escape') setRenaming(false); }}
              style={{ flex: 1, fontSize: '0.82rem', height: 22, padding: '0 4px' }}
              aria-label="New name"
            />
          </form>
        ) : (
          <>
            <span className="ide-tree-node-name">{entry.name}</span>
            {!isReadOnly && (
              <span className="ide-tree-node-actions">
                <button
                  type="button"
                  className="btn-icon"
                  title="Rename"
                  aria-label={`Rename ${entry.name}`}
                  style={{ width: 20, height: 20 }}
                  onClick={handleRename}
                >
                  <Icon name="rename" size={12} />
                </button>
                <button
                  type="button"
                  className="btn-icon"
                  title="Delete"
                  aria-label={`Delete ${entry.name}`}
                  style={{ width: 20, height: 20, color: 'var(--danger)' }}
                  onClick={handleDelete}
                >
                  <Icon name="trash" size={12} />
                </button>
              </span>
            )}
          </>
        )}
      </div>

      {menuAt && (
        <NodeMenu
          at={menuAt}
          onClose={closeMenu}
          items={isDir
            ? ([{ label: 'Download as zip', icon: 'zip-download',
                run: () => startDownload(`/api/workflows/${workflowId}/ide/download-zip?scope=${scope}&path=${encodeURIComponent(entry.path)}`) }])
            : [
                { label: 'Open', icon: 'file', run: () => onFileOpen({ scope, path: entry.path, name: entry.name, ext: extOf(entry.name) }) },
                { label: 'Download', icon: 'download', run: () => startDownload(`${rawFileUrl(workflowId, scope, entry.path)}&download=1`, entry.name) },
              ]}
        />
      )}

      {isDir && open && (
        <div role="group" aria-label={`Contents of ${entry.name}`}>
          {loadingChildren && (
            <div style={{ paddingLeft: indent + 14 }}>
              <div
                className="spinner"
                style={{ width: 12, height: 12, margin: '4px 0' }}
                aria-label="Loading…"
              />
            </div>
          )}
          {children?.map((child) => (
            <TreeNode
              key={child.path}
              entry={child}
              depth={depth + 1}
              workflowId={workflowId}
              scope={scope}
              onFileOpen={onFileOpen}
              refresh={() => { loadChildren(); refresh(); }}
              readOnly={isReadOnly}
              isFocused={false}
              onRequestFocus={() => {}}
            />
          ))}
          {children?.length === 0 && (
            <div
              style={{
                paddingLeft: indent + 14,
                fontSize: '0.75rem',
                color: 'var(--ink-3)',
                padding: `3px 0 3px ${indent + 14}px`,
              }}
            >
              (empty)
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Scope root section ────────────────────────────────────────────────────────

function ScopeSection({ root, workflowId, onFileOpen, globalRefreshCount, onUploaded }) {
  const [entries, setEntries]     = useState(null);
  const [loading, setLoading]     = useState(false);
  const [error, setError]         = useState(null);
  const [open, setOpen]           = useState(true);
  const [dragging, setDragging]   = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [progress, setProgress] = useState(null); // { done, total } while files are being sent
  const [uploadNote, setUploadNote] = useState('');
  const [focusedPath, setFocusedPath] = useState(null); // for roving tabindex
  const [showNewFile, setShowNewFile]     = useState(false);
  const [newFileName, setNewFileName]     = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const treeRef = useRef(null);
  const isReadOnly = root.readOnly;
  const { toast, toasts, removeToast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await withTimeout(api.get(
        `/api/workflows/${workflowId}/ide/tree?scope=${root.scope}&path=`,
      ), EXPLORER_TIMEOUT_MS);
      setEntries(data.entries || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [workflowId, root.scope]);

  useEffect(() => { if (open) load(); }, [open, load, globalRefreshCount]);

  const handleNewFile = async (e) => {
    e.preventDefault();
    if (!newFileName.trim()) return;
    try {
      await api.post(`/api/workflows/${workflowId}/ide/file`, {
        scope: root.scope,
        path: newFileName.trim(),
        content: '',
      });
      setNewFileName('');
      setShowNewFile(false);
      load();
    } catch (e) { toast(e.message, 'error'); }
  };

  const handleNewFolder = async (e) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      await api.post(`/api/workflows/${workflowId}/ide/folder`, {
        scope: root.scope,
        path: newFolderName.trim(),
      });
      setNewFolderName('');
      setShowNewFolder(false);
      load();
    } catch (e) { toast(e.message, 'error'); }
  };

  // One file into uploads, in `dir` (its folder inside an uploaded folder, or '' for the top). Rejects with the server's message.
  const uploadOne = async (file, dir) => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch(`/api/workflows/${workflowId}/ide/upload${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`, {
      method: 'POST',
      headers: { 'x-requested-with': 'agent-portal' },
      credentials: 'same-origin',
      body: fd,
    });
    if (!res.ok) {
      let msg = `Upload failed (HTTP ${res.status})`;
      try {
        const body = await res.json();
        msg = body.error ?? body.message ?? msg;
      } catch { /* use status text */ }
      throw new Error(`${file.name}: ${msg}`);
    }
  };

  // Files and whole folders: each file keeps its path inside the folder; dependency and version-control folders are left out.
  const uploadEntries = async (entries) => {
    setUploadError(null);
    setUploadNote('');
    const plan = planFolderUpload(entries);
    const note = skippedNote(plan);
    if (!plan.items.length) { setUploadNote(note || 'Nothing to upload.'); return; }
    setProgress({ done: 0, total: plan.items.length });
    const errors = await runLimited(plan.items, 4, (it) => uploadOne(it.file, it.dir), (done) => setProgress({ done, total: plan.items.length }));
    setProgress(null);
    if (errors.length) setUploadError(errors.length === 1 ? errors[0] : `${errors.length} files failed. First: ${errors[0]}`);
    const sent = plan.items.length - errors.length;
    if (sent) onUploaded?.();
    setUploadNote([plan.items.length > 1 ? `Uploaded ${sent} of ${plan.items.length} files.` : '', note].filter(Boolean).join(' '));
    load();
  };

  // From the file pickers: a folder picker gives each file its path inside the folder (webkitRelativePath).
  const handleUpload = (files) => uploadEntries(Array.from(files ?? []).map((file) => ({ file, relPath: file.webkitRelativePath || file.name })));

  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    if (root.readOnly) return;
    // Read the drop before the event ends: the browser empties dataTransfer afterwards.
    readDroppedItems(e.dataTransfer).then(uploadEntries).catch((err) => setUploadError(err.message));
  };

  const handleDownloadZip = () => {
    const url = `/api/workflows/${workflowId}/ide/download-zip?scope=${root.scope}`;
    window.open(url, '_blank', 'noopener');
  };

  // Arrow-key navigation for the tree (roving focus across visible treeitems)
  const handleTreeKeyDown = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const treeitems = Array.from(
      treeRef.current?.querySelectorAll('[role="treeitem"]') ?? [],
    );
    if (treeitems.length === 0) return;
    const current = document.activeElement;
    const idx = treeitems.indexOf(current);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = treeitems[idx + 1] ?? treeitems[0];
      next.focus();
    } else {
      e.preventDefault();
      const prev = treeitems[idx - 1] ?? treeitems[treeitems.length - 1];
      prev.focus();
    }
  };

  return (
    <div>
      <div
        className="ide-tree-root-header"
        onClick={() => setOpen((o) => !o)}
        role="button"
        aria-expanded={open}
        aria-label={root.name}
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter') setOpen((o) => !o); }}
      >
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} />
        <span style={{ flex: 1 }}>{root.name}</span>
        {isReadOnly && (
          <span style={{ fontSize: '0.68rem', opacity: 0.7 }}>read-only</span>
        )}
        <span className="ide-tree-root-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="btn-icon"
            title="Refresh"
            aria-label="Refresh"
            style={{ width: 22, height: 22 }}
            onClick={load}
          >
            <Icon name="refresh" size={12} />
          </button>
          {!isReadOnly && (
            <>
              <button
                type="button"
                className="btn-icon"
                title="New file"
                aria-label="New file"
                style={{ width: 22, height: 22 }}
                onClick={() => { setShowNewFile(true); setShowNewFolder(false); }}
              >
                <Icon name="file-plus" size={12} />
              </button>
              <button
                type="button"
                className="btn-icon"
                title="New folder"
                aria-label="New folder"
                style={{ width: 22, height: 22 }}
                onClick={() => { setShowNewFolder(true); setShowNewFile(false); }}
              >
                <Icon name="folder-plus" size={12} />
              </button>
              {root.scope === 'uploads' && (
                <label
                  title="Upload file"
                  aria-label="Upload file"
                  style={{
                    width: 22,
                    height: 22,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <Icon name="upload" size={12} />
                  <input
                    type="file"
                    multiple
                    style={{ display: 'none' }}
                    onChange={(e) => { handleUpload(e.target.files); e.target.value = ''; }}
                  />
                </label>
              )}
              {root.scope === 'uploads' && (
                <label
                  title="Upload folder"
                  aria-label="Upload folder"
                  style={{
                    width: 22,
                    height: 22,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <Icon name="folder-upload" size={12} />
                  <input
                    type="file"
                    multiple
                    webkitdirectory=""
                    directory=""
                    style={{ display: 'none' }}
                    data-testid="upload-folder-input"
                    onChange={(e) => { handleUpload(e.target.files); e.target.value = ''; }}
                  />
                </label>
              )}
              <button
                type="button"
                className="btn-icon"
                title="Download as zip"
                aria-label="Download as zip"
                style={{ width: 22, height: 22 }}
                onClick={handleDownloadZip}
              >
                <Icon name="zip-download" size={12} />
              </button>
            </>
          )}
        </span>
      </div>

      {progress && (
        <div className="ide-upload-progress" role="status" aria-live="polite">
          <span>Uploading {progress.done} of {progress.total}…</span>
          <span className="ide-upload-bar"><span style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} /></span>
        </div>
      )}
      {!progress && uploadNote && (
        <div className="ide-upload-note muted" role="status">
          {uploadNote}
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setUploadNote('')} style={{ marginLeft: 4 }}>Dismiss</button>
        </div>
      )}
      {uploadError && (
        <div
          className="error-note"
          style={{ margin: '2px 6px', padding: '3px 8px', fontSize: '0.78rem' }}
          role="alert"
        >
          {uploadError}
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setUploadError(null)}
            style={{ marginLeft: 4 }}
          >
            Dismiss
          </button>
        </div>
      )}

      <ToastShelf toasts={toasts} onRemove={removeToast} />
      {showNewFile && (
        <form onSubmit={handleNewFile} style={{ padding: '4px 8px', display: 'flex', gap: 4 }}>
          <input type="text" value={newFileName} onChange={(e) => setNewFileName(e.target.value)} placeholder="path/file.json" autoFocus style={{ flex: 1, fontSize: '0.8rem', minHeight: 26, padding: '2px 6px' }} aria-label="New file name" onKeyDown={(e) => { if (e.key === 'Escape') { setShowNewFile(false); setNewFileName(''); } }} />
          <button type="submit" className="btn btn-sm btn-primary" style={{ padding: '2px 6px' }}>Add</button>
          <button type="button" className="btn btn-sm" style={{ padding: '2px 6px' }} onClick={() => { setShowNewFile(false); setNewFileName(''); }}>✕</button>
        </form>
      )}
      {showNewFolder && (
        <form onSubmit={handleNewFolder} style={{ padding: '4px 8px', display: 'flex', gap: 4 }}>
          <input type="text" value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)} placeholder="folder-name" autoFocus style={{ flex: 1, fontSize: '0.8rem', minHeight: 26, padding: '2px 6px' }} aria-label="New folder name" onKeyDown={(e) => { if (e.key === 'Escape') { setShowNewFolder(false); setNewFolderName(''); } }} />
          <button type="submit" className="btn btn-sm btn-primary" style={{ padding: '2px 6px' }}>Add</button>
          <button type="button" className="btn btn-sm" style={{ padding: '2px 6px' }} onClick={() => { setShowNewFolder(false); setNewFolderName(''); }}>✕</button>
        </form>
      )}

      {open && (
        <div
          ref={treeRef}
          className={`ide-tree${dragging ? ' drag-over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); if (!isReadOnly) setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          onKeyDown={handleTreeKeyDown}
          role="tree"
          aria-label={`${root.name} file tree`}
        >
          {loading && (
            <div style={{ padding: '4px 16px' }}>
              <div className="spinner" style={{ width: 12, height: 12 }} aria-label="Loading…" />
            </div>
          )}
          {error && (
            <div
              className="error-note"
              style={{ margin: 6, padding: '4px 8px', fontSize: '0.8rem' }}
              role="alert"
            >
              {error}
              <button type="button" className="btn btn-sm btn-ghost" onClick={load} style={{ marginLeft: 4 }}>
                Retry
              </button>
            </div>
          )}
          {entries?.map((entry, i) => (
            <TreeNode
              key={entry.path}
              entry={entry}
              depth={0}
              workflowId={workflowId}
              scope={root.scope}
              onFileOpen={onFileOpen}
              refresh={load}
              readOnly={isReadOnly}
              isFocused={focusedPath === entry.path || (focusedPath === null && i === 0)}
              onRequestFocus={() => setFocusedPath(entry.path)}
            />
          ))}
          {entries?.length === 0 && (
            <div style={{ padding: '6px 16px', fontSize: '0.78rem', color: 'var(--ink-3)' }}>
              {isReadOnly ? 'No files' : 'Drop files or folders here to upload'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

/**
 * @param {{
 *   workflowId: string,
 *   onFileOpen: (file: { scope: string, path: string, name: string, ext: string }) => void,
 * }} props
 */
export function IdeExplorer({ workflowId, onFileOpen, onUploaded }) {
  const [roots, setRoots] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [refreshCount] = useState(0);

  useEffect(() => {
    let alive = true;
    setRoots(null);
    setError(null);
    withTimeout(api.get(`/api/workflows/${workflowId}/ide/tree`), EXPLORER_TIMEOUT_MS)
      .then((data) => {
        if (!alive) return;
        const r = data.roots || [];
        // Add vault roots after server-provided roots.
        // "My vault"   → personal vault entries (read-only, scope=vault)
        // "Team vault" → project / portal vault entries (read-only, scope=vault:team)
        setRoots([
          ...r,
          { name: 'My vault',   scope: 'vault',      path: '', readOnly: true },
          { name: 'Team vault', scope: 'vault:team',  path: '', readOnly: true },
        ]);
      })
      .catch((e) => { if (alive) setError(e?.message || 'Could not load the files for this session.'); });
    return () => { alive = false; };
  }, [workflowId, attempt]);

  if (error) {
    return (
      <div className="error-note" style={{ margin: 8 }} role="alert">
        <div>{error}</div>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => setAttempt((n) => n + 1)}
          style={{ marginTop: 6 }}
        >
          Retry
        </button>
      </div>
    );
  }

  if (!roots) {
    return (
      <div style={{ padding: '16px', textAlign: 'center' }}>
        <div className="spinner" style={{ margin: '0 auto' }} aria-label="Loading explorer…" />
      </div>
    );
  }

  return (
    <div style={{ flex: 1, overflow: 'auto' }}>
      {roots.map((root) => (
        <ScopeSection
          key={root.scope}
          root={root}
          workflowId={workflowId}
          onFileOpen={onFileOpen}
          onUploaded={onUploaded}
          globalRefreshCount={refreshCount}
        />
      ))}
    </div>
  );
}
