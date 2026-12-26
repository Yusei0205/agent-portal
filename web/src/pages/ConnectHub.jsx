/**
 * Connect: everything the portal signs in to, in one place.
 *
 * Add a tab by adding one entry to CONNECT_TABS (id, label, what it holds, how to render it);
 * the URL is #/connect/<id> and the rest of the page follows.
 */
import { HubContext, PageHeader } from '../components/PageHeader.jsx';
import { ConnectionsPage } from './ConnectionsPage.jsx';
import { Integrations } from './Integrations.jsx';
import { TelegramSettings } from './TelegramSettings.jsx';

export const CONNECT_TABS = [
  {
    id: 'git',
    label: 'Git connections',
    render: ({ user, projectId }) => <ConnectionsPage user={user} projectId={projectId} />,
  },
  {
    id: 'tools',
    label: 'Tools & services',
    render: ({ projectId }) => <Integrations projectId={projectId} />,
  },
  {
    id: 'telegram',
    label: 'Telegram',
    render: () => <TelegramSettings />,
  },
];

// Addresses from before the tabs were renamed.
const TAB_ALIASES = { 'code-hosts': 'git' };

export function ConnectHub({ tab, user, projectId }) {
  const wanted = TAB_ALIASES[tab] ?? tab;
  const current = CONNECT_TABS.find((t) => t.id === wanted) ?? CONNECT_TABS[0];
  return (
    <div className="page connect-hub">
      <PageHeader
        title="My sign-ins"
        description="What the portal signs in to: Git hosts, the tools agents can use, and the Telegram bot. AI engine accounts are under AI engines."
      />
      <div className="connect-panel">
        <HubContext.Provider value>
          {current.render({ user, projectId })}
        </HubContext.Provider>
      </div>
    </div>
  );
}

export default ConnectHub;
