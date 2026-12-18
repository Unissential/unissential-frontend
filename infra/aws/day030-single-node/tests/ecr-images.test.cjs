'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const {
  assertImageIdentity,
  createCliAdapters,
  publishReleaseImages,
} = require('../scripts/publish-images.cjs');

const repository = '123456789012.dkr.ecr.us-east-2.amazonaws.com/unissential';
const releaseSha = 'a'.repeat(40);
const digest = (character) => `sha256:${character.repeat(64)}`;

function makeAdapters({ existing = {}, failures = {}, buildDigests = {} } = {}) {
  const builds = [];
  const verifications = [];
  return {
    builds,
    verifications,
    async lookupImage(_repository, tag) {
      if (failures.lookup) throw failures.lookup;
      return existing[tag] || null;
    },
    async buildAndPush(input) {
      builds.push(input);
      if (failures.build) throw failures.build;
      const result = buildDigests[input.kind] || digest(input.kind === 'backend' ? '1' : '2');
      existing[input.tag] = result;
      return result;
    },
    async verifyImage(input) {
      verifications.push(input);
      const manifest = failures.manifest?.[input.kind] || {
        Os: 'linux',
        Architecture: 'amd64',
        Config: {
          Labels: {
            'org.opencontainers.image.revision': releaseSha,
            'io.unissential.image-kind': input.kind,
          },
        },
      };
      assertImageIdentity(manifest, input);
    },
  };
}

test('first deployment builds, publishes, and verifies both immutable images', async () => {
  const adapters = makeAdapters();
  const result = await publishReleaseImages({ repository, releaseSha }, adapters);

  assert.deepEqual(result, { backendDigest: digest('1'), migratorDigest: digest('2') });
  assert.deepEqual(
    adapters.builds.map(({ kind }) => kind),
    ['backend', 'migrator']
  );
  assert.deepEqual(
    adapters.verifications.map(({ digest: imageDigest }) => imageDigest),
    [digest('1'), digest('2')]
  );
});

test('retry reuses existing commit images without attempting immutable tag pushes', async () => {
  const existing = {
    [releaseSha]: digest('3'),
    [`${releaseSha}-migrate`]: digest('4'),
  };
  const adapters = makeAdapters({ existing });
  const result = await publishReleaseImages({ repository, releaseSha }, adapters);

  assert.deepEqual(result, { backendDigest: digest('3'), migratorDigest: digest('4') });
  assert.equal(adapters.builds.length, 0);
  assert.equal(adapters.verifications.length, 2);
});

test('an image with an unexpected identity or architecture is rejected', async () => {
  const existing = { [releaseSha]: digest('5') };
  const adapters = makeAdapters({
    existing,
    failures: {
      manifest: {
        backend: {
          Os: 'linux',
          Architecture: 'arm64',
          Config: {
            Labels: {
              'org.opencontainers.image.revision': releaseSha,
              'io.unissential.image-kind': 'backend',
            },
          },
        },
      },
    },
  });

  await assert.rejects(
    publishReleaseImages({ repository, releaseSha }, adapters),
    /identity or architecture mismatch/
  );
  assert.equal(adapters.builds.length, 0);
});

test('unexpected ECR lookup errors fail closed without building', async () => {
  const adapters = makeAdapters({ failures: { lookup: new Error('synthetic AWS access denied') } });

  await assert.rejects(
    publishReleaseImages({ repository, releaseSha }, adapters),
    /synthetic AWS access denied/
  );
  assert.equal(adapters.builds.length, 0);
});

