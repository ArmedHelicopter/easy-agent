/**
 * Skill Dependency Directed Acyclic Graph (DAG) Engine.
 *
 * Implements dependency graph construction, Tarjan/DFS circular dependency
 * detection, topological sorting, transitive prerequisite resolution,
 * and execution-order planning for interdependent skills.
 */

import type { Skill } from "../../types/types.js";

/**
 * Error thrown when a circular dependency is detected in the skill DAG.
 */
export class SkillCyclicDependencyError extends Error {
  public readonly cyclePath: string[];

  constructor(cyclePath: string[]) {
    const formattedPath = cyclePath.join(" -> ");
    super(`Circular skill dependency detected: ${formattedPath}`);
    this.name = "SkillCyclicDependencyError";
    this.cyclePath = cyclePath;
    Object.setPrototypeOf(this, SkillCyclicDependencyError.prototype);
  }
}

/**
 * Directed Acyclic Graph representing dependencies between skills.
 *
 * An edge A -> B indicates skill A depends on skill B (B must be available/executed before A).
 */
export class SkillDag {
  private skills = new Map<string, Skill>();
  private dependencies = new Map<string, string[]>(); // skillName -> direct prerequisites
  private dependents = new Map<string, string[]>(); // skillName -> direct downstream dependents

  constructor(skills?: Skill[]) {
    if (skills && skills.length > 0) {
      this.buildGraph(skills);
    }
  }

  /**
   * Factory method to build and validate a SkillDag.
   * Throws `SkillCyclicDependencyError` if any cycle is detected.
   */
  public static build(skills: Skill[]): SkillDag {
    const dag = new SkillDag();
    dag.buildGraph(skills);
    return dag;
  }

  /**
   * Populate the graph from a list of skills and perform cycle detection.
   * Throws `SkillCyclicDependencyError` if any cycle is detected.
   */
  public buildGraph(skills: Skill[]): void {
    this.skills.clear();
    this.dependencies.clear();
    this.dependents.clear();

    for (const skill of skills) {
      this.skills.set(skill.name, skill);
      const deps = skill.depends_on ?? skill.frontmatter.depends_on ?? [];
      this.dependencies.set(skill.name, [...deps]);
      if (!this.dependents.has(skill.name)) {
        this.dependents.set(skill.name, []);
      }
    }

    // Build reverse dependency (dependents) mapping
    for (const [name, deps] of this.dependencies.entries()) {
      for (const dep of deps) {
        const list = this.dependents.get(dep) ?? [];
        list.push(name);
        this.dependents.set(dep, list);
      }
    }

    // Perform cycle detection across all nodes
    this.detectCycles();
  }

  /**
   * Detect cycles using depth-first search (3-color node state).
   * Throws `SkillCyclicDependencyError` on the first detected cycle.
   */
  private detectCycles(): void {
    const enum State {
      UNVISITED = 0,
      VISITING = 1,
      VISITED = 2,
    }

    const state = new Map<string, State>();
    for (const name of this.skills.keys()) {
      state.set(name, State.UNVISITED);
    }

    const path: string[] = [];

    const dfs = (node: string): void => {
      state.set(node, State.VISITING);
      path.push(node);

      const deps = this.dependencies.get(node) ?? [];
      for (const dep of deps) {
        const depState = state.get(dep);
        if (depState === State.VISITING) {
          // Cycle found! Extract the cycle path from the recursion stack
          const cycleStartIndex = path.indexOf(dep);
          const cycle = [...path.slice(cycleStartIndex), dep];
          throw new SkillCyclicDependencyError(cycle);
        } else if (depState === State.UNVISITED || depState === undefined) {
          dfs(dep);
        }
      }

      path.pop();
      state.set(node, State.VISITED);
    };

    for (const name of this.skills.keys()) {
      if (state.get(name) === State.UNVISITED) {
        dfs(name);
      }
    }
  }

  /**
   * Get direct prerequisites declared by a skill.
   */
  public getDirectDependencies(skillName: string): string[] {
    return [...(this.dependencies.get(skillName) ?? [])];
  }

  /**
   * Get all transitive prerequisites required by a skill in topological execution order
   * (deepest prerequisites first). Does not include `skillName` itself.
   */
  public getTransitiveDependencies(skillName: string): string[] {
    const result: string[] = [];
    const visited = new Set<string>();

    const dfs = (curr: string): void => {
      const deps = this.dependencies.get(curr) ?? [];
      for (const dep of deps) {
        if (!visited.has(dep)) {
          visited.add(dep);
          dfs(dep);
          result.push(dep);
        }
      }
    };

    dfs(skillName);
    return result;
  }

  /**
   * Get full prerequisite execution order for a skill, ending with the skill itself.
   * E.g. if A -> B -> C, `getExecutionOrder("A")` returns `["C", "B", "A"]`.
   */
  public getExecutionOrder(skillName: string): string[] {
    const transitive = this.getTransitiveDependencies(skillName);
    return [...transitive, skillName];
  }

  /**
   * Get direct and transitive dependents (skills that depend on `skillName`).
   */
  public getDependents(skillName: string): string[] {
    const result: string[] = [];
    const visited = new Set<string>();

    const dfs = (curr: string): void => {
      const dependents = this.dependents.get(curr) ?? [];
      for (const dep of dependents) {
        if (!visited.has(dep)) {
          visited.add(dep);
          result.push(dep);
          dfs(dep);
        }
      }
    };

    dfs(skillName);
    return result;
  }

  /**
   * Compute a global topological ordering of all registered skills
   * where prerequisites always appear before dependents.
   */
  public getTopologicalOrder(): Skill[] {
    const visited = new Set<string>();
    const order: string[] = [];

    const dfs = (name: string): void => {
      visited.add(name);
      const deps = this.dependencies.get(name) ?? [];
      for (const dep of deps) {
        if (!visited.has(dep)) {
          dfs(dep);
        }
      }
      order.push(name);
    };

    for (const name of this.skills.keys()) {
      if (!visited.has(name)) {
        dfs(name);
      }
    }

    return order
      .map((name) => this.skills.get(name))
      .filter((s): s is Skill => s !== undefined);
  }

  /**
   * Validate that all direct and transitive prerequisites for `skillName`
   * exist in the provided set of available/satisfied skills.
   */
  public validatePrerequisites(
    skillName: string,
    availableSkills: Set<string> | string[],
  ): { satisfied: boolean; missing: string[] } {
    const available = availableSkills instanceof Set ? availableSkills : new Set(availableSkills);
    const transitive = this.getTransitiveDependencies(skillName);
    const missing: string[] = [];

    for (const dep of transitive) {
      if (!available.has(dep)) {
        missing.push(dep);
      }
    }

    return {
      satisfied: missing.length === 0,
      missing,
    };
  }

  /**
   * Check if a skill exists in the graph.
   */
  public hasSkill(skillName: string): boolean {
    return this.skills.has(skillName);
  }

  /**
   * Get a skill by name.
   */
  public getSkill(skillName: string): Skill | undefined {
    return this.skills.get(skillName);
  }
}
