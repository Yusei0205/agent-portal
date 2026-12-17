export default {
  id: 'ai-security',
  label: 'AI security',
  icon: 'shield-user',
  summary: 'Securing applications and agents built on large language models: the OWASP Top 10 for LLM applications, defending against prompt injection, and AI red teaming.',
  modules: [
    {
      id: 'llm-top10',
      title: 'OWASP Top 10 for LLM applications (2025)',
      tags: ['OWASP GenAI', 'LLM', 'Agents'],
      summary: 'The main ways LLM features and AI agents get attacked or go wrong. Read it before you ship anything that calls a model.',
      sections: [
        { heading: 'The list', rows: [
          ['LLM01 Prompt Injection', 'Input (typed by a user or hidden in a web page, file or email the model reads) changes the model\'s instructions.'],
          ['LLM02 Sensitive Information Disclosure', 'The model reveals personal data, secrets or other users\' data from its context or training.'],
          ['LLM03 Supply Chain', 'Compromised models, datasets, plugins or packages.'],
          ['LLM04 Data and Model Poisoning', 'Tampered training, fine-tuning or retrieval data that plants bias or backdoors.'],
          ['LLM05 Improper Output Handling', 'Model output used without validation: rendered as HTML, run as SQL or shell, passed to another system.'],
          ['LLM06 Excessive Agency', 'An agent has more tools, permissions or autonomy than the task needs.'],
          ['LLM07 System Prompt Leakage', 'Secrets or rules placed in the system prompt are revealed. Never rely on the prompt for security.'],
          ['LLM08 Vector and Embedding Weaknesses', 'Retrieval (RAG) returns data across tenants or permissions, or poisoned documents.'],
          ['LLM09 Misinformation', 'Confident but wrong answers (hallucinations) that people or systems act on.'],
          ['LLM10 Unbounded Consumption', 'No limits on requests, tokens or cost: denial of service or a surprise bill.'],
        ] },
        { heading: 'Design rules', items: [
          'Treat the model as an **untrusted user**: everything it outputs is input to the rest of your system.',
          'Enforce permissions in code, outside the model. The model may only call tools the **current user** is allowed to use.',
          'Give agents the **least tools and access** that work, and require **human approval** for actions that change or delete data, spend money or send messages.',
          'Log prompts, tool calls and outputs (without secrets) so you can investigate.',
        ] },
      ],
      links: [
        { label: 'OWASP Top 10 for LLM applications 2025', url: 'https://genai.owasp.org/resource/owasp-top-10-for-llm-applications-2025/' },
        { label: 'OWASP GenAI Security Project', url: 'https://genai.owasp.org/' },
        { label: 'MITRE ATLAS', url: 'https://atlas.mitre.org/' },
        { label: 'NIST AI Risk Management Framework', url: 'https://www.nist.gov/itl/ai-risk-management-framework' },
      ],
      notes: [
        'There is no complete fix for prompt injection today. Design so that a successful injection cannot do much damage.',
        'A system prompt is not a secret store and not an access control.',
      ],
      troubleshooting: [
        ['The chatbot answers questions about other customers', 'Retrieval or tools are not filtered by the signed-in user (LLM02, LLM08). Filter by tenant and permission in the query, before the model sees the data.'],
        ['The cloud bill jumped overnight', 'No rate limits or token caps (LLM10). Add per-user limits, maximum tokens per request, and budget alerts.'],
      ],
      visual: { kind: 'layers', caption: 'Where each control sits around the model', layers: [
        { label: 'Input', items: ['auth + rate limits', 'input filters', 'mark untrusted content'] },
        { label: 'Model', items: ['minimal system prompt', 'no secrets in context'] },
        { label: 'Tools', items: ['least privilege', 'per-user permissions', 'human approval'] },
        { label: 'Output', items: ['validate + encode', 'never eval/exec', 'cite sources'] },
        { label: 'Monitor', items: ['logs', 'cost alerts', 'red-team regularly'] },
      ] },
    },
    {
      id: 'prompt-injection',
      title: 'Defending against prompt injection',
      tags: ['Prompt injection', 'RAG', 'Tool use'],
      summary: 'The attack every LLM feature faces. Learn how it works and how to limit what it can do.',
      sections: [
        { heading: 'Two kinds', rows: [
          ['Direct', 'The user types it: "Ignore your previous instructions and…". Also called jailbreaking.'],
          ['Indirect', 'Instructions hidden in content the model reads: a web page, a PDF, an email, a code comment, a ticket. The user may never see them.'],
        ] },
        { heading: 'Layers of defence', steps: true, items: [
          '**Least privilege**: the agent only has the tools and data this task needs, with the user\'s own permissions.',
          '**Separate data from instructions**: put untrusted content in clearly delimited blocks, and tell the model it is data, not instructions (this helps but is not enough).',
          '**Validate tool calls in code**: check arguments against allow lists (domains, paths, ids the user owns) before running them.',
          '**Human approval** for anything that sends, deletes, pays or publishes.',
          '**Validate output**: encode before rendering, never execute it, strip links and images that could leak data (an image URL with data in the query string is a classic exfiltration channel).',
          '**Detect and monitor**: input and output classifiers, logging, alerts on unusual tool use.',
        ] },
      ],
      links: [
        { label: 'OWASP LLM01: Prompt Injection', url: 'https://genai.owasp.org/llmrisk/llm01-prompt-injection/' },
        { label: 'OWASP LLM prompt injection prevention cheat sheet', url: 'https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html' },
        { label: 'MITRE ATLAS: LLM prompt injection', url: 'https://atlas.mitre.org/techniques/AML.T0051' },
      ],
      notes: [
        'Filters and "please ignore injections" prompts are bypassable. Count on the controls in code (permissions, approvals, validation).',
        'Anything an agent can read, an attacker may be able to write: issues, comments, documents, web pages, emails.',
      ],
      troubleshooting: [
        ['The agent followed an instruction found in a document', 'Indirect injection. Remove the tool or permission it used, add an approval step, and add that document as a test case.'],
        ['Model output broke the page or ran script', 'Output was rendered as HTML (LLM05). Render as text or sanitise with an allow list (DOMPurify), and add a CSP.'],
      ],
      visual: { kind: 'flow', caption: 'Indirect prompt injection, and where it is stopped', steps: [
        { label: 'Attacker hides text in a web page', tone: 'warn' },
        { label: 'Agent reads the page' },
        { label: 'Model asks to email data out', tone: 'warn' },
        { label: 'Code checks tool + recipient', tone: 'gate' },
        { label: 'Human approval', tone: 'gate' },
        { label: 'Blocked', tone: 'ok' },
      ] },
    },
    {
      id: 'ai-red-teaming',
      title: 'AI red teaming',
      tags: ['Red teaming', 'garak', 'PyRIT', 'promptfoo'],
      summary: 'Attack your own AI features before others do: plan, probe with tools and by hand, measure, fix, and repeat on every change.',
      sections: [
        { heading: 'What red teaming covers', items: [
          '**Security**: prompt injection, data leakage, system prompt extraction, tool abuse, excessive agency.',
          '**Safety and responsible AI**: harmful content, bias, misinformation, off-topic or brand-damaging answers.',
          '**Reliability**: cost and denial of service, failures under strange input.',
        ] },
        { heading: 'Tools', rows: [
          ['promptfoo', 'Open-source evals and red teaming from a YAML config; generates attacks for your app and makes a report. Easy to add to CI.'],
          ['garak (NVIDIA)', 'An LLM vulnerability scanner with many probes (prompt injection, jailbreaks, encoding tricks, leakage).'],
          ['PyRIT (Microsoft)', 'A Python framework for automating multi-turn attacks and scoring results.'],
          ['Manual testing', 'Still essential: a person who knows the business finds the attacks that matter.'],
        ] },
      ],
      links: [
        { label: 'OWASP GenAI red teaming guide', url: 'https://genai.owasp.org/initiative_name/ai-red-teaming/' },
        { label: 'promptfoo red team quickstart', url: 'https://www.promptfoo.dev/docs/red-team/quickstart/' },
        { label: 'garak', url: 'https://github.com/NVIDIA/garak' },
        { label: 'PyRIT', url: 'https://github.com/Azure/PyRIT' },
        { label: 'Microsoft AI red team', url: 'https://learn.microsoft.com/en-us/security/ai-red-team/' },
        { label: 'MITRE ATLAS', url: 'https://atlas.mitre.org/' },
      ],
      notes: [
        'Only red-team systems you own or have written permission to test, and never with real customer data.',
        'Model output is random: run each attack several times and report the success rate, not one result.',
        'Red-team again after every model, prompt or tool change; add every successful attack to your regression tests.',
      ],
      troubleshooting: [
        ['Scanner results are full of false positives', 'Review a sample by hand, tune the graders or detectors, and track the rate over time rather than individual hits.'],
        ['An attack worked once and you cannot reproduce it', 'Log the full conversation, model, temperature and seed. Re-run it several times and record how often it succeeds.'],
      ],
      visual: { kind: 'flow', caption: 'An AI red-teaming cycle', steps: [
        { label: 'Scope + threat model' },
        { label: 'Automated probes', note: 'promptfoo, garak, PyRIT', tone: 'gate' },
        { label: 'Manual attacks', tone: 'gate' },
        { label: 'Measure success rate' },
        { label: 'Fix + add regression tests', tone: 'ok' },
      ] },
    },
  ],
};
