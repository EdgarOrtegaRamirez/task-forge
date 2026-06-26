/**
 * WorkflowEngine - orchestrates task execution with dependency tracking,
 * parallel execution, retry logic, progress reporting, and checkpoints.
 */

import type {
  WorkflowDef,
  TaskResult,
  TaskStatus,
  WorkflowResult,
  WorkflowError,
} from './models';
import { executeTask } from './executor';

interface EngineOptions {
  concurrency?: number;
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
}

export class WorkflowEngine {
  private workflow: WorkflowDef;
  private results: Map<string, TaskResult>;
  private completedTasks: Set<string>;
  private runningTasks: Map<string, Promise<void>>;
  private options: Required<EngineOptions>;
  private cancelled: boolean;

  constructor(workflow: WorkflowDef, options: EngineOptions = {}) {
    this.workflow = workflow;
    this.results = new Map();
    this.completedTasks = new Set();
    this.runningTasks = new Map();
    this.cancelled = false;

    const concurrency = options.concurrency ?? workflow.concurrency;
    this.options = {
      concurrency,
      stdout: options.stdout ?? ((_: string) => {}),
      stderr: options.stderr ?? ((_: string) => {}),
    };
  }

  get resultsMap(): Map<string, TaskResult> {
    return this.results;
  }

  get isCompleted(): boolean {
    return this.completedTasks.size === this.workflow.tasks.length;
  }

  async run(): Promise<WorkflowResult> {
    this.cancelled = false;
    this.results = new Map();
    this.completedTasks = new Set();
    this.runningTasks = new Map();

    const startedAt = Date.now();
    const taskMap = new Map<string, typeof this.workflow.tasks[number]>();
    for (const task of this.workflow.tasks) {
      taskMap.set(task.id, task);
      this.results.set(task.id, {
        id: task.id,
        status: 'pending',
        attempts: 0,
      });
    }

    this.log(`Starting workflow "${this.workflow.name}" with ${this.workflow.tasks.length} tasks...`);

    while (this.runningTasks.size > 0 || this.hasPendingTasks(taskMap)) {
      if (this.cancelled) {
        this.log('Workflow cancelled.');
        break;
      }

      // Find tasks that are ready to run
      const readyTasks: string[] = [];
      for (const task of this.workflow.tasks) {
        const result = this.results.get(task.id);
        if (!result || result.status !== 'pending') continue;

        // Check dependencies
        const deps = task.dependsOn || [];
        const depsMet = deps.every(dep => {
          const depResult = this.results.get(dep);
          return depResult && depResult.status === 'completed';
        });

        if (depsMet && this.runningTasks.size < this.options.concurrency) {
          readyTasks.push(task.id);
        }
      }

      // Execute ready tasks
      for (const taskId of readyTasks) {
        const task = taskMap.get(taskId)!;
        const result = this.results.get(taskId)!;

        // Handle checkpoint
        if (task.checkpoint) {
          this.log(`⏳ Checkpoint: Task "${taskId}" is ready. Press Enter to continue or Ctrl+C to cancel.`);
          await this.waitForCheckpoint();
          if (this.cancelled) break;
        }

        result.status = 'running';
        this.log(`▶ Running task "${taskId}"...`);

        const taskPromise = this.runTask(task);
        this.runningTasks.set(taskId, taskPromise);
      }

      // Wait for at least one task to complete before next iteration
      if (this.runningTasks.size > 0) {
        await this.waitForNextCompletion();
      }

      // Process skipped tasks when no running tasks but pending ones exist
      // This runs even if hasPendingTasks returned false (e.g., deps failed)
      {
        const pendingTasks = this.workflow.tasks.filter(t => {
          const r = this.results.get(t.id);
          return r && r.status === 'pending';
        });

        if (pendingTasks.length > 0) {
          for (const task of pendingTasks) {
            const deps = task.dependsOn || [];
            const unmetDeps = deps.filter(dep => {
              const depResult = this.results.get(dep);
              return depResult && (depResult.status === 'failed' || depResult.status === 'skipped');
            });

            if (unmetDeps.length > 0) {
              const r = this.results.get(task.id);
              if (r) {
                r.status = 'skipped';
                r.error = `Skipped due to failed dependencies: ${unmetDeps.join(', ')}`;
              }
              this.log(`⊘ Skipped task "${task.id}" (dependency failed: ${unmetDeps.join(', ')})`);
            }
          }
        }
      }
    }

    // Calculate summary
    const finishedAt = Date.now();
    let completed = 0;
    let failed = 0;
    let skipped = 0;

    for (const result of this.results.values()) {
      if (result.status === 'completed') completed++;
      else if (result.status === 'failed') failed++;
      else if (result.status === 'skipped') skipped++;
    }

    const workflowResult: WorkflowResult = {
      workflowName: this.workflow.name,
      startedAt,
      finishedAt,
      durationMs: finishedAt - startedAt,
      totalTasks: this.workflow.tasks.length,
      completedTasks: completed,
      failedTasks: failed,
      skippedTasks: skipped,
      results: this.results,
    };

    this.printSummary(workflowResult);
    return workflowResult;
  }

