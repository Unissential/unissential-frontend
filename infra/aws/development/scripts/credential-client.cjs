const http = require("node:http");
const fs = require("node:fs");

let token;
try {
  token = fs.readFileSync("/run/development/secrets/broker-token", "utf8").trim();
  if (token.length < 48 || token.length > 256) throw new Error("Invalid token");
} catch {
  console.error("Credential broker authentication unavailable");
  process.exit(1);
}
const request = http.get("http://172.29.231.1:8185/credentials", {
  timeout: 35000, headers: { Authorization: `Bearer ${token}` },
}, (response) => {
  let body = "";
  response.setEncoding("utf8");
  response.on("data", (chunk) => {
    body += chunk;
    if (body.length > 16384) request.destroy(new Error("Credential response too large"));
  });
  response.on("end", () => {
    if (response.statusCode !== 200) {
      console.error("Credential broker unavailable");
      process.exitCode = 1;
      return;
    }
    try {
      const credentials = JSON.parse(body);
      if (credentials.Version !== 1 || !credentials.AccessKeyId || !credentials.SecretAccessKey ||
          !credentials.SessionToken || !credentials.Expiration) throw new Error("Invalid credentials");
      process.stdout.write(JSON.stringify(credentials));
    } catch {
      console.error("Invalid credential broker response");
      process.exitCode = 1;
    }
  });
});
request.on("timeout", () => request.destroy(new Error("Credential broker timeout")));
request.on("error", () => {
  console.error("Credential broker request failed");
  process.exitCode = 1;
});
