# AI results are true

Written by the builder for the tester. Describe behaviour, not code. No tests here.

## Who and where

Anyone using AI features: sessions, workflow steps, Library > Documents, Knowledge "From code", code reviews, Quality >
Branch scans, My sign-ins > AI engines. Use the stand-in model server (test/mock-anthropic-api.ts), never a real account.

## Flow and expected

1. Documents. A document's text is the `document.md` its run wrote, never `CLAUDE.md` or `AGENTS.md`. A run that writes
   no `document.md`, or an empty or blank one, shows the document as Failed: "The agent finished without writing anything into document.md, so there is no
   document. Try again, or choose a different model." Rebuild (refresh) on a document whose stored version came from
   another file, with `document.md` still in that run's folder, repairs it without a new run.
2. A refused model or API error: the session is Failed and shows the model's error text; a workflow step does not say
   passed; a document says "Generation failed: ..." and never Ready; a review does not say done. Stop still ends as
   cancelled; the spend cap still ends as done with "Spend cap reached ($X). Run stopped cleanly."
3. "Portal default" with a Claude subscription token and no admin or project model: no model is named to the API; the
   session and Usage show the model that ran. A model chosen by the person, project or admin is sent. An API key still
   gets claude-sonnet-4-5.
4. Portal in Demo mode, a person with a Claude sign-in not marked default: sessions, documents and text features use it
   (the oldest one). With the portal on Anthropic, Bedrock or LiteLLM, the portal keeps paying. With no usable sign-in,
   the message names "My sign-ins › AI engines".
5. Branch scan where every AI call fails, or some files cannot be read: status Failed on the list and the page, "Scan
   failed: N file(s) was/were not reviewed: <reason>", Files reviewed counts only reviewed ones, the review's merge
   verdict is blocked, and Resume scan retries the unreviewed files. The AI is asked for {"reviewed": true, "note": "", "findings": [...]}. An empty list counts only when
   the whole reply (a code fence aside) is that object with "reviewed": true, or a bare [] ("I cannot review this. []" and
   "reviewed": false do not). A file GitHub refuses as too_large asks for a new scan that excludes it; any other 403 is
   retried by Resume. A reply with no list of findings ("Sorry ...") counts
   as not reviewed: "The AI reply held no list of findings." Findings of every file are kept. Empty and binary files are
   skipped (the scan page says how many, and how many the include and exclude paths left out) and the scan completes; when no file at all had text, it is Failed: "No file had text to review."
   A file longer than 60,000 characters is read in part: the scan page, the review's verdict banner ("Mergeable (some
   files read in part)"), the dashboard badge and both exports name it.
   The files are read at the commit of the estimate, not at the branch's newer state. A listing that fails (no
   connection, 401, GitHub's cut-short list) shows "Estimation failed: <reason>". Confirming a branch with 0 matching
   files answers "There is nothing to scan: the branch has no files that match the include and exclude paths."
6. A session asked to use a skill: "Allow for the rest of this run" lets the same skill with the same arguments run
   again without asking; another skill asks.

## Ways it could go wrong

- Another person's sign-in must never be used.

## Out of reach for E2E

The AgentCore runner (needs AWS; `npm run test:engine` covers it locally). A real Claude plan's refusal of a model.