  private async runTask(task: typeof this.workflow.tasks[number]): Promise<void> {
    const result = this.results.get(task.id)!;

    try {
      const execResult = await executeTask(task, {
        timeoutMs: task.timeoutMs,
        maxAttempts: task.retry?.maxAttempts ?? this.workflow.retry.maxAttempts,
        backoffMultiplier: task.retry?.backoffMultiplier ?? this.workflow.retry.backoffMultiplier,
        initialDelayMs: task.retry?.initialDelayMs ?? this.workflow.retry.initialDelayMs,
        env: task.env,
        stdout: (chunk: string) => {
          // Suppress stdout during execution, only show on failure
        },
        stderr: (chunk: string) => {
          this.options.stderr(chunk);
        },
      });

      result.status = execResult.status;
      result.output = execResult.output;
      result.error = execResult.error;
      result.attempts = execResult.attempts;

      if (execResult.status === 'completed') {
        this.completedTasks.add(task.id);
        this.log(`✓ Completed task "${task.id}" (${execResult.attempts} attempt(s))`);
      } else {
        this.log(`✗ Failed task "${task.id}" after ${execResult.attempts} attempt(s): ${execResult.error}`);
      }
    } catch (err) {
      result.status = 'failed';
      result.error = err instanceof Error ? err.message : 'Unknown error';
      result.attempts = result.attempts + 1;
    } finally {
      result.endTime = Date.now();
      this.runningTasks.delete(task.id);
    }
  }

  private hasPendingTasks(taskMap: Map<string, typeof this.workflow.tasks[number]>): boolean {
    for (const task of this.workflow.tasks) {
      const result = this.results.get(task.id);
      if (!result || result.status === 'pending') {
        // Check if this task can ever run (dep chain not broken)
        const deps = task.dependsOn || [];
        const allDepsCompleted = deps.every(dep => {
          const dr = this.results.get(dep);
          return dr && dr.status === 'completed';
        });
        if (allDepsCompleted) return true;
      }
    }
    return false;
  }

  private async waitForNextCompletion(): Promise<void> {
    return new Promise((resolve) => {
      const check = () => {
        for (const [taskId, promise] of this.runningTasks) {
          promise.then(() => {
            this.runningTasks.delete(taskId);
            resolve();
          }).catch(() => {
            this.runningTasks.delete(taskId);
            resolve();
          });
        }

        // If no running tasks, resolve immediately
        if (this.runningTasks.size === 0) {
          resolve();
        }
      };

      // Poll approach — check every 100ms
      const interval = setInterval(() => {
        if (this.runningTasks.size === 0) {
          clearInterval(interval);
          resolve();
        } else {
          check();
        }
      }, 100);

      // Safety timeout
      setTimeout(() => {
        clearInterval(interval);
        resolve();
      }, 300000); // 5 minute safety timeout
    });
  }

  private async waitForCheckpoint(): Promise<void> {
    return new Promise((resolve) => {
      const rl = require('readline').createInterface({
        input: process.stdin,
        output: process.stdout,
      });

      rl.question('  Press Enter to continue... ', (answer: string) => {
        rl.close();
        if (answer === 'abort' || answer === 'quit') {
          this.cancelled = true;
        }
        resolve();
      });

      // Allow Ctrl+C
      const sigHandler = () => {
        this.cancelled = true;
        rl.close();
        resolve();
      };
      process.once('SIGINT', sigHandler);
      rl.on('close', () => process.removeListener('SIGINT', sigHandler));
    });
  }

  private log(message: string): void {
    this.options.stdout(message + '\n');
  }

  private printSummary(result: WorkflowResult): void {
    const lines: string[] = [
      '',
      '═══════════════════════════════════════',
      `  Workflow: ${result.workflowName}`,
      `  Duration: ${result.durationMs}ms`,
      `  Tasks: ${result.completedTasks}/${result.totalTasks} completed, ${result.failedTasks} failed, ${result.skippedTasks} skipped`,
      '═══════════════════════════════════════',
    ];

    for (const [taskId, taskResult] of this.results) {
      const icon = taskResult.status === 'completed' ? '✓' :
                   taskResult.status === 'failed' ? '✗' :
                   taskResult.status === 'skipped' ? '⊘' : '·';
      const status = taskResult.status.toUpperCase();
      const attempts = taskResult.attempts > 1 ? ` (${taskResult.attempts} attempts)` : '';
      lines.push(`  ${icon} [${taskId}] ${status}${attempts}`);
    }

    lines.push('');

    if (result.failedTasks > 0) {
      lines.push('⚠ Some tasks failed. Review the output above for details.');
    } else {
      lines.push('✓ All tasks completed successfully.');
    }

    lines.push('');

    for (const line of lines) {
      this.options.stdout(line + '\n');
    }
  }

  cancel(): void {
    this.cancelled = true;
  }
}
