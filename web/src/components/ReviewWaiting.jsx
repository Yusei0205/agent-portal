import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { href } from '../lib/router.js';

/** The sessions of this project that wait for an approval, as the Inbox lists them. One load for the whole page. */
export function useWaitingApprovals(projectId, active) {
  const [waiting, setWaiting] = useState(() => new Set());
  useEffect(() => {
    if (!active) { setWaiting(new Set()); return undefined; }
    let live = true;
    const check = () => {
      if (document.hidden) return;
      api.get(`/api/inbox?projectId=${encodeURIComponent(projectId)}`)
        .then((r) => { if (live) setWaiting(new Set(r.items.filter((i) => i.type === 'approval').map((i) => i.workflow_id))); })
        .catch(() => {});
    };
    check();
    const timer = setInterval(check, 3000);
    document.addEventListener('visibilitychange', check);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [projectId, active]);
  return waiting;
}

/** Says that a running review waits for a person, and links to where to answer. */
export default function ReviewWaiting({ projectId, workflowId }) {
  return (
    <p role="status" style={{ margin: '8px 0', fontSize: '0.88rem' }}>
      <strong>Waiting for your approval.</strong> <a href={href(projectId, 'sessions', workflowId)}>Open the reviewer session to approve or deny</a>
    </p>
  );
}
