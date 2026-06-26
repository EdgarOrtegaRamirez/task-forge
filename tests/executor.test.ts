/**
 * Tests for the task executor
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeTask } from '../src/executor';
import type { TaskDef } from '../src/models';

// Mock child_process.spawn
vi.mock('child_process', () => ({
  spawn: vi.fn(),
}));

import { spawn } from 'child_process';

const mockSpawn = spawn as unknown as ReturnType<typeof vi.fn>;

describe('Executor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should execute a simple command successfully', async () => {
    const mockProcess: any = {
      stdout: { on: vi.fn() },
      stderr: { on: vi.fn() },
      on: vi.fn((event: string, handler: any) => {
        if (event === 'close') {
          // Simulate successful execution
          setTimeout(() => handler(0), 10);
        }
      }),
      kill: vi.fn(),
    };

    mockSpawn.mockReturnValue(mockProcess);

    const task: TaskDef = {
      id: 'test-task',
      command: 'echo "hello"',
    };

    const result = await executeTask(task, {
      initialDelayMs: 0,
    });

    expect(result.status).toBe('completed');
    expect(result.id).toBe('test-task');
    expect(result.attempts).toBe(1);
  });

  it('should retry on failure', async () => {
    let attemptCount = 0;
    const mockProcess: any = {
      stdout: { on: vi.fn() },
      stderr: { on: vi.fn() },
      on: vi.fn((event: string, handler: any) => {
        if (event === 'close') {
          attemptCount++;
          setTimeout(() => handler(1), 10); // Always fail
        }
      }),
      kill: vi.fn(),
    };

    mockSpawn.mockReturnValue(mockProcess);

    const task: TaskDef = {
      id: 'flaky-task',
      command: 'false',
      retry: { maxAttempts: 3, backoffMultiplier: 1, initialDelayMs: 10 },
    };

    const result = await executeTask(task, {
      initialDelayMs: 0,
    });

    expect(result.status).toBe('failed');
    expect(result.attempts).toBe(3);
    expect(mockSpawn).toHaveBeenCalledTimes(3);
  });

  it('should succeed after retries', async () => {
    let attemptCount = 0;
    const mockProcess: any = {
      stdout: { on: vi.fn() },
      stderr: { on: vi.fn() },
      on: vi.fn((event: string, handler: any) => {
        if (event === 'close') {
          attemptCount++;
          if (attemptCount < 2) {
            setTimeout(() => handler(1), 10); // Fail first attempt
          } else {
            setTimeout(() => handler(0), 10); // Succeed on second
          }
        }
      }),
      kill: vi.fn(),
    };

    mockSpawn.mockReturnValue(mockProcess);

    const task: TaskDef = {
      id: 'eventually-succeeds',
      command: 'true',
      retry: { maxAttempts: 3, backoffMultiplier: 1, initialDelayMs: 10 },
    };

    const result = await executeTask(task, {
      initialDelayMs: 0,
    });

    expect(result.status).toBe('completed');
    expect(result.attempts).toBe(2);
  });

  it('should use default retry when no task retry specified', async () => {
    let attemptCount = 0;
    const mockProcess: any = {
      stdout: { on: vi.fn() },
      stderr: { on: vi.fn() },
      on: vi.fn((event: string, handler: any) => {
        if (event === 'close') {
          attemptCount++;
          setTimeout(() => handler(1), 10);
        }
      }),
      kill: vi.fn(),
    };

    mockSpawn.mockReturnValue(mockProcess);

    const task: TaskDef = {
      id: 'no-retry-config',
      command: 'false',
    };

    const result = await executeTask(task, {
      maxAttempts: 2,
      initialDelayMs: 0,
    });

    expect(result.status).toBe('failed');
    expect(result.attempts).toBe(2);
  });

  it('should handle task with environment variables', async () => {
    const mockProcess: any = {
      stdout: { on: vi.fn() },
      stderr: { on: vi.fn() },
      on: vi.fn((event: string, handler: any) => {
        if (event === 'close') {
          setTimeout(() => handler(0), 10);
        }
      }),
      kill: vi.fn(),
    };

    mockSpawn.mockReturnValue(mockProcess);

    const task: TaskDef = {
      id: 'env-task',
      command: 'echo "test"',
      env: { MY_VAR: 'hello', ANOTHER: 'world' },
    };

    await executeTask(task, { initialDelayMs: 0 });

    expect(mockSpawn).toHaveBeenCalledWith('echo "test"', [], expect.objectContaining({
      env: expect.objectContaining({
        MY_VAR: 'hello',
        ANOTHER: 'world',
      }),
    }));
  });

  it('should return error on spawn failure', async () => {
    const mockProcess: any = {
      stdout: { on: vi.fn() },
      stderr: { on: vi.fn() },
      on: vi.fn((event: string, handler: any) => {
        if (event === 'error') {
          setTimeout(() => handler(new Error('spawn ENOENT')), 10);
        }
      }),
      kill: vi.fn(),
    };

    mockSpawn.mockReturnValue(mockProcess);

    const task: TaskDef = {
      id: 'bad-command',
      command: 'nonexistent-command-xyz',
    };

    const result = await executeTask(task, { initialDelayMs: 0 });

    expect(result.status).toBe('failed');
    expect(result.error).toContain('spawn ENOENT');
  });
});
