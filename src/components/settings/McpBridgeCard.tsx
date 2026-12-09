"use client";

/**
 * Settings > Audio > AI assistant on this computer: Overline's MCP bridge (ai/mcp-bridge.ts). An assistant such as
 * Claude Desktop runs tools/overline-mcp/overline-mcp.mjs, which shows a pairing code; switched on here with that code,
 * the game lets the assistant read its races, set the next race up from the menus, and say a word on the radio. It
 * never drives. Overline's own card: English in every language for now (REBRANDING.md).
 */
import React, { useEffect, useState } from "react";
import { bridgeStatus, MCP_DEFAULT_PORT, onBridgeStatus, readMcpSettings, saveMcpSettings, type BridgeStatus } from "@/lib/ai/mcp-bridge";
import { SettingsCard } from "./fields";

const STATUS: Record<BridgeStatus, string> = {
  off: "Off",
  connecting: "Connecting…",
  connected: "Connected: your assistant can see your races",
  waiting: "Not reached yet: is your assistant running Overline's bridge, and is the code the one it gave?",
};

export function McpBridgeCard() {
  const [s, setS] = useState(() => (typeof window === "undefined" ? { enabled: false, port: MCP_DEFAULT_PORT, code: "" } : readMcpSettings()));
  const [status, setStatus] = useState<BridgeStatus>(() => bridgeStatus());
  useEffect(() => onBridgeStatus(setStatus), []);
  const save = (next: typeof s) => {
    setS(next);
    saveMcpSettings(next);
  };
  const field = "rounded border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white outline-none focus:border-lc-volt";
  return (
    <SettingsCard
      title="AI assistant on this computer"
      description="Let an AI assistant on this computer (Claude Desktop, or any app that speaks MCP) see your races, set up your next race from the menus, and say a word on your radio. It never drives and never changes a race under way. Nothing leaves this computer."
    >
      <div className="flex flex-col gap-3 px-4 py-3 text-sm text-lc-chalk">
        <p className="m-0 text-white/70">
          In your assistant, add Overline&apos;s bridge: <code>node tools/overline-mcp/overline-mcp.mjs</code> from the game&apos;s folder. Ask it for the pairing code (its <code>pairing</code> tool), then
          enter that code here.
        </p>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={s.enabled} onChange={(e) => save({ ...s, enabled: e.target.checked })} /> Let my assistant connect
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input className={field + " w-36 uppercase"} value={s.code} placeholder="Pairing code" maxLength={16} spellCheck={false} onChange={(e) => setS({ ...s, code: e.target.value.trim().toUpperCase() })} onBlur={() => save(s)} />
          <input
            className={field + " w-24"}
            type="number"
            min={1025}
            max={65535}
            value={s.port}
            aria-label="Port"
            onChange={(e) => setS({ ...s, port: Number(e.target.value) || MCP_DEFAULT_PORT })}
            onBlur={() => save(s)}
          />
          <span className={status === "connected" ? "text-lc-volt" : "text-white/60"} aria-live="polite">
            {s.enabled ? STATUS[status] : STATUS.off}
          </span>
        </div>
      </div>
    </SettingsCard>
  );
}
