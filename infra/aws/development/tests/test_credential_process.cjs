const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { test } = require("node:test");

const backendRequire = createRequire(path.resolve(__dirname, "../../../../backend/package.json"));
const { defaultProvider } = backendRequire("@aws-sdk/credential-provider-node");

test("SDK process credentials use the broker client and refresh before expiration", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "unissential-dev-process-"));
  const config = path.join(directory, "config");
  const preload = path.join(directory, "mock-http.cjs");
  const counter = path.join(directory, "calls");
  const client = path.resolve(__dirname, "../scripts/credential-client.cjs");
  const keys = [
    "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_PROFILE",
    "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI", "AWS_CONTAINER_CREDENTIALS_FULL_URI",
    "AWS_EC2_METADATA_DISABLED", "AWS_SHARED_CREDENTIALS_FILE", "AWS_CONFIG_FILE",
    "AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_ROLE_ARN", "UNISSENTIAL_DEV_TEST_COUNTER",
  ];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const originalNow = Date.now;
  try {
    fs.writeFileSync(preload, `
      const { EventEmitter } = require("node:events");
      const fs = require("node:fs");
      const readFileSync = fs.readFileSync;
      fs.readFileSync = (file, ...args) => file === "/run/development/secrets/broker-token"
        ? "synthetic-token-".repeat(4) : readFileSync(file, ...args);
      require("node:http").get = (url, options, callback) => {
        if (url !== "http://172.29.231.1:8185/credentials") throw new Error("Unexpected URL");
        if (options.headers.Authorization !== "Bearer " + "synthetic-token-".repeat(4))
          throw new Error("Missing broker authorization");
        fs.appendFileSync(process.env.UNISSENTIAL_DEV_TEST_COUNTER, "x");
        const request = new EventEmitter();
        request.destroy = (error) => request.emit("error", error);
        process.nextTick(() => {
          const response = new EventEmitter();
          response.statusCode = 200;
          response.setEncoding = () => {};
          callback(response);
          response.emit("data", JSON.stringify({
            Version: 1, AccessKeyId: "synthetic-access", SecretAccessKey: "synthetic-secret",
            SessionToken: "synthetic-session", Expiration: new Date(Date.now() + 600000).toISOString()
          }));
          response.emit("end");
        });
        return request;
      };
    `);
    fs.writeFileSync(config, `[profile unissential-dev-image]\ncredential_process = node --require "${preload}" "${client}"\n`);
    for (const key of keys) delete process.env[key];
    process.env.AWS_PROFILE = "unissential-dev-image";
    process.env.AWS_CONFIG_FILE = config;
    process.env.AWS_SHARED_CREDENTIALS_FILE = path.join(directory, "missing");
    process.env.AWS_EC2_METADATA_DISABLED = "true";
    process.env.UNISSENTIAL_DEV_TEST_COUNTER = counter;

    const provider = defaultProvider();
    assert.equal((await provider()).accessKeyId, "synthetic-access");
    const initialCalls = fs.readFileSync(counter, "utf8").length;
    assert.equal((await provider()).sessionToken, "synthetic-session");
    assert.equal(fs.readFileSync(counter, "utf8").length, initialCalls);
    Date.now = () => originalNow() + 6 * 60 * 1000;
    assert.equal((await provider()).accessKeyId, "synthetic-access");
    for (let attempt = 0; attempt < 100 && fs.readFileSync(counter, "utf8").length === initialCalls; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(fs.readFileSync(counter, "utf8").length > initialCalls);
  } finally {
    Date.now = originalNow;
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    for (const file of [config, preload, counter]) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    fs.rmdirSync(directory);
  }
});
