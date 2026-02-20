/**
 * Secure Code Execution Sandbox
 * 
 * Executes JavaScript/TypeScript code in an isolated Deno subprocess
 * with configurable permissions, memory limits, and execution timeout.
 * 
 * Security Model:
 * - Process Isolation: Separate Deno subprocess per execution
 * - Network Isolation: --allow-net=none by default
 * - Memory Limit: 512MB via V8 flags
 * - Time Limit: 30s timeout with AbortController
 * - Permission Scoping: Subprocess inherits minimal permissions
 */

export interface ExecutionResult {
    stdout: string;
    stderr: string;
    exitCode: number;
    executionTimeMs: number;
    timedOut?: boolean;
    error?: string;
}

export interface ExecutionOptions {
    /** Allow network access in the sandbox (default: false) */
    allowNetwork?: boolean;
    /** Execution timeout in milliseconds (default: 30000) */
    timeoutMs?: number;
    /** Memory limit in MB (default: 512) */
    memoryLimitMb?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MEMORY_LIMIT_MB = 512;
const MAX_OUTPUT_SIZE = 100_000; // 100KB max output to prevent memory issues

/**
 * Execute JavaScript/TypeScript code in a secure Deno sandbox subprocess.
 * 
 * @param code - The TypeScript/JavaScript code to execute
 * @param options - Execution options (network access, timeout, memory limit)
 * @returns ExecutionResult with stdout, stderr, exitCode, and timing info
 */
export async function executeCode(
    code: string,
    options: ExecutionOptions = {}
): Promise<ExecutionResult> {
    const {
        allowNetwork = false,
        timeoutMs = DEFAULT_TIMEOUT_MS,
        memoryLimitMb = DEFAULT_MEMORY_LIMIT_MB,
    } = options;

    const startTime = performance.now();
    let tempFilePath: string | null = null;

    try {
        // 1. Write code to temporary file
        tempFilePath = await Deno.makeTempFile({ suffix: '.ts' });
        await Deno.writeTextFile(tempFilePath, code);

        // 2. Build subprocess arguments with security constraints
        const args: string[] = [
            "run",
            // Memory limit via V8 flags
            `--v8-flags=--max-old-space-size=${memoryLimitMb}`,
            // Network permission (deny by default)
            allowNetwork ? "--allow-net" : "--allow-net=none",
            // No file system access
            "--allow-read=none",
            "--allow-write=none",
            // No environment access
            "--allow-env=none",
            // No subprocess spawning (prevent escape)
            "--allow-run=none",
            // No FFI
            "--allow-ffi=none",
            // Execute the temp file
            tempFilePath,
        ];

        // 3. Create abort controller for timeout
        const abortController = new AbortController();
        const timeoutId = setTimeout(() => abortController.abort(), timeoutMs);

        // 4. Spawn isolated subprocess
        const command = new Deno.Command(Deno.execPath(), {
            args,
            stdout: "piped",
            stderr: "piped",
            signal: abortController.signal,
        });

        let timedOut = false;
        let stdout = "";
        let stderr = "";
        let exitCode = 0;

        try {
            const process = await command.output();
            
            // Decode and truncate output to prevent memory issues
            stdout = truncateOutput(new TextDecoder().decode(process.stdout));
            stderr = truncateOutput(new TextDecoder().decode(process.stderr));
            exitCode = process.code;
        } catch (err) {
            if (err instanceof Error && err.name === "AbortError") {
                timedOut = true;
                stderr = `Execution timed out after ${timeoutMs}ms`;
                exitCode = 124; // Standard timeout exit code
            } else {
                throw err;
            }
        } finally {
            clearTimeout(timeoutId);
        }

        const executionTimeMs = Math.round(performance.now() - startTime);

        return {
            stdout,
            stderr,
            exitCode,
            executionTimeMs,
            timedOut,
        };

    } catch (err) {
        const executionTimeMs = Math.round(performance.now() - startTime);
        const errorMessage = err instanceof Error ? err.message : String(err);
        
        return {
            stdout: "",
            stderr: "",
            exitCode: 1,
            executionTimeMs,
            error: `Sandbox execution failed: ${errorMessage}`,
        };
    } finally {
        // 5. Cleanup temporary file
        if (tempFilePath) {
            try {
                await Deno.remove(tempFilePath);
            } catch {
                // Ignore cleanup errors
            }
        }
    }
}

/**
 * Truncate output to prevent memory issues from large outputs
 */
function truncateOutput(output: string): string {
    if (output.length > MAX_OUTPUT_SIZE) {
        return output.substring(0, MAX_OUTPUT_SIZE) + 
            `\n... [Output truncated at ${MAX_OUTPUT_SIZE} bytes]`;
    }
    return output;
}
