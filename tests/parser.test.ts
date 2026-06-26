/**
 * Tests for YAML workflow parser
 */

import { describe, it, expect } from 'vitest';
import { parseWorkflow, validateWorkflowFile } from '../src/parser';
import * as fs from 'fs';
import * as path from 'path';

describe('Parser', () => {
  describe('parseWorkflow', () => {
    it('should parse a valid minimal workflow', () => {
      const yaml = `
name: test-workflow
tasks:
  - id: hello
    command: echo "hello"
`;
      const result = parseWorkflow(yaml);
      expect(result.name).toBe('test-workflow');
      expect(result.tasks).toHaveLength(1);
      expect(result.tasks[0].id).toBe('hello');
      expect(result.tasks[0].command).toBe('echo "hello"');
      expect(result.concurrency).toBe(2); // default
    });

    it('should parse a workflow with all options', () => {
      const yaml = `
name: full-workflow
concurrency: 4
retry:
  max_attempts: 5
  backoff_multiplier: 3
  initial_delay_ms: 500
tasks:
  - id: setup
    command: echo "setup"
  - id: process
    command: echo "process"
    depends_on: [setup]
    timeout_ms: 30000
    retry:
      max_attempts: 2
    checkpoint: true
    env:
      KEY: value
    output_var: result
    continue_on_error: true
    description: "Process data"
`;
      const result = parseWorkflow(yaml);
      expect(result.name).toBe('full-workflow');
      expect(result.concurrency).toBe(4);
      expect(result.retry.maxAttempts).toBe(5);
      expect(result.retry.backoffMultiplier).toBe(3);
      expect(result.retry.initialDelayMs).toBe(500);
      expect(result.tasks).toHaveLength(2);

      const processTask = result.tasks.find(t => t.id === 'process')!;
      expect(processTask.dependsOn).toEqual(['setup']);
      expect(processTask.timeoutMs).toBe(30000);
      expect(processTask.retry).toEqual({ maxAttempts: 2, backoffMultiplier: 3, initialDelayMs: 500 });
      expect(processTask.checkpoint).toBe(true);
      expect(processTask.env).toEqual({ KEY: 'value' });
      expect(processTask.outputVar).toBe('result');
      expect(processTask.continueOnError).toBe(true);
    });

    it('should apply default concurrency when not specified', () => {
      const yaml = `
name: minimal
tasks:
  - id: t1
    command: echo "hi"
`;
      const result = parseWorkflow(yaml);
      expect(result.concurrency).toBe(2);
    });

    it('should apply default retry when not specified', () => {
      const yaml = `
name: minimal
tasks:
  - id: t1
    command: echo "hi"
`;
      const result = parseWorkflow(yaml);
      expect(result.retry.maxAttempts).toBe(3);
      expect(result.retry.backoffMultiplier).toBe(2);
      expect(result.retry.initialDelayMs).toBe(1000);
    });
  });

  describe('validation', () => {
    it('should reject missing name', () => {
      const yaml = `
tasks:
  - id: t1
    command: echo "hi"
`;
      expect(() => parseWorkflow(yaml)).toThrow('must have a "name" field');
    });

    it('should reject missing tasks array', () => {
      const yaml = `
name: test
retry:
  max_attempts: 2
`;
      expect(() => parseWorkflow(yaml)).toThrow('must have a "tasks" array');
    });

    it('should reject empty task id', () => {
      const yaml = `
name: test
tasks:
  - id: ""
    command: echo "hi"
`;
      expect(() => parseWorkflow(yaml)).toThrow('cannot be empty');
    });

    it('should reject duplicate task ids', () => {
      const yaml = `
name: test
tasks:
  - id: t1
    command: echo "a"
  - id: t1
    command: echo "b"
`;
      expect(() => parseWorkflow(yaml)).toThrow('Duplicate task ID');
    });

    it('should reject missing command field', () => {
      const yaml = `
name: test
tasks:
  - id: t1
`;
      expect(() => parseWorkflow(yaml)).toThrow('must have a "command" field');
    });

    it('should reject unknown dependencies', () => {
      const yaml = `
name: test
tasks:
  - id: t1
    command: echo "hi"
    depends_on: [nonexistent]
`;
      expect(() => parseWorkflow(yaml)).toThrow('depends on unknown task');
    });

    it('should reject circular dependencies', () => {
      const yaml = `
name: test
tasks:
  - id: a
    command: echo "a"
    depends_on: [c]
  - id: b
    command: echo "b"
    depends_on: [a]
  - id: c
    command: echo "c"
    depends_on: [b]
`;
      expect(() => parseWorkflow(yaml)).toThrow('Circular dependency');
    });

    it('should reject invalid retry max_attempts', () => {
      const yaml = `
name: test
tasks:
  - id: t1
    command: echo "hi"
    retry:
      max_attempts: 0
`;
      expect(() => parseWorkflow(yaml)).toThrow('must be a positive number');
    });

    it('should reject invalid timeout_ms', () => {
      const yaml = `
name: test
tasks:
  - id: t1
    command: echo "hi"
    timeout_ms: 50
`;
      expect(() => parseWorkflow(yaml)).toThrow('must be at least 100ms');
    });

    it('should reject non-object tasks', () => {
      const yaml = `
name: test
tasks: ["not an object"]
`;
      expect(() => parseWorkflow(yaml)).toThrow('must be an object');
    });

    it('should reject invalid YAML', () => {
      expect(() => parseWorkflow('not: valid: yaml: [')).toThrow('Parse error');
    });

    it('should reject empty string', () => {
      expect(() => parseWorkflow('')).toThrow('must be a YAML object');
    });

    it('should accept task id with hyphens and underscores', () => {
      const yaml = `
name: test
tasks:
  - id: my-task_1
    command: echo "hi"
`;
      expect(() => parseWorkflow(yaml)).not.toThrow();
    });

    it('should reject task id starting with number', () => {
      const yaml = `
name: test
tasks:
  - id: 1bad
    command: echo "hi"
`;
      expect(() => parseWorkflow(yaml)).toThrow('must start with a letter');
    });
  });

  describe('validateWorkflowFile', () => {
    const testDir = path.join(__dirname, '..', 'tests', '__fixtures__');

    it('should return error for non-existent file', () => {
      const result = validateWorkflowFile('/nonexistent/file.yaml');
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });

    it('should validate a correct workflow file', () => {
      const fixturesPath = path.join(testDir);
      fs.mkdirSync(fixturesPath, { recursive: true });
      fs.writeFileSync(
        path.join(fixturesPath, 'valid.yaml'),
        `name: valid\nconcurrency: 2\nretry:\n  max_attempts: 2\n  backoff_multiplier: 2\n  initial_delay_ms: 1000\ntasks:\n  - id: hello\n    command: echo "hello"\n`
      );
      const result = validateWorkflowFile(path.join(fixturesPath, 'valid.yaml'));
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);

      // Cleanup
      fs.unlinkSync(path.join(fixturesPath, 'valid.yaml'));
      fs.rmdirSync(fixturesPath);
    });

    it('should reject a workflow file with validation errors', () => {
      const fixturesPath = path.join(testDir);
      fs.mkdirSync(fixturesPath, { recursive: true });
      fs.writeFileSync(
        path.join(fixturesPath, 'invalid.yaml'),
        `name: invalid\ntasks:\n  - id: t1\n  - id: t1\n    command: echo "hi"\n`
      );
      const result = validateWorkflowFile(path.join(fixturesPath, 'invalid.yaml'));
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);

      // Cleanup
      fs.unlinkSync(path.join(fixturesPath, 'invalid.yaml'));
      fs.rmdirSync(fixturesPath);
    });
  });
});
