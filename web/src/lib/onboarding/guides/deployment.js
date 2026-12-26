export default {
  docker: {
    useCases: [
      ['Same app everywhere', 'One image runs on your laptop, in CI and in production; "works on my machine" goes away.'],
      ['Local dependencies', '`docker compose up` starts PostgreSQL, Redis and the app together for development.'],
      ['Deploying to Kubernetes or ECS', 'They run images; your pipeline builds and pushes them.'],
    ],
    guide: [
      { title: 'Install and check', text: 'Install Docker Desktop (or Docker Engine on Linux).', code: 'docker version\ndocker run --rm hello-world' },
      { title: 'Write a Dockerfile (Python example)', code: 'FROM python:3.13-slim\nWORKDIR /app\nCOPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv\nCOPY pyproject.toml uv.lock ./\nRUN uv sync --locked --no-dev\nCOPY . .\nRUN useradd -r app && chown -R app /app\nUSER app\nEXPOSE 8000\nCMD ["uv", "run", "fastapi", "run", "main.py", "--port", "8000"]' },
      { title: 'Ignore what should not go in', code: '# .dockerignore\n.git\n.venv\nnode_modules\n.env\n__pycache__' },
      { title: 'Build, run, inspect', code: 'docker build -t orders-api:dev .\ndocker run --rm -p 8000:8000 --env-file .env orders-api:dev\ndocker ps\ndocker logs -f <container>\ndocker exec -it <container> sh' },
      { title: 'Compose the app with its database', code: '# compose.yml\nservices:\n  db:\n    image: postgres:17\n    environment: { POSTGRES_PASSWORD: dev }\n    healthcheck:\n      test: ["CMD", "pg_isready", "-U", "postgres"]\n      interval: 5s\n  api:\n    build: .\n    ports: ["8000:8000"]\n    environment:\n      DATABASE_URL: postgresql://postgres:dev@db:5432/postgres\n    depends_on:\n      db: { condition: service_healthy }' },
      { title: 'Scan the image', code: 'docker scout cves orders-api:dev   # or: trivy image orders-api:dev' },
    ],
    commands: [
      ['docker compose up --build -d', 'Build and start all services in the background.'],
      ['docker compose logs -f api', 'Follow one service\'s logs.'],
      ['docker image ls / docker history <image>', 'Image sizes and layers.'],
      ['docker system df / docker system prune', 'Disk usage / clean up unused data.'],
      ['docker buildx build --platform linux/amd64,linux/arm64 .', 'Multi-platform builds.'],
    ],
    libraries: [
      ['[Docker Hub](https://hub.docker.com/)', 'Official images; read each image\'s tags and docs page.'],
      ['[Dockerfile reference](https://docs.docker.com/reference/dockerfile/)', 'Every instruction.'],
      ['[Compose file reference](https://docs.docker.com/reference/compose-file/)', 'Every Compose key.'],
    ],
    verify: [
      'The container starts, passes its health check and serves a request.',
      '`docker exec <c> whoami` is not root.',
      'The image scan has no critical vulnerabilities with a fix available.',
    ],
    rootCause: [
      'Container exits: `docker logs <c>` and `docker inspect <c> --format "{{.State.ExitCode}}"`. Exit 137 means killed (often out of memory).',
      'Works locally, not in the container: open a shell in it (`docker exec -it <c> sh`) and check files, env variables and network names.',
    ],
    explain: [
      'What is the difference between an image and a container?',
      'Why copy the lockfile and install dependencies before copying the source?',
      'Why does `localhost` inside a container not reach your laptop or another container?',
    ],
    workshop: {
      title: 'Containerise the orders API',
      duration: '90 min',
      goal: 'Run your own service and its database with Compose.',
      prerequisites: ['Docker', 'The Python web or Spring Boot workshop project'],
      steps: [
        { title: 'Write the Dockerfile', text: 'Use the guide (for Spring Boot try `./mvnw spring-boot:build-image` instead and compare).' },
        { title: 'Compose it', text: 'Add `compose.yml` with the database and a health check.' },
        { title: 'Shrink it', text: 'Compare `docker image ls` sizes for `python:3.13` vs `python:3.13-slim`.' },
        { title: 'Break it', text: 'Set `DATABASE_URL` host to `localhost`. Read the error, explain why, fix it.' },
        { title: 'Scan it', text: 'Run Trivy or Docker Scout and fix one finding by updating the base image.' },
      ],
      checkpoints: ['`docker compose up` gives a working API', 'Runs as non-root', 'You can explain the localhost bug'],
    },
  },

  kubernetes: {
    useCases: [
      ['Running many services', 'Each service is a Deployment with its own scaling, rolling updates and health checks.'],
      ['Self-healing', 'A crashed pod is restarted; a failed node\'s pods are rescheduled elsewhere.'],
      ['Traffic spikes', 'The HorizontalPodAutoscaler adds pods when CPU rises.'],
    ],
    guide: [
      { title: 'Create a local cluster', text: 'kind runs Kubernetes inside Docker.', code: 'brew install kind kubectl   # or download from kind.sigs.k8s.io and kubernetes.io\nkind create cluster --name dev\nkubectl get nodes' },
      { title: 'Load your image into the cluster', code: 'docker build -t orders-api:dev .\nkind load docker-image orders-api:dev --name dev' },
      { title: 'Write the Deployment and Service', code: '# k8s/api.yaml\napiVersion: apps/v1\nkind: Deployment\nmetadata: { name: api }\nspec:\n  replicas: 2\n  selector: { matchLabels: { app: api } }\n  template:\n    metadata: { labels: { app: api } }\n    spec:\n      containers:\n        - name: api\n          image: orders-api:dev\n          ports: [{ containerPort: 8000 }]\n          env:\n            - name: DATABASE_URL\n              valueFrom: { secretKeyRef: { name: api-secrets, key: database-url } }\n          readinessProbe: { httpGet: { path: /health/ready, port: 8000 } }\n          livenessProbe: { httpGet: { path: /health/live, port: 8000 } }\n          resources:\n            requests: { cpu: 100m, memory: 128Mi }\n            limits: { memory: 256Mi }\n---\napiVersion: v1\nkind: Service\nmetadata: { name: api }\nspec:\n  selector: { app: api }\n  ports: [{ port: 80, targetPort: 8000 }]' },
      { title: 'Create the secret and apply', code: 'kubectl create secret generic api-secrets --from-literal=database-url=postgresql://...\nkubectl apply -f k8s/\nkubectl get pods -w' },
      { title: 'Reach it', code: 'kubectl port-forward svc/api 8080:80\ncurl localhost:8080/health/ready' },
      { title: 'Package it with Helm (next step)', code: 'helm create api-chart\nhelm install api ./api-chart\nhelm upgrade api ./api-chart --set image.tag=3f2c1ab' },
    ],
    commands: [
      ['kubectl get pods -o wide', 'Pods, status, node and IP.'],
      ['kubectl describe pod <pod>', 'Events: scheduling, image pulls, probe failures.'],
      ['kubectl logs <pod> [-c container] [--previous]', 'Logs, including the crashed run.'],
      ['kubectl exec -it <pod> -- sh', 'Shell inside a container.'],
      ['kubectl get events --sort-by=.lastTimestamp', 'Recent cluster events.'],
      ['kubectl rollout restart deployment/api', 'Restart pods (for example after a secret change).'],
    ],
    libraries: [
      ['[Kubernetes docs: tasks](https://kubernetes.io/docs/tasks/)', 'How-to guides for common jobs.'],
      ['[kubectl quick reference](https://kubernetes.io/docs/reference/kubectl/quick-reference/)', 'Every-day commands.'],
      ['[Artifact Hub](https://artifacthub.io/)', 'Find Helm charts.'],
      ['[kind](https://kind.sigs.k8s.io/)', 'Local clusters.'],
    ],
    verify: [
      'All pods are Ready and stay Ready for several minutes (no restarts).',
      'Deleting a pod (`kubectl delete pod <pod>`) causes a replacement with no failed requests.',
      'A rolling update with a bad image does not take the service down.',
    ],
    rootCause: [
      'Always start with `kubectl describe pod` (events) and `kubectl logs --previous` (why the last run died). Most problems are named there.',
      'Service not reachable: `kubectl get endpoints api`. Empty means the selector does not match pod labels or pods are not ready.',
    ],
    explain: [
      'What is the difference between a Pod, a Deployment and a Service?',
      'What is the difference between readiness and liveness, and what goes wrong if they are the same check?',
      'Why set requests and limits?',
    ],
    workshop: {
      title: 'Deploy, break and heal on kind',
      duration: '2 hours',
      goal: 'Deploy your service and practise the debugging commands on real failures.',
      prerequisites: ['Docker', 'kind and kubectl', 'The Docker workshop image'],
      steps: [
        { title: 'Deploy', text: 'Follow the guide until the health check answers through port-forward.' },
        { title: 'Failure 1: bad image', text: 'Set the image tag to one that does not exist. Diagnose with `describe` (ImagePullBackOff).' },
        { title: 'Failure 2: crash', text: 'Remove the secret. Diagnose with `logs --previous` (CrashLoopBackOff).' },
        { title: 'Failure 3: out of memory', text: 'Set the memory limit to 16Mi. Diagnose OOMKilled in `describe`.' },
        { title: 'Failure 4: no endpoints', text: 'Change the Service selector to `app: apii`. Diagnose with `get endpoints`.' },
        { title: 'Heal', text: 'Fix each, and write one line per failure: symptom, command that showed it, cause.' },
      ],
      checkpoints: ['You diagnosed all four without searching the web', 'Your notes have one line per failure'],
    },
  },

  aws: {
    useCases: [
      ['A containerised API', 'Image in ECR, running on ECS Fargate behind an Application Load Balancer, data in RDS PostgreSQL.'],
      ['A static frontend', 'Built files in S3, served through CloudFront with an ACM certificate.'],
      ['Event-driven jobs', 'Lambda functions triggered by S3 uploads, SQS messages or EventBridge schedules.'],
    ],
    guide: [
      { title: 'Install and sign in to the CLI', text: 'Use IAM Identity Center (SSO), not access keys.', code: 'aws --version\naws configure sso\naws sts get-caller-identity --profile dev' },
      { title: 'Push an image to ECR', code: 'aws ecr create-repository --repository-name orders-api --profile dev\naws ecr get-login-password --profile dev | docker login --username AWS --password-stdin <account>.dkr.ecr.<region>.amazonaws.com\ndocker tag orders-api:dev <account>.dkr.ecr.<region>.amazonaws.com/orders-api:3f2c1ab\ndocker push <account>.dkr.ecr.<region>.amazonaws.com/orders-api:3f2c1ab' },
      { title: 'Describe infrastructure as code', text: 'Use CDK, CloudFormation or Terraform so every change is reviewed in a pull request.', code: 'npx aws-cdk init app --language typescript\nnpx cdk diff    # what will change\nnpx cdk deploy' },
      { title: 'Deploy from CI with OIDC', text: 'Create an IAM role that trusts GitHub\'s OIDC provider for your repository and environment, then in the workflow:', code: 'permissions: { id-token: write, contents: read }\nsteps:\n  - uses: aws-actions/configure-aws-credentials@v4\n    with:\n      role-to-assume: arn:aws:iam::<account>:role/deploy-orders\n      aws-region: ap-southeast-1' },
      { title: 'Watch it run', code: 'aws logs tail /ecs/orders-api --follow --profile dev\naws ecs describe-services --cluster main --services orders-api --profile dev' },
      { title: 'Set a budget', text: 'Billing > Budgets > Create budget with an email alert at 80%. Do this before you create anything else.' },
    ],
    commands: [
      ['aws sts get-caller-identity', 'Who am I? First command when anything is denied.'],
      ['aws logs tail <group> --follow', 'Stream CloudWatch logs.'],
      ['aws ecs update-service --force-new-deployment ...', 'Restart an ECS service with the same task definition.'],
      ['cdk diff / terraform plan', 'Preview infrastructure changes before applying.'],
    ],
    libraries: [
      ['[AWS documentation](https://docs.aws.amazon.com/)', 'Every service\'s developer guide and API reference.'],
      ['[AWS CLI command reference](https://awscli.amazonaws.com/v2/documentation/api/latest/index.html)', 'Every CLI command.'],
      ['[Construct Hub](https://constructs.dev/)', 'CDK constructs.'],
      ['[Terraform AWS provider](https://registry.terraform.io/providers/hashicorp/aws/latest/docs)', 'Every resource.'],
    ],
    verify: [
      'The service is healthy behind the load balancer (target group targets healthy).',
      '`cdk diff` or `terraform plan` shows no drift after deploy.',
      'Budget alert exists; resources are tagged with owner and environment.',
    ],
    rootCause: [
      'AccessDenied: run `aws sts get-caller-identity`, then check the role\'s policies, permission boundaries and SCPs; CloudTrail shows the exact denied action.',
      'Unhealthy targets: check the target group health check path and port, the security group rules, and the container logs.',
    ],
    explain: [
      'When would you choose ECS Fargate, EKS or Lambda?',
      'Why use OIDC roles instead of access keys in CI?',
      'What does a security group do?',
    ],
    workshop: {
      title: 'Static site on S3 + CloudFront with CDK (sandbox account)',
      duration: '2 hours',
      goal: 'Deploy something real to AWS as code, and clean it up.',
      prerequisites: ['A sandbox AWS account from your team', 'Node.js', 'The Vite workshop build'],
      steps: [
        { title: 'Init CDK', code: 'mkdir site-infra && cd site-infra\nnpx aws-cdk init app --language typescript\nnpx cdk bootstrap --profile sandbox' },
        { title: 'Define the stack', text: 'An S3 bucket (block public access), a CloudFront distribution with Origin Access Control, and a `BucketDeployment` of your `dist/` folder.' },
        { title: 'Deploy', code: 'npx cdk diff --profile sandbox\nnpx cdk deploy --profile sandbox' },
        { title: 'Verify', text: 'Open the CloudFront URL; confirm the S3 URL itself is not publicly readable.' },
        { title: 'Destroy', code: 'npx cdk destroy --profile sandbox' },
      ],
      checkpoints: ['Site served only through CloudFront', 'Everything destroyed afterwards'],
    },
  },
};
