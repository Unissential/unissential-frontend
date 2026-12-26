const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const { createRequire } = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const backendRequire = createRequire(path.resolve(__dirname, "../../../../backend/package.json"));
const { defaultProvider } = backendRequire("@aws-sdk/credential-provider-node");

test("AWS SDK default provider obtains IMDSv2 credentials from the configured endpoint", async () => {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push([request.method, request.url, request.headers["x-aws-ec2-metadata-token"]]);
    if (request.method === "PUT" && request.url === "/latest/api/token") {
      response.end("synthetic-token");
    } else if (request.headers["x-aws-ec2-metadata-token"] !== "synthetic-token") {
      response.writeHead(401).end();
    } else if (request.url === "/latest/meta-data/iam/security-credentials/") {
      response.end("synthetic-role");
    } else if (request.url === "/latest/meta-data/iam/security-credentials/synthetic-role") {
      response.end(JSON.stringify({
        Code: "Success",
        AccessKeyId: "synthetic-access",
        SecretAccessKey: "synthetic-secret",
        Token: "synthetic-session",
        Expiration: new Date(Date.now() + 3600000).toISOString(),
      }));
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const keys = [
    "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_PROFILE",
    "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI", "AWS_CONTAINER_CREDENTIALS_FULL_URI",
    "AWS_EC2_METADATA_DISABLED", "AWS_EC2_METADATA_SERVICE_ENDPOINT",
    "AWS_EC2_METADATA_SERVICE_ENDPOINT_MODE", "AWS_EC2_METADATA_V1_DISABLED",
    "AWS_SHARED_CREDENTIALS_FILE", "AWS_CONFIG_FILE", "AWS_WEB_IDENTITY_TOKEN_FILE",
    "AWS_ROLE_ARN", "AWS_ROLE_SESSION_NAME",
  ];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "unissential-dev-imds-"));
  try {
    for (const key of keys) delete process.env[key];
    process.env.AWS_EC2_METADATA_SERVICE_ENDPOINT = `http://127.0.0.1:${server.address().port}`;
    process.env.AWS_SHARED_CREDENTIALS_FILE = path.join(directory, "no-credentials");
    process.env.AWS_CONFIG_FILE = process.env.AWS_SHARED_CREDENTIALS_FILE;
    const credentials = await defaultProvider({ timeout: 1000, maxRetries: 0 })();
    assert.equal(credentials.accessKeyId, "synthetic-access");
    assert.equal(credentials.sessionToken, "synthetic-session");
    assert.deepEqual(requests, [
      ["PUT", "/latest/api/token", undefined],
      ["GET", "/latest/meta-data/iam/security-credentials/", "synthetic-token"],
      ["GET", "/latest/meta-data/iam/security-credentials/synthetic-role", "synthetic-token"],
    ]);
  } finally {
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    fs.rmdirSync(directory);
  }
});
