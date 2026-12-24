import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { href } from '../lib/router.js';

/** Says that a running review waits for a person, and links to where to answer. Reads what the Inbox already lists. */
export default function ReviewWaiting({ projectId, workflowId, active }) {
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!active || !workflowId) { setWaiting(false); return undefined; }
    let live = true;
    const check = () => api.get(`/api/inbox?projectId=${encodeURIComponent(projectId)}`)
      .then((r) => { if (live) setWaiting(r.items.some((i) => i.type === 'approval' && i.workflow_id === workflowId)); })
      .catch(() => {});
    check();
    const timer = setInterval(check, 3000);
    return () => { live = false; clearInterval(timer); };
  }, [projectId, workflowId, active]);
  if (!waiting) return null;
  return (
    <p role="status" style={{ margin: '8px 0', fontSize: '0.88rem' }}>
      <strong>Waiting for your approval.</strong> <a href={href(projectId, 'sessions', workflowId)}>Open the reviewer session to approve or deny</a>
    </p>
  );
}
