import { useEffect } from 'react';
import { VideoStudio } from './VideoStudio.jsx';
import { Diagrams } from './Diagrams.jsx';
import { GeneratedDocs } from './GeneratedDocs.jsx';
import { Presentations } from './Presentations.jsx';
import { Blueprints } from './Blueprints.jsx';
import { CostReviews } from './CostReviews.jsx';
import { PageHeader, SectionHead } from '../components/PageHeader.jsx';
import { CreateActivity } from '../components/CreateActivity.jsx';
import { usePageState } from '../lib/page-context.js';
import { navigate } from '../lib/router.js';

const TABS = ['diagrams', 'documents', 'decks', 'video', 'blueprints', 'cost-reviews'];
// One section of the menu, "Decks and video", with two pages
const MEDIA_TABS = [
  { id: 'decks', label: 'Decks' },
  { id: 'video', label: 'Video' },
];

// Page titles, as the menu names them (lib/places.js).
const TITLES = { diagrams: 'Diagrams', documents: 'Documents', decks: 'Decks and video', video: 'Decks and video', blueprints: 'Blueprints', 'cost-reviews': 'Cost review' };

/**
 * Library pages that generate something: Diagrams, Documents, Decks, Video, Blueprints, Cost review. The page is in the address.
 *
 * @param {{ projectId: string, tab?: string }} props
 */
export function Create({ projectId, tab: wanted }) {
  const known = (value) => TABS.includes(value);
  const activeTab = known(wanted) ? wanted : 'diagrams';
  // remembered so that an address without a tab opens the last one used
  const [, setLastTab] = usePageState(`create-tab:${projectId}`, 'diagrams', known);
  useEffect(() => { if (known(wanted)) setLastTab(wanted); }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  const media = MEDIA_TABS.some((tab) => tab.id === activeTab);

  return (
    <div className="page create-hub">
      <PageHeader title={TITLES[activeTab]} description="Generated from your repositories and knowledge." />
      <CreateActivity projectId={projectId} />
      {media && (
        <div className="tab-bar" role="tablist" aria-label="Decks and video">
          {MEDIA_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`create-tab-${tab.id}`}
              aria-selected={activeTab === tab.id}
              aria-controls={`create-panel-${tab.id}`}
              className={`tab-btn${activeTab === tab.id ? ' is-active' : ''}`}
              onClick={() => navigate(`/p/${projectId}/create/${tab.id}`)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      <div
        role={media ? 'tabpanel' : undefined}
        id={`create-panel-${activeTab}`}
        aria-labelledby={media ? `create-tab-${activeTab}` : undefined}
      >
        {activeTab === 'diagrams' ? (
          <Diagrams projectId={projectId} />
        ) : activeTab === 'documents' ? (
          <GeneratedDocs projectId={projectId} />
        ) : activeTab === 'video' ? (
          <VideoStudio key={projectId} projectId={projectId} />
        ) : activeTab === 'blueprints' ? (
          <Blueprints projectId={projectId} />
        ) : activeTab === 'cost-reviews' ? (
          <CostReviews projectId={projectId} />
        ) : (
          <Presentations projectId={projectId} />
        )}
      </div>
    </div>
  );
}
