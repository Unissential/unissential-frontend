'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const RELEASE_KINDS = [
  { kind: 'backend', tagSuffix: '', target: null, output: 'backendDigest' },
  { kind: 'migrator', tagSuffix: '-migrate', target: 'migrator', output: 'migratorDigest' },
];

function assertDigest(digest, context) {
  if (!DIGEST_PATTERN.test(digest || '')) {
    throw new Error(`${context} did not return a valid immutable image digest`);
  }
}

function assertImageIdentity(image, { releaseSha, kind, architecture }) {
  const labels = image && image.Config && image.Config.Labels;
  if (
    image?.Os !== 'linux' ||
    image?.Architecture !== architecture ||
    labels?.['org.opencontainers.image.revision'] !== releaseSha ||
    labels?.['io.unissential.image-kind'] !== kind
  ) {
    throw new Error(`ECR image identity or architecture mismatch for ${kind}`);
  }
}

function isImageNotFound(error) {
  return /\bImageNotFoundException\b/.test(
    `${error?.stderr || ''}\n${error?.stdout || ''}\n${error?.message || ''}`
  );
}

function createCliAdapters({ runCommand = execFileSync, workingDirectory = process.cwd() } = {}) {
  function ecrRepositoryName(repository) {
    const separator = repository.indexOf('/');
    if (separator < 1 || separator === repository.length - 1) {
      throw new Error('ECR repository URI is invalid');
    }
    return repository.slice(separator + 1);
  }

  return {
    async lookupImage(repository, tag) {
      let response;
      try {
        response = runCommand(
          'aws',
          [
            'ecr',
            'describe-images',
            '--repository-name',
            ecrRepositoryName(repository),
            '--image-ids',
            `imageTag=${tag}`,
            '--output',
            'json',
          ],
          { encoding: 'utf8' }
        );
      } catch (error) {
        if (isImageNotFound(error)) return null;
        throw new Error(`ECR lookup failed for immutable tag ${tag}`, { cause: error });
      }

      let details;
      try {
        details = JSON.parse(response).imageDetails;
      } catch (error) {
        throw new Error(`ECR returned invalid image details for tag ${tag}`, { cause: error });
      }
      if (!Array.isArray(details) || details.length !== 1) {
        throw new Error(`ECR returned an unexpected result for immutable tag ${tag}`);
      }
      const image = details[0];
      assertDigest(image.imageDigest, `ECR lookup for ${tag}`);
      if (!Array.isArray(image.imageTags) || !image.imageTags.includes(tag)) {
        throw new Error(`ECR image digest is not associated with expected tag ${tag}`);
      }
      return image.imageDigest;
    },

    async buildAndPush({ repository, tag, releaseSha, kind, target, architecture }) {
      const metadataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'unissential-ecr-build-'));
      const metadataPath = path.join(metadataDirectory, 'metadata.json');
      const args = [
        'buildx',
        'build',
        '--platform',
        `linux/${architecture}`,
        '--provenance=false',
        '--push',
        '--label',
        `org.opencontainers.image.revision=${releaseSha}`,
        '--label',
        `io.unissential.image-kind=${kind}`,
        '--metadata-file',
        metadataPath,
        '--tag',
        `${repository}:${tag}`,
      ];
      if (target) args.push('--target', target);
      args.push('backend');

      try {
        runCommand('docker', args, { cwd: workingDirectory, stdio: 'inherit' });
        const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
        const digest = metadata['containerimage.digest'];
        assertDigest(digest, `Build of ${kind}`);
        return digest;
      } finally {
        fs.rmSync(metadataDirectory, { recursive: true, force: true });
      }
    },

    async verifyImage({ repository, digest, releaseSha, kind, architecture }) {
      assertDigest(digest, `ECR image ${kind}`);
      const reference = `${repository}@${digest}`;
      runCommand('docker', ['pull', '--platform', `linux/${architecture}`, reference], {
        cwd: workingDirectory,
        stdio: 'inherit',
      });
      let image;
      try {
        image = JSON.parse(
          runCommand('docker', ['image', 'inspect', '--format', '{{json .}}', reference], {
            cwd: workingDirectory,
            encoding: 'utf8',
          })
        );
      } catch (error) {
        throw new Error(`Could not inspect verified ECR image ${kind}`, { cause: error });
      }
      assertImageIdentity(image, { releaseSha, kind, architecture });
    },
  };
}

async function ensureImage({ repository, releaseSha, architecture, descriptor }, adapters) {
  const tag = `${releaseSha}${descriptor.tagSuffix}`;
  const identity = {
    repository,
    releaseSha,
    kind: descriptor.kind,
    architecture,
  };
  const existingDigest = await adapters.lookupImage(repository, tag);
  if (existingDigest) {
    await adapters.verifyImage({ ...identity, digest: existingDigest });
    return existingDigest;
  }

  let builtDigest;
  try {
    builtDigest = await adapters.buildAndPush({
      ...identity,
      tag,
      target: descriptor.target,
    });
  } catch (buildError) {
    const racedDigest = await adapters.lookupImage(repository, tag);
    if (!racedDigest) throw buildError;
    await adapters.verifyImage({ ...identity, digest: racedDigest });
    return racedDigest;
  }
  assertDigest(builtDigest, `Build of ${descriptor.kind}`);

  const publishedDigest = await adapters.lookupImage(repository, tag);
  if (!publishedDigest) {
    throw new Error(`ECR tag ${tag} was not visible after image publication`);
  }
  if (publishedDigest !== builtDigest) {
    throw new Error(`ECR digest for immutable tag ${tag} differs from the built image`);
  }
  await adapters.verifyImage({ ...identity, digest: publishedDigest });
  return publishedDigest;
}

async function publishReleaseImages({ repository, releaseSha, architecture = 'amd64' }, adapters) {
  if (!/^[0-9a-f]{40}$/.test(releaseSha || '')) {
    throw new Error('Release identifier must be a full lowercase Git SHA');
  }
  if (architecture !== 'amd64') {
    throw new Error(`Unsupported deployment architecture: ${architecture}`);
  }
  if (typeof repository !== 'string' || !repository.includes('/')) {
    throw new Error('ECR repository URI is invalid');
  }

  const result = {};
  for (const descriptor of RELEASE_KINDS) {
    result[descriptor.output] = await ensureImage(
      { repository, releaseSha, architecture, descriptor },
      adapters
    );
  }
  return result;
}

async function main(argv = process.argv.slice(2)) {
  const [repository, releaseSha, architecture = 'amd64'] = argv;
  const result = await publishReleaseImages(
    { repository, releaseSha, architecture },
    createCliAdapters()
  );
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  assertImageIdentity,
  createCliAdapters,
  isImageNotFound,
  publishReleaseImages,
};
