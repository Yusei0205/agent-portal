/**
 * Architecture: how Kyuubit is built, for developers who contribute.
 *
 * The text is docs/architecture.md (one source, also readable on GitHub), bundled as a string by the build.
 * Each `## ` heading is a section; ```mermaid fences are drawn as zoomable diagrams.
 * A section can be linked with #/architecture/<section-id>.
 */
import { useEffect, useMemo } from 'react';
import { Icon } from '../components/Icon.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { Markdown } from '../components/Markdown.jsx';
import { MermaidViewer } from '../components/MermaidViewer.jsx';
import { parseArchitecture } from '../lib/architecture-doc.js';
import architectureSource from '../../../docs/architecture.md';

export function Architecture({ route }) {
  const doc = useMemo(() => parseArchitecture(architectureSource), []);
  const target = route?.rest?.[0] || '';

  // Scroll to the section named in the URL.
  useEffect(() => {
    if (!target) return;
    const el = document.getElementById(`arch-${target}`);
    if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [target]);

  return (
    <div className="page help-page arch-page">
      <PageHeader
        title="Architecture"
        description="How Kyuubit works inside: read this before your first change."
      >
        <a className="btn btn-sm btn-outline" href="#/onboarding">
          <Icon name="graduation" size={14} />
          Developer onboarding
        </a>
      </PageHeader>

      <div className="help-layout">
        <nav className="help-toc" aria-label="Architecture sections">
          <div className="help-toc-group">
            <div className="help-toc-label">Sections</div>
            <ul>
              {doc.sections.map((s) => (
                <li key={s.id}>
                  <a
                    href={`#/architecture/${s.id}`}
                    className={target === s.id ? 'active' : undefined}
                    aria-current={target === s.id ? 'true' : undefined}
                  >
                    {s.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </nav>

        <div className="help-content">
          {doc.intro && (
            <div className="panel arch-intro"><Markdown text={doc.intro} /></div>
          )}
          {doc.sections.map((s) => (
            <article key={s.id} id={`arch-${s.id}`} className="panel arch-section" aria-labelledby={`arch-${s.id}-title`}>
              <h2 id={`arch-${s.id}-title`}>{s.title}</h2>
              {s.blocks.map((b, i) => (
                b.type === 'mermaid'
                  ? <div key={i} className="arch-diagram"><MermaidViewer mmd={b.text} /></div>
                  : <Markdown key={i} text={b.text} />
              ))}
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}

export default Architecture;
