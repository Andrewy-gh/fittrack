import { generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";

// Publish only the public half; no reusable signing credential on disk or in CI.
const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const body = JSON.stringify({
  keys: [{ ...publicKey.export({ format: "jwk" }), kid: "local-e2e", alg: "ES256", use: "sig" }],
});
const path = "/.well-known/jwks.json";
const server = createServer((req, res) => {
  if (req.method !== "GET" || req.url !== path) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "Content-Type": "application/json" }).end(body);
});

// stdout is a readiness signal: print the URL only after we own the socket.
server.listen(0, "127.0.0.1", () => {
  console.log(`http://127.0.0.1:${server.address().port}${path}`);
});
