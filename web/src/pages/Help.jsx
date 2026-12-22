/**
 * Help — the in-portal user guide: every feature, what it is for and how to use it.
 *
 * Content lives in lib/help-content.js. A topic can be linked to directly with #/help/<topic-id>.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icon.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { PortalTutorial } from '../components/PortalTutorial.jsx';
import { navigate } from '../lib/router.js';
import { placeOf } from '../lib/places.js';
import { HELP_GROUPS, HELP_TOPICS, pageHref, searchHelp } from '../lib/help-content.js';
import { showSetupChecklistAgain } from '../components/SetupChecklist.jsx';

/** Buttons a help section can carry (section.action.id). */
const HELP_ACTIONS = {
  'show-setup-checklist': () => { showSetupChecklistAgain(); navigate('/projects'); },
};

/** Render **bold** and `code` marks as elements (no HTML injection). */
function Rich({ text }) {
  const parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith('`') && p.endsWith('`')) return <code key={i}>{p.slice(1, -1)}</code>;
    return <Fragment key={i}>{p}</Fragment>;
  });
}

function TopicSection({ section }) {
  const List = section.steps ? 'ol' : 'ul';
  return (
    <section className="help-section">
      <h3>{section.heading}</h3>
      {section.items && (
        <List className="help-list">
          {section.items.map((it, i) => <li key={i}><Rich text={it} /></li>)}
        </List>
      )}
      {section.action && HELP_ACTIONS[section.action.id] && (
        <button type="button" className="btn btn-sm" onClick={HELP_ACTIONS[section.action.id]}>{section.action.label}</button>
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
      {section.topics?.length > 0 && (
        <nav className="help-related" aria-label={`${section.heading} detailed instructions`}>
          {section.topics.map((id) => {
            const topic = HELP_TOPICS.find((t) => t.id === id);
            return topic ? <a key={id} href={`#/help/${id}`}>{topic.title}<Icon name="chevron-right" size={14} /></a> : null;
          })}
        </nav>
      )}
    </section>
  );
}

function Topic({ topic, projectId }) {
  const link = pageHref(topic.page, projectId);
  const more = (topic.morePages || []).flatMap((page) => {
    const to = pageHref(page, projectId);
    const at = placeOf({ projectId: page.project ? projectId : null, tab: page.tab, rest: page.sub ? [page.sub] : [] });
    return to && at ? [{ to, label: at.section.label }] : [];
  });
  return (
    <article id={`help-${topic.id}`} className="panel help-topic" aria-labelledby={`help-${topic.id}-title`}>
      <header className="help-topic-head">
        <span className="help-topic-icon" aria-hidden="true"><Icon name={topic.icon} size={18} /></span>
        <div className="help-topic-title">
          <h2 id={`help-${topic.id}-title`}>
            {topic.title}
            {topic.adminOnly && <span className="badge badge-info help-badge">Admins</span>}
          </h2>
          <p className="muted"><Rich text={topic.summary} /></p>
        </div>
        {topic.page && (
          link ? (
            <a className="btn btn-sm btn-outline help-open" href={link}>
              {topic.pageLabel || `Open ${topic.title}`}
              <Icon name="chevron-right" size={14} />
            </a>
          ) : (
            <span className="muted small help-open">Choose a project to open it</span>
          )
        )}
      </header>
      {more.length > 0 && (
        <nav className="row wrap" aria-label={`More pages about ${topic.title}`}>
          {more.map((m) => <a key={m.to} className="btn btn-sm btn-outline" href={m.to}>Open {m.label}</a>)}
        </nav>
      )}
      {topic.sections.map((s) => <TopicSection key={s.heading} section={s} />)}
      {topic.tips?.length > 0 && (
        <aside className="help-tips">
          <Icon name="info" size={15} />
          <ul>{topic.tips.map((t, i) => <li key={i}><Rich text={t} /></li>)}</ul>
        </aside>
      )}
    </article>
  );
}

/**
 * @param {{ route: { rest?: string[] }, projectId?: string }} props
 */
export function Help({ route, projectId = '' }) {
  const [query, setQuery] = useState('');
  const searchRef = useRef(null);
  const topics = useMemo(() => searchHelp(query), [query]);
  const target = route?.rest?.[0] || '';
  const tutorialMode = !query.trim() && (!target || target === 'portal-tutorial');
  const selectedTopic = !query.trim() && HELP_TOPICS.find((t) => t.id === target);

  // A lesson link must reveal its destination even if search hid that topic.
  useEffect(() => { setQuery(''); }, [target]);

  // Scroll to the topic named in the URL.
  useEffect(() => {
    if (!target) return;
    const el = document.getElementById(`help-${target}`);
    if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [target, topics]);

  const groups = HELP_GROUPS
    .map((g) => ({ ...g, topics: topics.filter((t) => t.group === g.id) }))
    .filter((g) => g.topics.length > 0);

  return (
    <div className="page help-page">
      <PageHeader
        title="Help"
        description="Explore the portal with short, clickable lessons. Search whenever you need more detail."
      >
        <a className="btn btn-sm btn-primary" href="#/help/portal-tutorial" onClick={() => setQuery('')}>
          <Icon name="graduation" size={14} />
          Start the portal tutorial
        </a>
        <a className="btn btn-sm btn-outline" href="#/help/reference" onClick={() => setQuery('')}>Feature guide</a>
        <a className="btn btn-sm btn-outline" href="#/architecture">
          <Icon name="layout-dashboard" size={14} />
          Architecture
        </a>
        <a className="btn btn-sm btn-outline" href="#/onboarding">
          <Icon name="graduation" size={14} />
          Developer onboarding
        </a>
        <div className="help-search">
          <Icon name="search" size={15} />
          <input
            ref={searchRef}
            type="search"
            placeholder="Search help…"
            aria-label="Search help"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </PageHeader>

      {tutorialMode ? <PortalTutorial projectId={projectId} /> : <div className="help-layout">
        <nav className="help-toc" aria-label="Help topics">
          {groups.map((g) => (
            <div key={g.id} className="help-toc-group">
              <div className="help-toc-label">{g.label}</div>
              <ul>
                {g.topics.map((t) => (
                  <li key={t.id}>
                    <a
                      href={`#/help/${t.id}`}
                      className={target === t.id ? 'active' : undefined}
                      aria-current={target === t.id ? 'true' : undefined}
                    >
                      <Icon name={t.icon} size={14} />
                      {t.title}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="help-content">
          {groups.length === 0 ? (
            <div className="panel empty-state help-empty">
              <Icon name="search" size={32} />
              <p>Nothing in the guide matches “{query}”.</p>
              <div className="row">
                <button type="button" className="btn btn-sm btn-outline" onClick={() => { setQuery(''); searchRef.current?.focus(); }}>
                  Clear search
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => navigate('/feedback')}>
                  Ask the admins
                </button>
              </div>
            </div>
          ) : selectedTopic ? <Topic topic={selectedTopic} projectId={projectId} /> : (
            groups.map((g) => (
              <section key={g.id} className="help-group" aria-label={g.label}>
                <h2 className="help-group-label">{g.label}</h2>
                {g.topics.map((t) => (
                  <a key={t.id} className="panel help-topic-card" href={`#/help/${t.id}`} onClick={() => setQuery('')}>
                    <Icon name={t.icon} size={20} /><div><h3>{t.title}</h3><p className="muted">{t.summary}</p></div><Icon name="chevron-right" size={18} />
                  </a>
                ))}
              </section>
            ))
          )}
        </div>
      </div>}
    </div>
  );
}

export default Help;
