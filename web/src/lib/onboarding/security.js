export default {
  id: 'security',
  label: 'Security',
  icon: 'lock',
  summary: 'Security best practice across the stack: the OWASP Top 10, secure coding, secrets, the software supply chain, and cloud and container hardening.',
  modules: [
    {
      id: "owasp",
      title: "OWASP Top 10 (2025)",
      tags: ["OWASP", "AppSec"],
      summary: "The most critical web application risks. Every developer should recognise all ten.",
      sections: [
        {
          heading: "The list",
          rows: [
            [
              "A01 Broken Access Control",
              "Check on the server, on every request, that this user may do this to this object. Deny by default.",
            ],
            [
              "A02 Security Misconfiguration",
              "Default passwords, verbose errors, open storage buckets, missing security headers.",
            ],
            [
              "A03 Software Supply Chain Failures",
              "Vulnerable or malicious dependencies, compromised build tools and pipelines.",
            ],
            [
              "A04 Cryptographic Failures",
              "Data sent or stored unencrypted, weak algorithms, home-made crypto.",
            ],
            [
              "A05 Injection",
              "SQL, NoSQL, OS command and cross-site scripting. Use parameterised queries and contextual output encoding.",
            ],
            [
              "A06 Insecure Design",
              "Missing threat modelling and abuse cases; flaws no amount of clean code can fix.",
            ],
            [
              "A07 Authentication Failures",
              "Weak passwords, no MFA, broken session handling. Use a proven identity provider.",
            ],
            [
              "A08 Software or Data Integrity Failures",
              "Unsigned updates, unsafe deserialisation, untrusted CI/CD inputs.",
            ],
            [
              "A09 Security Logging and Alerting Failures",
              "Attacks that nobody sees because nothing is logged or nobody is alerted.",
            ],
            [
              "A10 Mishandling of Exceptional Conditions",
              "Errors that fail open, leak details, or leave the system in a bad state.",
            ],
          ],
        },
      ],
      links: [
        {
          label: "OWASP Top 10:2025",
          url: "https://owasp.org/Top10/2025/",
        },
        {
          label: "OWASP Cheat Sheet Series",
          url: "https://cheatsheetseries.owasp.org/",
        },
        {
          label: "OWASP ASVS",
          url: "https://owasp.org/www-project-application-security-verification-standard/",
        },
        {
          label: "OWASP Top 10 for LLM applications",
          url: "https://genai.owasp.org/llm-top-10/",
        },
      ],
      notes: [
        "Most breaches use a known weakness, not a clever one: missing authorization checks and misconfiguration top the list.",
        "Threat model new features in design review: what could go wrong, who could abuse it, what stops them.",
      ],
      troubleshooting: [
        [
          "A scanner reports many findings at once",
          "Triage by exploitability and exposure: internet-facing and authentication paths first. Fix the class of bug (a shared helper), not just the instance.",
        ],
        [
          "A user can see another user's data by changing an id in the URL",
          "Insecure direct object reference (A01). Scope every query by the current user or tenant on the server.",
        ],
      ],
      video: {
        id: "4YOpILi9Oxs",
        title: "7 Security risks you should never take as a developer",
        channel: "Fireship",
      },
      visual: {
        kind: "checks",
        caption: "Top 3 of the OWASP Top 10:2025 and a first check for each",
        title: "OWASP Top 10:2025 — quick self-check",
        status: "Review",
        rows: [
          {
            label: "A01 Broken Access Control",
            value: "every endpoint checks the owner",
            ok: true,
          },
          {
            label: "A02 Security Misconfiguration",
            value: "debug off, headers set",
            ok: true,
          },
          {
            label: "A03 Supply Chain Failures",
            value: "dependencies scanned and pinned",
            ok: true,
          },
        ],
      },
    },
    {
      id: "secure-coding",
      title: "Secure coding habits",
      tags: ["Input validation", "Auth", "Headers"],
      summary: "The everyday habits that prevent most vulnerabilities.",
      sections: [
        {
          heading: "In the code",
          items: [
            "**Validate input** at every boundary with a schema (Pydantic, Bean Validation, Zod); reject what you do not expect.",
            "**Parameterise queries**; never build SQL or shell commands by string concatenation.",
            "**Encode output** for its context. React, Vue and Django templates escape by default; avoid `dangerouslySetInnerHTML` and `v-html` with user data.",
            "**Authorise every request** on the server, including Server Functions and internal APIs. Hiding a button is not access control.",
            "Hash passwords with **Argon2id** or **bcrypt** (or better, use an identity provider with MFA).",
            "Return generic error messages to clients and log the details on the server.",
          ],
        },
        {
          heading: "In the browser",
          items: [
            "Send security headers: **Content-Security-Policy**, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, and a frame policy.",
            "Session cookies: `HttpOnly`, `Secure`, `SameSite=Lax` or `Strict`.",
            "Configure CORS with an explicit allow list; never reflect any origin with credentials.",
          ],
        },
        {
          heading: "With AI coding agents",
          items: [
            "Review agent-written code like any other contribution: same tests, same quality gate, same human approval.",
            "Treat text an agent reads (issues, web pages, files) as untrusted input that can carry prompt injection; give agents the least access they need.",
          ],
        },
      ],
      links: [
        {
          label: "Input validation cheat sheet",
          url: "https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html",
        },
        {
          label: "Password storage cheat sheet",
          url: "https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html",
        },
        {
          label: "Content-Security-Policy (MDN)",
          url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy",
        },
        {
          label: "HTTP headers cheat sheet",
          url: "https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html",
        },
      ],
      notes: [
        "Client-side validation is for user experience only. Validate again on the server.",
        "Log security events (failed logins, permission denials) but never passwords, tokens or full card numbers.",
        "Use the framework's built-in protections (CSRF tokens, template escaping) rather than writing your own.",
      ],
      troubleshooting: [
        [
          "CSP blocks your own scripts or styles after enabling it",
          "Start with `Content-Security-Policy-Report-Only`, read the reports, then allow the specific sources or use nonces. Avoid `unsafe-inline` for scripts.",
        ],
        [
          "Cookies not sent cross-site after hardening",
          "`SameSite=Strict` blocks them on cross-site navigation. Use `Lax` for session cookies unless you need cross-site posts, which need `None; Secure` and CSRF protection.",
        ],
      ],
      visual: {
        kind: "flow",
        caption: "Defence in depth for one request",
        steps: [
          {
            label: "TLS + headers",
            tone: "gate",
          },
          {
            label: "Authenticate",
            tone: "gate",
          },
          {
            label: "Authorize the object",
            tone: "gate",
          },
          {
            label: "Validate input",
            tone: "gate",
          },
          {
            label: "Parameterised query",
            tone: "ok",
          },
          {
            label: "Encode output",
            tone: "ok",
          },
        ],
      },
    },
    {
      id: "secrets",
      title: "Secrets management",
      tags: ["Secrets", "Rotation", "Scanning"],
      summary: "A leaked key is one of the fastest ways to lose a system. Keep secrets out of code and make them short-lived.",
      sections: [
        {
          heading: "Rules",
          items: [
            "Never commit secrets. Keep `.env` in `.gitignore` and commit a `.env.example` with placeholder values.",
            "Store secrets in a manager (AWS Secrets Manager, SSM Parameter Store, HashiCorp Vault) or your CI's encrypted secrets.",
            "Prefer **short-lived credentials** (OIDC federation, IAM roles) over long-lived keys; rotate anything long-lived.",
            "Turn on **secret scanning and push protection** in the repository, and run gitleaks or a similar scanner in CI.",
            "If a secret leaks: **revoke and rotate it first**, then clean history. Deleting the commit is not enough.",
          ],
        },
      ],
      links: [
        {
          label: "Secrets management cheat sheet",
          url: "https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html",
        },
        {
          label: "GitHub secret scanning",
          url: "https://docs.github.com/en/code-security/secret-scanning/about-secret-scanning",
        },
        {
          label: "AWS Secrets Manager",
          url: "https://docs.aws.amazon.com/secretsmanager/latest/userguide/intro.html",
        },
        {
          label: "gitleaks",
          url: "https://github.com/gitleaks/gitleaks",
        },
      ],
      notes: [
        "Bots scan public repositories for keys within minutes of a push. Treat any pushed secret as compromised.",
        "Different secrets per environment: a staging leak must not open production.",
      ],
      troubleshooting: [
        [
          "Push rejected by secret scanning",
          "Remove the secret from the commit (amend or rewrite the unpushed commits), move it to the secret store, and rotate it if it ever left your machine.",
        ],
        [
          "App cannot read the secret in AWS",
          "The task or pod role lacks `secretsmanager:GetSecretValue` (and `kms:Decrypt` for a customer key) on that secret.",
        ],
      ],
      visual: {
        kind: "terminal",
        caption: "Secrets stay out of the repository",
        lines: [
          "$ cat .gitignore",
          ".env",
          "$ cat .env.example",
          "DATABASE_URL=postgres://user:CHANGE_ME@localhost:5432/app",
          "$ gitleaks git .   # in CI too",
          "INF no leaks found",
        ],
      },
    },
    {
      id: "supply-chain",
      title: "Supply chain and pipeline security",
      tags: ["SCA", "SAST", "SBOM", "SLSA"],
      summary: "Your app is mostly other people's code, built by a pipeline. Both need protecting.",
      sections: [
        {
          heading: "Scan automatically",
          rows: [
            [
              "Dependencies (SCA)",
              "Dependabot or Renovate for updates; `npm audit`, `pip-audit` or OWASP Dependency-Check in CI.",
            ],
            ["Code (SAST)", "CodeQL, Semgrep or SonarQube security rules on every pull request."],
            [
              "Images",
              "Trivy or Grype on the built image; block critical vulnerabilities that have a fix.",
            ],
            [
              "Infrastructure as code",
              "Checkov or Trivy config scanning for Terraform, CloudFormation and Kubernetes manifests.",
            ],
          ],
        },
        {
          heading: "Harden the pipeline",
          items: [
            "Pin third-party actions to a full commit SHA and give `GITHUB_TOKEN` the least permissions (`permissions:` block).",
            "Never run untrusted pull request code with secrets available.",
            "Generate an **SBOM** for each release and sign images (Sigstore cosign); aim for SLSA build provenance.",
            "Commit lockfiles and install with `npm ci` or `--frozen-lockfile` so builds use exactly the reviewed versions.",
          ],
        },
      ],
      links: [
        {
          label: "SLSA",
          url: "https://slsa.dev/",
        },
        {
          label: "Security hardening for GitHub Actions",
          url: "https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions",
        },
        {
          label: "Dependabot",
          url: "https://docs.github.com/en/code-security/dependabot",
        },
        {
          label: "CodeQL",
          url: "https://codeql.github.com/docs/",
        },
        {
          label: "Trivy",
          url: "https://trivy.dev/",
        },
        {
          label: "Sigstore",
          url: "https://docs.sigstore.dev/",
        },
        {
          label: "OpenSSF Scorecard",
          url: "https://scorecard.dev/",
        },
      ],
      notes: [
        "Typosquatted and hijacked packages are common. Check new dependencies: maintainers, downloads, recent ownership changes.",
        "Lockfiles only help if CI installs from them (`npm ci`, `uv sync --locked`).",
      ],
      troubleshooting: [
        [
          "`npm audit` reports a vulnerability with no fix",
          "Check whether the vulnerable code path is reachable; use `overrides` to force a patched transitive version, or replace the package.",
        ],
        [
          "Dependabot opens too many PRs",
          "Group updates and schedule them weekly in `dependabot.yml`; auto-merge patch updates that pass CI.",
        ],
      ],
      visual: {
        kind: "flow",
        caption: "Securing what you ship",
        steps: [
          {
            label: "Pinned deps",
            tone: "ok",
          },
          {
            label: "SCA + SAST",
            tone: "gate",
          },
          {
            label: "Build in CI",
            note: "least-privilege token",
          },
          {
            label: "Image scan",
            tone: "gate",
          },
          {
            label: "SBOM + signature",
            tone: "ok",
          },
        ],
      },
    },
    {
      id: "cloud-security",
      title: "Cloud and container security",
      tags: ["IAM", "Kubernetes", "Network"],
      summary: "Least privilege, encryption everywhere, and an audit trail.",
      sections: [
        {
          heading: "AWS",
          items: [
            "Use IAM Identity Center for people and IAM roles for workloads; no long-lived access keys, MFA on every human account, the root user locked away.",
            "Grant least privilege and review it with IAM Access Analyzer.",
            "Turn on CloudTrail, GuardDuty and Security Hub; block public access on S3 at the account level.",
            "Encrypt data at rest with KMS and in transit with TLS; keep databases in private subnets.",
          ],
        },
        {
          heading: "Kubernetes and containers",
          items: [
            "Enforce the restricted **Pod Security Standard**, run as non-root, and drop Linux capabilities.",
            "Use **NetworkPolicies** to allow only the traffic a service needs.",
            "Use RBAC with least privilege; give workloads their own service accounts (IRSA or EKS Pod Identity on AWS).",
            "Use small base images (distroless, slim) and rebuild them often.",
          ],
        },
      ],
      links: [
        {
          label: "IAM security best practices",
          url: "https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html",
        },
        {
          label: "AWS security pillar",
          url: "https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/welcome.html",
        },
        {
          label: "Kubernetes security",
          url: "https://kubernetes.io/docs/concepts/security/",
        },
        {
          label: "Pod Security Standards",
          url: "https://kubernetes.io/docs/concepts/security/pod-security-standards/",
        },
        {
          label: "Docker security",
          url: "https://docs.docker.com/engine/security/",
        },
      ],
      notes: [
        "Wildcards (`\"Action\": \"*\"`, `\"Resource\": \"*\"`) in IAM policies are a red flag in review.",
        "Security groups: open only the ports you need, and never 0.0.0.0/0 to SSH or databases.",
      ],
      troubleshooting: [
        [
          "Pods are rejected after enforcing Pod Security",
          "The pod spec runs as root or allows privilege escalation. Set `runAsNonRoot`, drop capabilities and use a non-root image user.",
        ],
        [
          "Traffic blocked after adding a NetworkPolicy",
          "Once a policy selects a pod, everything not allowed is denied. Allow DNS (port 53) and the needed ingress and egress explicitly.",
        ],
      ],
      visual: {
        kind: "layers",
        caption: "Least privilege at every layer",
        layers: [
          {
            label: "People",
            items: ["SSO + MFA", "no root use"],
          },
          {
            label: "Workloads",
            items: ["IAM roles per service", "IRSA / Pod Identity"],
          },
          {
            label: "Network",
            items: ["private subnets", "security groups", "NetworkPolicies"],
          },
          {
            label: "Data",
            items: ["KMS at rest", "TLS in transit"],
          },
          {
            label: "Detect",
            items: ["CloudTrail", "GuardDuty", "Security Hub"],
          },
        ],
      },
    },
  ],
};
