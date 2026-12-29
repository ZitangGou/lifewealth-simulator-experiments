import { createServer } from "node:http";
import { hybridEventDraft, modelEventDraft } from "./event-model.mjs";

const port = 8766;
const origins = new Set(["http://127.0.0.1:8765", "http://localhost:8765"]);
const useHybridFallback = process.env.LIFEWEALTH_HYBRID_FALLBACK !== "0";
const options = {
  baseUrl: process.env.LIFEWEALTH_MODEL_URL ?? "http://127.0.0.1:18765/v1",
  model: process.env.LIFEWEALTH_MODEL ?? "Qwen2.5-1.5B-Instruct-Q4_K_M",
  apiKey: process.env.LIFEWEALTH_MODEL_KEY,
};

createServer(async (request, response) => {
  const send = (status, body) => {
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    response.end(JSON.stringify(body));
  };
  if (request.url !== "/api/event-draft") return send(404, { error: "Not found" });
  const origin = request.headers.origin;
  if (origin && !origins.has(origin)) return send(403, { error: "Origin not allowed" });
  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }
  if (request.method === "OPTIONS") {
    response.writeHead(204, { "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" });
    return response.end();
  }
  if (request.method !== "POST") return send(405, { error: "Use POST" });
  if (!/^application\/json(?:;|$)/i.test(request.headers["content-type"] ?? "")) {
    return send(415, { error: "Expected JSON" });
  }
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > 8192) return send(413, { error: "Request is too large" });
      chunks.push(chunk);
    }
    const { input, context } = JSON.parse(Buffer.concat(chunks).toString("utf8")) ?? {};
    const { model, draft, error, fallbackUsed = false, source = "llm" } = useHybridFallback
      ? await hybridEventDraft(input, context, options)
      : await modelEventDraft(input, context, options);
    return draft ? send(200, { model, draft, fallbackUsed, source }) : send(422, { error });
  } catch (error) {
    if (error instanceof RangeError || error instanceof SyntaxError) return send(400, { error: error.message });
    return send(502, { error: "Event model unavailable" });
  }
}).listen(port, "127.0.0.1", () => console.log(`Event drafts at http://127.0.0.1:${port}/api/event-draft`));
