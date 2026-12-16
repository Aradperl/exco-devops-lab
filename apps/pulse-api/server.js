// Tiny API used as the vehicle for learning deployment tooling.
// Uses only Node built-ins plus the `redis` client.
const http = require("http");
const { createClient } = require("redis");

const PORT = process.env.PORT || 3000;
const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
const VERSION = process.env.APP_VERSION || "v1";

const redis = createClient({ url: REDIS_URL });
redis.on("error", (err) => console.error("redis error:", err.message));

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/health") {
      return send(res, 200, { status: "ok", version: VERSION });
    }
    if (req.method === "GET" && req.url === "/count") {
      const count = Number((await redis.get("hits")) || 0);
      return send(res, 200, { count, version: VERSION });
    }
    if (req.method === "POST" && req.url === "/hit") {
      const count = await redis.incr("hits");
      return send(res, 200, { count, version: VERSION });
    }
    send(res, 404, { error: "not found" });
  } catch (err) {
    send(res, 500, { error: err.message });
  }
});

redis.connect().catch((err) => console.error("initial redis connect failed:", err.message));
server.listen(PORT, () => console.log(`pulse-api ${VERSION} listening on ${PORT}`));

process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});
