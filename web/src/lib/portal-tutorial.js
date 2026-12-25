// Short visual lessons. Keep detailed instructions in help-content.js.
export const TUTORIAL_LESSONS = [
  { id: 'project', title: 'Find your project', icon: 'projects', screen: 'Your project', page: { tab: 'projects' }, topics: ['getting-started', 'navigation'], steps: [
    { label: 'Project picker', text: 'Open the project picker at the top of the left menu.', result: 'This is where you switch projects or create a new one.', example: 'Choose a project' },
    { label: 'Choose a project', text: 'Choose the project you want to work on.', result: 'Sessions, files and reviews now belong to this project.', example: 'Example project' },
    { label: 'Left menu', text: 'Choose a place under Project or Portal in the left menu.', result: 'The links above a page move between the pages of that place.', example: 'Work · Quality · Library' },
  ] },
  { id: 'connect', title: 'Connect your tools', icon: 'plug', screen: 'My sign-ins', page: { tab: 'config', sub: 'sign-ins' }, topics: ['agent-setup', 'connections', 'workspaces'], steps: [
    { label: 'AI engines', text: 'Add your engine sign-in under My sign-ins → AI engines.', result: 'Engines need their CLI on the portal server. Kiro checks PATH and Windows installation folders; its desktop editor is separate.', example: 'AI engines → Add sign-in' },
    { label: 'Git', text: 'Connect your Git host under My sign-ins → Git.', result: 'The code connection gives access to repositories; it is separate from your AI sign-in.', example: 'Git → GitHub' },
    { label: 'Repositories', text: 'Create a GitHub repository or add one under Project settings → Repositories. Initialize it if empty.', result: 'Once ready, put it in a named group and select the group for your session.', example: 'Add repositories → Create repository' },
  ] },
  { id: 'context', title: 'Share useful context', icon: 'knowledge', screen: 'Knowledge & files', page: { tab: 'knowledge', project: true }, topics: ['knowledge', 'vault', 'project-memory'], steps: [
    { label: 'Documents', text: 'Upload requirements, or choose Build from repositories in Knowledge.', result: 'The agent can use your requirements and system documentation.', example: 'requirements.md' },
    { label: 'Lessons', text: 'Open Knowledge → Lessons and inspect a recovered check.', result: 'Related agents receive shared lessons. Two matching recoveries can add a Project skill. Expand it to download SKILL.md.', example: 'Parcel limit · Failed → Passed' },
    { label: 'Vault', text: 'Keep shared files in Vault. Attach task-specific files in the session.', result: 'Reusable files are available to future work in this project.', example: 'Team vault / test-data.csv' },
  ] },
  { id: 'session', title: 'Start a session', icon: 'terminal', screen: 'New session', page: { tab: 'sessions', project: true }, topics: ['sessions', 'inbox'], steps: [
    { label: 'Group & engine', text: 'Open Sessions → New session. Pick your group of repositories and a usable engine.', result: 'Check the sign-in, model and permissions. A group can preselect AI review and merge, which also trusts all tools.', example: 'Example group · Available engine' },
    { label: 'Goal', text: 'Describe one task and what a successful result looks like.', result: 'Example: “Fix invalid email validation and run the relevant tests.”', example: 'Fix email validation. Run tests.' },
    { label: 'Autonomous delivery', text: 'Tick “AI may review, fix, verify and merge” to let the agent deliver the task.', result: 'Tool calls are allowed. The portal opens a PR; a fresh reviewer fixes what it finds; it merges only with recorded proof of passing CI on the reviewed commit, or of the reviewer’s own checks where the project allows it.', example: 'Task → PR → Review → Checks → Merge' },
  ] },
  { id: 'inspect', title: 'Follow the work', icon: 'activity', screen: 'Session workspace', page: { tab: 'sessions', project: true }, topics: ['sessions', 'delegation'], steps: [
    { label: 'Attachments', text: 'Use the paperclip or drop a file onto the conversation. Wait for Attached, then send.', result: 'The message keeps the filename, size and a download link. Images have previews.', example: 'Attached → Send → Uploaded' },
    { label: 'Conversation', text: 'Read the latest result and send a short correction when needed.', result: 'Stopped sessions keep their history and show no live timer. Send a message to continue.', example: 'Please check the empty email case too.' },
    { label: 'Source Control', text: 'Open Source Control and inspect the changed lines.', result: 'Review the actual diff before accepting the result.', example: '+ reject invalid email' },
    { label: 'Browser & agents', text: 'Watch browser work or inspect delegated activity.', result: 'Ask for test results and evidence before calling the task finished.', example: 'Browser · Agents Activity' },
  ] },
  { id: 'verify', title: 'Review and verify', icon: 'review', screen: 'Change verification', page: { tab: 'reviews', sub: 'code', project: true }, topics: ['reviews', 'tests', 'api-simulation', 'pipelines', 'project-journey'], steps: [
    { label: 'Code review', text: 'Open the linked code review under PR delivery in the session header.', result: 'The review needs the actual pinned changes. In autonomous delivery the reviewer fixes its findings itself and leaves only decisions for a person.', example: 'Pinned changes → Review → Reviewer fix' },
    { label: 'Tests', text: 'Run the relevant scripts and inspect logs and screenshots.', result: 'A finished agent run alone is not proof the change works.', example: 'Expected → Observed → Evidence' },
    { label: 'Pipeline checks', text: 'Check delivery results against the reviewed commit.', result: 'No matching pipeline result means no recorded evidence for that commit.', example: 'Reviewed commit ↔ Pipeline commit' },
    { label: 'PR result', text: 'Open Recent pull requests on the All projects Dashboard.', result: 'Open the portal review, GitHub PR or recorded merge commit.', example: 'Dashboard → PR → Merge commit' },
  ] },
  { id: 'workflow', title: 'Repeat with workflows', icon: 'workflow', screen: 'Workflow', page: { tab: 'automations', project: true }, topics: ['automations', 'delegation', 'tickets'], steps: [
    { label: 'Create', text: 'Choose a template or describe the process under New workflow.', result: 'Read the generated assumptions and adjust the tasks.', example: 'Analyze → Build → Verify' },
    { label: 'Publish', text: 'Save the draft, then publish a version.', result: 'A workflow needs a published version before it can run.', example: 'Save draft → Publish version' },
    { label: 'Run', text: 'Enter a request in Runs and start the published workflow.', result: 'Follow its steps and answer approvals. Use Loop specs for schedules and webhooks.', example: 'Request: ABC-123 → Run' },
  ] },
  { id: 'create', title: 'Create something useful', icon: 'sparkles', screen: 'Library', page: { tab: 'create', sub: 'diagrams', project: true }, topics: ['create', 'blueprints', 'cost-reviews'], steps: [
    { label: 'Choose output', text: 'Choose a diagram, document, deck, video, blueprint or cost review.', result: 'Blueprints explain or design a system. Cost reviews estimate AWS costs.', example: 'Diagrams · Documents · Blueprints' },
    { label: 'Add sources', text: 'Choose repositories and documents. Describe the audience and purpose.', result: 'For cost reviews, include workload and region; inspect assumptions in the result.', example: 'Repository + Requirements + Brief' },
    { label: 'Video', text: 'Under Library → Decks and video, open Video → AI director. Try “An orca swimming peacefully with music” and click Generate video.', result: 'Play the local MP4. Open Scene code on a programmed shot to see the animation. For a launch or explainer film, choose Cinetic instead (admins).', example: 'An orca swimming peacefully with music' },
    { label: 'Review & download', text: 'Inspect the output, correct it if needed, then download or share it.', result: 'For screenshot user guides, use the User guide type with the cloud browser enabled.', example: 'Inspect → Refine → Download' },
  ] },
  { id: 'services', title: 'Use external services', icon: 'ticket', screen: 'Connected services', page: { tab: 'connect', sub: 'tools' }, topics: ['tickets', 'mail', 'connections', 'api-access'], steps: [
    { label: 'Connect service', text: 'Open My sign-ins → Tools and connect the service you need.', result: 'Check the selected project and allowed operations.', example: 'Jira · Gmail · MCP tools' },
    { label: 'Tickets & mail', text: 'Start a session from a ticket, or summarise mail from the Mail page.', result: 'Review mail drafts and recipients before explicitly sending them.', example: 'Ticket → Session → Review' },
    { label: 'API access', text: 'Create a scoped API token if a script needs portal access.', result: 'Keep the token secret and grant only the access the script needs.', example: 'API access → Access scope' },
  ] },
  { id: 'team', title: 'Keep the team moving', icon: 'user', screen: 'Project operations', page: { tab: 'inbox' }, topics: ['settings', 'users', 'agentcore', 'usage', 'feedback', 'troubleshooting'], steps: [
    { label: 'Inbox', text: 'Check questions, approvals and blocked sessions.', result: 'Answer the items waiting on you so work can continue.', example: 'Needs your decision' },
    { label: 'Team & usage', text: 'Use Project settings for members and permissions, and Usage for consumption.', result: 'Engine units differ: dollars, credits and tokens are not added together.', example: 'Permissions · Checklists · Usage' },
    { label: 'Get help', text: 'Ask Kyu about the portal or use Feedback with reproducible steps.', result: 'The cat explains and points to pages; it does not make changes for you.', example: 'What is blocking my session?' },
  ] },
];
