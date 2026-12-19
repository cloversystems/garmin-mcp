// A stand-in for Garmin's Personal API, for local end-to-end tests only.
import { createServer } from "node:http";

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
let tokenRequests = 0;
const seen = [];

createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/__seen") return res.end(JSON.stringify({ tokenRequests, seen }));
  if (url.pathname.endsWith("/personal-api-key/token")) {
    if (req.method !== "POST" || req.headers.authorization !== "ApiKey test-key") {
      res.statusCode = 401;
      return res.end("bad key");
    }
    tokenRequests++;
    const exp = Math.floor(Date.now() / 1000) + 86400;
    return res.end(`${b64({ alg: "none" })}.${b64({ exp })}.sig`);
  }
  if (req.headers.authorization?.startsWith("Bearer ") !== true || req.method !== "GET") {
    res.statusCode = 401;
    return res.end("no token");
  }
  seen.push(url.pathname + url.search);
  res.setHeader("Content-Type", "application/json");
  if (url.pathname.includes("/hrv/2026-01-01")) {
    res.statusCode = 204;
    return res.end();
  }
  res.end(JSON.stringify({ mock: true, path: url.pathname, query: Object.fromEntries(url.searchParams) }));
}).listen(8799, "127.0.0.1", () => console.log("mock garmin on 8799"));
