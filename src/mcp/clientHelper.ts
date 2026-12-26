import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export interface McpToolCallRecord {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  duration_ms: number;
  summary: string;
  raw?: unknown;
}

export class TwiggyMcpClientSession {
  private client: Client;
  private transport: StreamableHTTPClientTransport;
  private connected = false;

  constructor(private mcpUrl: string, private bearerToken: string) {
    this.client = new Client({ name: "genie-web-agent", version: "1.0.0" });
    this.transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${bearerToken}`,
        },
      },
    });
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    await this.client.connect(this.transport);
    this.connected = true;
  }

  async listTools() {
    await this.connect();
    return this.client.listTools();
  }

  async callTool(
    name: string,
    args: Record<string, unknown> = {}
  ): Promise<{ ok: boolean; data: Record<string, unknown>; durationMs: number; raw: unknown }> {
    await this.connect();
    const start = performance.now();
    const result = await this.client.callTool({ name, arguments: args });
    const durationMs = Number((performance.now() - start).toFixed(1));
    const isError = Boolean((result as { isError?: boolean }).isError);

    let data: Record<string, unknown> = {};
    const structured = (result as { structuredContent?: Record<string, unknown> }).structuredContent;
    if (structured && typeof structured === "object") {
      data = structured;
    } else {
      const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
      const firstText = content.find((c) => c.type === "text")?.text;
      if (firstText) {
        try {
          data = JSON.parse(firstText) as Record<string, unknown>;
        } catch {
          data = { text: firstText };
        }
      }
    }

    return { ok: !isError, data, durationMs, raw: result };
  }

  async close(): Promise<void> {
    try {
      await this.client.close();
      await this.transport.close();
    } catch {
      // Ignore shutdown races.
    }
    this.connected = false;
  }
}
