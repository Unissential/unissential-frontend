'use strict';

const { execFileSync } = require('node:child_process');

function validateInstanceArchitecture(instance, supportedArchitectures) {
  if (!instance || instance.State?.Name !== 'running') {
    throw new Error('Configured application instance must be running');
  }
  if (instance.InstanceType !== 't3.medium') {
    throw new Error('Configured application instance must use the reviewed t3.medium type');
  }
  if (!Array.isArray(supportedArchitectures) || !supportedArchitectures.includes('x86_64')) {
    throw new Error('Configured application instance does not support x86_64 images');
  }
  return 'x86_64';
}

function validateConfiguredInstance(instanceId, runCommand = execFileSync) {
  if (!/^i-[0-9a-f]{8,17}$/.test(instanceId || '')) {
    throw new Error('Application instance ID is invalid');
  }
  const instances = JSON.parse(
    runCommand(
      'aws',
      ['ec2', 'describe-instances', '--instance-ids', instanceId, '--output', 'json'],
      { encoding: 'utf8' }
    )
  ).Reservations.flatMap((reservation) => reservation.Instances || []);
  if (instances.length !== 1 || instances[0].InstanceId !== instanceId) {
    throw new Error('AWS did not return exactly the configured application instance');
  }

  const instance = instances[0];
  const supportedArchitectures = JSON.parse(
    runCommand(
      'aws',
      [
        'ec2',
        'describe-instance-types',
        '--instance-types',
        instance.InstanceType,
        '--output',
        'json',
      ],
      { encoding: 'utf8' }
    )
  ).InstanceTypes?.[0]?.ProcessorInfo?.SupportedArchitectures;

  return validateInstanceArchitecture(instance, supportedArchitectures);
}

if (require.main === module) {
  try {
    const architecture = validateConfiguredInstance(process.argv[2]);
    process.stdout.write(`Application instance architecture verified: ${architecture}\n`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { validateConfiguredInstance, validateInstanceArchitecture };
