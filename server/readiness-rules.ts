import type { ChecklistItem } from './project-checklist-analysis.ts';

export interface Finding { state: 'found' | 'missing' | 'not_applicable'; detail: string; evidence: string[]; fixGoal: string }

const CI_PATH = [/^\.github\/workflows\/[^/]+\.ya?ml$/, /(^|\/)buildspec[^/]*\.ya?ml$/, /(^|\/)Jenkinsfile$/];
const DEPLOY = /\b(cdk deploy|sam deploy|serverless deploy|sls deploy|aws cloudformation deploy|terraform apply|kubectl apply|helm upgrade)\b/;
const TEST = /\b(npm (run )?test|yarn test|pnpm test|pytest|go test|mvn( \S+)* test|gradlew? test|dotnet test|cargo test)\b/;
const PROTECTED = /branches:|when\s*\{\s*branch|refs\/heads\/|CODEBUILD_WEBHOOK_HEAD_REF/;
const ALERT = /failure\(\)|on-failure|sns publish|slack|teams/i;
const CDK = /aws-cdk-lib|@aws-cdk\/|aws_cdk/;
const EXPORT = /exportName\s*:|Fn\.importValue|importValue\(|export_name\s*=|Fn\.import_value/;
const VPC = /ec2\.Vpc|Vpc\.from|aws_ec2\.Vpc/;
const PARAM = /valueForStringParameter|StringParameter\.(valueFor|fromStringParameter)|valueFromLookup|value_for_string_parameter|from_string_parameter/;
const TABLE = /new (dynamodb\.)?TableV?2?\(|dynamodb\.Table\(/;
const BUCKET = /new (s3\.)?Bucket\(|s3\.Bucket\(/;
const KEY = /new (kms\.)?Key\(|kms\.Key\(/;
const LAMBDA = /lambda\.Function|NodejsFunction|PythonFunction|DockerImageFunction/;
const ENV_CONFIG = /(^|\/)config\/(dev|test|staging|prod)[^/]*\.(ts|js|json|py|ya?ml)$/;
const MAX_EVIDENCE = 12;

interface CiFile { ref: string; deploy: number; test: number; protectedBranch: boolean; alert: boolean }
interface Stateful { ref: string; table: boolean; bucket: boolean; retain: boolean; destroy: boolean; lambda: boolean; pitr: boolean; versioned: boolean }

// Flags, line numbers and refs only: never file contents.
export interface ReadinessScan {
  repo: string; ci: CiFile[]; cdk: boolean; rollback: boolean; vpc: boolean; param: boolean;
  exports: string[]; stateful: Stateful[]; configPaths: string[]; contexts: string[]; backup: boolean; dr: boolean;
  perStackBad: string[]; perStackOk: boolean;
}

export const newScan = (repo: string): ReadinessScan => ({
  repo, ci: [], cdk: false, rollback: false, vpc: false, param: false, exports: [], stateful: [], configPaths: [], contexts: [],
  backup: false, dr: false, perStackBad: [], perStackOk: false,
});

const firstLine = (lines: string[], re: RegExp) => lines.findIndex(l => re.test(l)) + 1; // 0 = none
const push = (a: string[], v: string) => { if (a.length < MAX_EVIDENCE) a.push(v); };

export function scanFile(scan: ReadinessScan, ref: string, relativePath: string, source: string): void {
  const lines = source.split('\n');
  const cdk = CDK.test(source);
  if (cdk) scan.cdk = true;
  const ci = CI_PATH.some(r => r.test(relativePath)) || (/\.(ts|js|py)$/.test(relativePath) && source.includes('CodePipeline'));
  if (ci) {
    // Jenkins `post { ... failure`: checked line by line, since a lazy regex over the file is quadratic.
    const post = lines.findIndex(l => /post\s*\{/i.test(l));
    const alert = ALERT.test(source) || (post >= 0 && lines.slice(post).some(l => /failure/i.test(l)));
    scan.ci.push({ ref, deploy: firstLine(lines, DEPLOY), test: firstLine(lines, TEST), protectedBranch: PROTECTED.test(source), alert });
    lines.forEach((l, i) => {
      if (!/cdk deploy/.test(l)) return;
      const bad = /cdk deploy[^\n]*--all/.test(l) || /cdk deploy\s*$/.test(l);
      if (bad) push(scan.perStackBad, `${ref}:${i + 1}`); else scan.perStackOk = true;
    });
  }
  if ((ci || cdk) && /rollback/i.test(source)) scan.rollback = true;
  if (/LambdaDeploymentConfig|CanaryDeployment/.test(source)) scan.rollback = true;
  if (VPC.test(source)) scan.vpc = true;
  if (PARAM.test(source)) scan.param = true;
  lines.forEach((l, i) => {
    if (EXPORT.test(l)) push(scan.exports, `${ref}:${i + 1}`);
    if (/tryGetContext\(|try_get_context\(/.test(l)) push(scan.contexts, `${ref}:${i + 1}`);
  });
  if (ENV_CONFIG.test(relativePath)) push(scan.configPaths, ref);
  if (/BackupPlan/.test(source)) scan.backup = true;
  if (/replicationRegions|replication_regions|replicas\s*:|addReplica|add_replica|[Rr]eplicationConfiguration/.test(source)) scan.dr = true;
  const table = TABLE.test(source), bucket = BUCKET.test(source);
  // Only a file that is itself CDK code declares resources; boto3/SDK calls in a handler do not.
  if (cdk && (table || bucket || KEY.test(source))) {
    scan.stateful.push({
      ref, table, bucket, retain: source.includes('RETAIN'), destroy: source.includes('RemovalPolicy.DESTROY'), lambda: LAMBDA.test(source),
      pitr: /pointInTimeRecovery|point_in_time_recovery/.test(source), versioned: /versioned:\s*true|versioned=True/.test(source),
    });
  }
}

export interface RuleResult { key: string; kind: ChecklistItem['kind']; category: string; requirement: string; finding: Finding }

type Verdict = [Finding['state'], string, string[]];
interface Rule { key: string; kind: ChecklistItem['kind']; category: string; requirement: string; check: (s: ReadinessScan) => Verdict }

const na = (why: string): Verdict => ['not_applicable', why, []];
const verdict = (ok: boolean, good: string, bad: string, ev: string[]): Verdict => [ok ? 'found' : 'missing', ok ? good : bad, ev];
const deployFiles = (s: ReadinessScan) => s.ci.filter(c => c.deploy);
const noDeploy = () => na('No deploy command was found in any pipeline file.');
const notCdk = () => na('This repository does not use the AWS CDK.');
const stateful = (s: ReadinessScan) => s.stateful;
const noStateful = () => na('No table, bucket or key is declared in this repository.');

const RULES: Rule[] = [
  { key: 'ci-pipeline', kind: 'build', category: 'CI/CD pipeline', requirement: 'A pipeline file builds and deploys this repository (GitHub Actions, CodeBuild buildspec, Jenkinsfile or CDK CodePipeline).',
    check: s => verdict(s.ci.length > 0, 'A pipeline file was found.', 'No pipeline file was found.', s.ci.map(c => c.ref)) },
  { key: 'ci-tests-before-deploy', kind: 'build', category: 'Tests before deploy', requirement: 'Tests run before the deploy step.',
    check: s => { const d = deployFiles(s); if (!d.length) return noDeploy(); const bad = d.filter(c => !(c.test && c.test <= c.deploy));
      return verdict(!bad.length, 'Every deploying pipeline file runs tests first.', 'Some deploying pipeline files have no test command before the deploy command.', (bad.length ? bad : d).map(c => c.ref)); } },
  { key: 'ci-protected-branch', kind: 'deployment', category: 'Deploy branches', requirement: 'Deploys run only from protected branches.',
    check: s => { const d = deployFiles(s); if (!d.length) return noDeploy(); const bad = d.filter(c => !c.protectedBranch);
      return verdict(!bad.length, 'Every deploying pipeline file limits the branches it deploys from.', 'Some deploying pipeline files do not limit the branches they deploy from.', (bad.length ? bad : d).map(c => c.ref)); } },
  { key: 'ci-per-stack', kind: 'deployment', category: 'Per-stack deploy', requirement: 'Each stack is deployed by its own step, so one failing stack does not block the others.',
    check: s => { if (!s.perStackOk && !s.perStackBad.length) return na('No cdk deploy command was found.');
      return verdict(!s.perStackBad.length, 'cdk deploy names its stacks.', 'cdk deploy runs all stacks at once (--all or no stack name).', s.perStackBad); } },
  { key: 'ci-failure-alert', kind: 'deployment', category: 'Failure alert', requirement: 'A failed deploy notifies someone.',
    check: s => { if (!s.ci.length) return na('No pipeline file was found.'); const ok = s.ci.filter(c => c.alert);
      return verdict(ok.length > 0, 'A pipeline file notifies on failure.', 'No pipeline file notifies on failure.', ok.map(c => c.ref)); } },
  { key: 'ci-rollback', kind: 'deployment', category: 'Rollback', requirement: 'A rollback path exists (automatic rollback or a documented rollback step).',
    check: s => deployFiles(s).length ? verdict(s.rollback, 'A rollback path was found.', 'No rollback path was found.', []) : noDeploy() },
  { key: 'infra-no-exports', kind: 'infra', category: 'Stack links', requirement: 'Stacks share values through Parameter Store, not CloudFormation exports.',
    check: s => !s.cdk ? notCdk() : verdict(!s.exports.length, 'No CloudFormation exports or imports were found.', 'CloudFormation exports or imports link the stacks.', s.exports) },
  { key: 'infra-network-contract', kind: 'infra', category: 'Network contract', requirement: 'The app reads its network (VPC, subnets, security group) from the network contract in Parameter Store.',
    check: s => !s.cdk ? notCdk() : !s.vpc ? na('No VPC is used.') : verdict(s.param, 'The network is read from Parameter Store.', 'The network is not read from Parameter Store.', []) },
  { key: 'infra-stateful-retained', kind: 'infra', category: 'Stateful resources', requirement: 'Tables, buckets and keys are kept on stack deletion (RemovalPolicy.RETAIN) and live in a stack without Lambda functions.',
    check: s => { const st = stateful(s); if (!st.length) return noStateful(); const bad = st.filter(f => !f.retain || f.destroy || f.lambda);
      return verdict(!bad.length, 'Stateful resources are retained and kept apart from Lambda functions.', 'Some stateful resources are not retained, are destroyed on deletion, or share a file with Lambda functions.', (bad.length ? bad : st).map(f => f.ref)); } },
  { key: 'infra-env-config', kind: 'infra', category: 'Environment settings', requirement: 'Environment switches live in a settings file per environment (e.g. infra/config/dev.ts), not loose -c flags.',
    check: s => !s.cdk ? notCdk() : verdict(s.configPaths.length > 0, 'A settings file per environment was found.', 'No settings file per environment was found.', s.configPaths.length ? s.configPaths : s.contexts) },
  { key: 'recovery-pitr', kind: 'recovery', category: 'Point-in-time recovery', requirement: 'Point-in-time recovery is on for every DynamoDB table.',
    check: s => { const t = stateful(s).filter(f => f.table); if (!t.length) return na('No DynamoDB table is declared.'); const bad = t.filter(f => !f.pitr);
      return verdict(!bad.length, 'Point-in-time recovery is on for every table.', 'Some tables do not enable point-in-time recovery.', (bad.length ? bad : t).map(f => f.ref)); } },
  { key: 'recovery-s3-versioning', kind: 'recovery', category: 'S3 versioning', requirement: 'Versioning is on for every S3 bucket that holds data.',
    check: s => { const b = stateful(s).filter(f => f.bucket); if (!b.length) return na('No S3 bucket is declared.'); const bad = b.filter(f => !f.versioned);
      return verdict(!bad.length, 'Versioning is on for every bucket.', 'Some buckets do not enable versioning.', (bad.length ? bad : b).map(f => f.ref)); } },
  { key: 'recovery-backup-plan', kind: 'recovery', category: 'Backup plan', requirement: 'An AWS Backup plan covers the stateful resources.',
    check: s => !stateful(s).length ? noStateful() : verdict(s.backup, 'An AWS Backup plan was found.', 'No AWS Backup plan was found.', []) },
  { key: 'recovery-dr-copy', kind: 'recovery', category: 'Second-region copy', requirement: 'A copy of the data is kept in a second region for production (DynamoDB replica, S3 replication).',
    check: s => !stateful(s).length ? noStateful() : verdict(s.dr, 'A second-region copy was found.', 'No second-region copy was found.', []) },
];

/** Rule text for a row: the same rules `evaluate` runs. */
export const RULE_INFO = RULES.map(({ check, ...rule }) => rule);

const CUT = ' (analysis was cut short; some files were not scanned)';

export function evaluate(scan: ReadinessScan, truncated: boolean): RuleResult[] {
  return RULES.map(({ check, ...rule }) => {
    const [state, text, evidence] = check(scan);
    const detail = state !== 'found' && truncated ? text + CUT : text;
    return { ...rule, finding: { state, detail, evidence: evidence.slice(0, MAX_EVIDENCE), fixGoal: `${rule.requirement} Repository: ${scan.repo}. Current finding: ${detail}` } };
  });
}
