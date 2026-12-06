export default {
  id: 'portal-lab',
  label: 'Portal workshop',
  icon: 'flask',
  summary: 'Learn the portal by using it. Start a throwaway sandbox project, connect a practice repository, run an agent session, check the result yourself, then delete everything. "Check my work" confirms each exercise.',
  modules: [
    {
      id: 'sandbox',
      title: 'Start your sandbox project',
      tags: ['Projects', 'Sandbox'],
      summary: 'A project of your own that you can break freely. Everything you create in this workshop goes in it, and the last exercise deletes it.',
      lab: { action: 'create' },
      screenshot: { key: 'lab-repositories', alt: 'A project in the portal, open on its Workspaces page', caption: 'Every project has its own repositories, sessions, knowledge and tests. Your sandbox looks like this.' },
      sections: [
        { heading: 'What a project is', items: [
          'A **project** groups the repositories, sessions, knowledge, tests and team for one product. Permissions are per project.',
          'Your sandbox is named **Workshop sandbox (date)**. Only you are a member, so nothing you do there reaches your team.',
          'Pick **Advanced** in the top-left switch for this workshop: some pages it uses (Workspaces, Tests) only show in Advanced.',
        ] },
      ],
      notes: [
        'Use the sandbox only for the workshop. Do real work in your team\'s project.',
        'The sandbox is remembered in this browser. If you switch browsers, start a new one and archive the old one on the **Projects** page (project picker > **All projects**).',
      ],
      troubleshooting: [
        ['"write scope required" or 403', 'Your account cannot create projects. Ask a portal admin to give you a member role.'],
        ['The sandbox link opens an empty page', 'The project was deleted elsewhere. Press **Forget this sandbox** and start a new one.'],
      ],
      links: [{ label: 'Pro Git: what a repository is', url: 'https://git-scm.com/book/en/v2/Git-Basics-Getting-a-Git-Repository' }],
    },
    {
      id: 'repository',
      title: 'Connect a practice repository',
      tags: ['Workspaces', 'Git', 'GitHub fork'],
      summary: 'Agents work on code from a repository. Fork a small practice repository on GitHub and connect it to your sandbox.',
      lab: { open: ['workspaces', 'repositories'], check: { api: 'repos', list: 'repos', where: { status: 'ready' }, min: 1, passed: 'A repository is connected and cloned.', missing: 'No repository has finished cloning yet. Add one, wait for **ready**, then check again.' } },
      screenshot: { key: 'lab-repositories', alt: 'Workspaces > Repositories with Spoon-Knife connected and marked ready', caption: 'A connected repository. **ready** means the portal cloned it and sessions can use it.' },
      sections: [
        { heading: 'What happens when you connect a repository', items: [
          'The portal clones it on the server, finds the default branch, and keeps it in sync when you press **Sync**.',
          'Sessions start from the default branch and work on a branch of their own, so `main` is never changed directly.',
          'A private repository needs a code host connection (Connections > Code hosts) so the portal can read it.',
        ] },
      ],
      notes: [
        'Use a **fork** or a repository you created for the workshop, never a team repository: you will delete it at the end.',
        '`octocat/Spoon-Knife` is GitHub\'s own practice repository for forks.',
      ],
      troubleshooting: [
        ['Status **error**: "could not read Username"', 'The repository is private or the URL is wrong. Check the URL in a browser, or connect GitHub under Connections > Code hosts.'],
        ['Stuck on **cloning**', 'Large repositories take a while. Press **Sync** once; if it stays stuck, read the error on the card and remove and re-add it.'],
      ],
      links: [
        { label: 'GitHub: fork a repository', url: 'https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/working-with-forks/fork-a-repo' },
        { label: 'octocat/Spoon-Knife', url: 'https://github.com/octocat/Spoon-Knife' },
      ],
    },
    {
      id: 'knowledge',
      title: 'Give the agent project knowledge',
      tags: ['Knowledge', 'Search', 'Ask'],
      summary: 'Agents follow what your team writes down. Upload a short conventions document and find it again with search.',
      lab: { open: ['knowledge'], check: { api: 'knowledge', list: 'docs', min: 1, passed: 'Your sandbox has a knowledge document.', missing: 'No document yet. Upload a Markdown or PDF file on the Documents tab.' } },
      screenshot: { key: 'lab-knowledge', alt: 'Knowledge > Documents with team-conventions.md uploaded and ready', caption: 'An uploaded document. Agents in this project can read it, and **Search** and **Ask** find answers in it.' },
      sections: [
        { heading: 'Why knowledge matters', items: [
          'The agent only knows the code and what you give it. Conventions, decisions and domain rules belong in Knowledge.',
          '**Search** finds passages; **Ask** answers a question and cites the documents it used. Check the citations, not just the answer.',
          '**Decisions** records why the team chose something, so the next person (or agent) does not undo it.',
        ] },
      ],
      notes: ['Never upload secrets or customer data to Knowledge. Credentials go in the Vault.'],
      troubleshooting: [
        ['The document stays **processing**', 'Large PDFs take a moment. Refresh after a minute; a scanned PDF without text cannot be searched.'],
        ['Search finds nothing', 'Search matches words in the text. Try a word you know is in the document.'],
      ],
      links: [{ label: 'Markdown guide', url: 'https://www.markdownguide.org/basic-syntax/' }],
    },
    {
      id: 'session',
      title: 'Run your first agent session',
      tags: ['Sessions', 'Agents', 'Demo engine'],
      summary: 'A session is an agent working on a goal in your repository. Write a clear goal, pick the engine, and watch it work.',
      lab: { open: ['sessions'], check: { api: 'workflows', list: 'workflows', min: 1, passed: 'You started a session.', missing: 'No session yet. Press **New session**, write a goal and start it.' } },
      screenshot: { key: 'lab-new-session', alt: 'The New session dialog with a goal field and the engine choices', caption: 'New session: describe the outcome, choose the engine and the repository. **Demo** runs a simulated agent with no AI cost.' },
      sections: [
        { heading: 'Write a goal the agent can finish', items: [
          'Describe the **outcome**, not the steps: "The page footer shows the current year" beats "edit index.html".',
          'Say how to check it: "…and the page still loads with no console errors".',
          'Keep it small. One goal per session makes the change easy to review.',
        ] },
        { heading: 'Pick the engine', items: [
          '**Demo** is a simulated run: use it if your portal has no AI provider set up yet.',
          '**Claude Code**, **Codex**, **Kiro** or **Cursor** run a real agent once you or an admin added a sign-in.',
        ] },
      ],
      notes: ['A session works on its own branch. Nothing reaches `main` until a pull request is reviewed and merged.'],
      troubleshooting: [
        ['An engine says "Not set up yet"', 'Use **Demo**, or add your sign-in from the link next to the engine.'],
        ['The session waits for approval', 'Some actions need your OK. Open the **Inbox** or the session and approve or decline.'],
      ],
      links: [{ label: 'Anthropic: prompt engineering overview', url: 'https://docs.anthropic.com/en/docs/build-with-claude/prompt-engineering/overview' }],
    },
    {
      id: 'inspect',
      title: 'Check the agent\'s work and explain it',
      tags: ['Review', 'Diff', 'Root cause'],
      summary: 'You own every change an agent makes. Read the diff and the run log, check the result yourself, and explain the change without help.',
      lab: { open: ['sessions'] },
      screenshot: { key: 'lab-session-view', alt: 'A session open with the Files and Changes panel, the editor and the agent conversation', caption: 'The session view: **Changes** shows the diff, the agent conversation shows what it did and why, **Review** checks the change.' },
      sections: [
        { heading: 'What to look at', items: [
          '**Changes**: every file the agent touched. Is each change needed? Anything unexpected (lockfiles, config, deleted tests)?',
          '**Agent conversation** and **Run**: the commands it ran and their output. Did the tests actually run and pass?',
          '**Review**: an automated review of the change. Treat its findings like a colleague\'s comments: verify, then fix or explain.',
        ] },
      ],
      notes: ['If you cannot explain why a line changed, do not merge it. Ask the agent in the conversation, or undo it.'],
      troubleshooting: [
        ['The diff is empty', 'The agent may still be working, or it decided no change was needed. Read the last message in the conversation.'],
        ['The tests "passed" but you are not sure they ran', 'Find the test command in the run output and the number of tests it reported. Zero tests is not a pass.'],
      ],
      links: [{ label: 'Google engineering practices: code review', url: 'https://google.github.io/eng-practices/review/reviewer/' }],
    },
    {
      id: 'tests',
      title: 'Set up a test project',
      tags: ['Tests', 'End-to-end', 'API'],
      summary: 'Tests prove the app still works after a change. Create a test project for your practice app and look at what the portal can test.',
      lab: { open: ['tests'], check: { api: 'tests', list: 'testProjects', min: 1, passed: 'Your sandbox has a test project.', missing: 'No test project yet. Press **New test project**.' } },
      screenshot: { key: 'lab-tests', alt: 'Tests page listing one test project', caption: 'A test project groups end-to-end and API tests for one app. Open it to see scripts, test cases, runs and settings.' },
      sections: [
        { heading: 'What the Tests page does', items: [
          '**End-to-end tests** drive a browser through the app the way a user would.',
          '**API tests** call your API and compare the responses; **API simulation** stands in for services you do not have yet.',
          'Runs keep their screenshots and logs, so a failure can be investigated later.',
        ] },
      ],
      notes: ['The app URL only has to be reachable from the portal when you run tests, not when you create the project.'],
      troubleshooting: [
        ['A banner says no browser is available', 'The portal server has no Chromium. Ask an admin; you can still create the project and test cases.'],
        ['A run fails on the first step', 'Usually the app URL is wrong or not running. Open it in your own browser first.'],
      ],
      links: [{ label: 'Playwright: writing tests', url: 'https://playwright.dev/docs/writing-tests' }],
    },
    {
      id: 'cleanup',
      title: 'Clean up: delete the sandbox',
      tags: ['Clean up'],
      summary: 'Finish like a professional: remove what you created. This removes the sandbox\'s repositories from the portal and archives the sandbox project, so it disappears from every list.',
      lab: { action: 'cleanup' },
      screenshot: { key: 'lab-repositories', alt: 'Workspaces > Repositories with the remove button on the repository card', caption: 'The cleanup button below removes every repository from the sandbox, then archives the project. Your fork on GitHub stays until you delete it there.' },
      sections: [
        { heading: 'What gets deleted', items: [
          'The sandbox project with its sessions, knowledge and test projects: the portal archives it, and nobody sees it any more.',
          'The portal\'s copy of the practice repository.',
          '**Not** your fork on GitHub: delete it yourself (step 3 of the guide) so it does not linger in your account.',
        ] },
      ],
      notes: ['Deleting asks for your password again. That protects you if someone else uses your open browser.'],
      troubleshooting: [
        ['"Only the project owner can do this"', 'Only the person who started the sandbox can delete it. Sign in as that person.'],
        ['The sandbox is already gone', 'Press **Forget this sandbox** to clear it from this browser.'],
      ],
      links: [{ label: 'GitHub: deleting a repository', url: 'https://docs.github.com/en/repositories/creating-and-managing-repositories/deleting-a-repository' }],
    },
  ],
};
