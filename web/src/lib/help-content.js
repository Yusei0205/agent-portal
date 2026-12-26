/**
 * Help page content: the in-portal user guide.
 *
 * Plain data so it can be searched in the browser and checked by tests (test/help-content.test.ts).
 * Text supports two inline marks: **bold** for UI labels and `code` for keys, paths and values.
 *
 * Topic shape:
 *   id        — URL slug (#/help/<id>), unique
 *   group     — one of HELP_GROUPS[].id
 *   title     — page or feature name, as the rail calls it
 *   icon      — a name from components/Icon.jsx
 *   page      — optional link to the feature: { tab, sub?, project? } (project: true needs a selected project)
 *   adminOnly — optional, shown with an "Admins" badge
 *   summary   — one or two sentences: what it is for
 *   sections  — [{ heading, items: [string] | rows: [[term, description]] , steps?: true }]
 *               Optional topics: [topicId] adds links to detailed Help instructions.
 *   tips      — optional short list of tips
 */

export const HELP_GROUPS = [
  { id: 'start',     label: 'Getting started' },
  { id: 'work',      label: 'Work' },
  { id: 'knowledge', label: 'Knowledge' },
  { id: 'connect',   label: 'My sign-ins' },
  { id: 'portal',    label: 'Portal' },
  { id: 'reference', label: 'Reference' },
];

