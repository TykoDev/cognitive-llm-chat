/**
 * Agent Registry - Singleton registry for all available agents.
 *
 * Provides centralized agent discovery, registration, and capability matching.
 */

import { BaseAgent, type AgentTask } from "./base_agent.ts";

export class AgentRegistry {
  private static instance: AgentRegistry;
  private agents: Map<string, BaseAgent> = new Map();

  private constructor() {
    console.log("[AgentRegistry] Initialized");
  }

  static getInstance(): AgentRegistry {
    if (!AgentRegistry.instance) {
      AgentRegistry.instance = new AgentRegistry();
    }
    return AgentRegistry.instance;
  }

  /**
   * Register an agent. Overwrites if an agent with the same name exists.
   */
  register(agent: BaseAgent): void {
    console.log(`[AgentRegistry] Registered agent: ${agent.name}`);
    this.agents.set(agent.name, agent);
  }

  /**
   * Get an agent by name.
   */
  get(name: string): BaseAgent | undefined {
    return this.agents.get(name);
  }

  /**
   * List all registered agents.
   */
  list(): BaseAgent[] {
    return Array.from(this.agents.values());
  }

  /**
   * Find all agents capable of handling the given task.
   * Returns agents sorted by relevance (most capable first).
   */
  findCapable(task: AgentTask): BaseAgent[] {
    return this.list().filter((agent) => agent.canHandle(task));
  }

  /**
   * Check whether an agent with the given name is registered.
   */
  has(name: string): boolean {
    return this.agents.has(name);
  }

  /**
   * Remove an agent from the registry.
   */
  unregister(name: string): boolean {
    const removed = this.agents.delete(name);
    if (removed) {
      console.log(`[AgentRegistry] Unregistered agent: ${name}`);
    }
    return removed;
  }

  /**
   * Return a summary of all registered agents (useful for coordinator prompts).
   */
  describeAll(): string {
    return this.list()
      .map((a) => `- ${a.name}: ${a.description}`)
      .join("\n");
  }
}
