# Security

## Design Principles
- **No secrets handling**: TaskForge does not store or transmit secrets. Use environment variables or config files for sensitive data.
- **Input validation**: All YAML inputs are validated against a strict schema before execution.
- **Local execution only**: Tasks run locally; no network access or external service calls.
- **Task isolation**: Each task has its own process with isolated environment variables.

## Known Limitations
- Task commands run in a shell (`sh -c` on Linux, `cmd /c` on Windows). Do not use TaskForge to run untrusted YAML files.
- No authentication — anyone with access to the workflow files can execute them.

## Reporting Security Issues
Please report security vulnerabilities to the repository maintainers via GitHub Issues.
