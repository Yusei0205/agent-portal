export default {
  owasp: {
    useCases: [
      ['Code review', 'Use the Top 10 as a checklist on every pull request that touches auth, input handling or data access.'],
      ['Design review', 'Threat-model a new feature against each category before building it (A06 Insecure Design).'],
      ['Security testing', 'Run OWASP ZAP against staging in the pipeline to find common issues automatically.'],
    ],
    guide: [
      { title: 'A01 Broken Access Control: check ownership on the server', code: '# vulnerable: any signed-in user can read any order by changing the id\n@app.get("/orders/{order_id}")\ndef read(order_id: int, user = Depends(current_user)):\n    return db.get(Order, order_id)\n\n# fixed: scope the query to the current user\n@app.get("/orders/{order_id}")\ndef read(order_id: int, user = Depends(current_user)):\n    order = db.scalar(select(Order).where(Order.id == order_id, Order.owner_id == user.id))\n    if order is None:\n        raise HTTPException(404)\n    return order' },
      { title: 'A05 Injection: parameterise queries', code: '// vulnerable\nString sql = "SELECT * FROM users WHERE email = \'" + email + "\'";\n// fixed\nPreparedStatement ps = conn.prepareStatement("SELECT * FROM users WHERE email = ?");\nps.setString(1, email);' },
      { title: 'A05 Injection (XSS): never inject HTML', code: '// vulnerable\n<div dangerouslySetInnerHTML={{ __html: comment.body }} />\n// fixed: React escapes text by default\n<div>{comment.body}</div>' },
      { title: 'A02 Misconfiguration: check headers and debug', code: 'curl -sI https://staging.example.com | grep -iE "content-security-policy|strict-transport|x-content-type"' },
      { title: 'A03 Supply chain: audit dependencies', code: 'npm audit --omit=dev\nuv run pip-audit\n./mvnw org.owasp:dependency-check-maven:check' },
      { title: 'Scan the running app', code: 'docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t https://staging.example.com' },
    ],
    commands: [
      ['zap-baseline.py -t <url>', 'Passive OWASP ZAP scan: headers, cookies, common issues.'],
      ['npm audit / pip-audit / dependency-check', 'Known vulnerable dependencies.'],
      ['semgrep --config auto .', 'Static analysis for common vulnerable patterns.'],
    ],
    libraries: [
      ['[OWASP Top 10:2025](https://owasp.org/Top10/2025/)', 'Each category with examples and prevention.'],
      ['[OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/)', 'How to do authentication, sessions, input validation, etc. correctly.'],
      ['[OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/)', 'A detailed checklist for verifying security requirements.'],
      ['[PortSwigger Web Security Academy](https://portswigger.net/web-security)', 'Free labs for every vulnerability class.'],
    ],
    verify: [
      'Tests prove user A cannot read or change user B\'s data (one per endpoint with an id).',
      'ZAP baseline scan has no high findings on staging.',
      'No string-built SQL or `dangerouslySetInnerHTML`/`v-html` with user data in the diff.',
    ],
    rootCause: [
      'For a reported vulnerability, reproduce it with the exact request (Burp or curl), find the missing check in code, fix the class of bug (a shared helper or middleware), and add a regression test.',
    ],
    explain: [
      'Why is broken access control number one, and why can\'t the frontend prevent it?',
      'Why do parameterised queries stop SQL injection?',
      'What is the difference between authentication and authorization?',
    ],
    workshop: {
      title: 'Hack the Juice Shop',
      duration: '2-3 hours',
      goal: 'Exploit real OWASP Top 10 bugs in a safe, deliberately vulnerable app, then explain the fix.',
      prerequisites: ['Docker', 'A browser with DevTools'],
      steps: [
        { title: 'Start OWASP Juice Shop locally', code: 'docker run --rm -p 3000:3000 bkimminich/juice-shop\n# open http://localhost:3000 and find the Score Board' },
        { title: 'Injection', text: 'Log in as the admin using SQL injection in the login form. Explain the query the server must be building.' },
        { title: 'Broken access control', text: 'View another user\'s basket by changing an id in a request (DevTools Network, or Burp Suite Community).' },
        { title: 'XSS', text: 'Find a DOM XSS in the search box.' },
        { title: 'Write the fixes', text: 'For each challenge, write the vulnerable code you think exists and the fixed version, as in the guide above.' },
      ],
      checkpoints: ['Three challenges solved', 'A one-paragraph fix explanation for each'],
      stretch: ['Run the ZAP baseline scan against your local Juice Shop and compare with what you found by hand.'],
    },
  },

  'secure-coding': {
    useCases: [
      ['A login endpoint', 'Rate limiting, generic error messages, password hashing with Argon2id or bcrypt, MFA through the identity provider.'],
      ['A file upload', 'Check size and type on the server, store outside the web root with a random name, scan if needed, never trust the file name.'],
      ['Rendering user content', 'Escape by default; if HTML is required, sanitise with an allow list (DOMPurify) and set a CSP.'],
    ],
    guide: [
      { title: 'Validate input at the boundary', code: '# Python / Pydantic\nclass Signup(BaseModel):\n    email: EmailStr\n    age: int = Field(ge=13, le=120)\n\n// TypeScript / Zod\nconst Signup = z.object({ email: z.string().email(), age: z.number().int().min(13).max(120) });\nconst data = Signup.parse(await req.json());' },
      { title: 'Hash passwords properly', code: '# Python\nfrom argon2 import PasswordHasher\nph = PasswordHasher()\nhash = ph.hash(password)\nph.verify(hash, attempt)\n\n// Java / Spring Security\nPasswordEncoder enc = PasswordEncoderFactories.createDelegatingPasswordEncoder();' },
      { title: 'Set security headers', code: 'Content-Security-Policy: default-src \'self\'; script-src \'self\'; object-src \'none\'; frame-ancestors \'none\'\nStrict-Transport-Security: max-age=31536000; includeSubDomains\nX-Content-Type-Options: nosniff\nReferrer-Policy: strict-origin-when-cross-origin' },
      { title: 'Secure cookies', code: 'Set-Cookie: session=...; HttpOnly; Secure; SameSite=Lax; Path=/' },
      { title: 'Handle errors safely', text: 'Return a generic message and a request id to the client; log the stack trace on the server. Fail closed: if a permission check errors, deny.' },
    ],
    commands: [
      ['curl -sI <url>', 'Check response headers.'],
      ['semgrep --config p/owasp-top-ten .', 'Static analysis with OWASP rules.'],
    ],
    libraries: [
      ['[OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/)', 'Authentication, session management, file upload, input validation.'],
      ['[MDN: HTTP security](https://developer.mozilla.org/en-US/docs/Web/Security)', 'Headers, cookies, CORS, CSP.'],
      ['[securityheaders.com](https://securityheaders.com/)', 'Grade a site\'s headers.'],
    ],
    verify: [
      'Tests send invalid input to each new endpoint and expect 400/422.',
      'Headers present on every HTML response; cookies have HttpOnly, Secure, SameSite.',
      'Error responses contain no stack traces or SQL.',
    ],
    rootCause: [
      'When a security bug is found, ask which layer should have stopped it (validation, authorization, encoding, configuration) and add the control there, not only at the point of the bug.',
    ],
    explain: [
      'Why hash passwords instead of encrypting them?',
      'What does CSP protect against, and why is `unsafe-inline` risky?',
      'What does "fail closed" mean?',
    ],
    workshop: {
      title: 'Harden a small API',
      duration: '90 min',
      goal: 'Add validation, authorization, headers and safe errors to an existing service.',
      prerequisites: ['The Python web or Spring Boot workshop project'],
      steps: [
        { title: 'Validation', text: 'Add limits to every field; write tests for invalid input.' },
        { title: 'Ownership', text: 'Add an owner to orders and enforce it on read, update and delete; test with two users.' },
        { title: 'Headers', text: 'Add security headers middleware and check them with curl.' },
        { title: 'Errors', text: 'Make unhandled errors return a generic body with a request id.' },
      ],
      checkpoints: ['Two-user access test passes', 'No stack trace reaches the client'],
    },
  },

  secrets: {
    useCases: [
      ['Database password for a service', 'Stored in AWS Secrets Manager, read at start-up by the service\'s IAM role, rotated automatically.'],
      ['CI deploying to AWS', 'OIDC role assumption: no stored keys at all.'],
      ['Local development', '`.env` file (gitignored) with dev-only values, documented in `.env.example`.'],
    ],
    guide: [
      { title: 'Keep secrets out of Git', code: 'echo ".env" >> .gitignore\ncp .env .env.example   # then replace every value with a placeholder' },
      { title: 'Scan before you push', code: 'gitleaks git .        # scan history\ngitleaks dir .        # scan the working tree' },
      { title: 'Turn on push protection', text: 'GitHub: Settings > Code security > Secret scanning and Push protection. A push containing a known secret format is blocked.' },
      { title: 'Read secrets at run time', code: '# AWS CLI\naws secretsmanager get-secret-value --secret-id orders/db --query SecretString --output text\n\n# Python (boto3)\nsecret = boto3.client("secretsmanager").get_secret_value(SecretId="orders/db")["SecretString"]' },
      { title: 'If a secret leaks', text: '1) Revoke or rotate it immediately. 2) Check logs for use. 3) Remove it from code and history. 4) Tell security. In that order.' },
    ],
    commands: [
      ['gitleaks git . / gitleaks dir .', 'Find secrets in history / files.'],
      ['git log -p -S "AKIA"', 'Find commits that added or removed a string.'],
      ['aws secretsmanager rotate-secret --secret-id <id>', 'Trigger rotation.'],
    ],
    libraries: [
      ['[gitleaks](https://github.com/gitleaks/gitleaks)', 'Secret scanner.'],
      ['[GitHub secret scanning](https://docs.github.com/en/code-security/secret-scanning/about-secret-scanning)', 'Detection and push protection.'],
      ['[AWS Secrets Manager](https://docs.aws.amazon.com/secretsmanager/latest/userguide/intro.html)', 'Storage and rotation.'],
    ],
    verify: [
      'gitleaks finds nothing in the repository.',
      'The app starts with secrets only from the environment or secret store.',
    ],
    rootCause: [
      'For a leak, find how it got there (copied config, debug log, test fixture) and close that path: a pre-commit hook, a log filter, fake values in fixtures.',
    ],
    explain: [
      'Why is deleting a commit not enough after pushing a secret?',
      'Why are short-lived credentials safer than long-lived keys?',
    ],
    workshop: {
      title: 'Leak and recover (safely)',
      duration: '30 min',
      goal: 'Practise the leak response on a throwaway repo.',
      steps: [
        { title: 'Create a fake leak', text: 'In a new local repo, commit a file with a fake key such as `AWS_SECRET_ACCESS_KEY=FAKEexampleKEY123`.' },
        { title: 'Detect it', code: 'gitleaks git . -v' },
        { title: 'Respond in order', text: 'Write down: rotate, check usage, remove, rewrite history (`git filter-repo`), add a pre-commit hook.' },
        { title: 'Prevent it', text: 'Add gitleaks as a pre-commit hook and try to commit the key again.' },
      ],
      checkpoints: ['The hook blocks the commit', 'You can state the response order and why'],
    },
  },

  'supply-chain': {
    useCases: [
      ['Weekly dependency updates', 'Dependabot or Renovate opens grouped pull requests; CI tests them; patches auto-merge.'],
      ['A new critical CVE', 'The SBOM tells you in minutes which services contain the vulnerable package.'],
      ['Trusting what you deploy', 'Signed images and build provenance prove the image came from your pipeline.'],
    ],
    guide: [
      { title: 'Turn on Dependabot', code: '# .github/dependabot.yml\nversion: 2\nupdates:\n  - package-ecosystem: npm\n    directory: /\n    schedule: { interval: weekly }\n    groups:\n      minor-and-patch: { update-types: [minor, patch] }' },
      { title: 'Audit in CI', code: 'npm audit --omit=dev --audit-level=high\nuv run pip-audit\ntrivy fs --severity HIGH,CRITICAL .' },
      { title: 'Pin actions and limit the token', code: 'permissions:\n  contents: read\nsteps:\n  - uses: actions/checkout@<full-commit-sha>   # v4.x' },
      { title: 'Generate an SBOM and scan the image', code: 'trivy image --format cyclonedx -o sbom.json registry/api:3f2c1ab\ntrivy image --severity HIGH,CRITICAL registry/api:3f2c1ab' },
      { title: 'Sign the image', code: 'cosign sign registry/api@sha256:<digest>\ncosign verify registry/api@sha256:<digest> --certificate-identity-regexp ... --certificate-oidc-issuer https://token.actions.githubusercontent.com' },
    ],
    commands: [
      ['npm audit fix', 'Apply compatible fixes.'],
      ['npm ls <pkg> / uv tree / ./mvnw dependency:tree', 'Why a package is installed.'],
      ['trivy image / trivy fs', 'Scan images and folders.'],
    ],
    libraries: [
      ['[GitHub Advisory Database](https://github.com/advisories)', 'Search vulnerabilities by package.'],
      ['[OSV.dev](https://osv.dev/)', 'Open vulnerability database across ecosystems.'],
      ['[SLSA](https://slsa.dev/)', 'Levels of build integrity.'],
      ['[Sigstore](https://docs.sigstore.dev/)', 'Keyless signing.'],
    ],
    verify: [
      'CI fails on high or critical advisories without an accepted reason.',
      'Every third-party action is pinned to a SHA.',
    ],
    rootCause: [
      'For a vulnerable transitive dependency, trace who pulls it in (`npm ls`), upgrade that parent first, and use overrides only as a documented stop-gap.',
    ],
    explain: [
      'What is a transitive dependency, and why can it hurt you?',
      'Why pin an action to a commit SHA rather than a tag?',
      'What is an SBOM used for?',
    ],
    workshop: {
      title: 'Find and fix a vulnerable dependency',
      duration: '45 min',
      goal: 'Use audit tools end to end.',
      steps: [
        { title: 'Install an old version', code: 'mkdir vuln-lab && cd vuln-lab && npm init -y\nnpm install lodash@4.17.15' },
        { title: 'Audit', code: 'npm audit' },
        { title: 'Read the advisory', text: 'Open the GHSA link: what is the issue, which versions, is your usage affected?' },
        { title: 'Fix and confirm', code: 'npm audit fix\nnpm audit' },
      ],
      checkpoints: ['Audit is clean', 'You can explain the advisory in two sentences'],
    },
  },

  'cloud-security': {
    useCases: [
      ['A service reading one S3 bucket', 'Its role allows `s3:GetObject` on that bucket\'s ARN only.'],
      ['A database', 'Private subnets, security group allowing only the app\'s security group, encryption at rest with KMS.'],
      ['Detecting attacks', 'GuardDuty alerts on unusual API calls; CloudTrail shows who did what.'],
    ],
    guide: [
      { title: 'Write a least-privilege policy', code: '{\n  "Version": "2012-10-17",\n  "Statement": [{\n    "Effect": "Allow",\n    "Action": ["s3:GetObject"],\n    "Resource": "arn:aws:s3:::orders-invoices/*"\n  }]\n}' },
      { title: 'Check what is public', code: 'aws s3api get-public-access-block --bucket orders-invoices\naws accessanalyzer list-findings --analyzer-arn <arn>' },
      { title: 'Lock down pods', code: 'securityContext:\n  runAsNonRoot: true\n  allowPrivilegeEscalation: false\n  readOnlyRootFilesystem: true\n  capabilities: { drop: ["ALL"] }' },
      { title: 'Enforce Pod Security on a namespace', code: 'kubectl label namespace orders pod-security.kubernetes.io/enforce=restricted' },
      { title: 'Default-deny network policy', code: 'apiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata: { name: default-deny, namespace: orders }\nspec:\n  podSelector: {}\n  policyTypes: [Ingress, Egress]' },
    ],
    commands: [
      ['aws iam simulate-principal-policy ...', 'Test what a role can do.'],
      ['trivy config .', 'Scan Terraform, CloudFormation and Kubernetes YAML for misconfiguration.'],
      ['kubectl auth can-i --list --as system:serviceaccount:orders:api', 'What a service account may do.'],
    ],
    libraries: [
      ['[IAM best practices](https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html)', 'The rules for identities and policies.'],
      ['[AWS Security Hub controls](https://docs.aws.amazon.com/securityhub/latest/userguide/securityhub-controls-reference.html)', 'Automated checks and their fixes.'],
      ['[Kubernetes security checklist](https://kubernetes.io/docs/concepts/security/security-checklist/)', 'Cluster and workload hardening.'],
    ],
    verify: [
      '`trivy config` reports no high findings on your IaC.',
      'Pods start in a namespace with `restricted` enforcement.',
      'IAM Access Analyzer shows no unintended public or cross-account access.',
    ],
    rootCause: [
      'For an over-broad permission, use CloudTrail or IAM Access Advisor to see which actions are actually used, and remove the rest.',
    ],
    explain: [
      'What is least privilege, and how do you find the minimum permissions?',
      'Why run containers as non-root with a read-only file system?',
    ],
    workshop: {
      title: 'Harden a namespace',
      duration: '60 min',
      goal: 'Apply Pod Security and NetworkPolicies on the local kind cluster.',
      prerequisites: ['The Kubernetes workshop cluster'],
      steps: [
        { title: 'Enforce restricted', text: 'Label the namespace and try deploying a pod that runs as root; read the rejection.' },
        { title: 'Fix the pod', text: 'Add the securityContext from the guide until it is admitted.' },
        { title: 'Default deny', text: 'Apply the default-deny NetworkPolicy and see the app lose access (kind needs a CNI that enforces policies, such as Calico; note what happens if it does not).' },
        { title: 'Allow only what is needed', text: 'Add policies for DNS and app-to-database traffic.' },
      ],
      checkpoints: ['A root pod is rejected', 'You can explain each securityContext field'],
    },
  },
};
