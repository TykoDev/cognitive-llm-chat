# Contributing to Cognitive Chat

Thank you for your interest in contributing to Cognitive Chat! We welcome all
contributions, from bug reports to new features.

## How You Can Contribute

- **Reporting Bugs:** Use the GitHub Issue Tracker.
- **Suggesting Features:** Open an issue with the [Feature Request] tag.
- **Writing Code:** Pick an open issue or propose a new idea.
- **Improving Docs:** Help us make our documentation better!

## Development Setup

1. **Clone the Repo:**
   ```bash
   git clone https://github.com/TykoDev/cognitive-llm-chat.git
   cd cognitive-llm-chat
   ```
2. **Install Dependencies:**
   ```bash
   # Backend
   cd apps/backend && deno install
   # Frontend
   cd ../frontend && npm install
   ```
3. **Environment Variables:**
   ```bash
   cp .env.example .env
   # Edit .env with your keys
   ```
4. **Run Tests:**
   ```bash
   deno test -A
   npm run test
   ```

## Submission Guidelines

### Branching Strategy

- `feat/feature-name` for new features.
- `fix/bug-name` for bug fixes.

### Commit Messages

We follow [Conventional Commits](https://www.conventionalcommits.org/):

- `feat: add new provider support`
- `fix: resolve auth timeout error`

### Pull Request Process

1. Update documentation if necessary.
2. Ensure all tests pass.
3. Link the PR to a relevant issue.
4. Fill out the PR template.

## Coding Standards

- Use TypeScript for all frontend and backend code.
- Follow the DRY (Don't Repeat Yourself) principle.
- Use `deno fmt` and `npm run lint`.
