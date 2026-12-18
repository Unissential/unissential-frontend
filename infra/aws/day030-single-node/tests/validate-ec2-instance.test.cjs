'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { validateConfiguredInstance } = require('../scripts/validate-ec2-instance.cjs');

const instanceId = 'i-0123456789abcdef0';

function commandRunner({ type = 't3.medium', state = 'running', architectures = ['x86_64'] } = {}) {
  return (_command, args) => {
    if (args[1] === 'describe-instances') {
      return JSON.stringify({
        Reservations: [
          {
            Instances: [
              {
                InstanceId: instanceId,
                InstanceType: type,
                State: { Name: state },
              },
            ],
          },
        ],
      });
    }
    return JSON.stringify({
      InstanceTypes: [{ ProcessorInfo: { SupportedArchitectures: architectures } }],
    });
  };
}

test('AWS preflight verifies the configured running x86_64 instance without contacting AWS', () => {
  assert.equal(validateConfiguredInstance(instanceId, commandRunner()), 'x86_64');
});

test('AWS preflight rejects ARM architecture, an unexpected instance type, and stopped instances', () => {
  assert.throws(
    () => validateConfiguredInstance(instanceId, commandRunner({ architectures: ['arm64'] })),
    /does not support x86_64/
  );
  assert.throws(
    () => validateConfiguredInstance(instanceId, commandRunner({ type: 't4g.large' })),
    /reviewed t3.medium/
  );
  assert.throws(
    () => validateConfiguredInstance(instanceId, commandRunner({ state: 'stopped' })),
    /must be running/
  );
});
