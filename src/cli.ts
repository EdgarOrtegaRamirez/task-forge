/**
 * TaskForge CLI - Command-line interface for the workflow orchestrator
 */

import * as fs from 'fs';
import * as path from 'path';
import { parseWorkflow, validateWorkflowFile } from './parser';
import { buildExecutionPlan } from './scheduler';
import { WorkflowEngine } from './engine';
import type { WorkflowDef } from './models';

const VERSION = '1.0.0';

function printUsage(): void {
  console.log(`
TaskForge v${VERSION} - Declarative Task Orchestrator

USAGE:
  task-forge <command> [options]

COMMANDS:
  run <file.yaml>           Run a workflow file
  validate <file.yaml>      Validate a workflow file
  dry-run <file.yaml>       Show execution plan without running
  sample-config             Generate a sample workflow file
  version                   Show version information

OPTIONS:
  --concurrency <n>         Override max parallel tasks (default: from file)
  -h, --help                Show this help message
  -o, --output <format>     Output format: text, json (for run command)

EXAMPLES:
  task-forge run workflow.yaml
  task-forge validate workflow.yaml
  task-forge dry-run workflow.yaml --concurrency 4
  task-forge sample-config > my-workflow.yaml
`);
}

function loadWorkflowFile(filePath: string): WorkflowDef {
  const resolvedPath = path.resolve(filePath);

  if (!fs.existsSync(resolvedPath)) {
    console.error(`Error: File not found: ${resolvedPath}`);
    process.exit(1);
  }

  const content = fs.readFileSync(resolvedPath, 'utf-8');

  if (content.trim() === '') {
    console.error('Error: File is empty');
    process.exit(1);
  }

  try {
    return parseWorkflow(content);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error(`Error: ${message}`);
    process.exit(1);
  }
}

function handleRun(args: string[], extraOpts: Record<string, unknown>): void {
  if (args.length < 1) {
    console.error('Error: Please provide a workflow file path');
    console.log('Usage: task-forge run <file.yaml> [--concurrency <n>]');
    process.exit(1);
  }

  const workflowFile = args[0];
  const workflow = loadWorkflowFile(workflowFile);
  const concurrency = typeof extraOpts.concurrency === 'number' ? extraOpts.concurrency : workflow.concurrency;

  console.log(`Loading workflow: ${workflow.name}`);
  console.log(`Tasks: ${workflow.tasks.length}`);
  console.log(`Concurrency: ${concurrency}`);
  console.log('');

  const engine = new WorkflowEngine(workflow, {
    concurrency,
    stdout: (msg) => process.stdout.write(msg),
    stderr: (msg) => process.stderr.write(msg),
  });
  const outputFormat = typeof extraOpts.output === 'string' ? extraOpts.output : 'text';

  engine.run().then((result) => {
    if (outputFormat === 'json') {
      const jsonOutput = {
        workflowName: result.workflowName,
        durationMs: result.durationMs,
        totalTasks: result.totalTasks,
        completedTasks: result.completedTasks,
        failedTasks: result.failedTasks,
        skippedTasks: result.skippedTasks,
        tasks: Array.from(result.results.values()).map(r => ({
          id: r.id,
          status: r.status,
          attempts: r.attempts,
          error: r.error,
        })),
      };
      console.log(JSON.stringify(jsonOutput, null, 2));
    }

    process.exit(result.failedTasks > 0 ? 1 : 0);
  }).catch((err) => {
    console.error(`Fatal error: ${err instanceof Error ? err.message : 'Unknown error'}`);
    process.exit(2);
  });
}

function handleValidate(args: string[]): void {
  if (args.length < 1) {
    console.error('Error: Please provide a workflow file path');
    console.log('Usage: task-forge validate <file.yaml>');
    process.exit(1);
  }

  const result = validateWorkflowFile(args[0]);

  if (result.valid) {
    console.log(`✓ ${args[0]} is valid`);
    // Load and show summary
    try {
      const workflow = loadWorkflowFile(args[0]);
      console.log(`  Name: ${workflow.name}`);
      console.log(`  Tasks: ${workflow.tasks.length}`);
      console.log(`  Concurrency: ${workflow.concurrency}`);

      const plan = buildExecutionPlan(workflow);
      console.log(`  Execution layers: ${plan.totalLayers}`);

      for (let i = 0; i < plan.layers.length; i++) {
        console.log(`    Layer ${i + 1}: ${plan.layers[i].join(', ')}`);
      }
    } catch {
      // Already validated, skip
    }
    process.exit(0);
  } else {
    console.log(`✗ ${args[0]} has validation errors:`);
    for (const error of result.errors) {
      console.log(`  - ${error}`);
    }
    process.exit(1);
  }
}

