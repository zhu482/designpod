import { describe, expect, it } from "vitest";
import { probeLocalModelServers } from "./local-model-probe.js";

describe("probeLocalModelServers", () => {
  it("probes Ollama (/api/tags fallback), LM Studio (/v1/models), and unreachable vLLM gracefully", async () => {
    const fakeFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url === "http://127.0.0.1:11434/v1/models") {
        return new Response(null, { status: 404 });
      }
      if (url === "http://127.0.0.1:11434/api/tags") {
        return new Response(
          JSON.stringify({ models: [{ name: "qwen3:8b" }, { name: "llama3.2:3b" }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === "http://127.0.0.1:1234/v1/models") {
        return new Response(JSON.stringify({ data: [{ id: "qwen2.5-coder-7b" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error("connect ECONNREFUSED 127.0.0.1:8000");
    }) as typeof fetch;

    const result = await probeLocalModelServers({ fetchImpl: fakeFetch, timeoutMs: 500 });
    expect(result.scannedAt).toBeTruthy();
    expect(result.servers).toHaveLength(3);

    const ollama = result.servers.find((s) => s.id === "ollama-local");
    const lmStudio = result.servers.find((s) => s.id === "lm-studio");
    const vllm = result.servers.find((s) => s.id === "vllm-local");

    expect(ollama).toMatchObject({
      reachable: true,
      baseUrl: "http://127.0.0.1:11434/v1",
      models: ["qwen3:8b", "llama3.2:3b"],
    });
    expect(lmStudio).toMatchObject({
      reachable: true,
      baseUrl: "http://127.0.0.1:1234/v1",
      models: ["qwen2.5-coder-7b"],
    });
    expect(vllm).toMatchObject({
      reachable: false,
      baseUrl: "http://127.0.0.1:8000/v1",
      models: [],
    });
    expect(vllm?.error).toBeTruthy();
  });
});