export const HELP_TOPICS = [
  {
    id: 'portal-tutorial', group: 'start', title: 'Full portal tutorial', icon: 'graduation',
    summary: 'Follow this complete learning path from your first sign-in to a verified change, repeatable workflows and shared project knowledge. Use the links after each lesson for detailed controls and options.',
    sections: [
      { heading: '1. Sign in and find your project', steps: true, items: [
        'Sign in with your account or accept your project invitation. If two-step sign-in is enabled, enter the code from your authenticator app or a recovery code.',
        'Open the project picker at the top of the left rail. Choose a project, or use **New project** to create one in three steps: name it, choose its repositories, and follow the first scan. Project pages use the selected project; portal pages such as Inbox and Settings span the portal.',
        'The left menu has two parts. **Project** holds Overview, Work, Quality, Readiness, Library and Project settings for the chosen project; **Portal** holds Dashboard, All projects, Inbox, My sign-ins, Account and Admin. The links above a page move between the pages of one of these places. Some Admin pages require an admin role.',
        'Try **Ctrl+K**, type Sessions and choose the result. On a phone, open the menu drawer first. Return to **Help** whenever you need this tutorial.',
        'Checkpoint: the project picker shows the intended project and you can open its Sessions page.',
      ], topics: ['getting-started', 'navigation', 'account'] },
      { heading: '2. Connect an agent and your code', steps: true, items: [
        'Open **My sign-ins › AI engines**. Add a sign-in for the engine you intend to use, and follow its sign-in instructions. The available engines and models depend on your deployment and credentials; the portal AI provider may also supply a fallback.',
        'Open **My sign-ins › Git**, connect your Git host and give it access to the repository. An agent sign-in and a code-host connection serve different purposes; you need both to work on private code.',
        'Open **Project settings › Repositories** and select **Add repositories**. Create a GitHub repository or add an existing one. For an empty remote, select **Initialize repository** to push a README. Wait for **ready**.',
        'Under **Named groups** on the same page, choose **New group** and pick the repositories the task needs. If the task needs AWS, ask an owner to configure the project account under **Project settings › AWS**.',
        'Checkpoint: a repository is ready and your intended engine has a usable sign-in. For a task without code, you can use **Playground** instead.',
      ], topics: ['agent-setup', 'connections', 'workspaces', 'code-map'] },
      { heading: '3. Give the agent useful context', steps: true, items: [
        'Open **Knowledge › Documents** and upload requirements, architecture notes or team decisions. Use **Build from repositories** to generate a system overview, architecture, API reference or runbook from the selected code.',
        'Use **Knowledge › Search** to find a phrase and **Ask** to ask a question with sources. Add agreed answers to **Decisions** so the team can reuse them.',
        'Put reusable files in the project **Vault**. Attach task-specific files in your session; explain which files matter and what the agent should do with them.',
        'Checkpoint: you can find a requirement in Knowledge or open the relevant file in Vault before asking the agent to implement it.',
      ], topics: ['knowledge', 'vault', 'project-memory'] },
      { heading: '4. Run your first session', steps: true, items: [
        'Open **Sessions** and start a new session (**Alt+N**). Choose your group of repositories, engine, sign-in, agent and model from the available options.',
        'Give a concrete goal, for example: "Read the login flow, explain why invalid email is accepted, add validation using the existing pattern, and run the relevant tests. Report the changed files and evidence." Include acceptance criteria and any restrictions.',
        'For autonomous delivery, **AI may review, fix, verify and merge this session’s PR** is ticked by default. This allows tool calls and continues through PR creation, separate review, fixes, GitHub checks and merge. Untick it when you want to control merging. Set iteration limits for the task.',
        'Start the session and follow the conversation. Send clarifications with **Ctrl+Enter**; use the **Inbox** if the agent is waiting for approval or an answer.',
        'Checkpoint: the agent describes the task and either starts work or clearly explains what is blocking it. **Demo** simulates a run when available; it does not perform real work.',
      ], topics: ['sessions', 'inbox'] },
      { heading: '5. Inspect, steer and finish the work', steps: true, items: [
        'Read the tool results and inspect changed files in **Explorer**. Open **Source Control** to review the diff, and **Terminal** when you need to inspect the workspace directly.',
        'Use **Browser** to watch browser work and **Agents Activity** to inspect delegated work. Ask for the tests run, observed results and remaining limitations.',
        'If the work is going in the wrong direction, send a precise correction or press **Stop**. For a stopped session, use **Resume** when offered before sending the next request; resuming alone does not request more work.',
        'Open **PR delivery → Deliver the result** to follow PR publication, review, checks and merge. The agent makes the change work; a separate reviewer in a fresh context makes it good, fixes what it finds and pushes the fixes, and a fresh review round checks them. Failed CI goes back to the agent (up to three fix attempts). Anything that needs a person (a decision the reviewer left, no CI, branch protection, conflicts) shows **Needs a person** with the reason. Each merge shows its proof: the reviewed commit and the CI checks that passed on it. Committed and uncommitted changes stay visible against the session comparison commit.',
        'Checkpoint: you can explain what changed and point to a diff and test evidence. A completed agent run by itself does not show that the change is verified or deployed.',
      ], topics: ['sessions', 'delegation', 'reviews'] },
      { heading: '6. Review and verify a change', steps: true, items: [
        'Open **Quality › Code reviews**, create a review for the repository and base/head branches or pull request, and use **Draft** mode if you want to approve findings before posting them.',
        'Read each finding, inspect the relevant code, accept or dismiss it, and ask for fixes where needed. Re-run the review after changes.',
        'Open **Quality › Tests**. Choose a test project, set its application URL, create or generate scripts, then run a script or group. Inspect results, logs and screenshots, including failed cases.',
        'For delivery status, use **Quality › Pipelines** and the project view on **Dashboard**. Check that pipeline results refer to the reviewed commit. An absent result means the portal has no matching evidence.',
        'Checkpoint: the reviewed commit has the checks you require and you have examined the results before merging or deploying.',
      ], topics: ['reviews', 'tests', 'api-simulation', 'pipelines', 'project-journey'] },
      { heading: '7. Turn repeat work into a workflow', steps: true, items: [
        'Open **Work › Workflows** and choose **New workflow**. Start from a template, or describe the process and generate a draft. Read the assumptions and requested confirmations.',
        'Name the workflow, inspect each agent task, condition and human approval, and set its engine, repositories, instructions and verification checks.',
        'Choose **Save draft**, then **Publish version**. Open **Runs**, supply a request such as a Jira key and choose **Run published workflow**.',
        'Follow the step timeline, answer human approval steps and use **Open session, logs & artifacts** for evidence. Cancel a run if its request or configuration is wrong.',
        'For a schedule or webhook trigger, use **Loop specs**. Workflows themselves start on demand or through the API.',
        'Checkpoint: one published workflow completes with the intended checks and outputs before you reuse it for more work.',
      ], topics: ['automations', 'delegation', 'tickets'] },
      { heading: '8. Create explanations, documents and cost reviews', steps: true, items: [
        'Under **Library**, open **Diagrams**, **Documents**, **Decks and video**, **Blueprints** or **Cost review** for the output you need.',
        'Select the repositories and Knowledge documents to read, describe the audience and purpose, and choose a usable sign-in and model. Check the generated result before sharing it.',
        'For a **Blueprint**, choose whether to explain an existing system or design a change. Read its summary, component map, flows, decisions and tasks.',
        'For a **Cost review**, supply workload and region, examine the assumptions and recommendations, then correct and re-run when the inputs are wrong. Optional AWS inspection needs a supported cloud sign-in and the project account.',
        'For a screenshot user guide, choose **User guide**, enable the cloud browser and supply a reachable system URL. Configure test accounts or use live-browser sign-in when required.',
        'Checkpoint: download and open the result, check its sources and assumptions, and keep the useful output in the project knowledge or Vault.',
      ], topics: ['create', 'blueprints', 'cost-reviews'] },
      { heading: '9. Use tickets, mail and external tools', steps: true, items: [
        'Connect the needed service under **My sign-ins › Tools**. For Jira, check that the connection belongs to the intended project; then use **Work › Tickets** to read a ticket and start a session from it.',
        'For Gmail, open **Work › Mail**, read the messages and use **Summarise mail** to start a session. If drafting is enabled, refresh **Follow-up drafts**, review recipients and content, then explicitly send the draft.',
        'Add more MCP tools under **My sign-ins › Tools**, complete their authentication and enable the integrations the task needs. Check which operations permit writes.',
        'For scripts or other clients, create an API token under **Account › API access** with the required access. Store it as a secret in the client.',
        'Checkpoint: the agent can read the intended service and you understand which actions need an approval or explicit send.',
      ], topics: ['tickets', 'mail', 'connections', 'agent-setup', 'api-access'] },
      { heading: '10. Manage your team and keep the portal healthy', steps: true, items: [
        'Use **Project settings** to manage the team, permissions and pull request policy, and **Readiness** for the deployment and security checklists. Portal admins manage users and portal-wide policy.',
        'Check **Inbox** for approvals, questions and blocked sessions. Use **Usage** to review consumption in each engine\'s unit; do not add dollars, credits and tokens together.',
        'Ask the Kyu cat assistant how to find a feature or explain project status. It answers from the user guide and available project context; it does not carry out changes for you.',
        'If something fails, read the error and session logs, check the engine sign-in and repository connection, then use **Feedback** with the failed action and reproducible steps.',
        'Checkpoint: the next team member can find the project, its reference documents and the evidence for the last change.',
      ], topics: ['settings', 'users', 'agentcore', 'usage', 'feedback', 'troubleshooting'] },
    ],
    tips: ['Follow the lessons in order for your first project, or search Help for the task you need today. Developer onboarding is a separate path for people contributing to the portal itself.'],
  },
  {
    id: 'automations', group: 'work', title: 'Workflows', icon: 'workflow',
    page: { tab: 'automations', project: true },
    summary: 'Chain agent tasks, checks, branches and human approvals into a repeatable process, and run it on demand: from a Jira ticket to a reviewed pull request, or to test a ticket.',
    sections: [
      { heading: 'What a workflow is', items: [
        'A workflow is a map of **steps** joined by arrows: **Agent task** (an agent does the work from your instructions), **Condition** (Yes if the previous task and its checks passed, otherwise No), **Human approval** (the run waits for a person) and **End**.',
        'You build it once, **publish** it, and then **run** it as often as you like with a different request each time. Every run keeps the version it started with, even if you edit the workflow later.',
        'All the tasks of a run share one working copy of your repositories and one conversation, so a later step sees what an earlier one wrote (usually in an `artifacts/` folder).',
      ] },
      { heading: 'Before the first run', steps: true, items: [
        'Connect the repository the agent should work in (**Project settings › Repositories**).',
        'Sign in for the engine the workflow uses (Codex, Claude Code or Kiro) under **My sign-ins › AI engines**. A run uses the sign-in of the person who starts it.',
        'For Jira workflows, connect Jira for this project (**My sign-ins › Tools**, or the **Tickets** page). The portal then reads the ticket, and its images and files up to 2 MB, itself. To let steps **write** to Jira (comments, test results), also add a Jira (Atlassian) integration with writes allowed under **My sign-ins › Tools**. Jira is set up per project, so each project reads its own Jira.',
        'For workflows that deploy, give the project an AWS account (**Project settings › AWS**) for the dev environment.',
      ] },
      { heading: 'Create a workflow', steps: true, items: [
        'Open **Work › Workflows** (pick a project first). The page lists the project\'s workflows; press **New workflow**.',
        'Choose a template card: **SDLC**, **Development (Jira ticket to reviewed PR)** or **Testing (verify a ticket)**. The canvas shows its steps; click a step to read its instructions. Nothing exists yet.',
        'Or choose **Describe it (generate with AI)**: write what you want in plain words (a few lines are enough, you do not need every detail) and press **Generate workflow**. The AI drafts the steps and adds the ones such a process usually needs (analysis, checks, review, an approval before anything risky). Under the draft, **What the AI assumed** lists what it decided on its own and **Please confirm** lists what you must check. Type what to change under **Change it** and press **Update the draft** as often as you like; nothing is saved until you create it, and you can edit every step afterwards.',
        'Give it a name (a free name is filled in for you; names cannot repeat in a project) and press **Create workflow**.',
        'In the editor, open **Settings** to choose the engine, the step and time limits and the repositories. Click a step on the canvas to change its name, agent, model, instructions and verification checks; **+ Agent task** and the other buttons add steps, and **Delete step** removes one. Drag to move steps and drag from one handle to another to connect them.',
        'Press **Save draft**, then **Publish version**. A workflow cannot run until it has a published version, and publishing checks that every step is connected from Start to End.',
      ] },
      { heading: 'Trigger a run', steps: true, items: [
        'Open the workflow and its **Runs** tab.',
        'Write the **run request** and press **Run published workflow**. For **Development** and **Testing**, write the Jira ticket key (for example `ABC-123`) or paste its link. For **SDLC**, describe what to build.',
        'Optional: open **Run options** to change things for this run only: the **agent** and **model** used by every agent step (otherwise each step uses its own), whether tool calls **ask first** or you **trust all tools** (no approval prompts; the agent then acts as you), and which **integrations** (MCP tools such as Jira) the agent gets. Leave them alone to follow the workflow.',
        'The run starts straight away and **continues when you close the page**. The button is off until the workflow is published and saved (a run always uses the published version), and on a deployment without durable execution you will see a notice saying so.',
        'From a script or another tool you can start a run too: `POST /api/projects/<project id>/automations/<workflow id>/runs` with `{"input": "ABC-123", "requestId": "<a new uuid>"}` and an API token that has write access (**API access**). Sending the same `requestId` again returns that run instead of starting a second one.',
        'Workflows are started by hand or by that call. They have no schedule, webhook or Jira-event trigger of their own; for those, use **Loop specs** (see Delegated sessions and loop specs).',
      ] },
      { heading: 'Follow a run', items: [
        'The **Runs** tab shows the run\'s status, the workflow drawn with each step\'s state, and a timeline with each task\'s summary. Pick an older run from **Run history**.',
        '**Open session, logs & artifacts** goes to the full session: live output, tool calls, files, and the pull request link when one was made.',
        'When a run reaches a **Human approval** step its status becomes **waiting**. Read the instructions shown, then press **Approve**. Only the person who started the run or a portal admin can approve. Tool calls inside the agent tasks still follow your normal portal permissions.',
        '**Cancel run** stops further steps and asks the active task to stop. Each agent task is limited to 12 minutes, and the workflow\'s own step, time and visit limits stop a loop that keeps going.',
      ] },
      { heading: 'The templates', rows: [
        ['SDLC', 'Input: what to build. Analyze, design, code, run tests (retry on failure), review, approve, open a pull request. Never merges or deploys.'],
        ['Development', 'Input: a Jira key. Read the ticket and attachments > design from the repository\'s patterns (reuse shared code) > code > **you approve** > deploy to dev without the pipeline > open a pull request > code review > fix review comments and repeat until approved > comment on the ticket with step-by-step QA test steps.'],
        ['Testing', 'Input: a Jira key. Read the ticket > test the fix > test edge scenarios (PASS, FAIL or NOT COVERED) > write the report > post it on the ticket, with failed or uncovered scenarios, screenshots and test files, and the frontend links to check by hand.'],
      ] },
      { heading: 'Manage workflows', items: [
        'The list shows each workflow\'s engine, steps, status (**Draft only** or **Published vN**), latest run and when it changed. **Open** edits it; **Delete** hides it (its versions and past runs are kept as history). A workflow with a run in progress cannot be deleted.',
        '**Version history** lists published versions; **Copy to draft** brings an old one back for editing. Leaving the editor with unsaved changes asks first.',
        'In instructions, `{{input}}` is the run request and `{{steps.design.output}}` is the summary of an earlier step (use the step\'s ID, shown in its settings). `{{jira.ticket}}` is the ticket named in the run request, read with the project\'s Jira connection.',
      ] },
    ],
    tips: [
      'Try a template with the **Demo** engine first to see how a run moves through the steps without using an agent.',
      'Change a template\'s instructions to match your team\'s process before the first real run: the deploy and pull request steps assume what your repository documents.',
    ],
  },
  // ── Getting started ─────────────────────────────────────────────────────────
  {
    id: 'getting-started',
    group: 'start',
    title: 'Getting started',
    icon: 'info',
    page: { tab: 'overview', project: true },
    morePages: [{ tab: 'readiness', project: true }, { tab: 'projects' }],
    summary:
      'Kyuubit is a self-hosted place to run Codex, Claude Code, Kiro and Cursor agents on your repositories, review their code, test your apps and keep the knowledge they need. Engine availability depends on your deployment and sign-ins.',
    sections: [
      {
        heading: 'Your first ten minutes',
        steps: true,
        items: [
          'Sign in with the email and password your admin gave you, or follow your invite link.',
          'The **Get started** card on the All projects page shows which of these steps are done and what comes next.',
          'Open **My sign-ins › AI engines** and add a sign-in for your engine (Codex, Claude Code, Kiro or Cursor), unless your admin has set up a compatible portal AI provider.',
          'Pick or create a project with the project picker at the top of the rail.',
          'Add a repository under **Project settings › Repositories** (the Git host must be connected under **My sign-ins › Git**).',
          'Go to **Sessions**, press **Alt+N** and describe your goal. The agent starts working and you can follow it live.',
        ],
      },
      {
        heading: 'Skipped the Get started card?',
        items: [
          'Press **Skip for now** on the card to hide it. It stays hidden in this browser until you bring it back.',
          'The button below shows it again on the All projects page, with the steps you have already done ticked off.',
        ],
        action: { id: 'show-setup-checklist', label: 'Show the Get started card again' },
      },
      {
        heading: 'First-time setup (admins)',
        rows: [
          ['Deploy', 'Choose **Local PC / laptop** (SQLite) or **Server / cloud** (adds Security and Storage steps).'],
          ['Account', 'Create the first admin account.'],
          ['Provider', 'Pick the default AI engine: **Demo**, **Anthropic API**, **Amazon Bedrock** or **Kiro CLI**. Change it later in **Settings › Portal AI provider**.'],
          ['Security / Storage', 'Cloud only: AWS Secrets Manager for keys and S3 for files.'],
        ],
      },
      {
        heading: 'Projects',
        items: [
          'Everything an agent works on belongs to a project: its repositories, sessions, reviews, tests, tickets, knowledge and vault.',
          'Switch projects from the card at the top of the rail. The dialog has search, **All projects**, **New project** and **Project settings** (repositories, team and permissions, AWS, alerts, pull requests).',
          'The rail remembers your last project, so project pages stay one click away while you browse portal pages.',
        ],
      },
    ],
  },
  {
    id: 'api-simulation', group: 'work', title: 'API simulation', icon: 'plug',
    page: { tab: 'tests', sub: 'simulation', project: true },
    summary: 'Use a stand-in REST API while the real service is unavailable, with approved specifications and mock responses.',
    sections: [
      { heading: 'Import, approve and try an API', steps: true, items: [
        'Open **Quality › API simulation › Import specification**. Import OpenAPI or Postman JSON directly, or use **Read with AI** for a Word, PDF or Excel specification.',
        'Open **Review** on the imported API. Read the operations, correct missing URL paths and review the flagged assumptions before approving the draft version.',
        'Choose **Approve version** to make that version answer requests. Approved versions cannot be edited; import an updated specification to create another draft.',
        'Use **Mock rules** to configure responses and conditions, then **Try it** to inspect a request and response. Configure the intended environment and mode before pointing an application at the simulation.',
        'When a changed specification disables a mock rule, review and confirm the rule again. Keep live-mode configuration pointed at the intended service.',
      ] },
    ],
  },
  {
    id: 'project-journey', group: 'start', title: 'Project journey', icon: 'layout-dashboard',
    page: { tab: 'dashboard' },
    summary: 'Follow a project from connected repositories through decisions, pull requests and verification evidence on the Dashboard.',
    sections: [
      { heading: 'Follow one project', steps: true, items: [
        'Use **Recent pull requests** with **All projects** selected to open a portal review, its GitHub PR or its recorded merge commit.',
        'Open **Dashboard** and select a project in its project filter. The project journey shows its connections and the work that needs a decision.',
        'Read **Pull requests** for reviews, merge records and pipeline results for the reviewed commit. Open the review or GitHub checks for details.',
        'Expand **Verified work** to compare expected and observed behavior, read the PASS, FAIL or BLOCKED verdict, inspect screenshots and download the report. Open its session for the full evidence.',
        'Use **Open checklists** (the **Readiness** page) to inspect deployment and security readiness. Empty evidence or missing pipeline results means that evidence is not available; refresh if a section could not load.',
      ] },
    ],
  },
  {
    id: 'blueprints', group: 'knowledge', title: 'Blueprints', icon: 'projects',
    page: { tab: 'create', sub: 'blueprints', project: true },
    summary: 'Explain an existing system or design a change with diagrams, flows, decisions and a practical task breakdown.',
    sections: [
      { heading: 'Create and read a blueprint', steps: true, items: [
        'Open **Library › Blueprints › New blueprint**. Choose **Explain an existing system** and select repositories, or **Design a new system or change** and describe the target.',
        'Choose a sign-in and model, then press **Create blueprint**. When generation completes, choose **View**.',
        'Read the summary, component diagram, request flows, before/after comparisons, decisions and tasks. The **For engineers** part of the summary holds the engineering detail.',
        'Regenerate with **↻** to keep a new version. Download `blueprint.json`, or use **Import** to add one generated in another session.',
      ] },
    ],
  },
  {
    id: 'cost-reviews', group: 'knowledge', title: 'Cost and architecture reviews', icon: 'chart',
    page: { tab: 'create', sub: 'cost-reviews', project: true },
    summary: 'Estimate monthly AWS costs, inspect assumptions and compare recommendations for cost and architecture improvements.',
    sections: [
      { heading: 'Generate a review', steps: true, items: [
        'Open **Library › Cost review › New cost review**. Select repositories or Knowledge documents, attach context, or describe the workload. Supply at least one source; workload text counts.',
        'Set the region and workload figures you know. Missing values become assumptions to check in the result.',
        'Optionally select **Use the project\'s AWS account (read-only)** with a supported Claude or Kiro cloud sign-in and a default project account. Codex and Cursor do not receive the account\'s keys. **Try Cost Explorer** adds billed usage lookups and may incur AWS charges.',
        'Choose **Create review**, then follow the linked session while it is generated.',
      ] },
      { heading: 'Read and improve the result', steps: true, items: [
        'Read the monthly total, assumptions and data sources before relying on a figure. Step through the map with the step list or arrow keys; click a component for its configuration, cost and sources.',
        'Use **Cost heat** and **Findings only** to inspect expensive components and recommendations. Click a recommendation to jump to the affected component and its suggested action.',
        'Choose **Correct and re-run** to amend workload assumptions, or **Re-run** for a new version. Open **Reviews & inputs** to see the saved inputs and other reviews.',
        'Select a saved version and download JSON, Markdown or Word. **Import** accepts a `cost-review.json` produced in another session. Estimates are ranges, not an invoice or quote.',
      ] },
    ],
  },
  {
    id: 'project-memory', group: 'knowledge', title: 'Project memory', icon: 'knowledge',
    page: { tab: 'agentcore' }, adminOnly: true,
    summary: 'Keep approved project facts for later agent sessions and the Kyu assistant. Requires cloud AgentCore Memory and is off by default per project.',
    sections: [
      { heading: 'Keep useful facts', steps: true, items: [
        'A portal admin opens **AgentCore › Project memory**, selects the project and enables **Use project memory (learn from this project\'s sessions)** when appropriate.',
        'Review extracted notes after completed sessions. Approve useful facts, reject incorrect ones and delete obsolete ones. Only approved notes are used.',
        'Use **Add a note** for a concise fact, such as the test command or a project convention. Added notes are approved; **Edit** corrects a fact and approves the saved text. Notes have a 1,000-character limit and secrets are masked.',
        'Keep source documents in **Knowledge** for longer explanations. A saved note is not used while memory is off. Only users with the required owner/admin permissions can manage notes.',
      ] },
    ],
  },
  {
    id: 'pipelines', group: 'work', title: 'Pipelines and delivery', icon: 'workflow',
    page: { tab: 'pipelines', project: true },
    morePages: [{ tab: 'autofix', project: true }, { tab: 'settings', sub: 'alerts', project: true }],
    summary: 'Inspect GitHub Actions results and deploy failure alerts for this project.',
    sections: [
      { heading: 'Set up and follow delivery', steps: true, items: [
        'Open **Quality › Pipelines**. Until a run arrives, the page shows how to add the GitHub webhook, with **Workflow runs** events enabled.',
        'Inspect each workflow\'s branch, commit, status and duration. Open **View run** for GitHub logs, **History** for older results or **Show all branches** for other branches.',
        'An owner or admin can set alert branches and deploy workflow names under **Project settings › Alerts**. A deploy failure or timeout creates an Inbox alert; a later successful run closes it.',
        'Only webhook events received after setup appear. If no result is recorded for a commit, inspect GitHub directly. Use the Dashboard project journey to connect reviews, commit checks and verification evidence.',
      ] },
    ],
  },
  {
    id: 'navigation',
    group: 'start',
    title: 'Finding your way around',
    icon: 'menu',
    summary: 'The menu on the left lists the places in the portal; the header holds search, notifications, theme and your account.',
    sections: [
      {
        heading: 'Project (the chosen project)',
        rows: [
          ['Overview', 'Project status, setup steps and every repository. While setup is open the menu shows how far it is.'],
          ['Work', 'Sessions, Workflows, Loop specs, Tickets, Mail.'],
          ['Quality', 'Code reviews, Branch scans, Tests, API simulation, Pipelines, Auto-fix.'],
          ['Readiness', 'The deployment and security checklist.'],
          ['Library', 'Knowledge, Learn, Vault, Documents, Diagrams, Decks and video, Blueprints, Cost review, Code map.'],
          ['Project settings', 'Repositories, Team and permissions, AWS, Alerts, Pull requests.'],
        ],
      },
      {
        heading: 'Portal',
        rows: [
          ['Dashboard', 'Portal-wide overview.'],
          ['All projects', 'Every project you can open, and **New project**.'],
          ['Inbox', 'What is waiting for you.'],
          ['My sign-ins', 'Git, AI engines, Tools, Telegram, Agent files.'],
          ['Account', 'Profile, Usage, API access, Help, Onboarding, Architecture, Feedback.'],
          ['Admin', 'Settings; Users and AgentCore for admins.'],
        ],
      },
      {
        heading: 'Moving around',
        items: [
          'Choose the project at the top of the menu. **Project** places stay unavailable until one is chosen.',
          'Choose a place in the menu, then use the links above the page to move between its pages.',
        ],
      },
      {
        heading: 'Header',
        items: [
          '**Jump to…** (**Ctrl+K**) opens the command palette: type part of a page or action name.',
          'The **Inbox** icon shows how many items wait for you; the count refreshes every 30 seconds.',
          'The theme button cycles **Light**, **Dark** and **System**.',
          'Your initials open the account menu: your account page, colour themes, keyboard shortcuts (**?**) and **Sign out**.',
        ],
      },
      {
        heading: 'Menu size',
        items: [
          'Click **Collapse** for icon-only mode; every icon then has a tooltip.',
          'Drag the menu edge to resize it (200–320 px); double-click the edge to collapse or expand.',
          'On narrow screens the menu becomes a drawer opened with the **☰** button.',
        ],
      },
    ],
  },
  {
    id: 'dashboard',
    group: 'start',
    title: 'Dashboard',
    icon: 'layout-dashboard',
    page: { tab: 'dashboard' },
    summary: 'A portal-wide view of what your agents are doing and what they cost.',
    sections: [
      {
        heading: 'Panels',
        rows: [
          ['Needs attention', 'What is waiting on you: your Inbox items, failed sessions, and idle sessions that will be closed within 15 minutes. Send a message to keep an idle session open.'],
          ['Runs per day', 'Runs that finished each day (done, failed, and stopped by you) with the average run time. Days are UTC days.'],
          ['Success Rate', 'Done out of the runs that ended on their own. A run you stopped is shown separately and is not counted as a failure.'],
          ['Active Session', 'The session running right now and its latest steps.'],
          ['Recent Sessions', 'The latest sessions across your projects; **View all** opens All projects.'],
          ['Agent Network', 'A graph of the agents that ran and how they delegated work to each other.'],
          ['Agent Performance', 'Runs, success rate, duration and usage per agent (dollars, or credits for Kiro) for the chosen period. Click a column to sort.'],
        ],
      },
    ],
    tips: ['Press **g d** from anywhere to come back to the Dashboard.'],
  },
  {
    id: 'usage',
    group: 'start',
    title: 'Usage',
    icon: 'chart',
    page: { tab: 'usage' },
    summary: 'What the agents used. Each engine is measured in its own unit (Claude in dollars, Kiro in credits, Codex in tokens), so they are shown side by side and never added together.',
    sections: [
      {
        heading: 'Reading it',
        rows: [
          ['Engine cards', 'One card per engine with its total for the period in its own unit, and a small bar for each day. Codex reports tokens only, so its card has no dollars.'],
          ['Runs', 'Runs that reported usage. A run that reported none is not counted.'],
          ['People / Projects / Days', 'The breakdown. **People** is for admins only: it would show what colleagues used. Days are UTC days, newest first.'],
          ['Rank by', 'Orders people and projects by one engine (Claude dollars, Kiro credits or Codex tokens). The bar shows each row as a share of that engine total. A dash means that engine was not used.'],
        ],
      },
    ],
    tips: ['Press **g u** from anywhere to open Usage. Pick 7, 30 or 90 days and, optionally, one project.'],
  },

  // ── Work ────────────────────────────────────────────────────────────────────
  {
    id: 'sessions',
    group: 'work',
    title: 'Sessions',
    icon: 'terminal',
    page: { tab: 'sessions', project: true },
    summary: 'A session is one agent working towards a goal in a project, in its own workspace with files, terminal, browser and Git.',
    sections: [
      {
        heading: 'Start a session (Alt+N)',
        rows: [
          ['Goal', 'Optional. Start with a goal or send your first message later. Settings can update or clear the goal for the next turn without changing the opening prompt.'],
          ['Engine', '**Codex**, **Claude Code**, **Kiro** or **Cursor**, depending on your deployment and sign-ins. **Demo**, when offered, simulates work. An engine without a usable sign-in or provider shows **Not set up yet**.'],
          ['Group', 'A named group of repositories, or **Playground** to run without a Git checkout.'],
          ['Lead agent / Model', 'An agent from **Agent files** and a model from your sign-in, or the engine defaults. **Runs as** shows which sign-in pays for it.'],
          ['AI review and merge by default', 'Under **Project settings › Repositories › Named groups**, edit a group to preselect AI review and merge for new sessions. This also selects Trust all tools. Clear either permission before creating a session to prevent automatic merging.'],
          ['Trust all tools', 'The agent may run commands and write files without asking you first.'],
          ['AI may review, fix, verify and merge', 'Optional session checkbox. Allows tool calls and continues through PR publication, separate code review, fixes and GitHub checks to merge, without routine human approval. The reviewer fixes its own findings; no merge without recorded CI proof. Also available in session settings and Review.'],
          ['Max iterations', 'Hard limit on agent turns (1–100, default 10).'],
        ],
      },
      {
        heading: 'The session workspace',
        rows: [
          ['Conversation', 'Live agent output, tool calls and results. Send messages with **Ctrl+Enter**; `/` starts a slash command. `/continue` carries on with the task the last turn was cut off from. A turn cut off by something other than you (a dropped connection to the runner, a lost process, the runner time limit) is reported in the Inbox under Blocked sessions, and the portal carries on with it by itself, up to twice in a row, until you write. `/clear` starts the conversation again (earlier messages are hidden, with a button to show them, and are no longer sent to the agent). **Up** and **Down** bring back the messages you sent before.'],
          ['Slash commands', 'Type `/` for the menu, or `/help` for the list. The portal answers `/model`, `/agent`, `/tools`, `/cost`, `/status` and `/rename` itself; `/init` and `/review` ask the agent. Your own commands and skills from **Agent files** run too (Claude: `commands/<name>.md` and `skills/<name>/SKILL.md`; Kiro: `prompts/<name>.md` and skills; Codex: skills), with any text after the name as their input.'],
          ['Attachments', 'Wait for **Attached**, then send. **Uploaded** cards in the conversation show the filename and size. Click a chat attachment to download it. Files added in Explorer appear under **Session files**.'],
          ['Explorer (Ctrl+Shift+E)', 'Files of each repository, **Uploads**, and read-only **My vault** and **Team vault**. Click a file to edit; save with **Ctrl+S**.'],
          ['Source Control (Ctrl+Shift+G)', 'Inspect committed and uncommitted changes against the session comparison commit; commit and push.'],
          ['Terminal (Ctrl+`)', 'A shell in the session workspace.'],
          ['Browser', 'Watch the browser the agent drives.'],
          ['Agents Activity', 'Sub-agents and delegated child sessions.'],
          ['Session', 'Activity timeline, attached context, and settings (goal, trust tools, max iterations).'],
          ['Status bar', 'Agent, model, tokens and usage for this turn and in total. Claude shows dollars; Kiro shows **credits**, because Kiro bills in credits.'],
        ],
      },
      {
        heading: 'Approvals, stopping and resuming',
        items: [
          'With **Trust all tools** off, an approval card appears when the agent wants to run a tool: **Approve**, **Approve all** or **Deny**. You can also answer from the **Inbox**.',
          'Click **Stop** in the session header to stop a running session.',
          'A session idle for the configured time stops by itself. **Stopped** sessions keep their transcript and have no live activity timer. Use **Resume** to reopen, then send a message to request more work.',
          'Rename a session from its row in the list (pencil icon) or from the **⋯** menu.',
          'Out of Kiro credits, or want another provider? **⋯ › Switch engine…** moves the session to Claude Code (or back to Kiro). The conversation, repositories and files stay (in cloud sessions the old engine\'s machine saves its files first), and the next turn starts with a recap of earlier turns, including one that failed. Only the person who started the session can switch it, and not while a run is going.',
        ],
      },
      {
        heading: 'Pull requests from sessions',
        items: [
          'Sessions started from a Jira ticket open a pull request on their own when they finish and start a draft code review.',
          'Enable **AI may review, fix, verify and merge** for autonomous delivery. The portal publishes the PR and adds it to **Code reviews**. A fresh reviewer checks Standards (`code_standard.md`) and Spec (the task), fixes what it finds and pushes the fixes; it reports only decisions for a person. Failed CI goes back to the agent. The portal merges only the reviewed commit after passing CI on that commit (or, where the project allows a merge without CI, the reviewer’s own passing checks), and records that proof on the session and the Dashboard. Anything that needs a person shows **Needs a person** with the reason.',
          'In **PR delivery → Deliver the result**, use **Sync PR & review** to link an agent-created PR, or **Create PR & start review** to publish completed work. Already merged PRs are recorded as external merges. Project settings can also enable PR creation and review for sessions without Jira; this alone does not authorize automatic merging.',
          'Follow the delivery state and PR/review links in the session. Open **View result on Dashboard** for the confirmed merge. An empty session is **Ready**, not running; Mission control lists active sessions separately from agents inside the selected session.',
          'Nothing is pushed if nothing changed, the portal never force-pushes, and protected branches (`main`, `master`, `develop`, `release/*` by default) are never pushed to. Change these in **Project settings › Pull requests**.',
          'Supported hosts: GitHub and AWS CodeCommit.',
        ],
      },
      {
        heading: 'Finding sessions',
        items: [
          'Press **/** to search the list; filter by **All**, **Running**, **Stopped** or **Failed**.',
          'Tick several rows to delete them together from the bulk action bar.',
        ],
      },
    ],
  },
  {
    id: 'delegation',
    group: 'work',
    title: 'Delegated sessions and loop specs',
    icon: 'agents',
    page: { tab: 'loop-specs', project: true },
    pageLabel: 'Open Loop specs',
    summary: 'Split work across child sessions, or save a goal with its checks so an agent can run it again and again.',
    sections: [
      {
        heading: 'Delegate a task',
        steps: true,
        items: [
          'In a session, open the **⋯** menu and choose **Delegate a task…**.',
          'Describe the **Task**, optionally give it a **Title** and pick a **Lead agent**.',
          'The child session runs with the same engine and workspace. When it ends, its result appears in the parent conversation.',
        ],
      },
      {
        heading: 'Limits',
        items: [
          'Admins set how many child sessions may run per parent and per user in **Settings › Sessions**. When a limit is reached the request fails with a message.',
        ],
      },
      {
        heading: 'Loop specs',
        items: [
          'A loop spec is a reusable loop session: the goal, the checks that decide when it is done, and what starts it — by hand, on a schedule, or from a webhook.',
          'Open it at `#/p/<project>/loop-specs`. A webhook spec shows its URL and secret once; copy them when shown.',
          'A loop started by a schedule or webhook has nobody to answer an approval. Add a portal rule (**Project settings › Team and permissions**) that allows what it needs, or the loop stops when the approval expires.',
        ],
      },
    ],
  },
  {
    id: 'workspaces',
    group: 'work',
    title: 'Project settings',
    icon: 'sliders',
    page: { tab: 'settings', sub: 'repositories', project: true },
    morePages: [{ tab: 'settings', sub: 'team', project: true }, { tab: 'settings', sub: 'aws', project: true }, { tab: 'settings', sub: 'alerts', project: true }, { tab: 'settings', sub: 'pull-requests', project: true }],
    summary: 'What agents work on in this project: its repositories, named groups of them, who is in it, and the AWS account they use.',
    sections: [
      {
        heading: 'Pages',
        rows: [
          ['Repositories', 'Use **Add repositories → Create repository** to create a private or public GitHub repository. Leave Organization blank for your connected account. Keep README enabled to sync immediately.'],
          ['Empty repositories', 'Use **Browse connection** or **Add by URL** for an existing HTTPS remote. Choose the initial branch and click **Initialize repository** to push README.md and sync. This requires write access. For an existing branch, use **Branches → Make default**, then **Sync**.'],
          ['Named groups', 'Below the repositories. A group is a set of repositories a session can open together: pick one when you start a session. **AI review and merge by default** preselects automatic merging and full tool access for new sessions.'],
          ['Team and permissions', 'Who is in the project and what agents may do.'],
          ['AWS', 'AWS accounts for the project. The account marked **agents use this** is given to every cloud session, so the `aws` CLI and SDKs work in the agent\'s shell.'],
          ['Alerts', 'Which deploy failures raise an Inbox alert.'],
          ['Pull requests', 'Automatic pull requests and reviews, merging and protected branches.'],
        ],
      },
    ],
  },
  {
    id: 'code-map', group: 'work', title: 'Code map', icon: 'projects',
    page: { tab: 'code-map', project: true },
    summary: 'A searchable map of a repository\'s code: which functions, classes and files exist, and how they call and import each other. Agents use the same map to find the right code without reading everything.',
    sections: [
      { heading: 'What it is', items: [
        'The portal builds a **code graph** of a repository with graphify, when you press **Build graph** on the repository (**Project settings › Repositories**). It reads the code itself (no AI model, no network, nothing leaves the runner) and records every function, class and file as a point, and every call, import and inheritance as a line between two points. Points that belong together are grouped into **communities**.',
        'Agents get the graph too: before searching they can run `graphify query "<question>"`, `graphify path "A" "B"` or `graphify explain "X"` inside the repository, and open only the files those point to. This makes answers faster and cheaper on large repositories.',
        'It is built once, not in every session: a session just loads the saved graph, so it starts without waiting. A big repository can take several minutes to build. Press **Update graph** when the code has changed a lot; sessions use the new graph from their next clone.',
      ] },
      { heading: 'Graphs per branch', items: [
        'A repository has one graph **per branch**. On **Project settings › Repositories**, pick the branch next to **Build graph** (**Other branch…** lists the repository\'s branches) and press the button: that branch\'s graph is built or updated. Up to 5 branches keep a graph; building a 6th drops the one built longest ago (never the default branch).',
        'On the **Code map** page a **Branch** list appears when more than one branch has a map. The search and the graph then show that branch.',
        'A session loads the graph of the branch it clones (the repository\'s default branch). If that branch has no graph, the session reads the code as usual: another branch\'s graph would describe other code.',
      ] },
      { heading: 'Leave out folders or files', items: [
        'A big repository can map to hundreds of thousands of points, most of them vendored or generated code. Under **Leave out folders or files** (on **Project settings › Repositories** and on the **Code map** page) list what is not worth mapping, one per line, then press **Save and rebuild**.',
        'Write them like a .gitignore: `node_modules/` leaves out that folder anywhere; `src/legacy/` only that path from the top; `*.min.js` files by name; `**` goes through folders. The list is the same for every branch of the repository.',
        'After a build the page names the **biggest folders** in the graph; press one to add it to the list. Your code is not changed: only the graph is built without these paths, so the Code map and the sessions that load the graph do not see them (an agent can still open the files themselves).',
      ] },
      { heading: 'Open the Code map', steps: true, items: [
        'Open **Library › Code map** (pick a project first) and choose a repository.',
        'If the repository says **No code map yet**, open **Project settings › Repositories** and press **Build graph** on it. It shows **building…** with what it is doing, and **ready** when it is done (a few minutes for a big repository). Until then sessions read the code as usual.',
        'Type in the **search box** to find a function, class or file by name. Press a result to see it and what it connects to.',
      ] },
      { heading: 'Read the graph', rows: [
        ['Search', 'Matches names and file paths. Results show the kind, the file and the line.'],
        ['Graph view', 'A mind map: the chosen item in a glowing card in the middle, its main neighbours as cards around it, and the neighbours of each of those as small squares beyond it (**+N** says how many more). A dot travels along each line from the item that calls to the item it uses. Click any card or square to move the map to it (**Back** and **Overview** in the side panel return); drag to move, scroll to zoom. Hover a card to light its path and dim the rest.'],
        ['Show and Names', '**Show** chooses how many main neighbours are drawn (12, 24 or up to 36; the side list always has every one). **Names** adds a name to every small square. **Wide view** hides the side list so the map gets the full width.'],
        ['Colours', 'One colour per community, so files that work together share a colour.'],
        ['Details', 'The side panel lists the connections of the selected item (calls, imports, contains) and the file and line to open.'],
      ] },
      { heading: 'Ask an agent to use it', items: [
        'You do not need to do anything: sessions on a repository with a saved graph already tell the agent about it. You can also say it in a request, for example: "Use graphify to find where payments are refunded, then explain the flow."',
        'Only code is mapped (functions, classes, imports, calls). Documents, comments and configuration are not part of it.',
      ] },
    ],
    tips: [
      'The map is as old as the last clone. If a repository changed a lot, start a short session on it to refresh the map.',
      'Very large repositories are trimmed to their best-connected items so the page stays fast; search still covers every item that is kept.',
    ],
  },
  {
    id: 'reviews',
    group: 'work',
    title: 'Code reviews and branch scans',
    icon: 'git-pull-request',
    page: { tab: 'reviews', sub: 'code', project: true },
    morePages: [{ tab: 'reviews', sub: 'branch-scans', project: true }],
    summary: 'AI code reviews of pull requests, full scans of whole branches, and review metrics.',
    sections: [
      {
        heading: 'Code reviews',
        steps: true,
        items: [
          'Click **New review** and pick the repository, **Base** and **Head** branches (or a PR number).',
          'Choose **Post mode**: **Draft** (you approve before anything is posted) or **Auto**, and the minimum severity.',
          'Open the review to see findings with severity, file and line. **Accept** or **Dismiss** each one.',
          'In Draft mode, post the accepted findings to the pull request when you are happy with them.',
        ],
      },
      {
        heading: 'More on reviews',
        items: [
          'The **merge gate** blocks a review when a finding at or above the admin\'s threshold is not dismissed.',
          '**Re-run** starts a fresh review of the same refs; the old one is kept.',
          'Local reviews fetch the pinned revisions and prepare the actual patch and head files. If the commits or diff are unavailable, the review fails and cannot authorize automatic merging.',
          'Download a report with the **Excel** and **Word** buttons on the review page.',
          'A Jira key is picked up from the branch name, e.g. `feature/PROJ-123-login`.',
        ],
      },
      {
        heading: 'Branch scans',
        steps: true,
        items: [
          'Click **New scan**, pick the repository and branch, and optionally include or exclude paths with glob patterns.',
          'Click **Estimate scan** to see files, tokens, cost and time.',
          'Set a **Token budget** and click **Confirm and start**. If it stops early, click **Resume scan**.',
        ],
      },
      {
        heading: 'Dashboard',
        items: [
          'Spend, number of reviews, pull requests and tokens for a chosen period. Toggle **Show all projects** for every project.',
          'Filters (search, who ran it, status, type, repository, dates) are kept in the URL, so you can share a filtered view.',
        ],
      },
    ],
    tips: ['Only admins and people on the full-scan allowlist can run branch scans. Pull request reviews are open to everyone.'],
  },
  {
    id: 'tests',
    group: 'work',
    title: 'Tests',
    icon: 'flask',
    page: { tab: 'tests', project: true },
    summary: 'AI-assisted end-to-end and API tests, grouped into test projects.',
    sections: [
      {
        heading: 'Tabs',
        rows: [
          ['Scripts', 'Test scripts in groups. Generate a script from a description, refine it with AI, or write it yourself.'],
          ['Test cases', 'Readable test cases. Import them from a spreadsheet.'],
          ['Runs', 'Run history with results, logs and screenshots for each step.'],
          ['Vault', 'Test data and files (logins, fixtures) that scripts refer to. Secret values are masked in results.'],
          ['Settings', 'The test project\'s name, **App URL**, optional **API base URL** and rules for the AI.'],
        ],
      },
      {
        heading: 'Running tests',
        items: [
          'Run one script or a whole group. Results update live and keep a screenshot of each step.',
        ],
      },
    ],
  },
  {
    id: 'tickets',
    group: 'work',
    title: 'Tickets',
    icon: 'ticket',
    page: { tab: 'tickets', project: true },
    summary: 'Jira tickets for this project; start an agent session from one.',
    sections: [
      {
        heading: 'How to use it',
        steps: true,
        items: [
          'Connect Jira once under **My sign-ins › Tools** (API token or OAuth app).',
          'Browse, search and sort the project\'s tickets; open one to read it or jump to Jira.',
          'Click **Start session with this ticket**: the new session dialog opens with the ticket filled in.',
          'When that session changes code, it opens a pull request named after the ticket by itself.',
        ],
      },
    ],
  },
  {
    id: 'mail',
    group: 'work',
    title: 'Mail',
    icon: 'inbox',
    page: { tab: 'mail', project: true },
    summary: 'The inbox of your connected mail accounts for today, and an agent summary on demand.',
    sections: [
      {
        heading: 'How to use it',
        steps: true,
        items: [
          'Connect Gmail once under **My sign-ins › Tools**.',
          'The page lists the mail you received today. Click a message to read it.',
          'Click **Summarise mail**: the new session dialog opens with the request filled in. Start it and the agent reads your inbox through the mail tools and reports what needs a reply.',
          'To have the agent also draft replies, tick **Let agents draft and send email as me** under **My sign-ins › Tools**. The drafts appear under **Follow-up drafts** (press **Refresh** once the session finishes).',
          'Check each draft: add or remove people in To, Cc and Bcc, edit the text, then press **Send**. You confirm the recipients first, and the agent never sends mail itself.',
        ],
      },
    ],
  },

  // ── Knowledge ───────────────────────────────────────────────────────────────
  {
    id: 'knowledge',
    group: 'knowledge',
    title: 'Knowledge',
    icon: 'knowledge',
    page: { tab: 'knowledge', project: true },
    morePages: [{ tab: 'knowledge', sub: 'learn', project: true }],
    summary: 'Documents, decisions and learning material that agents in this project can draw on.',
    sections: [
      {
        heading: 'Tabs',
        rows: [
          ['Documents', 'Upload PDF, Word, Excel, PowerPoint, HTML, text, Markdown or CSV files.'],
          ['Search', 'Full-text search across documents, with matches highlighted.'],
          ['Ask', 'Ask a question in plain words and get an answer with sources. No answer? Send it to the team decisions list.'],
          ['Decisions', 'Answered team questions, kept as question and answer pairs.'],
          ['Lessons', 'Owners and admins can enable sharing per project. A required check that fails and later passes in the same admin loop becomes a reminder. Reviewed fixes merged by the portal with passing CI can also appear. Use View source session to inspect the evidence or Retire lesson to stop future recall.'],
          ['Project skill', 'Matching recoveries and cause assessments in two sessions add a prevention tip to related turns. Download SKILL.md saves a snapshot with source sessions. Check the evidence before reusing it.'],
          ['Learn', '**Overview** documents (feature guide, glossary, FAQ), **Quizzes** and **Onboarding** paths for new team members.'],
        ],
      },
    ],
  },
  {
    id: 'create',
    group: 'knowledge',
    title: 'Diagrams, documents and decks',
    icon: 'sparkles',
    page: { tab: 'create', sub: 'diagrams', project: true },
    morePages: [{ tab: 'create', sub: 'documents', project: true }, { tab: 'create', sub: 'decks', project: true }],
    summary: 'Generate architecture diagrams, Word documents and slide decks from your repositories and knowledge, and review a solution\'s AWS cost.',
    sections: [
      {
        heading: 'What you can generate (under Library)',
        rows: [
          ['Diagrams', 'Architecture diagrams drawn by an agent from your repositories. View, edit, redraw and download.'],
          ['Documents', 'AI-generated Word documents from your repositories and knowledge.'],
          ['Video', 'Enter a short idea in **AI director**. Choose **Generate video** for a local MP4. Drag **Duration** to pick 5 seconds to 5 minutes. The director checks six frames per shot and can revise twice by default; enter 0 to 10 under **Advanced settings → Automatic revisions**. Long videos take longer to render and look softer because every MP4 is limited to 25 MB. Use **Refine this scene** to adjust an existing plan, then **Apply changes** to generate another version. Download the current MP4 first if you want to keep it. If the review flags issues, export pauses so you can edit the shots and render. Ask for narration in your prompt. Check whether the preview received AI review or local checks only. Your model can write Python animation and camera paths. The portal renders locally with GLSL. No video service is needed. Download before leaving the tab.'],
          ['Cinetic films', 'Under **Video → Cinetic**, choose Launch, Feature, Product update or Explainer, write who it is for and what changes, and add screenshots or a logo. **Generate video** makes a film of up to 60 seconds with its own score. **Edit the film script** changes it by hand; **Gallery → Script** downloads it. Admins only, after an admin allows it in **Settings › Tools › Video renderer**.'],
          ['Decks', 'AI-generated PowerPoint decks from your project content.'],
          ['Blueprints', 'Explain an existing system or design a change, with a component map, flows, before/after, decisions and tasks.'],
          ['Cost review', 'An agent prices a solution\'s AWS architecture as monthly ranges, lists its assumptions and finds savings and design improvements. Estimates, not a quote. Download as JSON, Markdown or Word.'],
        ],
      },
      {
        heading: 'User guides with screenshots',
        items: [
          'Choose the **User guide** type, tick **Open the system in the cloud browser** and give the address of the system. It must be reachable from the internet (not localhost, an intranet or a VPN).',
          'The agent does each task in the browser and saves a screenshot of each screen. Every button or field you need to use gets a red box and a number (1, 2, 3 in the order of the steps), and the steps in the guide refer to those numbers.',
          'To show screens behind a sign-in, add **test accounts** with **Manage test accounts** (a role, username and password each, or import a CSV with the columns `role`, `username`, `password`, `notes`) and tick the ones to use. The agent never sees a password: it names the role and the password is typed into the sign-in page for it, and only on the system\'s own address. Use accounts made for testing.',
          'Prefer to sign in yourself? Tick **I will sign in myself in the live browser**. While the guide is being written, click **Watch browser** on its row; when the agent reaches the sign-in page it waits, so switch on **Remote control**, sign in (or enter a code), then switch it off. Your password never goes through the portal.',
          'Needs a Kiro or Claude model and the cloud browser turned on for the portal. The Word file has the pictures; **Download ZIP** gives the Markdown, the Word file and the screenshots folder.',
        ],
      },
      {
        heading: 'Attachments',
        items: [
          'Attach up to 5 files (10 MB each) for extra context: click the paperclip, drag files onto the message box or the conversation above it, or paste (Ctrl+V) a screenshot, an image or a file you copied in your file manager. A copy of each file you send is kept in the project Vault, in **Sessions** › the session › **User uploads**.',
          'Allowed: PNG, JPG, WEBP, GIF, PDF, DOCX, XLSX, PPTX, ZIP, MD, TXT, CSV, `.drawio`, `.mmd`, `.svg`, and videos (MP4, MOV, WEBM, MKV, AVI, OGV) up to 50 MB.',
          'When the session\'s engine runs on the portal\'s own machine (not a cloud runner), a chat message may carry files up to 50 MB each, 100 MB in all.',
          'Videos the agent makes appear under **Outputs**: MP4, MOV, WEBM and OGV play in the preview (with seeking); AVI and MKV cannot play in a browser, so download them or ask the agent for an MP4 copy.',
          'A **zip** is unpacked for the agent, including zips inside it (for example a folder of scan reports): every file is kept, and the agent gets a list of them. In a chat message a zip can be up to 50 MB.',
          'Click **Refresh** (↺) on an item to regenerate it; its earlier attachments are filled in for you.',
        ],
      },
    ],
  },
  {
    id: 'vault',
    group: 'knowledge',
    title: 'Vault',
    icon: 'archive',
    page: { tab: 'vault', project: true },
    summary: 'Files uploaded here are available to every agent run in this project.',
    sections: [
      {
        heading: 'Using the vault',
        items: [
          'Create folders, upload files, preview them, and download a file, a folder or everything as a ZIP.',
          'In a session the files appear read-only under **Team vault** in the Explorer; your personal files appear under **My vault**.',
          'Files produced by sessions and the Library pages can be opened from the vault too.',
        ],
      },
    ],
  },

  // ── Connect & agents ────────────────────────────────────────────────────────
  {
    id: 'connections',
    group: 'connect',
    title: 'My sign-ins',
    icon: 'plug',
    page: { tab: 'connect', sub: 'git' },
    morePages: [{ tab: 'connect', sub: 'tools' }, { tab: 'connect', sub: 'telegram' }],
    summary: 'What the portal signs in to for you: Git hosts, the tools agents can use and the Telegram bot. The accounts that run agents are under **AI engines**.',
    sections: [
      {
        heading: 'Pages',
        rows: [
          ['Git', 'Saved Git credentials (GitHub, CodeCommit and others) shared across projects, used to clone and push repositories.'],
          ['Tools', 'Jira and Confluence, Google Workspace, and any MCP server the agent can use in a session.'],
        ],
      },
      {
        heading: 'How secrets are kept',
        items: [
          'Secrets are **write-only**: once saved, the portal shows only the last few characters and never sends them back to the browser.',
          'A secret is handed to a session only when the session starts.',
          'If you have more than one sign-in for an engine, mark one as default; the New session dialog lets you pick another.',
          'Kiro IAM Identity Center sign-ins expire: use **Refresh** or sign in again with the device code shown.',
        ],
      },
    ],
  },
  {
    id: 'agent-setup',
    group: 'connect',
    title: 'AI engines and agent files',
    icon: 'file-cog',
    page: { tab: 'config', sub: 'agents' },
    morePages: [{ tab: 'config', sub: 'sign-ins' }],
    summary: 'Your sign-ins for Codex, Kiro and Claude Code, and the `.codex`, `.kiro` and `.claude` files each engine loads in every session you start.',
    sections: [
      {
        heading: 'AI engines (start here)',
        rows: [
          ['Kiro: API key', 'You have a Kiro API key from kiro.dev.'],
          ['Kiro: Company sign-in (AWS SSO)', 'Your company gives you Kiro through AWS. You approve a code in your browser.'],
          ['Claude Code: Anthropic API key', 'A key from console.anthropic.com. Usage is billed to it.'],
          ['Claude Code: Claude plan (Pro / Max)', 'Press **Sign in with Claude**, approve in the tab that opens, and paste the code it shows. Or run `claude setup-token` on your computer and paste the token.'],
          ['Claude Code: Amazon Bedrock (AWS access keys)', 'Your company signs in to AWS with SSO. In the AWS access portal choose your account and role, then **Command line or programmatic access**, copy the block and paste it in: the fields fill themselves. The keys expire after a few hours: press **Replace keys** and paste new ones. They work on the cloud portal too.'],
          ['Claude Code: Amazon Bedrock (IAM role)', 'Your company gave you a role ARN. No secret is stored.'],
          ['Claude Code: Amazon Bedrock (this AWS account)', 'Cloud portal only. Needs no key: the AWS account of this portal pays.'],
        ],
      },
      {
        heading: 'Test a sign-in',
        items: ['Press **Test** on a sign-in to make a real call with it. It says how many models it can use, or why it failed. A Claude plan token cannot list models, so Test sends it one tiny message to Claude (a few tokens from your plan) and says whether Claude answered.'],
      },
      {
        heading: 'Editing',
        items: [
          'Pick a folder tab, then a file in the files panel, and edit it. JSON files are checked before they are saved.',
          'Agents you define here appear under **Lead agent** in the New session dialog.',
          '**Agent pack** adds a ready-made team: **lead-orchestrator** (plans and hands tasks to the others), **backend-engineer** (Python, Java, Node.js / TypeScript), **frontend-engineer** (React, TypeScript, Tailwind), **infra-engineer** (AWS VPC, security groups, IaC, compute, databases, CI/CD), **security-reviewer** (code scanning, OWASP Top 10, AI and agent risks), **slide-designer** and **tech-writer** (technical docs, SOWs), each with its skills. Files you already have are kept. Admins can publish the result as the team default.',
          'Changes apply to sessions started or resumed afterwards.',
          'Import or export the whole folder as a ZIP.',
        ],
      },
      {
        heading: 'Team default vs your copy',
        items: [
          'Everyone starts from the team default. Once you edit, you have your own copy.',
          '**Reset to team default** throws your copy away.',
          'Admins can publish their copy as the new team default.',
        ],
      },
    ],
  },

  // ── Portal ──────────────────────────────────────────────────────────────────
  {
    id: 'inbox',
    group: 'portal',
    title: 'Inbox',
    icon: 'inbox',
    page: { tab: 'inbox' },
    summary: 'Approvals and notifications that are waiting for you, across all projects.',
    sections: [
      {
        heading: 'Groups',
        rows: [
          ['Approvals', 'Tool calls waiting for permission: Approve or Deny.'],
          ['Questions', 'Agent questions that need a written answer.'],
          ['Blocked sessions', 'Sessions that cannot continue.'],
          ['Pending pushes', 'Sessions asking to push their work and open a pull request.'],
          ['Review ready', 'Code reviews ready to post.'],
        ],
      },
    ],
    tips: ['Open it with the bell in the header or **g b**.'],
  },
  {
    id: 'account',
    group: 'portal',
    title: 'Your account',
    icon: 'user',
    page: { tab: 'account' },
    summary: 'Who you are signed in as, your password, and signing out other devices.',
    sections: [
      {
        heading: 'What you can do',
        items: [
          'See your name, email and role.',
          'Change your password. Your other browsers and devices are signed out when you do.',
          'Click **Sign out other devices** if you left yourself signed in somewhere.',
          'Forgot your password? Ask an admin for a reset link. Google-only accounts have no portal password.',
        ],
      },
    ],
  },
  {
    id: 'settings',
    group: 'portal',
    title: 'Settings',
    icon: 'settings',
    page: { tab: 'settings' },
    summary: 'Portal-wide policy: AI provider, tools, budget, review rules, session limits and appearance. Everyone can read it; only admins can save.',
    sections: [
      {
        heading: 'Tabs',
        rows: [
          ['Portal AI provider', 'The portal\'s own AI account, used by reviews, scans, Knowledge Ask and test generation, and as the fallback for sessions. **Test connection** before saving.'],
          ['Tools', 'Optional tool packs on the portal server, with **Install** where supported and **Refresh status** to check again. Kiro CLI detection checks PATH and standard Windows installation/runtime folders; the desktop editor is a separate app. For a custom executable, set `PORTAL_KIRO_CLI_PATH` and restart the portal. Automatic Kiro CLI installation is unavailable on Windows. Only a confirmed successful install shows success; failures and interrupted log connections are reported separately.'],
          ['Budget', 'A monthly spending cap for the portal, in USD.'],
          ['Code review', 'Merge gate threshold, PR comment mode and the full-scan allowlist.'],
          ['Sessions', 'Idle timeout and delegated session limits.'],
          ['GitHub', 'The GitHub OAuth app used to connect GitHub accounts.'],
          ['Appearance', 'Colour themes and the template editor (admins).'],
        ],
      },
    ],
  },
  {
    id: 'users',
    group: 'portal',
    title: 'Users',
    icon: 'shield-user',
    page: { tab: 'users' },
    adminOnly: true,
    summary: 'Who can sign in, their roles, and portal-wide administration.',
    sections: [
      {
        heading: 'Tabs',
        rows: [
          ['Users', 'Create accounts, send invite and password reset links, change roles, disable accounts.'],
          ['Audit log', 'Every significant action: time, who, what, target and IP. Filter by person or action.'],
          ['API tokens', 'Every token in the portal; revoke any of them.'],
          ['Control plane', 'Running, queued and waiting sessions; **drain mode** to stop new sessions before maintenance; global, per-user and per-project session limits (`0` = no limit).'],
        ],
      },
    ],
  },
  {
    id: 'agentcore',
    group: 'portal',
    title: 'AgentCore',
    icon: 'chart',
    page: { tab: 'agentcore' },
    adminOnly: true,
    summary: 'What the AgentCore runtimes used, live from CloudWatch, with an estimated cost.',
    sections: [
      {
        heading: 'Reading the page',
        rows: [
          ['Estimated cost', 'vCPU-hours and GB-hours multiplied by the published AgentCore rates. An estimate, not the invoice: Cost Explorer has the real figure.'],
          ['Memory share', 'How much of a runtime\'s estimated cost is memory. A high share means sessions sit idle holding memory: shorten the idle timeout and stop sessions when a run ends.'],
          ['Active sessions', 'Sessions running right now. The page refreshes every 30 seconds.'],
          ['Project memory', 'Per project, off by default. When on, the last exchange of each finished session is sent to AgentCore Memory (secrets masked) and AgentCore extracts notes about the project. A project owner approves or rejects each note; only approved notes are shown to an agent at the start of a session. Delete removes a note for good.'],
          ['Session quality', 'Scores a session on goal success, tool choice, tool parameters and helpfulness with AgentCore Evaluations, from its saved transcript. Score the latest sessions by hand, or set a share of finished sessions to score automatically (off by default; a few cents per session). Hover a score for the reason.'],
          ['Idle time per runner', 'Stops a runner\'s idle AgentCore sessions sooner than the platform timeout: minutes after a turn ends, or 0 to stop as soon as it ends. The next message starts it again from the saved workspace.'],
        ],
      },
    ],
  },
  {
    id: 'api-access',
    group: 'portal',
    title: 'API access and MCP',
    icon: 'code-2',
    page: { tab: 'api' },
    summary: 'Personal API tokens for automating the portal, and the MCP endpoint for Claude Code, Kiro and other MCP clients.',
    sections: [
      {
        heading: 'Create a token',
        steps: true,
        items: [
          'Click **New token**, give it a name, scopes, an expiry (30 days, 90 days or 1 year) and optionally one project.',
          'Copy the token straight away. **It is shown only once.**',
        ],
      },
      {
        heading: 'Scopes',
        rows: [
          ['Read', 'Always on: sessions, transcripts, reviews, test projects and runs.'],
          ['Write', 'Start, prompt, stop and delegate sessions; edit configuration.'],
          ['Review', 'Start reviews and branch scans, post PR comments.'],
          ['Merge', 'Merge pull requests.'],
          ['Tests', 'Start and cancel test runs, generate test scripts.'],
        ],
      },
      {
        heading: 'Using it',
        items: [
          'REST: call `<portal>/api/...` with `Authorization: Bearer <token>`; changes also need the header `x-requested-with: agent-portal`.',
          'MCP: copy the client snippet from the page and replace `<your-token>` with your token.',
          'Tokens act as you, up to 10 at a time, and can never manage credentials, users, tokens or settings.',
        ],
      },
    ],
  },
  {
    id: 'feedback',
    group: 'portal',
    title: 'Feedback',
    icon: 'send',
    page: { tab: 'feedback' },
    summary: 'Tell the portal admins what is broken, confusing or missing, and follow what happens to it.',
    sections: [
      {
        heading: 'Tabs',
        rows: [
          ['Send feedback', 'Choose a kind (**Something is broken**, **Idea**, **Question**, **Other**) and describe it. The page you came from is attached for you.'],
          ['Your feedback', 'Everything you sent and its status: New, Accepted, In progress, In review, Approved, Fixed or Declined.'],
          ['Inbox (admins)', 'Sort feedback, add a note and a pull request link, and hand an item to an agent session to fix.'],
        ],
      },
    ],
  },

  {
    id: 'onboarding',
    group: 'portal',
    title: 'Dev onboarding',
    icon: 'graduation',
    page: { tab: 'onboarding' },
    pageLabel: 'Open Dev onboarding',
    summary: 'A step-by-step walkthrough for new developers: frontend, backend, CI/CD, deployment and security, with links to the official docs.',
    sections: [
      {
        heading: 'Tabs',
        rows: [
          ['Frontend', 'Web basics, React, Next.js, Vue, Tailwind CSS, Vite and tooling.'],
          ['Backend', 'API fundamentals, Python (uv, FastAPI, Django) and Java (Spring Boot).'],
          ['CI/CD', 'Pipelines, automated tests, SonarQube quality gates, human approval gates and release strategies.'],
          ['Deployment', 'Docker, Kubernetes and AWS.'],
          ['Security', 'The OWASP Top 10, secure coding, secrets, supply chain and cloud security.'],
        ],
      },
      {
        heading: 'Walking through it',
        items: [
          'Each tab is a list of steps. Read a step, follow its official docs links, then press **Done, next** to move on.',
          'Your progress is saved in this browser; tick or untick **Done** on any step. Search filters the steps of the open tab.',
          'Link a teammate straight to a step: the address is `#/onboarding/<tab>/<step>`.',
        ],
      },
    ],
  },

  {
    id: 'architecture',
    group: 'portal',
    title: 'Architecture',
    icon: 'layout-dashboard',
    page: { tab: 'architecture' },
    summary: 'How Kyuubit is built, for developers who want to contribute: the server, sessions and runs, engines, data layer, cloud mode, front end and where to change things.',
    sections: [
      {
        heading: 'What is on the page',
        rows: [
          ['The picture', 'The browser, the server, the data layer, the engines and the cloud runners, with diagrams you can zoom.'],
          ['Sessions and runs', 'How a goal becomes agent runs, how tool calls are checked and approved, and how loops continue.'],
          ['Local and cloud', 'The same code on SQLite and DynamoDB, disk and S3, SSE and AppSync, timers and EventBridge.'],
          ['Where do I change X?', 'A table that points from a task (new endpoint, new page, new engine) to the files to open first.'],
        ],
      },
      {
        heading: 'Using it',
        items: [
          'Use the list on the left to jump to a section; the address is `#/architecture/<section>`, so you can link a teammate to one.',
          'The page is rendered from `docs/architecture.md` in the repository. To correct it, edit that file in a pull request; it is also readable on GitHub.',
        ],
      },
    ],
    tips: ['Read **Architecture** first, then follow **Dev onboarding** for the general skills (Git, debugging, CI/CD).'],
  },

  // ── Reference ───────────────────────────────────────────────────────────────
  {
    id: 'shortcuts',
    group: 'reference',
    title: 'Keyboard shortcuts',
    icon: 'slash',
    summary: 'Press **?** anywhere to see every shortcut. Go-to shortcuts are two keys: press **g**, then the letter.',
    sections: [
      {
        heading: 'Everywhere',
        rows: [
          ['Ctrl+K', 'Command palette'],
          ['?', 'Keyboard shortcuts'],
          ['Alt+N', 'New session'],
          ['/', 'Search the session list'],
        ],
      },
      {
        heading: 'Go to (portal)',
        rows: [
          ['g d', 'Dashboard'], ['g p', 'All projects'], ['g b', 'Inbox'], ['g n', 'Git'],
          ['g j', 'Tools'], ['g y', 'AI engines'], ['g x', 'Agent files'],
          ['g e', 'API access'], ['g t', 'Settings'], ['g m', 'Users'],
        ],
      },
      {
        heading: 'Go to (project)',
        rows: [
          ['g s', 'Sessions'], ['g w', 'Repositories'], ['g r', 'Code reviews'], ['g h', 'Tests'],
          ['g k', 'Knowledge'], ['g c', 'Documents, diagrams or decks'], ['g v', 'Vault'],
        ],
      },
      {
        heading: 'In a session',
        rows: [
          ['Ctrl+Enter', 'Send message'], ['Ctrl+S', 'Save file'],
          ['Ctrl+Shift+E', 'Explorer'], ['Ctrl+Shift+G', 'Source Control'], ['Ctrl+`', 'Terminal'],
        ],
      },
    ],
  },
  {
    id: 'troubleshooting',
    group: 'reference',
    title: 'Troubleshooting',
    icon: 'warning',
    summary: 'Common messages and what to do about them.',
    sections: [
      {
        heading: 'Problems and fixes',
        rows: [
          ['Engine "Not set up yet"', 'Add a sign-in under **My sign-ins › AI engines**, or ask an admin to set the portal AI provider.'],
          ['Delegation limit reached', 'Wait for a child session to finish, or ask an admin to raise the limit in **Settings › Sessions**.'],
          ['Scan not allowed', 'Branch scans need an admin to add you to the full-scan allowlist. PR reviews still work.'],
          ['Browser not available for tests', 'The server has no browser for end-to-end tests; ask your admin.'],
          ['Token missing scope', 'Create a new token with the scope the call needs.'],
          ['Stale file on save', 'Someone (or the agent) changed the file; reload it, then save again.'],
          ['"No permission to push to <repo>"', 'The Git token or AWS account needs write access to the repository.'],
          ['"Could not reach the server"', 'Refresh the page. If it keeps happening, the portal server may be down.'],
        ],
      },
      {
        heading: 'Still stuck?',
        items: ['Send it through **Feedback**: admins see it and you can follow its status.'],
      },
    ],
  },
];

