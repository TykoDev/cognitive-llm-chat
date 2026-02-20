import { getEnv } from "../utils/security.ts";
import { SandboxRuntime } from "./sandbox_runtime.ts";
import type {
  DGMAgent,
  EvaluationResult,
  ModificationProposal,
  ModificationResult,
} from "./types.ts";

/**
 * LLM-driven self-modification engine.
 * Analyzes evaluation logs from a parent agent and proposes code changes,
 * then applies those changes to a cloned child agent.
 */
export class SelfModificationEngine {
  private sandbox: SandboxRuntime;
  private llmEndpoint: string;
  private llmApiKey: string;
  private llmModel: string;

  constructor(sandbox: SandboxRuntime) {
    this.sandbox = sandbox;
    this.llmEndpoint = getEnv("DGM_LLM_ENDPOINT") ||
      "https://api.openai.com/v1/chat/completions";
    this.llmApiKey = getEnv("DGM_LLM_API_KEY") || getEnv("OPENAI_API_KEY");
    this.llmModel = getEnv("DGM_LLM_MODEL") || "gpt-5-mini";
  }

  /**
   * Analyze evaluation logs from the parent agent and propose a modification.
   * Calls the LLM with the parent's code context and eval results to generate
   * a targeted improvement proposal with a diff.
   */
  async propose(
    parent: DGMAgent,
    evalLogs: EvaluationResult[],
  ): Promise<ModificationProposal> {
    console.log(`[DGM] SelfModificationEngine: proposing modification for agent ${parent.id}`);

    // Read the parent agent's main source files for context
    const sourceContext = await this.readAgentSource(parent.codebasePath);

    // Build the LLM prompt
    const prompt = this.buildProposalPrompt(parent, evalLogs, sourceContext);

    // Call the LLM for a modification proposal
    const response = await this.callLLM(prompt);

    // Parse the LLM response into a structured proposal
    const proposal = this.parseProposalResponse(response);

    console.log(
      `[DGM] SelfModificationEngine: proposed "${proposal.summary}" targeting ${proposal.targetFiles.length} files`,
    );

    return proposal;
  }

