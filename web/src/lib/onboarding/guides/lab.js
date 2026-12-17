export default {
  sandbox: {
    useCases: [
      ['Your first day', 'Learn every page of the portal without any risk to the team\'s projects.'],
      ['Trying a new feature', 'Start a sandbox, try the feature on a practice repository, delete it when done.'],
    ],
    guide: [
      { title: 'Switch to Advanced', text: 'In the top-left of the portal, choose **Advanced** so all pages used here are visible.' },
      { title: 'Start the sandbox', text: 'Press **Start my sandbox** above. The portal creates a project named **Workshop sandbox (date)** with you as its owner.' },
      { title: 'Open it', text: 'Press **Open sandbox**. The project picker in the top-left now shows the sandbox; that is how you switch between projects.' },
      { title: 'Come back here', text: 'Keep this page in a second tab. Each exercise has an **Open in sandbox** button and a **Check my work** button.' },
    ],
    commands: [
      ['GET /api/projects', 'The projects you belong to (what the project picker shows).'],
      ['POST /api/projects {"name": "…"}', 'What **Start my sandbox** calls.'],
      ['curl -H "Authorization: Bearer ap_…" https://<portal>/api/projects', 'The same from a terminal, with a token from Portal > API access.'],
    ],
    libraries: [
      ['Help page (top-right **Help**)', 'Every page of the portal explained, with search.'],
      ['Portal > **API access**', 'Create a personal token and read the API and MCP endpoints.'],
    ],
    verify: ['The project picker lists **Workshop sandbox (date)**.', 'The panel above shows the sandbox as ready.'],
    rootCause: ['If creating fails, read the message on the panel: it is the server\'s answer (permission, name too long, signed out).'],
    explain: ['Why do we practise in a separate project instead of the team\'s?', 'Who can see your sandbox, and why?'],
  },

  repository: {
    useCases: [
      ['A new service joins the team', 'Connect its repository once; every session and review in the project can use it.'],
      ['Code changed outside the portal', 'Press **Sync** so sessions start from the latest commit.'],
    ],
    guide: [
      { title: 'Fork the practice repository', text: 'Open [octocat/Spoon-Knife](https://github.com/octocat/Spoon-Knife) and press **Fork**. You now own `https://github.com/<you>/Spoon-Knife`.' },
      { title: 'Open Repositories in the sandbox', text: 'Press **Open in sandbox** above. It opens Workspaces > Repositories.' },
      { title: 'Add it', text: 'Press **Add repositories**, open the **Add by URL** tab, paste your fork\'s URL and add it. (With GitHub connected you can pick it from **Browse connection** instead.)' },
      { title: 'Wait for ready', text: 'The card shows **cloning**, then **ready** with the default branch (`main`).' },
      { title: 'Check your work', text: 'Press **Check my work**. It asks the portal whether a repository in your sandbox is ready.' },
    ],
    commands: [
      ['gh repo fork octocat/Spoon-Knife --clone=false', 'Fork from the terminal with the GitHub CLI.'],
      ['GET /api/projects/<id>/repos', 'What **Check my work** reads: each repository with its status.'],
      ['git ls-remote https://github.com/<you>/Spoon-Knife.git', 'Check the URL works before you paste it.'],
    ],
    libraries: [
      ['[GitHub Docs: forks](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/working-with-forks/fork-a-repo)', 'What a fork is and how it relates to the original.'],
      ['Connections > **Code hosts**', 'Where the portal keeps its GitHub sign-in for private repositories.'],
    ],
    verify: ['The repository card says **ready** and shows a default branch.', '**Check my work** passes.'],
    rootCause: [
      'Read the error on the card: Git\'s own message says whether it is authentication, a wrong URL or the network.',
      'Reproduce it outside the portal with `git ls-remote <url>`. If that fails too, the problem is the URL or access, not the portal.',
    ],
    explain: ['Why does a private repository need a code host connection?', 'What does **Sync** do, and when would you press it?'],
  },

  knowledge: {
    useCases: [
      ['The agent keeps breaking a team rule', 'Write the rule in a document and upload it to Knowledge; sessions read it.'],
      ['A new joiner asks "why is it built like this?"', 'Record the answer as a Decision once instead of repeating it.'],
    ],
    guide: [
      { title: 'Write a small conventions file', text: 'Create `team-conventions.md` on your computer.', code: '# Team conventions\n\n- Every change goes through a pull request with one reviewer.\n- Tests must pass before merge.\n- Never commit secrets: use the Vault.' },
      { title: 'Upload it', text: 'Open Knowledge in the sandbox, press **Upload document** and pick the file. Wait for **ready**.' },
      { title: 'Search it', text: 'On the **Search** tab, search for `reviewer`. The passage from your file comes back.' },
      { title: 'Ask it', text: 'On the **Ask** tab, ask "How many reviewers does a pull request need?". Check that the answer cites your file.' },
      { title: 'Check your work', text: 'Press **Check my work**.' },
    ],
    commands: [
      ['GET /api/projects/<id>/knowledge', 'The documents in the project (what the check reads).'],
      ['GET /api/projects/<id>/knowledge/search?q=reviewer', 'The same search from the API.'],
    ],
    libraries: [
      ['Knowledge > **Learn**', 'Learning material the portal builds from your documents.'],
      ['[Markdown guide](https://www.markdownguide.org/basic-syntax/)', 'Write documents that read well for people and agents.'],
    ],
    verify: ['The document shows **ready**.', 'Search finds a sentence from it.', '**Check my work** passes.'],
    rootCause: ['If Ask gives a wrong answer, look at what it cited. A wrong citation means the document is unclear; fix the document, not the question.'],
    explain: ['What is the difference between Search and Ask?', 'Why should secrets never go into Knowledge?'],
  },

  session: {
    useCases: [
      ['A small bug or feature', 'Start a session with a clear goal; review and merge its pull request.'],
      ['Exploring unfamiliar code', 'Ask the agent to explain a module and point at the important files, without changing anything.'],
    ],
    guide: [
      { title: 'Open Sessions in the sandbox', text: 'Press **Open in sandbox**, then **New session**.' },
      { title: 'Write the goal', text: 'Describe the outcome and how to check it.', code: 'The page shows a footer with the current year.\nThe page still loads with no errors in the browser console.' },
      { title: 'Pick the engine and repository', text: 'Choose **Demo** if no other engine is set up, and your Spoon-Knife fork as the repository.' },
      { title: 'Start and watch', text: 'Press **Start session**. Follow the agent conversation; answer if it asks a question or needs approval.' },
      { title: 'Check your work', text: 'Press **Check my work**.' },
    ],
    commands: [
      ['GET /api/projects/<id>/workflows', 'The sessions in the project (what the check reads).'],
      ['POST /api/projects/<id>/workflows {"goal": "…", "engine": "demo"}', 'Start a session from the API.'],
    ],
    libraries: [
      ['Help > **Sessions**', 'Every part of the session view, the composer shortcuts and approvals.'],
      ['[Prompt engineering overview](https://docs.anthropic.com/en/docs/build-with-claude/prompt-engineering/overview)', 'How to write goals and instructions agents follow well.'],
    ],
    verify: ['The session appears in the list with your goal as its title.', '**Check my work** passes.'],
    rootCause: [
      'A session that fails early usually says why in its first messages: missing sign-in, repository not ready, or a rejected approval.',
      'If the agent goes the wrong way, the goal was ambiguous. Rewrite the goal with the outcome and the check, and start again.',
    ],
    explain: ['Why does a session work on its own branch?', 'What makes a goal easy for an agent to finish and for you to review?'],
  },

  inspect: {
    useCases: [
      ['Before you approve a pull request from an agent', 'Read every changed line and run the check yourself.'],
      ['A teammate asks "why did this change?"', 'You can answer from the diff and the conversation, without asking the agent again.'],
    ],
    guide: [
      { title: 'Open the session', text: 'Open your session from the Sessions list.' },
      { title: 'Read the Changes', text: 'In the left panel, open **Changes**. Read each file\'s diff. Note anything you did not expect.' },
      { title: 'Read what it ran', text: 'In the conversation or **Run**, find the commands and their output. Did the tests run? How many passed?' },
      { title: 'Run the review', text: 'Open **Review**. For each finding, decide: real problem (fix it) or not (explain why).' },
      { title: 'Explain it', text: 'Write three sentences in your own words: what changed, why, and how you know it works. Share them with your mentor.' },
      { title: 'Mark it done', text: 'This exercise has no automatic check: press **Done** when your mentor agrees with your explanation.' },
    ],
    commands: [
      ['git diff main...<session-branch>', 'The same diff on your own machine after `git fetch`.'],
      ['git log --oneline main..<session-branch>', 'The commits the agent made.'],
    ],
    libraries: [
      ['[Google: how to do a code review](https://google.github.io/eng-practices/review/reviewer/)', 'What reviewers look for and in what order.'],
      ['Reviews page in the sandbox', 'Code reviews and branch scans for the project\'s repositories.'],
    ],
    verify: ['You can name every file that changed and why.', 'You found and read the test output.', 'Your mentor accepts your three-sentence explanation.'],
    rootCause: [
      'If the result is wrong, find the first message where the agent misunderstood. Was the goal unclear, or the knowledge missing? Fix that cause.',
      'If a test fails, read it like any failure: first error, first frame in the repository, reproduce locally.',
    ],
    explain: ['Why must you be able to explain an agent\'s change before merging it?', 'What would make you reject an agent\'s change even if the tests pass?'],
  },

  tests: {
    useCases: [
      ['Guarding a critical user flow', 'An end-to-end test signs in and checks out on every change.'],
      ['Building against an API that is not ready', 'Use the API simulation to stand in for it, then compare when the real one arrives.'],
    ],
    guide: [
      { title: 'Open Tests in the sandbox', text: 'Press **Open in sandbox**. (Tests is in Project tools, Advanced mode.)' },
      { title: 'Create a test project', text: 'Press **New test project**. Name it `Spoon-Knife smoke tests`, set the app URL (for example `http://localhost:3000`) and link your fork.' },
      { title: 'Look around', text: 'Open the test project and visit **Scripts**, **Test cases**, **Runs**, **Vault** and **Settings**.' },
      { title: 'Write one test case', text: 'Add a test case in plain words, for example "The home page shows the Spoon-Knife title".' },
      { title: 'Check your work', text: 'Press **Check my work**.' },
    ],
    commands: [
      ['GET /api/projects/<id>/tests', 'The test projects (what the check reads).'],
      ['npx playwright test --ui', 'Run Playwright tests locally with a visual runner.'],
    ],
    libraries: [
      ['[Playwright docs](https://playwright.dev/docs/intro)', 'The browser automation the end-to-end tests use.'],
      ['Tests > **API simulation**', 'Stand-ins for APIs, built from your API documentation.'],
    ],
    verify: ['The test project is listed on the Tests page.', '**Check my work** passes.'],
    rootCause: ['When a run fails, open it: the screenshot and log at the failing step show what the browser saw. Compare with what the test expected.'],
    explain: ['What is the difference between an end-to-end test and an API test?', 'Why keep screenshots of test runs?'],
  },

  cleanup: {
    useCases: [
      ['After any experiment', 'Delete what you created so the portal stays tidy and costs nothing.'],
      ['Leaving a project', 'Remove repositories and tokens you no longer need.'],
    ],
    guide: [
      { title: 'Delete the sandbox', text: 'Press **Delete my sandbox** above and confirm your password. It removes the sandbox\'s repositories from the portal, then deletes the project.' },
      { title: 'Check it is gone', text: 'The project picker no longer lists the sandbox.' },
      { title: 'Delete your fork on GitHub', text: 'On GitHub, open your fork > **Settings** > **Danger Zone** > **Delete this repository**. Or with the GitHub CLI:', code: 'gh repo delete <you>/Spoon-Knife' },
      { title: 'Remove tokens you made', text: 'If you created an API token for the commands in this workshop, revoke it in Portal > API access.' },
    ],
    commands: [
      ['DELETE /api/projects/<id>/repos/<repoId>', 'Remove one repository from a project.'],
      ['DELETE /api/projects/<id>', 'Delete a project (owner only, asks for the password).'],
      ['gh repo delete <you>/Spoon-Knife', 'Delete your fork. It cannot be undone.'],
    ],
    libraries: [['[GitHub Docs: deleting a repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/deleting-a-repository)', 'What deleting removes and who can do it.']],
    verify: ['The sandbox is no longer in the project picker.', 'Your fork no longer opens on GitHub.', 'No workshop token is left in API access.'],
    rootCause: ['If deleting fails, the message says why: wrong password, not the owner, or signed out. Fix that and press the button again.'],
    explain: ['Why does deleting a project ask for your password again?', 'Why does the portal not delete your GitHub fork for you?'],
  },
};
