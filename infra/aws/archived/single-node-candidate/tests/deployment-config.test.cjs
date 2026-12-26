'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { validateInstanceArchitecture } = require('../scripts/validate-ec2-instance.cjs');

const root = path.resolve(__dirname, '..', '..', '..', '..');
const workflowTemplatePath = path.join(
  root,
  'infra',
  'aws',
  'day030-single-node',
  'workflow-template',
  'deploy-aws.yml'
);
const activeWorkflowsPath = path.join(root, '.github', 'workflows');

test('deployment preflight accepts only a running reviewed x86_64 t3.medium', () => {
  assert.equal(
    validateInstanceArchitecture({ InstanceType: 't3.medium', State: { Name: 'running' } }, [
      'x86_64',
    ]),
    'x86_64'
  );
  assert.throws(
    () =>
      validateInstanceArchitecture({ InstanceType: 't3.medium', State: { Name: 'running' } }, [
        'arm64',
      ]),
    /does not support x86_64/
  );
  assert.throws(
    () =>
      validateInstanceArchitecture({ InstanceType: 't4g.large', State: { Name: 'running' } }, [
        'arm64',
      ]),
    /reviewed t3.medium/
  );
});

test('CI database health check uses the configured database and authenticates a SQL query', () => {
  const workflow = fs.readFileSync(workflowTemplatePath, 'utf8');
  const healthCheck = workflow.match(/--health-cmd "([^"]+)"/)?.[1];
  assert.ok(healthCheck);
  assert.match(healthCheck, /pg_isready[^&]+-d \$POSTGRES_DB/);
  assert.match(healthCheck, /PGPASSWORD=\$POSTGRES_PASSWORD psql/);
  assert.match(healthCheck, /-c 'SELECT 1'/);
  assert.doesNotMatch(healthCheck, /unissential_test_day\d+/);
});

test('CloudFormation requires an alarm topic and wires both alarm actions', () => {
  const template = fs.readFileSync(
    path.join(root, 'infra', 'aws', 'day030-single-node', 'template.yaml'),
    'utf8'
  );
  assert.match(template, /AlarmNotificationTopicArn:\s*\n\s+Type: String/);
  assert.equal(
    (template.match(/AlarmActions:\s*\n\s+- !Ref AlarmNotificationTopicArn/g) || []).length,
    2
  );
  assert.equal(
    (template.match(/OKActions:\s*\n\s+- !Ref AlarmNotificationTopicArn/g) || []).length,
    2
  );
});

test('production readiness requires a real SNS topic and confirmed subscription', () => {
  const workflow = fs.readFileSync(workflowTemplatePath, 'utf8');
  assert.match(
    workflow,
    /ALARM_NOTIFICATION_TOPIC_ARN: \$\{\{ vars\.ALARM_NOTIFICATION_TOPIC_ARN \}\}/
  );
  assert.match(workflow, /aws sns get-topic-attributes/);
  assert.match(workflow, /cloudwatch\.amazonaws\.com/);
  assert.match(workflow, /aws:SourceAccount/);
  assert.match(workflow, /aws sns list-subscriptions-by-topic/);
  assert.match(workflow, /SubscriptionArn != "PendingConfirmation"/);
});

test('production deployment retains explicit main guard and environment-scoped OIDC', () => {
  const workflow = fs.readFileSync(workflowTemplatePath, 'utf8');
  const template = fs.readFileSync(
    path.join(root, 'infra', 'aws', 'day030-single-node', 'template.yaml'),
    'utf8'
  );
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /environment: production/);
  assert.match(workflow, /id-token: write/);
  assert.match(template, /repo:\$\{GitHubRepository\}:environment:production/);
});

test('AWS deployment template is inactive and no active workflow can assume its role or invoke its scripts', () => {
  const activeWorkflowFiles = fs
    .readdirSync(activeWorkflowsPath)
    .filter((name) => /\.(?:yml|yaml)$/i.test(name));
  assert.ok(activeWorkflowFiles.length > 0);
  assert.equal(fs.existsSync(path.join(activeWorkflowsPath, 'deploy-aws.yml')), false);

  const forbidden = [
    /workflow-template\/deploy-aws\.yml/,
    /aws-actions\/configure-aws-credentials/,
    /AWS_DEPLOY_ROLE_ARN/,
    /id-token:\s*write/,
    /infra\/aws\/day030-single-node\/runtime\/deploy\.sh/,
    /infra\/aws\/day030-single-node\/scripts\/(?:publish-images|validate-ec2-instance)\.cjs/,
    /aws\s+ssm\s+send-command/,
  ];
  for (const name of activeWorkflowFiles) {
    const activeWorkflow = fs.readFileSync(path.join(activeWorkflowsPath, name), 'utf8');
    for (const pattern of forbidden) {
      assert.doesNotMatch(activeWorkflow, pattern, `${name} must not contain ${pattern}`);
    }
  }
});

test('manual rollback verifies the recorded digest before changing the active release', () => {
  const rollback = fs.readFileSync(
    path.join(root, 'infra', 'aws', 'day030-single-node', 'runtime', 'rollback.sh'),
    'utf8'
  );
  const pullIndex = rollback.indexOf('docker pull --platform linux/amd64');
  const switchIndex = rollback.indexOf('mv -Tf /opt/unissential/current.next');
  assert.notEqual(pullIndex, -1);
  assert.ok(switchIndex > pullIndex);
  assert.match(rollback, /linux\/amd64 \$target_sha backend/);
});
