# TaskForge
Declarative YAML-based task orchestrator for AI agent workflows.

## What is TaskForge?

TaskForge lets you define complex multi-step AI agent workflows as declarative YAML files. It handles:

- **Dependency tracking** — tasks run in the correct order based on their dependencies
- **Parallel execution** — independent tasks run concurrently (configurable concurrency)
- **Retry with exponential backoff** — transient failures are automatically retried
- **Progress reporting** — real-time terminal progress with ETA estimation
- **Human-in-the-loop checkpoints** — pause for confirmation before critical steps
- **Structured output passing** — output from one task feeds into the next
- **Multiple output formats** — text, JSON, or markdown reports

## Quick Start

```bash
# Install
npm install -g task-forge

# Create a workflow file
cat > workflow.yaml << 'EOF'
name: my-workflow
concurrency: 2
tasks:
  - id: setup
    command: echo "Setting up..."
  - id: analyze
    command: echo "Analyzing codebase..."
    depends_on: [setup]
  - id: generate
    command: echo "Generating report..."
    depends_on: [analyze]
  - id: notify
    command: echo "Notifying team..."
    depends_on: [generate]
EOF

# Run it
task-forge run workflow.yaml
```

## YAML Format

```yaml
name: workflow-name
concurrency: 3  # Max parallel tasks (default: 2)
retry:
  max_attempts: 3
  backoff_multiplier: 2
  initial_delay_ms: 1000

tasks:
  - id: task-id
    command: "shell command to run"
    depends_on: [task-a, task-b]  # Tasks that must complete first
    timeout_ms: 30000  # Kill after 30s
    retry:
      max_attempts: 2  # Override global retry
    checkpoint: true  # Ask for confirmation before running
    env:
      KEY: value  # Environment variables for this task
    output_var: result_name  # Capture output for downstream tasks
    continue_on_error: false  # Continue even if this fails
```

## CLI Commands

```bash
task-forge run <workflow.yaml>          # Run a workflow
task-forge validate <workflow.yaml>     # Validate YAML syntax
task-forge dry-run <workflow.yaml>      # Show execution plan
task-forge sample-config                # Generate example workflow
```

## Installation

```bash
npm install task-forge
# or globally
npm install -g task-forge
```

## Programmatic API

```typescript
import { WorkflowEngine, loadWorkflow } from 'task-forge';

const workflow = await loadWorkflow('workflow.yaml');
const engine = new WorkflowEngine(workflow);
const result = await engine.execute();

console.log(result.summary);
```

## Architecture

```
┌─────────────┐     ┌──────────────┐     ┌─────────────┐
│  YAML File  │────▶│  Parser      │────▶│  Task Graph │
└─────────────┘     └──────────────┘     └──────┬──────┘
                                                 │
                                          ┌──────▼──────┐
                                          │  Scheduler  │
                                          │  (DAG)      │
                                          └──────┬──────┘
                                                 │
                                    ┌────────────▼────────────┐
                                    │  Task Executor Pool     │
                                    │  (parallel, retry,     │
                                    │   timeout, checkpoint)  │
                                    └─────────────────────────┘
```

## License

MIT
