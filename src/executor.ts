/**
 * Task executor - runs individual tasks with retry, timeout, and output capture
 */

import { spawn, type ChildProcess } from 'child_process';
import type { TaskDef, TaskResult } from './models';

interface ExecutorOptions {
  timeoutMs?: number;
  maxAttempts?: number;
  backoffMultiplier?: number;
  initialDelayMs?: number;
  env?: Record<string, string>;
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
}

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BACKOFF_MULTIPLIER = 2;
const DEFAULT_INITIAL_DELAY_MS = 1000;
const DEFAULT_TIMEOUT_MS = 60000;

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function executeSingleAttempt(
  task: TaskDef,
  options: ExecutorOptions
): Promise<{ output: string; error: string | null; timedOut: boolean }> {
  return new Promise((resolve) => {
    const timeout = options.timeoutMs || task.timeoutMs || DEFAULT_TIMEOUT_MS;
    const processEnv: NodeJS.ProcessEnv = { ...process.env };

    // Add task-specific env vars
    if (task.env) {
      Object.assign(processEnv, task.env);
    }
    if (options.env) {
      Object.assign(processEnv, options.env);
    }

    const child = spawn(task.command, [], {
      shell: true,
      env: processEnv,
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timeoutId = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeout);

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      stdout += text;
      if (options.stdout) options.stdout(text);
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      stderr += text;
      if (options.stderr) options.stderr(text);
    });

    child.on('close', (code) => {
      clearTimeout(timeoutId);
      resolve({
        output: stdout.trim(),
        error: timedOut ? `Task timed out after ${timeout}ms` : (code !== 0 ? `Exited with code ${code}` : null),
        timedOut,
      });
    });

    child.on('error', (err) => {
      clearTimeout(timeoutId);
      resolve({
        output: stdout.trim(),
        error: err.message,
        timedOut: false,
      });
    });
  });
}

export async function executeTask(
  task: TaskDef,
  options: ExecutorOptions
): Promise<TaskResult> {
  const maxAttempts = task.retry?.maxAttempts ?? options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const backoffMultiplier = task.retry?.backoffMultiplier ?? options.backoffMultiplier ?? DEFAULT_BACKOFF_MULTIPLIER;
  const initialDelay = task.retry?.initialDelayMs ?? options.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS;

  const result: TaskResult = {
    id: task.id,
    status: 'running',
    attempts: 0,
  };

  let lastOutput = '';
  let lastError: string | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    result.attempts = attempt;
    result.startTime = Date.now();

    if (attempt > 1) {
      const delay = initialDelay * Math.pow(backoffMultiplier, attempt - 2);
      await sleep(delay);
    }

    const execResult = await executeSingleAttempt(task, options);
    lastOutput = execResult.output;
    lastError = execResult.error;

    if (!lastError) {
      result.status = 'completed';
      result.output = lastOutput;
      result.endTime = Date.now();
      return result;
    }
  }

  // All attempts exhausted
  result.status = 'failed';
  result.error = lastError ?? undefined;
  result.output = lastOutput;
  result.endTime = Date.now();

  return result;
}
