import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { newScan, scanFile, evaluate } from '../server/readiness-rules.ts';

const run = (files: [string, string][], truncated = false) => {
  const scan = newScan('svc');
  for (const [p, s] of files) scanFile(scan, `svc/${p}`, p, s);
  return Object.fromEntries(evaluate(scan, truncated).map(r => [r.key, r]));
};
const state = (r: ReturnType<typeof run>, k: string) => r[k].finding.state;

describe('readiness rules', () => {
  it('no-cdk repo', () => {
    const r = run([['src/index.js', 'console.log(1)']]);
    assert.equal(state(r, 'ci-pipeline'), 'missing');
    for (const [k, v] of Object.entries(r)) if (k !== 'ci-pipeline') {
      assert.equal(v.finding.state, 'not_applicable', k);
      assert.ok(v.finding.detail.length > 0, k);
    }
    assert.equal(Object.keys(r).length, 14);
  });

  it('github deploy without tests', () => {
    const r = run([['.github/workflows/deploy.yml', 'on:\n  push:\n    branches: [main]\njobs:\n  d:\n    steps:\n      - run: npx cdk deploy --all']]);
    assert.equal(state(r, 'ci-pipeline'), 'found');
    assert.equal(state(r, 'ci-tests-before-deploy'), 'missing');
    assert.equal(state(r, 'ci-protected-branch'), 'found');
    assert.equal(state(r, 'ci-per-stack'), 'missing');
    assert.ok(r['ci-pipeline'].finding.evidence.includes('svc/.github/workflows/deploy.yml'));
    assert.ok(r['ci-per-stack'].finding.evidence.some(e => e.startsWith('svc/.github/workflows/deploy.yml')));
  });

  it('jenkins and buildspec', () => {
    const r = run([['Jenkinsfile', "pipeline {\n sh 'npm test'\n sh 'cdk deploy Api --exclusively'\n post { failure { slackSend 'x' } }\n}"]]);
    assert.equal(state(r, 'ci-tests-before-deploy'), 'found');
    assert.equal(state(r, 'ci-per-stack'), 'found');
    assert.equal(state(r, 'ci-failure-alert'), 'found');
    const b = run([['buildspec.yml', 'commands:\n  - cdk deploy\n']]);
    assert.equal(state(b, 'ci-per-stack'), 'missing');
  });

  it('cdk exports and destroy', () => {
    const r = run([['infra/lib/a.ts', "import 'aws-cdk-lib';\nnew dynamodb.Table(this, 'T', {\n removalPolicy: RemovalPolicy.DESTROY });\nnew lambda.Function(this, 'F');\nexportName: 'x'"]]);
    assert.equal(state(r, 'infra-no-exports'), 'missing');
    assert.deepEqual(r['infra-no-exports'].finding.evidence, ['svc/infra/lib/a.ts:5']);
    assert.equal(state(r, 'infra-stateful-retained'), 'missing');
    assert.equal(state(r, 'recovery-pitr'), 'missing');
    assert.equal(state(r, 'infra-env-config'), 'missing');
    assert.equal(state(r, 'infra-network-contract'), 'not_applicable');
  });

  it('cdk done right', () => {
    const r = run([
      ['infra/lib/data.ts', "import 'aws-cdk-lib';\nnew dynamodb.Table(this, 'T', { pointInTimeRecovery: true, removalPolicy: RemovalPolicy.RETAIN });\nnew s3.Bucket(this, 'B', { versioned: true, removalPolicy: RemovalPolicy.RETAIN });\nnew BackupPlan(this, 'P');\nreplicationRegions: ['us-east-1']"],
      ['infra/config/dev.ts', 'export default {}'],
    ]);
    for (const k of ['infra-no-exports', 'infra-stateful-retained', 'infra-env-config', 'recovery-pitr', 'recovery-s3-versioning', 'recovery-backup-plan', 'recovery-dr-copy']) assert.equal(state(r, k), 'found', k);
    assert.equal(state(r, 'infra-network-contract'), 'not_applicable');
  });

  it('truncated scan', () => {
    const r = run([['src/index.js', 'x']], true);
    assert.ok(r['ci-pipeline'].finding.detail.endsWith('some files were not scanned)'));
  });

  it('fixGoal', () => {
    const r = run([['.github/workflows/d.yml', 'run: cdk deploy --all']]);
    assert.ok(r['ci-per-stack'].finding.fixGoal.startsWith(r['ci-per-stack'].requirement));
    assert.ok(r['ci-per-stack'].finding.fixGoal.includes('svc'));
  });

  it('stateful files count only in a CDK repo', () => {
    const r = run([['handler.py', "table = dynamodb.Table('orders')"]]);
    for (const k of ['infra-stateful-retained', 'recovery-pitr', 'recovery-backup-plan', 'recovery-dr-copy']) assert.equal(state(r, k), 'not_applicable', k);
  });

  it('python cdk stack', () => {
    const r = run([['infra/stacks/data_stack.py', [
      'from aws_cdk import Fn, RemovalPolicy, aws_dynamodb as dynamodb, aws_ec2, aws_ssm as ssm',
      "vpc_id = ssm.StringParameter.value_for_string_parameter(self, '/net/vpc-id')",
      "vpc = aws_ec2.Vpc.from_lookup(self, 'V', vpc_id=vpc_id)",
      "dynamodb.Table(self, 'T', point_in_time_recovery=True, removal_policy=RemovalPolicy.RETAIN, replication_regions=['us-east-1'])",
      "Fn.import_value('shared-arn')",
    ].join('\n')]]);
    assert.equal(state(r, 'recovery-pitr'), 'found');
    assert.equal(state(r, 'infra-no-exports'), 'missing');
    assert.deepEqual(r['infra-no-exports'].finding.evidence, ['svc/infra/stacks/data_stack.py:5']);
    assert.equal(state(r, 'recovery-dr-copy'), 'found');
    assert.equal(state(r, 'infra-network-contract'), 'found');
  });

  it('python cdk try_get_context is evidence for env config', () => {
    const r = run([['app.py', "import aws_cdk as cdk\nenv = app.node.try_get_context('env')"]]);
    assert.equal(state(r, 'infra-env-config'), 'missing');
    assert.deepEqual(r['infra-env-config'].finding.evidence, ['svc/app.py:2']);
  });

  it('sdk calls in a CDK repo are not declarations', () => {
    const r = run([
      ['infra/lib/data.ts', "import 'aws-cdk-lib';\nnew dynamodb.Table(this, 'T', { pointInTimeRecovery: true, removalPolicy: RemovalPolicy.RETAIN });"],
      ['lambda/handler.py', "import boto3\ntable = boto3.resource('dynamodb').Table('orders')\nt2 = dynamodb.Table('orders')\nb = s3.Bucket('x')"],
    ]);
    assert.equal(state(r, 'infra-stateful-retained'), 'found');
    assert.equal(state(r, 'recovery-pitr'), 'found');
    for (const k of ['infra-stateful-retained', 'recovery-pitr']) assert.ok(!r[k].finding.evidence.some(e => e.includes('handler')), k);
  });

  it('many post blocks without failure are evaluated quickly', () => {
    // 1 MB: the old lazy post-block regex took ~28 ms at 100 KB but grows quadratically (~2.7 s here).
    const big = 'post {\n'.repeat(Math.ceil(1_000_000 / 7));
    const start = performance.now();
    const r = run([['Jenkinsfile', big]]);
    assert.ok(performance.now() - start < 200, `took ${performance.now() - start} ms`);
    assert.equal(state(r, 'ci-failure-alert'), 'missing');
  });

  it('a test on the same line as the deploy counts as before it', () => {
    const r = run([['.github/workflows/d.yml', 'steps:\n  - run: npm test && npx cdk deploy Api --exclusively']]);
    assert.equal(state(r, 'ci-tests-before-deploy'), 'found');
  });
});
