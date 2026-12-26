import { useState } from "react";
import { ChevronDown, ChevronRight, ShieldAlert, Wrench, CheckCircle2 } from "lucide-react";
import type { ToolCallRecord } from "../lib/api";

export function ToolTrace({ toolCalls, defaultOpen = false }: { toolCalls: ToolCallRecord[]; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  if (!toolCalls || toolCalls.length === 0) return null;
  const blockedCount = toolCalls.filter((t) => !t.ok).length;
  const totalMs = Math.round(toolCalls.reduce((sum, t) => sum + (t.duration_ms || 0), 0));

  return (
    <div className="tool-trace">
      <button
        type="button"
        className="tool-trace-toggle"
        onClick={() => setOpen((o) => !o)}
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <Wrench size={12} />
        <span>
          {toolCalls.length} MCP tool call{toolCalls.length === 1 ? "" : "s"} · {totalMs}ms
        </span>
        {blockedCount > 0 && (
          <span className="chip chip-danger" style={{ padding: "1px 7px", fontSize: "0.68rem" }}>
            {blockedCount} blocked
          </span>
        )}
      </button>

      {open && (
        <div className="tool-trace-list">
          {toolCalls.map((tc, idx) => {
            const isExpanded = expandedIdx === idx;
            return (
              <div key={idx} className="tool-trace-item">
                <div
                  className="tool-trace-head"
                  style={{ cursor: "pointer" }}
                  onClick={() => setExpandedIdx(isExpanded ? null : idx)}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {tc.ok ? (
                      <CheckCircle2 size={13} color="var(--veg)" />
                    ) : (
                      <ShieldAlert size={13} color="var(--danger)" />
                    )}
                    <strong style={{ color: "var(--ink)" }}>{tc.name}</strong>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ color: "var(--ink-muted)", fontSize: "0.72rem" }}>{tc.duration_ms}ms</span>
                    <span
                      className={`chip ${tc.ok ? "chip-veg" : "chip-danger"}`}
                      style={{ padding: "1px 6px", fontSize: "0.66rem" }}
                    >
                      {tc.ok ? "OK" : "BLOCKED"}
                    </span>
                  </div>
                </div>
                <div className="tool-trace-summary">{tc.summary}</div>
                {isExpanded && (
                  <pre className="tool-trace-json">
                    {JSON.stringify({ args: tc.args, response: tc.raw }, null, 2).slice(0, 1800)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
