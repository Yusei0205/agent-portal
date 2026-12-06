// Developer onboarding: one tab per track, one step per module, progress kept in this browser.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icon.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { navigate } from '../lib/router.js';
import {
  ONBOARDING_REVIEWED,
  ONBOARDING_TRACKS,
  loadProgress,
  onboardingHref,
  progressKey,
  resolveOnboardingRoute,
  saveProgress,
  searchModules,
  trackProgress,
} from '../lib/onboarding-content.js';
import { youtubeUrls } from '../lib/onboarding-extras.js';

function Rich({ text }) {
  const parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith('`') && p.endsWith('`')) return <code key={i}>{p.slice(1, -1)}</code>;
    return <Fragment key={i}>{p}</Fragment>;
  });
}

function Section({ section }) {
  const List = section.steps ? 'ol' : 'ul';
  return (
    <section className="help-section">
      <h3>{section.heading}</h3>
      {section.items && (
        <List className="help-list">
          {section.items.map((it, i) => <li key={i}><Rich text={it} /></li>)}
        </List>
      )}
      {section.rows && (
        <dl className="help-rows">
          {section.rows.map(([term, desc], i) => (
            <div key={i} className="help-row">
              <dt><Rich text={term} /></dt>
              <dd><Rich text={desc} /></dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function CodeSample({ code }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard blocked */ }
  };
  return (
    <section className="help-section onb-code">
      <div className="onb-code-head">
        <h3>{code.label}</h3>
        <button type="button" className="btn btn-sm btn-ghost" onClick={copy} aria-label={`Copy: ${code.label}`}>
          <Icon name={copied ? 'check' : 'copy'} size={14} />
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre><code>{code.text}</code></pre>
    </section>
  );
}

function Visual({ visual }) {
  return (
    <figure className={`onb-visual onb-visual-${visual.kind}`}>
      {visual.kind === 'flow' && (
        <ol className="onb-flow">
          {visual.steps.map((st, i) => (
            <li key={i} className={st.tone ? `tone-${st.tone}` : undefined}>
              <strong>{st.label}</strong>
              {st.note && <span>{st.note}</span>}
            </li>
          ))}
        </ol>
      )}
      {visual.kind === 'layers' && (
        <div className="onb-layers">
          {visual.layers.map((l) => (
            <div key={l.label} className="onb-layer">
              <strong>{l.label}</strong>
              <div>{l.items.map((it) => <span key={it} className="onb-chip">{it}</span>)}</div>
            </div>
          ))}
        </div>
      )}
      {visual.kind === 'terminal' && (
        <pre className="onb-terminal" aria-label="Console example"><code>{visual.lines.join('\n')}</code></pre>
      )}
      {visual.kind === 'checks' && (
        <div className="onb-checks">
          <div className="onb-checks-head">
            <strong>{visual.title}</strong>
            <span className={`badge ${visual.rows.every((r) => r.ok) ? 'badge-ok' : 'badge-warn'}`}>{visual.status}</span>
          </div>
          <ul>
            {visual.rows.map((r) => (
              <li key={r.label} className={r.ok ? 'is-ok' : 'is-bad'}>
                <Icon name={r.ok ? 'check' : 'x'} size={14} />
                <span>{r.label}</span>
                <span className="muted">{r.value}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {visual.caption && <figcaption className="small muted">{visual.caption}</figcaption>}
    </figure>
  );
}

function Notes({ notes }) {
  return (
    <section className="help-section">
      <h3>Things to take note</h3>
      <aside className="help-tips onb-notes">
        <Icon name="warning" size={15} />
        <ul>{notes.map((n, i) => <li key={i}><Rich text={n} /></li>)}</ul>
      </aside>
    </section>
  );
}

function Troubleshooting({ rows }) {
  return (
    <section className="help-section">
      <h3>Common troubleshooting</h3>
      <dl className="help-rows onb-trouble">
        {rows.map(([symptom, fix], i) => (
          <div key={i} className="help-row">
            <dt><Rich text={symptom} /></dt>
            <dd><Rich text={fix} /></dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Video({ video }) {
  const { watch, thumbnail } = youtubeUrls(video.id);
  return (
    <section className="help-section">
      <h3>Watch</h3>
      <a className="onb-video" href={watch} target="_blank" rel="noopener noreferrer">
        <span className="onb-video-thumb">
          <img src={thumbnail} alt="" loading="lazy" width="240" height="180" referrerPolicy="no-referrer" />
          <span className="onb-video-play" aria-hidden="true"><Icon name="play" size={20} /></span>
        </span>
        <span className="onb-video-text">
          <strong>{video.title}</strong>
          <span className="small muted">{video.channel} · YouTube</span>
        </span>
      </a>
    </section>
  );
}

export function Onboarding({ route }) {
  const { track, module: current } = resolveOnboardingRoute(route?.rest ?? []);
  const [done, setDone] = useState(() => loadProgress());
  const [query, setQuery] = useState('');
  const modules = useMemo(() => searchModules(track, query), [track, query]);

  useEffect(() => { saveProgress(done); }, [done]);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    document.getElementById('main')?.scrollTo?.({ top: 0 });
  }, [track.id, current.id]);

  const index = track.modules.indexOf(current);
  const prev = track.modules[index - 1];
  const next = track.modules[index + 1];
  const key = progressKey(track.id, current.id);
  const isDone = done.has(key);
  const { finished, total } = trackProgress(track, done);

  const toggleDone = () => {
    setDone((d) => {
      const n = new Set(d);
      if (n.has(key)) n.delete(key); else n.add(key);
      return n;
    });
  };
  const finishAndNext = () => {
    setDone((d) => new Set(d).add(key));
    if (next) navigate(onboardingHref(track.id, next.id).slice(1));
  };

  return (
    <div className="page help-page onb-page" data-testid="onboarding-page">
      <PageHeader
        title="Developer onboarding"
        description="A walkthrough of what a developer on this team should know, from the frontend to production. Each step links to the official docs."
      >
        <a className="btn btn-sm btn-ghost" href="#/help">
          <Icon name="help" size={14} />
          Help
        </a>
        <div className="help-search">
          <Icon name="search" size={15} />
          <input
            type="search"
            placeholder={`Search ${track.label}…`}
            aria-label={`Search ${track.label}`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </PageHeader>

      <div className="tab-bar onb-tabs" role="tablist" aria-label="Onboarding tracks">
        {ONBOARDING_TRACKS.map((t) => {
          const p = trackProgress(t, done);
          const active = t.id === track.id;
          return (
            <a
              key={t.id}
              role="tab"
              id={`onb-tab-${t.id}`}
              href={onboardingHref(t.id)}
              aria-selected={active}
              aria-controls="onb-panel"
              className={`tab-btn${active ? ' is-active' : ''}`}
              onClick={() => setQuery('')}
            >
              <Icon name={t.icon} size={14} />
              {t.label}
              <span className="onb-tab-count" aria-label={`${p.finished} of ${p.total} done`}>{p.finished}/{p.total}</span>
            </a>
          );
        })}
      </div>

      <div role="tabpanel" id="onb-panel" aria-labelledby={`onb-tab-${track.id}`} className="onb-panel">
        <div className="onb-track-head">
          <p className="muted">{track.summary}</p>
          <div className="onb-progress" title={`${finished} of ${total} steps done`}>
            <div className="onb-progress-bar" aria-hidden="true">
              <span style={{ width: `${total ? (finished / total) * 100 : 0}%` }} />
            </div>
            <span className="small muted">{finished} of {total} done</span>
          </div>
        </div>

        <div className="help-layout">
          <nav className="help-toc" aria-label={`${track.label} steps`}>
            <ol className="onb-steps">
              {modules.map((m) => {
                const n = track.modules.indexOf(m) + 1;
                const finishedStep = done.has(progressKey(track.id, m.id));
                return (
                  <li key={m.id}>
                    <a
                      href={onboardingHref(track.id, m.id)}
                      className={m.id === current.id ? 'active' : undefined}
                      aria-current={m.id === current.id ? 'step' : undefined}
                    >
                      <span className={`onb-step-num${finishedStep ? ' is-done' : ''}`} aria-hidden="true">
                        {finishedStep ? <Icon name="check" size={12} /> : n}
                      </span>
                      {m.title}
                      {finishedStep && <span className="sr-only"> (done)</span>}
                    </a>
                  </li>
                );
              })}
            </ol>
            {modules.length === 0 && <p className="small muted onb-empty">Nothing in {track.label} matches “{query}”.</p>}
          </nav>

          <article id="onb-module" className="panel help-topic onb-module" aria-labelledby="onb-module-title">
            <header className="help-topic-head">
              <span className="help-topic-icon" aria-hidden="true"><Icon name={track.icon} size={18} /></span>
              <div className="help-topic-title">
                <span className="small muted">{track.label} · step {index + 1} of {total}</span>
                <h2 id="onb-module-title">{current.title}</h2>
                <p className="muted"><Rich text={current.summary} /></p>
                {current.tags?.length > 0 && (
                  <div className="onb-tags">
                    {current.tags.map((t) => <span key={t} className="badge">{t}</span>)}
                  </div>
                )}
              </div>
              <label className="onb-done">
                <input type="checkbox" checked={isDone} onChange={toggleDone} />
                Done
              </label>
            </header>

            {current.visual && <Visual visual={current.visual} />}
            {current.sections.map((s) => <Section key={s.heading} section={s} />)}
            {current.notes?.length > 0 && <Notes notes={current.notes} />}
            {current.troubleshooting?.length > 0 && <Troubleshooting rows={current.troubleshooting} />}
            {current.code && <CodeSample code={current.code} />}
            {current.video && <Video video={current.video} />}

            {current.links?.length > 0 && (
              <section className="help-section">
                <h3>Official docs and references</h3>
                <ul className="onb-links">
                  {current.links.map((l) => (
                    <li key={l.url}>
                      <a href={l.url} target="_blank" rel="noopener noreferrer">
                        {l.label}
                        <Icon name="external" size={12} />
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <footer className="onb-nav">
              {prev ? (
                <a className="btn btn-sm btn-outline" href={onboardingHref(track.id, prev.id)}>
                  <Icon name="chevron-left" size={14} />
                  {prev.title}
                </a>
              ) : <span />}
              <button type="button" className="btn btn-sm btn-primary" onClick={finishAndNext}>
                {next ? <>Done, next: {next.title}</> : 'Mark done'}
                {next && <Icon name="chevron-right" size={14} />}
              </button>
            </footer>
          </article>
        </div>
        <p className="small muted onb-reviewed">Content reviewed {ONBOARDING_REVIEWED}. Versions change quickly: the linked docs are the source of truth.</p>
      </div>
    </div>
  );
}

export default Onboarding;