function handleDryRun(args: string[], extraOpts: Record<string, unknown>): void {
  if (args.length < 1) {
    console.error('Error: Please provide a workflow file path');
    console.log('Usage: task-forge dry-run <file.yaml>');
    process.exit(1);
  }

  const workflow = loadWorkflowFile(args[0]);
  const concurrency = typeof extraOpts.concurrency === 'number' ? extraOpts.concurrency : workflow.concurrency;
  const plan = buildExecutionPlan({ ...workflow, concurrency });

  console.log(`Workflow: ${workflow.name}`);
  console.log(`Total tasks: ${workflow.tasks.length}`);
  console.log(`Execution layers: ${plan.totalLayers}`);
  console.log(`Max concurrency: ${plan.maxConcurrency}`);
  console.log('');

  for (let i = 0; i < plan.layers.length; i++) {
    console.log(`Layer ${i + 1} (parallel): ${plan.layers[i].join(', ')}`);
  }

  console.log('');
  console.log('Task details:');
  for (const task of workflow.tasks) {
    const deps = task.dependsOn && task.dependsOn.length > 0 ? ` → depends on: [${task.dependsOn.join(', ')}]` : '';
    const timeout = task.timeoutMs ? ` [timeout: ${task.timeoutMs}ms]` : '';
    const retry = task.retry && task.retry.maxAttempts !== workflow.retry.maxAttempts
      ? ` [retry: ${task.retry.maxAttempts} attempts]`
      : '';
    const checkpoint = task.checkpoint ? ' [checkpoint]' : '';
    console.log(`  ${task.id}${deps}${timeout}${retry}${checkpoint}`);
  }

  process.exit(0);
}

function handleSampleConfig(): void {
  const sample = `name: sample-workflow
concurrency: 2
retry:
  max_attempts: 3
  backoff_multiplier: 2
  initial_delay_ms: 1000

tasks:
  - id: setup
    description: "Initialize the environment"
    command: "echo 'Setting up...'"

  - id: install-deps
    description: "Install dependencies"
    command: "echo 'Installing dependencies...'"
    depends_on: [setup]

  - id: lint
    description: "Run linter"
    command: "echo 'Running linter...'"
    depends_on: [install-deps]

  - id: test-unit
    description: "Run unit tests"
    command: "echo 'Running unit tests...'"
    depends_on: [install-deps]

  - id: test-integration
    description: "Run integration tests"
    command: "echo 'Running integration tests...'"
    depends_on: [install-deps]

  - id: build
    description: "Build the project"
    command: "echo 'Building...'"
    depends_on: [lint, test-unit]

  - id: notify
    description: "Send notifications"
    command: "echo 'Sending notifications...'"
    depends_on: [build, test-integration]
    checkpoint: true
`;
  console.log(sample);
  process.exit(0);
}

function handleVersion(): void {
  console.log(`TaskForge v${VERSION}`);
  process.exit(0);
}

// Main CLI entry point
function main(): void {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    printUsage();
    process.exit(0);
  }

  const command = args[0];
  const restArgs = args.slice(1);

  // Parse extra options
  const extraOpts: Record<string, unknown> = {};
  const filteredArgs: string[] = [];

  for (let i = 0; i < restArgs.length; i++) {
    if (restArgs[i] === '--concurrency' && restArgs[i + 1] !== undefined) {
      extraOpts.concurrency = parseInt(restArgs[i + 1], 10);
      i++;
    } else if (restArgs[i] === '--output' && restArgs[i + 1] !== undefined) {
      extraOpts.output = restArgs[i + 1];
      i++;
    } else if (restArgs[i] === '-h' || restArgs[i] === '--help') {
      printUsage();
      process.exit(0);
    } else {
      filteredArgs.push(restArgs[i]);
    }
  }

  switch (command) {
    case 'run':
      handleRun(filteredArgs, extraOpts);
      break;
    case 'validate':
      handleValidate(filteredArgs);
      break;
    case 'dry-run':
      handleDryRun(filteredArgs, extraOpts);
      break;
    case 'sample-config':
      handleSampleConfig();
      break;
    case 'version':
      handleVersion();
      break;
    default:
      console.error(`Unknown command: ${command}`);
      printUsage();
      process.exit(1);
  }
}

main();
