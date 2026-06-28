/**
 * Workflow parser - validates and parses YAML workflow definitions
 */

import * as yaml from 'js-yaml';
import type { WorkflowDef, RetryConfig, TaskDef, WorkflowError } from './models';

const DEFAULT_RETRY: RetryConfig = {
  maxAttempts: 3,
  backoffMultiplier: 2,
  initialDelayMs: 1000,
};

const DEFAULT_CONCURRENCY = 2;

function validateTaskId(taskId: string, seen: Set<string>): string | null {
  if (taskId.trim() === '') {
    return 'Task ID cannot be empty';
  }
  if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(taskId)) {
    return `Task ID "${taskId}" must start with a letter and contain only letters, numbers, hyphens, and underscores`;
  }
  if (seen.has(taskId)) {
    return `Duplicate task ID: "${taskId}"`;
  }
  return null;
}

function validateTask(task: Record<string, unknown>, seen: Set<string>): WorkflowError | null {
  // Must have 'id' field (check for empty string first, then type)
  if (task.id === '' || task.id === null || task.id === undefined) {
    return { type: 'validation', message: 'Task ID cannot be empty' };
  }
  if (typeof task.id !== 'string') {
    return { type: 'validation', message: 'Each task must have a string "id" field' };
  }

  // Check for whitespace-only task ID
  if (task.id.trim() === '') {
    return { type: 'validation', message: 'Task ID cannot be empty' };
  }
  if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(task.id)) {
    return { type: 'validation', message: `Task ID "${task.id}" must start with a letter and contain only letters, numbers, hyphens, and underscores` };
  }
  if (seen.has(task.id)) {
    return { type: 'validation', message: `Duplicate task ID: "${task.id}"` };
  }

  // Must have command
  if (!task.command || typeof task.command !== 'string') {
    return { type: 'validation', message: `Task "${task.id}" must have a "command" field` };
  }

  // Validate ID uniqueness
  const idError = validateTaskId(task.id, seen);
  if (idError) {
    return { type: 'validation', message: idError };
  }

  // Validate depends_on
  if (task.depends_on && Array.isArray(task.depends_on)) {
    for (const dep of task.depends_on) {
      if (typeof dep !== 'string') {
        return { type: 'validation', message: `Task "${task.id}": depends_on entries must be strings` };
      }
    }
  }

  // Validate retry config
  if (task.retry && typeof task.retry === 'object') {
    const retry = task.retry as Record<string, unknown>;
    if (retry.max_attempts !== undefined && (typeof retry.max_attempts !== 'number' || retry.max_attempts < 1)) {
      return { type: 'validation', message: `Task "${task.id}": retry.max_attempts must be a positive number` };
    }
    if (retry.backoff_multiplier !== undefined && (typeof retry.backoff_multiplier !== 'number' || retry.backoff_multiplier < 1)) {
      return { type: 'validation', message: `Task "${task.id}": retry.backoff_multiplier must be a positive number` };
    }
    if (retry.initial_delay_ms !== undefined && (typeof retry.initial_delay_ms !== 'number' || retry.initial_delay_ms < 0)) {
      return { type: 'validation', message: `Task "${task.id}": retry.initial_delay_ms must be non-negative` };
    }
  }

  // Validate timeout
  if (task.timeout_ms !== undefined && (typeof task.timeout_ms !== 'number' || task.timeout_ms < 100)) {
    return { type: 'validation', message: `Task "${task.id}": timeout_ms must be at least 100ms` };
  }

  // Validate env
  if (task.env && typeof task.env === 'object' && !Array.isArray(task.env)) {
    for (const [key, val] of Object.entries(task.env)) {
      if (typeof val !== 'string') {
        return { type: 'validation', message: `Task "${task.id}": env["${key}"] must be a string` };
      }
    }
  }

  // Validate checkpoint
  if (task.checkpoint !== undefined && typeof task.checkpoint !== 'boolean') {
    return { type: 'validation', message: `Task "${task.id}": checkpoint must be a boolean` };
  }

  // Validate continue_on_error
  if (task.continue_on_error !== undefined && typeof task.continue_on_error !== 'boolean') {
    return { type: 'validation', message: `Task "${task.id}": continue_on_error must be a boolean` };
  }

  return null;
}