  /**
   * Clone the parent agent's codebase, apply the proposed diff,
   * and validate the resulting child via syntax checking in the sandbox.
   */
  async apply(
    parent: DGMAgent,
    proposal: ModificationProposal,
  ): Promise<ModificationResult> {
    console.log(
      `[DGM] SelfModificationEngine: applying proposal "${proposal.summary}" to agent ${parent.id}`,
    );

    const childPath = `${parent.codebasePath}_gen_${Date.now()}`;

    try {
      // Step 1: Clone parent codebase
      await this.cloneAgent(parent.codebasePath, childPath);

      // Step 2: Apply the diff from the proposal
      let applied = false;
      if (proposal.diff) {
        try {
          await this.applyDiff(childPath, proposal.diff);
          applied = true;
        } catch (error) {
          console.warn(`[DGM] Patch failed, falling back to LLM file edits: ${error}`);
        }
      }

      if (!applied) {
        // If no diff provided or patch failed, use the LLM to generate file edits directly
        await this.applyFileEdits(childPath, proposal);
      }

      // Step 3: Validate syntax in sandbox
      const validation = await this.sandbox.validateAgent(childPath);
      if (validation.exitCode !== 0) {
        console.warn(`[DGM] SelfModificationEngine: validation failed: ${validation.stderr}`);
        // Clean up invalid child
        await this.cleanupAgent(childPath);
        return {
          success: false,
          diff: proposal.diff || "",
          childPath,
          error: `Syntax validation failed: ${validation.stderr.slice(0, 500)}`,
          filesChanged: proposal.targetFiles,
        };
      }

      console.log(
        `[DGM] SelfModificationEngine: successfully applied and validated child at ${childPath}`,
      );

      return {
        success: true,
        diff: proposal.diff || "",
        childPath,
        filesChanged: proposal.targetFiles,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[DGM] SelfModificationEngine: apply failed: ${message}`);
      await this.cleanupAgent(childPath);
      return {
        success: false,
        diff: proposal.diff || "",
        childPath,
        error: message,
        filesChanged: [],
      };
    }
  }

  /**
   * Read source files from an agent's codebase for LLM context.
   */
  private async readAgentSource(agentPath: string): Promise<string> {
    const parts: string[] = [];
    try {
      for await (const entry of Deno.readDir(agentPath)) {
        if (entry.isFile && entry.name.endsWith(".ts")) {
          const content = await Deno.readTextFile(`${agentPath}/${entry.name}`);
          parts.push(`--- ${entry.name} ---\n${content}`);
        }
      }
    } catch (error) {
      console.warn(`[DGM] SelfModificationEngine: could not read agent source: ${error}`);
    }
    return parts.join("\n\n");
  }

  /**
   * Build the prompt for the LLM to analyze evaluation failures
   * and propose targeted code improvements.
   */
  private buildProposalPrompt(
    parent: DGMAgent,
    evalLogs: EvaluationResult[],
    sourceContext: string,
  ): string {
    const failures = evalLogs.filter((r) => !r.success);
    const successes = evalLogs.filter((r) => r.success);
    const avgScore = evalLogs.length > 0
      ? evalLogs.reduce((sum, r) => sum + r.score, 0) / evalLogs.length
      : 0;

    return `You are a Darwin Godel Machine (DGM) self-improvement engine.
Your task is to analyze an agent's evaluation results and propose a targeted code modification to improve performance.

## Agent Info
- ID: ${parent.id}
- Generation: ${parent.generation}
- Current Fitness: ${parent.fitness.toFixed(4)}
- Average Eval Score: ${avgScore.toFixed(4)}
- Successes: ${successes.length}, Failures: ${failures.length}

## Evaluation Failures
${
      failures.slice(0, 10).map((f) =>
        `- Task: ${f.taskId}, Score: ${f.score}, Error: ${f.error || "none"}, Output: ${
          (f.output || "").slice(0, 200)
        }`
      ).join("\n")
    }

## Current Source Code
${sourceContext.slice(0, 20_000)}

## Instructions
1. Analyze the failure patterns above.
2. Propose a SINGLE targeted modification that addresses the most impactful failure mode.
3. Return your response as JSON with this exact structure:
{
  "summary": "Brief description of the change",
  "targetFiles": ["file1.ts", "file2.ts"],
  "rationale": "Why this change will improve performance",
  "priority": 0.8,
  "diff": "unified diff format patch"
}

Return ONLY valid JSON, no markdown fences.`;
  }

  /**
   * Call the LLM API to get a modification proposal.
   */
  private async callLLM(prompt: string): Promise<string> {
    const response = await fetch(this.llmEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${this.llmApiKey}`,
      },
      body: JSON.stringify({
        model: this.llmModel,
        messages: [
          {
            role: "system",
            content: "You are a DGM self-improvement engine. Respond only with valid JSON.",
          },
          { role: "user", content: prompt },
        ],
        temperature: 0.7,
        max_tokens: 4096,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`LLM API error (${response.status}): ${errorText.slice(0, 500)}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || "";
  }

  /**
   * Parse the LLM response into a structured ModificationProposal.
   */
  private parseProposalResponse(response: string): ModificationProposal {
    try {
      // Strip any markdown code fences if present
      const cleaned = response
        .replace(/^```(?:json)?\s*/m, "")
        .replace(/\s*```\s*$/m, "")
        .trim();
      const parsed = JSON.parse(cleaned);

      return {
        summary: parsed.summary || "LLM-proposed modification",
        targetFiles: Array.isArray(parsed.targetFiles) ? parsed.targetFiles : [],
        rationale: parsed.rationale || "",
        priority: typeof parsed.priority === "number" ? parsed.priority : 0.5,
        diff: parsed.diff || undefined,
      };
    } catch {
      console.warn("[DGM] SelfModificationEngine: failed to parse LLM response, using fallback");
      return {
        summary: "Unparseable LLM proposal",
        targetFiles: [],
        rationale: response.slice(0, 500),
        priority: 0.3,
      };
    }
  }

  /**
   * Clone an agent's codebase directory.
   */
  private async cloneAgent(sourcePath: string, destPath: string): Promise<void> {
    await Deno.mkdir(destPath, { recursive: true });

    for await (const entry of Deno.readDir(sourcePath)) {
      const srcFile = `${sourcePath}/${entry.name}`;
      const destFile = `${destPath}/${entry.name}`;

      if (entry.isFile) {
        await Deno.copyFile(srcFile, destFile);
      } else if (entry.isDirectory) {
        await this.cloneAgent(srcFile, destFile);
      }
    }
  }

  /**
   * Apply a unified diff patch to the child codebase.
   */
  private async applyDiff(childPath: string, diff: string): Promise<void> {
    // Write the diff to a temp file, then apply with `patch`
    const patchFile = `${childPath}/.dgm_patch.diff`;
    await Deno.writeTextFile(patchFile, diff);

    try {
      const command = new Deno.Command("patch", {
        args: ["-p1", "-d", childPath, "-i", patchFile],
        stdout: "piped",
        stderr: "piped",
      });

      const output = await command.output();
      if (output.code !== 0) {
        const stderr = new TextDecoder().decode(output.stderr);
        throw new Error(`Patch failed: ${stderr.slice(0, 500)}`);
      }
    } finally {
      try {
        await Deno.remove(patchFile);
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  /**
   * Apply file-level edits from the proposal when no unified diff is available.
   * Uses the LLM to generate full file contents for each target file.
   */
  private async applyFileEdits(
    childPath: string,
    proposal: ModificationProposal,
  ): Promise<void> {
    for (const targetFile of proposal.targetFiles) {
      const filePath = `${childPath}/${targetFile}`;

      try {
        const currentContent = await Deno.readTextFile(filePath);

        const editPrompt = `Given this modification plan: "${proposal.summary}"
Rationale: ${proposal.rationale}

Current file content of ${targetFile}:
${currentContent.slice(0, 15_000)}

Return the COMPLETE updated file content. Return ONLY the file content, no explanations.`;

        const newContent = await this.callLLM(editPrompt);
        await Deno.writeTextFile(filePath, newContent);
      } catch (error) {
        console.warn(`[DGM] SelfModificationEngine: could not edit ${targetFile}: ${error}`);
      }
    }
  }

  /**
   * Clean up a failed child agent's directory.
   */
  private async cleanupAgent(agentPath: string): Promise<void> {
    try {
      await Deno.remove(agentPath, { recursive: true });
    } catch {
      // Ignore cleanup errors
    }
  }
}
