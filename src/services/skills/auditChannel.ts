/**
 * Audit Channel for Scientific Precondition Type-Gating.
 *
 * Keeps a transparent, structured log of every skill excluded by the type checker,
 * complete with explicit causal rejection reasons, timestamps, and active state snapshots.
 */

import type { SessionScientificState, TypeCheckResult } from "./types/scientificTypes.js";

export interface AuditRecord {
  timestamp: number;
  toolName: string;
  pluginId?: string;
  rejectionReasons: string[];
  softWarnings: string[];
  sessionStateSnapshot: {
    ligandFormat?: string;
    receptorFormat?: string;
    bindingMode?: string;
    searchScope?: string;
    pipelineStates: string[];
  };
}

class GatingAuditChannel {
  private records: Map<string, AuditRecord> = new Map();

  public recordRejection(
    result: TypeCheckResult,
    state: SessionScientificState,
    pluginId?: string,
  ): void {
    this.records.set(result.toolName, {
      timestamp: Date.now(),
      toolName: result.toolName,
      pluginId,
      rejectionReasons: result.rejectionReasons,
      softWarnings: result.softWarnings,
      sessionStateSnapshot: {
        ligandFormat: state.activeLigand?.format,
        receptorFormat: state.activeReceptor?.format,
        bindingMode: state.bindingMode,
        searchScope: state.searchScope,
        pipelineStates: Array.from(state.pipelineStates),
      },
    });
  }

  public getRecord(toolName: string): AuditRecord | undefined {
    return this.records.get(toolName);
  }

  public getRecords(): AuditRecord[] {
    return Array.from(this.records.values());
  }

  public getAllRecords(): AuditRecord[] {
    return Array.from(this.records.values());
  }

  public clear(): void {
    this.records.clear();
  }

  public formatAuditSummary(): string {
    if (this.records.size === 0) {
      return "Audit Channel: No tools currently gated out.";
    }

    const lines: string[] = [`Audit Channel (${this.records.size} tools excluded by type-gating):`];
    for (const record of this.records.values()) {
      const provenanceTag = record.pluginId ? `[Plugin: ${record.pluginId}] ` : "";
      lines.push(
        `  - [GATED] ${provenanceTag}${record.toolName}: ${record.rejectionReasons.join("; ")}`,
      );
    }
    return lines.join("\n");
  }
}

export const auditChannel = new GatingAuditChannel();
