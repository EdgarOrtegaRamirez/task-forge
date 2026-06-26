/**
 * Execution plan generator - builds DAG execution layers from workflow
 */

import type { TaskDef, ExecutionPlan } from './models';

export function buildExecutionPlan(workflow: { tasks: TaskDef[]; concurrency: number }): ExecutionPlan {
  const taskMap = new Map<string, TaskDef>();
  for (const task of workflow.tasks) {
    taskMap.set(task.id, task);
  }

  // Build adjacency: for each task, find its dependents
  const dependents = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();

  for (const task of workflow.tasks) {
    if (!inDegree.has(task.id)) inDegree.set(task.id, 0);
    if (!dependents.has(task.id)) dependents.set(task.id, new Set());

    const deps = task.dependsOn || [];
    inDegree.set(task.id, deps.length);

    for (const dep of deps) {
      if (!dependents.has(dep)) dependents.set(dep, new Set());
      dependents.get(dep)!.add(task.id);
    }
  }

  // Kahn's algorithm for topological sort, grouping into layers
  const layers: string[][] = [];
  const queue: string[] = [];

  for (const [taskId, degree] of inDegree) {
    if (degree === 0) {
      queue.push(taskId);
    }
  }

  while (queue.length > 0) {
    // All tasks in the current queue form one layer (can run in parallel)
    const layer = [...queue];
    queue.length = 0;

    for (const taskId of layer) {
      const deps = dependents.get(taskId) || new Set();
      for (const dependent of deps) {
        const newDegree = (inDegree.get(dependent) || 1) - 1;
        inDegree.set(dependent, newDegree);
        if (newDegree === 0) {
          queue.push(dependent);
        }
      }
    }

    layers.push(layer);
  }

  return {
    workflowName: workflow.tasks.length > 0 ? taskMap.get(workflow.tasks[0].id)!.id : '',
    layers,
    totalLayers: layers.length,
    maxConcurrency: workflow.concurrency,
  };
}