/** Strip the inline marks so text can be searched. */
export function plainText(s) {
  return String(s ?? '').replace(/\*\*|`/g, '');
}

/** All searchable text of a topic, lower-cased. */
export function topicText(topic) {
  const parts = [topic.title, topic.summary, ...(topic.tips || [])];
  for (const s of topic.sections || []) {
    parts.push(s.heading);
    for (const i of s.items || []) parts.push(i);
    for (const r of s.rows || []) parts.push(...r);
    for (const id of s.topics || []) parts.push(HELP_TOPICS.find((t) => t.id === id)?.title || id);
  }
  return plainText(parts.join(' ')).toLowerCase();
}

/**
 * Topics matching every word of the query (case-insensitive). Empty query → all topics.
 * @param {string} query
 * @param {typeof HELP_TOPICS} [topics]
 */
export function searchHelp(query, topics = HELP_TOPICS) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return topics;
  return topics.filter((t) => {
    const text = topicText(t);
    return words.every((w) => text.includes(w));
  });
}

/**
 * The hash link for a topic's page, or null.
 * @param {{ tab: string, sub?: string, project?: boolean }} page
 * @param {string} projectId — the selected project, '' when none
 */
export function pageHref(page, projectId) {
  if (!page) return null;
  const tail = [page.tab, page.sub].filter(Boolean).map(encodeURIComponent).join('/');
  if (page.project) return projectId ? `#/p/${encodeURIComponent(projectId)}/${tail}` : null;
  return `#/${tail}`;
}
