import { VideoStudio } from './VideoStudio.jsx';
import { Diagrams } from './Diagrams.jsx';
import { GeneratedDocs } from './GeneratedDocs.jsx';
import { Presentations } from './Presentations.jsx';
import { Blueprints } from './Blueprints.jsx';
import { CostReviews } from './CostReviews.jsx';
import { PageHeader, SectionHead } from '../components/PageHeader.jsx';
import { CreateActivity } from '../components/CreateActivity.jsx';
import { usePageState } from '../lib/page-context.js';

const TABS = [
  { id: 'diagrams',  label: 'Diagrams' },
  { id: 'documents', label: 'Documents' },
  { id: 'decks',     label: 'Decks' },
  { id: 'video', label: 'Video' },
  { id: 'blueprints', label: 'Blueprints' },
  { id: 'cost-reviews', label: 'Cost review' },
];

/**
 * Create hub — tabs for Diagrams, Documents, Decks, Blueprints, Cost review.
 *
 * @param {{ projectId: string }} props
 */
export function Create({ projectId }) {
  const [activeTab, setActiveTab] = usePageState(`create-tab:${projectId}`, 'diagrams', (value) => TABS.some((tab) => tab.id === value));

  return (
    <div className="page create-hub">
      <PageHeader title="Create" description="Generate architecture diagrams, Word documents, slide decks, videos, blueprints and cost reviews from your repositories and knowledge." />
      <CreateActivity projectId={projectId} />
      <div className="tab-bar" role="tablist" aria-label="Create">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`create-tab-${tab.id}`}
            aria-selected={activeTab === tab.id}
            aria-controls={`create-panel-${tab.id}`}
            className={`tab-btn${activeTab === tab.id ? ' is-active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={`create-panel-${activeTab}`}
        aria-labelledby={`create-tab-${activeTab}`}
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
