/**
 * Tests for the DAG scheduler (execution plan builder)
 */

import { describe, it, expect } from 'vitest';
import { buildExecutionPlan } from '../src/scheduler';
import type { TaskDef } from '../src/models';

function makeTask(id: string, deps: string[] = []): TaskDef {
  return { id, command: `echo "${id}"`, dependsOn: deps.length > 0 ? deps : undefined };
}

describe('Scheduler', () => {
  describe('buildExecutionPlan', () => {
    it('should return single layer for tasks with no dependencies', () => {
      const tasks: TaskDef[] = [
        makeTask('a'),
        makeTask('b'),
        makeTask('c'),
      ];
      const plan = buildExecutionPlan({ tasks, concurrency: 2 });
      expect(plan.totalLayers).toBe(1);
      expect(plan.layers).toHaveLength(1);
      expect(plan.layers[0].sort()).toEqual(['a', 'b', 'c'].sort());
    });

    it('should group linear tasks into separate layers', () => {
      const tasks: TaskDef[] = [
        makeTask('a'),
        makeTask('b', ['a']),
        makeTask('c', ['b']),
      ];
      const plan = buildExecutionPlan({ tasks, concurrency: 2 });
      expect(plan.totalLayers).toBe(3);
      expect(plan.layers[0]).toEqual(['a']);
      expect(plan.layers[1]).toEqual(['b']);
      expect(plan.layers[2]).toEqual(['c']);
    });

    it('should group parallel tasks in same layer', () => {
      const tasks: TaskDef[] = [
        makeTask('setup'),
        makeTask('lint', ['setup']),
        makeTask('test', ['setup']),
        makeTask('build', ['lint', 'test']),
      ];
      const plan = buildExecutionPlan({ tasks, concurrency: 2 });
      expect(plan.totalLayers).toBe(3);
      expect(plan.layers[0]).toEqual(['setup']);
      expect(plan.layers[1].sort()).toEqual(['lint', 'test'].sort());
      expect(plan.layers[2]).toEqual(['build']);
    });

    it('should handle diamond dependency pattern', () => {
      const tasks: TaskDef[] = [
        makeTask('start'),
        makeTask('left', ['start']),
        makeTask('right', ['start']),
        makeTask('join', ['left', 'right']),
      ];
      const plan = buildExecutionPlan({ tasks, concurrency: 4 });
      expect(plan.totalLayers).toBe(3);
      expect(plan.layers[0]).toEqual(['start']);
      expect(plan.layers[1].sort()).toEqual(['left', 'right'].sort());
      expect(plan.layers[2]).toEqual(['join']);
    });

    it('should handle complex multi-layer graph', () => {
      const tasks: TaskDef[] = [
        makeTask('init'),
        makeTask('a', ['init']),
        makeTask('b', ['init']),
        makeTask('c', ['init']),
        makeTask('d', ['a', 'b']),
        makeTask('e', ['b', 'c']),
        makeTask('final', ['d', 'e']),
      ];
      const plan = buildExecutionPlan({ tasks, concurrency: 4 });
      expect(plan.totalLayers).toBe(4);
      expect(plan.layers[0]).toEqual(['init']);
      expect(plan.layers[1].sort()).toEqual(['a', 'b', 'c'].sort());
      expect(plan.layers[2].sort()).toEqual(['d', 'e'].sort());
      expect(plan.layers[3]).toEqual(['final']);
    });

    it('should report correct maxConcurrency', () => {
      const tasks: TaskDef[] = [makeTask('a'), makeTask('b')];
      const plan = buildExecutionPlan({ tasks, concurrency: 5 });
      expect(plan.maxConcurrency).toBe(5);
    });

    it('should handle single task workflow', () => {
      const tasks: TaskDef[] = [makeTask('only')];
      const plan = buildExecutionPlan({ tasks, concurrency: 1 });
      expect(plan.totalLayers).toBe(1);
      expect(plan.layers[0]).toEqual(['only']);
    });

    it('should handle empty task list', () => {
      const plan = buildExecutionPlan({ tasks: [], concurrency: 2 });
      expect(plan.totalLayers).toBe(0);
      expect(plan.layers).toHaveLength(0);
    });
  });
});