export function parseWorkflow(yamlString: string): WorkflowDef {
  if (!yamlString || !yamlString.trim()) {
    throw new Error('Workflow must be a YAML object');
  }

  let parsed: unknown;
  try {
    parsed = yaml.load(yamlString);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to parse YAML';
    throw new Error(`Parse error: ${message}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Workflow must be a YAML object');
  }

  const obj = parsed as Record<string, unknown>;

  // Validate name
  if (!obj.name || typeof obj.name !== 'string') {
    throw new Error('Workflow must have a "name" field');
  }

  // Validate concurrency
  const concurrency = obj.concurrency !== undefined
    ? (typeof obj.concurrency === 'number' && obj.concurrency >= 1
      ? obj.concurrency
      : DEFAULT_CONCURRENCY)
    : DEFAULT_CONCURRENCY;

  // Validate retry
  let retry: RetryConfig = { ...DEFAULT_RETRY };
  if (obj.retry && typeof obj.retry === 'object') {
    const r = obj.retry as Record<string, unknown>;
    retry = {
      maxAttempts: typeof r.max_attempts === 'number' && r.max_attempts >= 1
        ? r.max_attempts
        : DEFAULT_RETRY.maxAttempts,
      backoffMultiplier: typeof r.backoff_multiplier === 'number' && r.backoff_multiplier >= 1
        ? r.backoff_multiplier
        : DEFAULT_RETRY.backoffMultiplier,
      initialDelayMs: typeof r.initial_delay_ms === 'number' && r.initial_delay_ms >= 0
        ? r.initial_delay_ms
        : DEFAULT_RETRY.initialDelayMs,
    };
  }

  // Validate tasks array
  if (!obj.tasks || !Array.isArray(obj.tasks)) {
    throw new Error('Workflow must have a "tasks" array');
  }

  const taskErrors: WorkflowError[] = [];
  const seenIds = new Set<string>();
  const taskDefs: TaskDef[] = [];

  for (const rawTask of obj.tasks) {
    if (typeof rawTask !== 'object' || rawTask === null || Array.isArray(rawTask)) {
      taskErrors.push({ type: 'validation', message: 'Each task must be an object' });
      continue;
    }

    const taskObj = rawTask as Record<string, unknown>;
    const err = validateTask(taskObj, seenIds);
    if (err) {
      taskErrors.push(err);
      continue;
    }

    seenIds.add(taskObj.id as string);

    const retryOverride: RetryConfig | undefined = taskObj.retry && typeof taskObj.retry === 'object'
      ? {
          maxAttempts: (taskObj.retry as Record<string, unknown>).max_attempts !== undefined
            ? (taskObj.retry as Record<string, unknown>).max_attempts as number
            : retry.maxAttempts,
          backoffMultiplier: (taskObj.retry as Record<string, unknown>).backoff_multiplier !== undefined
            ? (taskObj.retry as Record<string, unknown>).backoff_multiplier as number
            : retry.backoffMultiplier,
          initialDelayMs: (taskObj.retry as Record<string, unknown>).initial_delay_ms !== undefined
            ? (taskObj.retry as Record<string, unknown>).initial_delay_ms as number
            : retry.initialDelayMs,
        }
      : undefined;

    taskDefs.push({
      id: taskObj.id as string,
      command: taskObj.command as string,
      dependsOn: Array.isArray(taskObj.depends_on)
        ? (taskObj.depends_on as string[])
        : undefined,
      timeoutMs: typeof taskObj.timeout_ms === 'number' ? taskObj.timeout_ms : undefined,
      retry: retryOverride,
      checkpoint: taskObj.checkpoint === true,
      env: typeof taskObj.env === 'object' && !Array.isArray(taskObj.env)
        ? taskObj.env as Record<string, string>
        : undefined,
      outputVar: typeof taskObj.output_var === 'string' ? taskObj.output_var : undefined,
      continueOnError: taskObj.continue_on_error === true,
      description: typeof taskObj.description === 'string' ? taskObj.description : undefined,
    });
  }

  if (taskErrors.length > 0) {
    const messages = taskErrors.map(e => e.message).join('; ');
    throw new Error(`Validation errors: ${messages}`);
  }

  // Validate that all dependencies reference existing tasks
  const taskIds = new Set(taskDefs.map(t => t.id));
  for (const task of taskDefs) {
    if (task.dependsOn) {
      for (const dep of task.dependsOn) {
        if (!taskIds.has(dep)) {
          throw new Error(`Task "${task.id}" depends on unknown task "${dep}"`);
        }
      }
    }
  }

  // Check for circular dependencies
  const hasCycle = detectCircularDependencies(taskDefs);
  if (hasCycle) {
    throw new Error('Circular dependency detected in task graph');
  }

  return {
    name: obj.name as string,
    concurrency: concurrency,
    retry: retry,
    tasks: taskDefs,
  };
}

function detectCircularDependencies(tasks: TaskDef[]): boolean {
  const graph = new Map<string, string[]>();
  for (const task of tasks) {
    graph.set(task.id, task.dependsOn || []);
  }

  const visited = new Set<string>();
  const inStack = new Set<string>();

  function dfs(node: string): boolean {
    if (inStack.has(node)) return true;
    if (visited.has(node)) return false;

    visited.add(node);
    inStack.add(node);

    for (const dep of (graph.get(node) || [])) {
      if (dfs(dep)) return true;
    }

    inStack.delete(node);
    return false;
  }

  for (const task of tasks) {
    if (dfs(task.id)) return true;
  }

  return false;
}

export function validateWorkflowFile(filePath: string): { valid: boolean; errors: string[] } {
  const fs = require('fs');
  const errors: string[] = [];

  if (!fs.existsSync(filePath)) {
    return { valid: false, errors: [`File not found: ${filePath}`] };
  }

  let content: string;
  try {
    content = fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to read file';
    return { valid: false, errors: [message] };
  }

  try {
    parseWorkflow(content);
    return { valid: true, errors: [] };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return { valid: false, errors: [message] };
  }
}
