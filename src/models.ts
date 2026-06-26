/**
 * TaskForge - Type definitions for the workflow orchestrator
 */

export type Severity = 'info' | 'warning' | 'error';

export interface RetryConfig {
  maxAttempts: number;
  backoffMultiplier: number;
  initialDelayMs: number;
}

export interface TaskDef {
  id: string;
  command: string;
  dependsOn?: string[];
  timeoutMs?: number;
  retry?: RetryConfig;
  checkpoint?: boolean;
  env?: Record<string, string>;
  outputVar?: string;
  continueOnError?: boolean;
  description?: string;
}

export interface WorkflowDef {
  name: string;
  concurrency: number;
  retry: RetryConfig;
  tasks: TaskDef[];
}

export type TaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'waiting';

export interface TaskResult {
  id: string;
  status: TaskStatus;
  output?: string;
  error?: string;
  startTime?: number;
  endTime?: number;
  attempts: number;
}

export interface WorkflowResult {
  workflowName: string;
  startedAt: number;
  finishedAt: number;
  durationMs: number;
  totalTasks: number;
  completedTasks: number;
  failedTasks: number;
  skippedTasks: number;
  results: Map<string, TaskResult>;
}

export interface ExecutionPlan {
  workflowName: string;
  layers: string[][];  // Tasks grouped by execution layer
  totalLayers: number;
  maxConcurrency: number;
}

export interface WorkflowError {
  type: 'validation' | 'execution' | 'timeout' | 'parse';
  message: string;
  task?: string;
}
