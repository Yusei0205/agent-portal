import { placeOf, sectionsFor, sectionHref } from '../lib/places.js';

/** The sections of the open place, as links. Nothing when there is only one to choose from. */
export function SectionBar({ route, user, projectId }) {
  const at = placeOf(route);
  if (!at) return null;
  const sections = sectionsFor(at.place, user);
  if (sections.length < 2) return null;
  return (
    <nav className="section-bar" aria-label={`${at.place.label} sections`}>
      {sections.map((s) => (
        <a
          key={s.id}
          href={sectionHref(s, projectId)}
          className="section-link"
          aria-current={s.id === at.section.id ? 'page' : undefined}
        >
          {s.label}
        </a>
      ))}
    </nav>
  );
}
