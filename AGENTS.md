# AGENTS.md

## Purpose
TaskForge is a declarative YAML-based task orchestrator for AI agent workflows. It handles dependency tracking, parallel execution, retry logic, progress reporting, and human-in-the-loop checkpoints.

## Project Structure
```
task-forge/
├── src/
│   ├── models.ts      # Type definitions
│   ├── parser.ts      # YAML workflow parser & validator
│   ├── scheduler.ts   # DAG execution plan builder
│   ├── executor.ts    # Task execution with retry/timeout
│   ├── engine.ts      # Main workflow orchestrator
│   ├── cli.ts         # CLI entry point
│   └── index.ts       # Barrel exports
├── tests/             # Test suite
├── examples/          # Sample workflow files
├── package.json
├── tsconfig.json
├── vitest.config.ts   # Vitest config
└── README.md
```

## Build & Test
```bash
npm install
npm run build      # TypeScript compilation
npm test           # Run test suite
```

## Architecture Notes
- Parser validates YAML and detects circular dependencies
- Scheduler uses Kahn's algorithm for topological layering (DAG)
- Executor handles retry with exponential backoff per-task
- Engine orchestrates concurrent task execution with dependency tracking
- CLI supports run, validate, dry-run, sample-config, and version commands

## Security Considerations
- Task commands run in a shell — validate task definitions from untrusted sources
- No authentication or network access — purely local execution
- Environment variables are isolated per-task
- No file system access beyond the workflow YAML file
