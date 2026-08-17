/**
 * Ephemeral Turn-Scoped Skill Tool Permission Isolation.
 *
 * Prevents security leaks where skill `allowed-tools` declarations permanently
 * alter session-level permission rules. Instead, permissions are scoped strictly
 * to active skill execution frames and evaporate upon turn completion.
 */

export class EphemeralSkillPermissionScope {
  private activeScopes = new Map<string, Set<string>>(); // skillName -> Set of allowed tools

  /**
   * Push tool permissions for an activated skill.
   */
  public pushSkillPermissions(skillName: string, allowedTools: string[]): void {
    if (!allowedTools || allowedTools.length === 0) return;
    const existing = this.activeScopes.get(skillName) ?? new Set<string>();
    for (const tool of allowedTools) {
      existing.add(tool);
    }
    this.activeScopes.set(skillName, existing);
  }

  /**
   * Pop/remove tool permissions when a skill execution completes.
   */
  public popSkillPermissions(skillName: string): void {
    this.activeScopes.delete(skillName);
  }

  /**
   * Get all tool names currently allowed under active skill scopes.
   */
  public getActiveSkillPermissions(): string[] {
    const allAllowed = new Set<string>();
    for (const tools of this.activeScopes.values()) {
      for (const tool of tools) {
        allAllowed.add(tool);
      }
    }
    return [...allAllowed];
  }

  /**
   * Check if a specific tool is permitted under any currently active skill frame.
   */
  public isToolAllowed(toolName: string): boolean {
    for (const tools of this.activeScopes.values()) {
      if (tools.has(toolName)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Reset all ephemeral permissions (called at the end of every turn/query).
   */
  public clear(): void {
    this.activeScopes.clear();
  }
}

/** Global singleton instance for runtime skill permission scoping */
export const ephemeralSkillPermissions = new EphemeralSkillPermissionScope();