test('an immutable-tag race reuses only the concurrently published matching image', async () => {
  const existing = {};
  const adapter = makeAdapters({
    existing,
  });
  const buildImage = adapter.buildAndPush.bind(adapter);
  adapter.buildAndPush = async (input) => {
    if (input.kind === 'backend') {
      throw new Error('synthetic immutable tag collision');
    }
    return buildImage(input);
  };
  let lookupCount = 0;
  const lookupImage = adapter.lookupImage.bind(adapter);
  adapter.lookupImage = async (targetRepository, tag) => {
    lookupCount += 1;
    if (lookupCount === 2) existing[tag] = digest('6');
    return lookupImage(targetRepository, tag);
  };

  const result = await publishReleaseImages({ repository, releaseSha }, adapter);
  assert.equal(result.backendDigest, digest('6'));
  assert.equal(lookupCount, 4);
  assert.equal(adapter.verifications.length, 2);
});

test('a publication whose ECR digest differs from the local build is rejected', async () => {
  const existing = {};
  const adapters = makeAdapters({
    existing,
    buildDigests: { backend: digest('7') },
  });
  const lookupImage = adapters.lookupImage.bind(adapters);
  adapters.lookupImage = async (targetRepository, tag) => {
    const found = await lookupImage(targetRepository, tag);
    return tag === releaseSha && found ? digest('8') : found;
  };

  await assert.rejects(
    publishReleaseImages({ repository, releaseSha }, adapters),
    /differs from the built image/
  );
});

test('the AWS adapter treats only ImageNotFoundException as an absent tag', async () => {
  const notFound = Object.assign(new Error('ImageNotFoundException'), {
    stderr: 'An error occurred (ImageNotFoundException) while querying ECR',
  });
  const adapters = createCliAdapters({
    runCommand(_command, _args) {
      throw notFound;
    },
  });
  assert.equal(await adapters.lookupImage(repository, releaseSha), null);

  const accessDenied = Object.assign(new Error('AccessDeniedException'), {
    stderr: 'An error occurred (AccessDeniedException) while querying ECR',
  });
  const failingAdapters = createCliAdapters({
    runCommand(_command, _args) {
      throw accessDenied;
    },
  });
  await assert.rejects(failingAdapters.lookupImage(repository, releaseSha), /ECR lookup failed/);
});

test('the Docker build adapter publishes a labeled linux/amd64 image and reads its digest', async () => {
  let buildArguments;
  const expectedDigest = digest('9');
  const adapters = createCliAdapters({
    runCommand(command, args) {
      assert.equal(command, 'docker');
      buildArguments = args;
      const metadataPath = args[args.indexOf('--metadata-file') + 1];
      fs.writeFileSync(metadataPath, JSON.stringify({ 'containerimage.digest': expectedDigest }));
      return '';
    },
  });

  const result = await adapters.buildAndPush({
    repository,
    tag: releaseSha,
    releaseSha,
    kind: 'backend',
    architecture: 'amd64',
    target: null,
  });

  assert.equal(result, expectedDigest);
  assert.ok(buildArguments.includes('linux/amd64'));
  assert.ok(buildArguments.includes('--provenance=false'));
  assert.ok(buildArguments.includes(`org.opencontainers.image.revision=${releaseSha}`));
  assert.ok(buildArguments.includes('io.unissential.image-kind=backend'));
});

test('the Docker verifier pulls by digest and rejects a non-amd64 manifest', async () => {
  const commands = [];
  const adapters = createCliAdapters({
    runCommand(_command, args) {
      commands.push(args);
      if (args[0] === 'pull') return '';
      return JSON.stringify({
        Os: 'linux',
        Architecture: 'arm64',
        Config: {
          Labels: {
            'org.opencontainers.image.revision': releaseSha,
            'io.unissential.image-kind': 'backend',
          },
        },
      });
    },
  });

  await assert.rejects(
    adapters.verifyImage({
      repository,
      digest: digest('a'),
      releaseSha,
      kind: 'backend',
      architecture: 'amd64',
    }),
    /identity or architecture mismatch/
  );
  assert.deepEqual(commands[0].slice(0, 3), ['pull', '--platform', 'linux/amd64']);
  assert.ok(commands[0].includes(`${repository}@${digest('a')}`));
});
