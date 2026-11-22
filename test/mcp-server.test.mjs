import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleJsonRpcMessage, TOOLS } from "../bin/climeqai-mcp.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.resolve(__dirname, "../bin/climeqai-mcp.mjs");

test("MCP initialize & tools/list expose 23 clean ClimeqAI tools with zero grid telemetry leaks", async () => {
  const initReply = await handleJsonRpcMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2024-11-05" },
  });
  assert.equal(initReply.result.protocolVersion, "2024-11-05");
  assert.equal(initReply.result.serverInfo.name, "climeqai-mcp-server");

  const listReply = await handleJsonRpcMessage({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
  });
  assert.equal(listReply.result.tools.length, 23);
  assert.equal(TOOLS.length, 23);

  const serialized = JSON.stringify(listReply.result.tools);
  for (const forbidden of ["grid/live", "grid/forecast", "shift-load", "cloud/intensity"]) {
    assert.equal(serialized.includes(forbidden), false, `Forbidden token found: ${forbidden}`);
  }
});

test("MCP tools/call forwards X-Api-Key & Mapping Agent v1 payload and supports unauthenticated DPP", async () => {
  const received = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      received.push({
        method: req.method,
        url: req.url,
        apiKey: req.headers["x-api-key"] || null,
        body: raw ? JSON.parse(raw) : null,
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          success: true,
          data: {
            co2eTotalKg: 142.8,
            quality: "accept",
            notices: [{ severity: "info", code: "inflation_applied", message: "CPI deflator applied." }],
          },
        })
      );
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    process.env.CLIMEQ_BASE_URL = `http://127.0.0.1:${port}`;
    delete process.env.CLIMEQ_API_KEY;

    // 1. Missing API key on M2M tool -> graceful isError=true
    const missingKeyRes = await handleJsonRpcMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "climeq_list_unit_types", arguments: {} },
    });
    assert.equal(missingKeyRes.result.isError, true);
    assert.match(missingKeyRes.result.content[0].text, /missing_api_key_env/);

    // 2. Public DPP resolution works even without CLIMEQ_API_KEY
    const dppRes = await handleJsonRpcMessage({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: {
        name: "climeq_verify_dpp",
        arguments: { gtin: "08690000000017", serial: "SN-42" },
      },
    });
    assert.equal(dppRes.result.isError, false);
    assert.equal(received.at(-1).url, "/api/public/dpp/01/08690000000017/21/SN-42");
    assert.equal(received.at(-1).apiKey, null);

    // 3. Authenticated VALENQ Engine Mapping Agent v1 estimate
    process.env.CLIMEQ_API_KEY = "sust_0123456789abcdef0123456789abcdef0123456789abcdef";
    const valenqRes = await handleJsonRpcMessage({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: {
        name: "climeq_valenq_estimate",
        arguments: {
          text: "Cloud security consulting",
          amount: 10000,
          unit: "EUR",
          region: "DE",
          applyInflationAdjustment: 2026,
          excludeSource: ["LegacyArchive"],
          accessType: "public",
          explainResults: true,
        },
      },
    });
    assert.equal(valenqRes.result.isError, false);
    assert.equal(received.at(-1).url, "/api/v1/integrations/mapping-agent/estimate");
    assert.equal(received.at(-1).apiKey, process.env.CLIMEQ_API_KEY);
    assert.equal(received.at(-1).body.applyInflationAdjustment, 2026);
    assert.deepEqual(received.at(-1).body.excludeSource, ["LegacyArchive"]);
  } finally {
    server.close();
  }
});

test("Stdio child process handles newline-delimited JSON-RPC 2.0 end-to-end", async () => {
  const child = spawn(process.execPath, [BIN_PATH], { stdio: ["pipe", "pipe", "pipe"] });
  const lines = [];

  const done = new Promise((resolve, reject) => {
    let buf = "";
    child.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const parts = buf.split("\n");
      buf = parts.pop() || "";
      for (const p of parts) {
        if (p.trim()) lines.push(JSON.parse(p));
      }
      if (lines.length >= 2) resolve();
    });
    child.on("error", reject);
  });

  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "resources/list" }) + "\n");

  await done;
  child.kill();

  assert.equal(lines[0].id, 1);
  assert.equal(lines[0].result.serverInfo.name, "climeqai-mcp-server");
  assert.equal(lines[1].id, 2);
  assert.equal(lines[1].result.resources.length, 2);
});
