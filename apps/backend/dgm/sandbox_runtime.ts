import { getEnv } from "../utils/security.ts";
import type { SandboxResult } from "./types.ts";

/**
 * Docker-based agent isolation runtime.
 * Runs agent code inside a sandboxed Docker container with strict
 * resource limits and no network access.
 */
export class SandboxRuntime {
  private timeoutMs: number;
  private memoryLimitMb: number;
  private dockerImage: string;

  constructor(opts: { timeoutMs: number; memoryLimitMb: number }) {
    this.timeoutMs = opts.timeoutMs;
    this.memoryLimitMb = opts.memoryLimitMb;
    this.dockerImage = getEnv("DGM_SANDBOX_IMAGE") || "deno:alpine";
  }

  /**
   * Run an agent inside a sandboxed Docker container against a given task.
   * The container is created with --network=none and memory constraints.
   */
  async runAgent(agentPath: string, task: string): Promise<SandboxResult> {
    const containerId = `dgm-sandbox-${crypto.randomUUID().slice(0, 8)}`;
    const startTime = Date.now();

    console.log(`[DGM] SandboxRuntime: running agent at ${agentPath} (container: ${containerId})`);

    const args = [
      "run",
      "--rm",
      `--name=${containerId}`,
      "--network=none",
      `--memory=${this.memoryLimitMb}m`,
      "--cpus=1",
      "--read-only",
      "--tmpfs=/tmp:size=64m",
      "-v", `${agentPath}:/agent:ro`,
      "-e", `TASK=${task}`,
      this.dockerImage,
      "deno", "run", "--allow-read=/agent", "--allow-write=/tmp", "/agent/main.ts",
    ];

    try {
      const result = await this.execDocker(args, containerId);
      const durationMs = Date.now() - startTime;

      console.log(
        `[DGM] SandboxRuntime: container ${containerId} exited with code ${result.exitCode} in ${durationMs}ms`,
      );

      return {
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        durationMs,
        timedOut: result.timedOut,
      };
    } catch (error) {
      const durationMs = Date.now() - startTime;
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[DGM] SandboxRuntime: container ${containerId} error: ${message}`);

      return {
        exitCode: -1,
        stdout: "",
        stderr: message,
        durationMs,
        timedOut: false,
      };
    }
  }

  /**
   * Validate that an agent's code can be parsed and type-checked
   * inside the sandbox without executing it.
   */
  async validateAgent(agentPath: string): Promise<SandboxResult> {
    const containerId = `dgm-validate-${crypto.randomUUID().slice(0, 8)}`;
    const startTime = Date.now();

    console.log(`[DGM] SandboxRuntime: validating agent at ${agentPath}`);

    const args = [
      "run",
      "--rm",
      `--name=${containerId}`,
      "--network=none",
      `--memory=${this.memoryLimitMb}m`,
      "--cpus=1",
      "--read-only",
      "-v", `${agentPath}:/agent:ro`,
      this.dockerImage,
      "deno", "check", "/agent/main.ts",
    ];

    try {
      const result = await this.execDocker(args, containerId);
      const durationMs = Date.now() - startTime;

      console.log(
        `[DGM] SandboxRuntime: validation for ${agentPath} exited with code ${result.exitCode} in ${durationMs}ms`,
      );

      return {
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        durationMs,
        timedOut: result.timedOut,
      };
    } catch (error) {
      const durationMs = Date.now() - startTime;
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[DGM] SandboxRuntime: validation error: ${message}`);

      return {
        exitCode: -1,
        stdout: "",
        stderr: message,
        durationMs,
        timedOut: false,
      };
    }
  }

  /**
   * Execute a Docker command with timeout enforcement and output capture.
   */
  private async execDocker(
    args: string[],
    containerId: string,
  ): Promise<{ exitCode: number; stdout: string; stderr: string; timedOut: boolean }> {
    const controller = new AbortController();
    let timedOut = false;

    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      // Force-kill the container on timeout
      this.forceKillContainer(containerId);
    }, this.timeoutMs);

    try {
      const command = new Deno.Command("docker", {
        args,
        stdout: "piped",
        stderr: "piped",
        signal: controller.signal,
      });

      const process = command.spawn();
      const output = await process.output();

      const stdout = new TextDecoder().decode(output.stdout).slice(0, 100_000);
      const stderr = new TextDecoder().decode(output.stderr).slice(0, 100_000);

      return {
        exitCode: output.code,
        stdout,
        stderr,
        timedOut: false,
      };
    } catch (error) {
      if (timedOut) {
        return {
          exitCode: -1,
          stdout: "",
          stderr: `Container timed out after ${this.timeoutMs}ms`,
          timedOut: true,
        };
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * Force-kill a Docker container by name.
   */
  private async forceKillContainer(containerId: string): Promise<void> {
    try {
      const command = new Deno.Command("docker", {
        args: ["kill", containerId],
        stdout: "null",
        stderr: "null",
      });
      await command.output();
      console.log(`[DGM] SandboxRuntime: force-killed container ${containerId}`);
    } catch {
      // Container may already be stopped; ignore
    }
  }
}
