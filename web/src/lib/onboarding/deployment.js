export default {
  id: 'deployment',
  label: 'Deployment',
  icon: 'cloud',
  summary: 'Packaging and running services: Docker images, Kubernetes, and AWS.',
  modules: [
    {
      id: "docker",
      title: "Docker",
      tags: ["Dockerfile", "Multi-stage", "Compose"],
      summary: "Package the app and everything it needs into an image that runs the same on a laptop, in CI and in production.",
      sections: [
        {
          heading: "Write good images",
          items: [
            "**Multi-stage builds**: compile in a full SDK image, copy only the result into a small runtime image.",
            "Pin a specific base image tag (or digest) and rebuild regularly to pick up security patches.",
            "Order layers from least to most often changed: dependencies first, then source, to make the cache work.",
            "Add a `.dockerignore` (`node_modules`, `.git`, `.env`) so secrets and junk never enter the build context.",
            "Run as a **non-root user**, and never bake secrets into an image or a build argument.",
          ],
        },
        {
          heading: "Locally",
          items: [
            "**Docker Compose** (`compose.yml`) starts the app with its database and other services: `docker compose up --build`.",
            "Use health checks in Compose so services wait for the database to be ready.",
          ],
        },
      ],
      code: {
        label: "Multi-stage Dockerfile (Node)",
        text: `FROM node:22-slim AS build
  WORKDIR /app
  COPY package*.json ./
  RUN npm ci
  COPY . .
  RUN npm run build
  
  FROM node:22-slim
  WORKDIR /app
  ENV NODE_ENV=production
  COPY --from=build /app/package*.json ./
  RUN npm ci --omit=dev
  COPY --from=build /app/dist ./dist
  USER node
  EXPOSE 3000
  CMD ["node", "dist/server.js"]`,
      },
      links: [
        {
          label: "Docker get started",
          url: "https://docs.docker.com/get-started/",
        },
        {
          label: "Building best practices",
          url: "https://docs.docker.com/build/building/best-practices/",
        },
        {
          label: "Multi-stage builds",
          url: "https://docs.docker.com/build/building/multi-stage/",
        },
        {
          label: "Docker Compose",
          url: "https://docs.docker.com/compose/",
        },
      ],
      notes: [
        "`latest` is not a version. Tag images with the commit SHA (and a release version) so you know what runs where.",
        "Each `RUN` line is a layer: deleting a file in a later layer does not remove it from the image.",
        "Containers should log to stdout/stderr; the platform collects the logs.",
      ],
      troubleshooting: [
        [
          "Container exits immediately",
          "Read `docker logs <id>`. The main process ended or crashed; the `CMD` must run in the foreground.",
        ],
        [
          "\"exec format error\"",
          "The image was built for another CPU (arm64 on a Mac, amd64 on the server). Build with `--platform linux/amd64` or a multi-platform build.",
        ],
        [
          "Can't connect to the database from the app container",
          "Inside Compose use the service name (`db:5432`), not `localhost`.",
        ],
        [
          "Builds are slow",
          "Copy the lockfile and install dependencies before copying the source, so the dependency layer stays cached.",
        ],
      ],
      video: {
        id: "Gjnup-PuquQ",
        title: "Docker in 100 Seconds",
        channel: "Fireship",
      },
      visual: {
        kind: "flow",
        caption: "Dockerfile → image → container",
        steps: [
          {
            label: "Dockerfile",
            note: "recipe",
          },
          {
            label: "docker build",
            note: "layers, cached",
          },
          {
            label: "Image",
            note: "tagged :3f2c1ab, pushed to ECR",
          },
          {
            label: "Container",
            note: "a running instance",
            tone: "ok",
          },
        ],
      },
    },
    {
      id: "kubernetes",
      title: "Kubernetes",
      tags: ["Deployments", "Services", "Probes", "Helm"],
      summary: "Kubernetes runs containers across a cluster, keeps the desired number running, and rolls out new versions.",
      sections: [
        {
          heading: "The objects you use every day",
          rows: [
            ["Pod", "One or more containers scheduled together. You rarely create pods directly."],
            ["Deployment", "Keeps N replicas of a pod template running and does rolling updates."],
            ["Service", "A stable name and virtual IP in front of a set of pods."],
            [
              "Ingress / Gateway API",
              "Routes HTTP(S) traffic from outside to Services. The Gateway API is the newer, more expressive option.",
            ],
            [
              "ConfigMap / Secret",
              "Configuration and sensitive values injected as environment variables or files.",
            ],
            [
              "HorizontalPodAutoscaler",
              "Adds or removes replicas based on CPU, memory or custom metrics.",
            ],
          ],
        },
        {
          heading: "Production checklist",
          items: [
            "Set **resource requests and limits** on every container.",
            "Define **readiness, liveness and startup probes** so traffic only reaches ready pods and stuck ones restart.",
            "Run at least two replicas and add a **PodDisruptionBudget**.",
            "Apply the **restricted Pod Security Standard**: non-root, read-only root filesystem, no privilege escalation.",
            "Package manifests with **Helm** or **Kustomize**, and deploy them through the pipeline or GitOps, not with `kubectl apply` from a laptop.",
          ],
        },
      ],
      code: {
        label: "A Deployment with probes and limits",
        text: `apiVersion: apps/v1
  kind: Deployment
  metadata: { name: api }
  spec:
    replicas: 2
    selector: { matchLabels: { app: api } }
    template:
      metadata: { labels: { app: api } }
      spec:
        containers:
          - name: api
            image: 123456789012.dkr.ecr.ap-southeast-1.amazonaws.com/api:3f2c1ab
            ports: [{ containerPort: 8080 }]
            resources:
              requests: { cpu: 250m, memory: 256Mi }
              limits: { memory: 512Mi }
            readinessProbe: { httpGet: { path: /health/ready, port: 8080 } }
            livenessProbe: { httpGet: { path: /health/live, port: 8080 } }
            securityContext: { runAsNonRoot: true, allowPrivilegeEscalation: false }`,
      },
      links: [
        {
          label: "Kubernetes concepts",
          url: "https://kubernetes.io/docs/concepts/",
        },
        {
          label: "Probes",
          url: "https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/",
        },
        {
          label: "Resource management",
          url: "https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/",
        },
        {
          label: "Gateway API",
          url: "https://gateway-api.sigs.k8s.io/",
        },
        {
          label: "Helm docs",
          url: "https://helm.sh/docs/",
        },
        {
          label: "Kubernetes releases",
          url: "https://kubernetes.io/releases/",
        },
      ],
      notes: [
        "A liveness probe that checks the database restarts every pod when the database blips. Liveness checks the process only; readiness checks dependencies.",
        "Without a memory limit one pod can starve a node; without requests the scheduler cannot place pods well.",
        "Secrets are only base64-encoded by default. Enable encryption at rest and restrict who can read them, or use an external secret store.",
      ],
      troubleshooting: [
        [
          "`CrashLoopBackOff`",
          "`kubectl logs <pod> --previous` shows why the last run died; `kubectl describe pod` shows probe failures and exit codes.",
        ],
        [
          "`ImagePullBackOff`",
          "Wrong image name or tag, or the node cannot authenticate to the registry. Check the event in `kubectl describe pod`.",
        ],
        [
          "`OOMKilled`",
          "The container exceeded its memory limit. Raise the limit or fix the leak; set the runtime heap (JVM `-XX:MaxRAMPercentage`) below the limit.",
        ],
        [
          "Pod stuck in `Pending`",
          "No node has enough requested CPU/memory, or a volume or node selector cannot be satisfied. Read the events.",
        ],
        [
          "Service returns no endpoints",
          "The Service selector does not match the pod labels, or pods are not ready.",
        ],
      ],
      video: {
        id: "PziYflu8cB8",
        title: "Kubernetes Explained in 100 Seconds",
        channel: "Fireship",
      },
      visual: {
        kind: "flow",
        caption: "How traffic reaches a pod",
        steps: [
          {
            label: "Ingress / Gateway",
            note: "host + path rules",
          },
          {
            label: "Service",
            note: "stable name, load balances",
          },
          {
            label: "Deployment",
            note: "ReplicaSet keeps N pods",
          },
          {
            label: "Pods",
            note: "ready ones receive traffic",
            tone: "ok",
          },
        ],
      },
    },
    {
      id: "aws",
      title: "AWS",
      tags: ["ECR", "ECS Fargate", "EKS", "Lambda", "IaC"],
      summary: "Where containers and functions usually run in production, and how to manage it all as code.",
      sections: [
        {
          heading: "Choosing a compute service",
          rows: [
            [
              "ECS on Fargate",
              "Run containers without managing servers or a cluster. The simplest choice for most container services.",
            ],
            [
              "EKS",
              "Managed Kubernetes. Choose it when you need the Kubernetes ecosystem or run on several clouds.",
            ],
            [
              "Lambda",
              "Functions billed per request. Good for event-driven work and spiky, low-volume APIs.",
            ],
            ["App Runner / Amplify", "Push-button hosting for a web service or a frontend."],
          ],
        },
        {
          heading: "The pieces around it",
          items: [
            "**ECR** stores your images; turn on image scanning.",
            "**Application Load Balancer** in front of services, with TLS certificates from **ACM**.",
            "**RDS / Aurora** or **DynamoDB** for data; **S3** for files; **CloudWatch** for logs, metrics and alarms.",
            "Secrets in **Secrets Manager** or **SSM Parameter Store**, never in environment files in the repo.",
            "Define all of it as code with **AWS CDK**, **CloudFormation** or **Terraform**, reviewed through pull requests.",
            "Let CI deploy with **OIDC** and a short-lived IAM role instead of long-lived access keys.",
          ],
        },
      ],
      links: [
        {
          label: "Amazon ECS developer guide",
          url: "https://docs.aws.amazon.com/AmazonECS/latest/developerguide/Welcome.html",
        },
        {
          label: "Amazon EKS user guide",
          url: "https://docs.aws.amazon.com/eks/latest/userguide/what-is-eks.html",
        },
        {
          label: "AWS Lambda",
          url: "https://docs.aws.amazon.com/lambda/latest/dg/welcome.html",
        },
        {
          label: "AWS CDK",
          url: "https://docs.aws.amazon.com/cdk/v2/guide/home.html",
        },
        {
          label: "Terraform",
          url: "https://developer.hashicorp.com/terraform/docs",
        },
        {
          label: "GitHub Actions OIDC with AWS",
          url: "https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-amazon-web-services",
        },
        {
          label: "AWS Well-Architected",
          url: "https://aws.amazon.com/architecture/well-architected/",
        },
      ],
      notes: [
        "Pick one region for a workload and set it everywhere (CLI profile, IaC, CI); resources in the wrong region are a common surprise.",
        "Set an AWS Budget with alerts on day one. NAT gateways, idle load balancers and forgotten databases cost money even unused.",
        "Tag every resource (owner, environment, service) so cost and cleanup are traceable.",
      ],
      troubleshooting: [
        [
          "`AccessDenied` from an AWS call",
          "Check which identity is used (`aws sts get-caller-identity`), then the policy, permission boundary and any SCP. IAM Policy Simulator helps.",
        ],
        [
          "ECS task stops right after starting",
          "Read the stopped reason in the console and the container logs in CloudWatch: failed health check, missing secret permission, or the image cannot be pulled.",
        ],
        [
          "Load balancer returns 503",
          "No healthy targets: the health check path, port or security group is wrong.",
        ],
        [
          "CI cannot assume the deploy role (OIDC)",
          "The role's trust policy must match the token: audience `sts.amazonaws.com` and a `sub` condition for your repository and branch or environment.",
        ],
      ],
      video: {
        id: "JIbIYCM48to",
        title: "Top 50+ AWS Services Explained in 10 Minutes",
        channel: "Fireship",
      },
      visual: {
        kind: "layers",
        caption: "A typical container service on AWS",
        layers: [
          {
            label: "Edge",
            items: ["Route 53", "CloudFront", "ACM certificate"],
          },
          {
            label: "Ingress",
            items: ["Application Load Balancer"],
          },
          {
            label: "Compute",
            items: ["ECS on Fargate or EKS", "images from ECR"],
          },
          {
            label: "Data",
            items: ["RDS / Aurora", "DynamoDB", "S3"],
          },
          {
            label: "Ops",
            items: ["CloudWatch", "Secrets Manager", "IAM roles"],
          },
        ],
      },
    },
  ],
};
