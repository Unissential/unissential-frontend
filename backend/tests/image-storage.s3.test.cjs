const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} = require('@aws-sdk/client-s3');
const {
  readImage,
  removeStoredImage,
  storeImage,
} = require('../dist/services/image-storage.service');

test('S3 storage uses private encrypted commands without making network calls', async (t) => {
  const previousSend = S3Client.prototype.send;
  const envKeys = ['NODE_ENV', 'IMAGE_STORAGE_PROVIDER', 'AWS_REGION', 'AWS_S3_BUCKET'];
  const previousEnv = new Map(envKeys.map((key) => [key, process.env[key]]));
  const commands = [];
  const storedBytes = Buffer.from('processed-webp-test-data');

  S3Client.prototype.send = async function (command) {
    commands.push(command);
    if (command instanceof GetObjectCommand) {
      return {
        Body: {
          transformToByteArray: async () => Uint8Array.from(storedBytes),
        },
      };
    }
    return {};
  };
  process.env.NODE_ENV = 'test';
  process.env.IMAGE_STORAGE_PROVIDER = 's3';
  process.env.AWS_REGION = 'us-east-1';
  process.env.AWS_S3_BUCKET = 'unissential-image-tests';

  t.after(() => {
    S3Client.prototype.send = previousSend;
    for (const [key, value] of previousEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const stored = await storeImage(storedBytes);
  assert.equal(stored.provider, 's3');
  assert.match(stored.objectKey, /^[0-9a-f-]{36}\.webp$/);

  const read = await readImage(stored);
  assert.deepEqual(read, storedBytes);
  await removeStoredImage(stored);

  assert.equal(commands.length, 3);
  assert.ok(commands[0] instanceof PutObjectCommand);
  assert.equal(commands[0].input.Bucket, 'unissential-image-tests');
  assert.equal(commands[0].input.Key, stored.objectKey);
  assert.equal(commands[0].input.ContentType, 'image/webp');
  assert.equal(commands[0].input.ServerSideEncryption, 'AES256');
  assert.equal(commands[0].input.ACL, undefined);
  assert.ok(commands[1] instanceof GetObjectCommand);
  assert.equal(commands[1].input.Key, stored.objectKey);
  assert.ok(commands[2] instanceof DeleteObjectCommand);
  assert.equal(commands[2].input.Key, stored.objectKey);

  await assert.rejects(
    readImage({ provider: 's3', objectKey: '../untrusted.webp' }),
    /Invalid image object key/
  );
  assert.equal(commands.length, 3);
});
