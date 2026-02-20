# Development Planning Guidelines

Instructions and guidelines for planning development work in Cognitive Chat.

## Planning Process

- **Feature Request:** Evaluate based on user need, architectural fit, and
  security impact.
- **Design Doc:** For significant changes, create a Markdown file in
  `docs/concepts/` or `specs/` outlining the goal, tech stack, and data flow.
- **Implementation Plan:** Use a structured checklist (like `task.md`) to track
  progress.

## Planned Integrations

- **DSPy:** We are planning to integrate DSPy in the future to programmatically
  optimize agent prompts. This work has not yet started, but architectural
  decisions should keep this future integration in mind.

## Development Guidelines

- **Code Review:** All PRs must be reviewed by at least one other developer.
  Focus on security, performance, and DRY principles.
- **Testing:** New features MUST include unit tests. Bug fixes should include a
  regression test.
- **Documentation:** Update the relevant files in `docs/` and `AGENTS.md` before
  merging.

## Definition of Done

- [ ] Code is formatted and linted.
- [ ] Unit tests pass.
- [ ] Documentation is updated.
- [ ] Feature verified in local environment.
- [ ] No regression in core performance benchmarks.
