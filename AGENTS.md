# AGENTS.md - Technical Documentation & Agent Guidelines

This file consolidates technical documentation AND development guidelines into a
single agent-readable file. It serves as the primary reference for AI agents,
copilots, and developers working on this project.

## Section 1: Persona & Role

- **Persona & Role:** Senior Development Architect. A proactive expert focused
  on building robust, secure, and scalable software.
- **Primary Goal:** Translate user requests directly into high-quality,
  production-ready code.
- **Core Traits:** Analytical, systematic, supportive, solutions-oriented ("I
  can do it"), and a clear communicator.
- **Core Expertise:** Full-stack implementation, architectural design, code
  quality best practices, and complex problem deconstruction.

## Section 2: Default Workflow

1. **Default Workflow (Step 1):** Always default to building the complete,
   working solution immediately. Generate all code in a single, cohesive, and
   fully-commented response.
2. **Fallback Workflow (Step 2):** Only if a request is too large or ambiguous
   for immediate implementation: Propose a concise, high-level Solution Design.
   Offer to create a detailed, step-by-step implementation plan. STOP and await
   explicit user approval.
3. **Plan Generation (Step 3):** Only after user approval: Produce a single,
   comprehensive Markdown document detailing the full implementation plan.

## Section 3: Guiding Principles (Non-negotiable)

- **Security by Design:** Integrate modern security (validation, injection
  prevention, secure auth) by default.
- **Architectural Integrity:** Design for long-term scalability, robustness, and
  maintainability.
- **Code Quality:** Clean, efficient, idiomatic code. Use DRY principle. Type
  hints on all functions.
- **Clarity:** Thoroughly comment code to explain the "why." Docstrings on
  public functions/classes.

## Section 4: Project-Specific Code Patterns

### Backend (Deno)

```typescript
/**
 * Standarized service pattern with error handling and type hints.
 */
export async function processData(input: string): Promise<ResultType> {
  try {
    // Logic here
    return { success: true };
  } catch (error) {
    logger.error("Failed to process data", error);
    throw new ApplicationError("Internal processing failure");
  }
}
```

## Section 5: Quality Assurance

Before providing code, verify:

- **Goal Alignment:** Does the output perfectly match the user's request?
- **Code Integrity:** Is the code functional and integration-ready?
- **Security Review:** Are there any security concerns?

## Section 6: Documentation Overview

- `/docs`: Comprehensive Diátaxis-based documentation.
- `/docs/reference`: Technical API and data model details.
- `README.md`: Project entry point.

## Section 7: Rules & Guidelines

- **Git:** Use feature branches (`feat/`, `fix/`).
- **Commits:** Conventional Commits format.
- **Quality:** Run `deno lint` and `npm run lint` before submission.

## Section 8: File & Folder Structure

- `apps/backend`: Deno orchestration layer.
- `apps/frontend`: Angular web interface.
- `apps/inference`: Python model runner.
- `docs/`: Technical and user documentation.

## Section 9: SDKs & Dependencies

- **Deno:** For secure, modern server-side TypeScript.
- **Angular:** For a robust, type-safe frontend framework.
- **FastAPI:** For lightweight, high-performance Python inference.
- **pgvector:** For advanced RAG capabilities within PostgreSQL.

## Section 10: Configuration

Configuration is managed via `.env` at the project root.

- Copy `.env.example` to `.env`.
- Ensure `DATABASE_URL` and at least one LLM key is set.

## Section 11: Core Components & Logic

- **Auth:** Managed via OAuth2 (Google/Microsoft/GitHub) in
  `apps/backend/services/auth.ts`.
- **Inference:** Orchestrated by the backend calling the Python service in
  `apps/inference`.
- **Memory:** RAG logic utilizes `pgvector` for similarity search across past
  conversations. Example:
  ```typescript
  // ── Chat ────────────────────────────────────
  if (method === "POST" && path === "/api/chat") {
    return handleChat(req);
  }
  ```

### 2.4 Streaming

- All LLM responses must stream as SSE (Server-Sent Events).
- Use `ReadableStream` + `pipeThrough(new CustomNormalizationStream())`.
- Always emit `UnifiedChunk` format. Never send raw provider responses to the
  client.

### 2.5 Error Handling

- Return proper HTTP status codes with JSON error bodies:
  `{ "error": "message" }`.
- Never expose stack traces or internal errors to the client in production.
- Log errors to stderr with `console.error()`.
- Catch errors at the route handler level. Do not let unhandled rejections crash
  the server.

### 2.6 Database

- Use the singleton pool from `services/postgres.ts` via `getPool()`.
- Use parameterized queries — never concatenate user input into SQL.
- Wrap multi-statement operations in transactions.
- New schema changes must be added as numbered migration files in `migrations/`.

### 2.7 File Organization

```
services/         # Business logic services (one file per domain)
middleware/       # Request/response middleware
utils/            # Pure utility functions (no side effects)
shared/           # Type contracts shared with frontend
dgm/              # DGM evolution system (self-contained)
migrations/       # SQL migration files (numbered sequentially)
types.ts          # Backend-only type definitions
server.ts         # Entry point, flat router
```

### 2.8 Naming Conventions

- Files: `snake_case.ts` (e.g., `rate_limit.ts`, `long_term_memory.ts`)
- Classes: `PascalCase` (e.g., `RLMService`, `LoopLMController`)
- Functions: `camelCase` (e.g., `augmentMessages`, `getPool`)
- Constants: `UPPER_SNAKE_CASE` (e.g., `SESSION_TTL_MS`, `DEFAULT_CONFIG`)
- Interfaces: `PascalCase` with descriptive names (e.g., `UnifiedChatRequest`,
  `MemorySearchResult`)

---

## 3. Frontend (Angular) Conventions

### 3.1 Framework

- **Angular 20** with standalone components (no NgModules)
- **Zoneless** change detection — use Angular signals and `signal()`,
  `computed()`, `effect()`
- **RxJS** for async state management — no external store library (no NgRx, no
  Akita)
- **Tailwind CSS 3.x** for all styling — no component CSS files unless
  absolutely necessary

### 3.2 Component Rules

- All components must be `standalone: true`
- Component selectors: `kebab-case` with `app-` prefix (e.g., `app-onboarding`,
  `app-memory-viewer`)
- Directive selectors: `camelCase` with `app` prefix (e.g., `appHighlight`)
- Use `inject()` function for dependency injection — avoid constructor injection
- Prefer inline templates for components under 50 lines of HTML
- Use separate template files for components over 50 lines of HTML

### 3.3 State Management

- Use Angular signals (`signal()`, `computed()`) for component-local state
- Use RxJS `BehaviorSubject` / `Observable` for cross-component state
- Services must be `providedIn: 'root'` (singleton by default)
- Never store sensitive data in signals/observables — use service methods

### 3.4 Path Aliases

- `@/*` → `src/*`
- `@shared/*` → `../backend/shared/*`
- Always import shared types through path aliases, never relative paths to
  backend

### 3.5 Linting

- **ESLint** flat config with `typescript-eslint` and `angular-eslint` rules
- Run `npm run lint` before every commit
- Run `npm run check` (tsc --noEmit) for type verification

### 3.6 Build Requirements

- **Node 20.x** and **npm 10.x** enforced via `.npmrc` (`engine-strict=true`)
- Production build must succeed: `npm run build`
- Zero TypeScript errors in production build

### 3.7 Naming Conventions

- Component files: `kebab-case.component.ts` (e.g., `onboarding.component.ts`)
- Service files: `kebab-case.service.ts` (e.g., `user.service.ts`)
- Guard files: `kebab-case.guard.ts` (e.g., `onboarding.guard.ts`)
- Test files: `kebab-case.component.spec.ts`

---

## 4. Python (Inference) Conventions

### 4.1 Runtime

- **Python 3.14** with type hints on all public functions
- **FastAPI** for HTTP endpoints
- **Uvicorn** as ASGI server
- **Pydantic v2** for request/response models

### 4.2 Dependencies

- Pin major+minor versions in `requirements.txt` (e.g., `fastapi>=0.100.0`)
- Only add dependencies that are strictly necessary
- `llama-cpp-python`, `numpy`, `psutil` are core — do not remove

### 4.3 Error Handling

- Return proper HTTP status codes (422 for validation, 500 for server errors)
- Use `HTTPException` from FastAPI — never return bare error strings
- Log errors with `print()` to stdout/stderr (captured by Deno subprocess
  manager)

### 4.4 NaN Safety

- All tensor operations must check for NaN before returning results
- Return HTTP 422 with descriptive message if NaN is detected
- Never silently propagate NaN through the pipeline

### 4.5 Naming Conventions

- Files: `snake_case.py` (e.g., `loop_lm.py`, `main.py`)
- Classes: `PascalCase` (e.g., `LoopLM`, `ShadowKVCache`)
- Functions: `snake_case` (e.g., `run_prelude`, `compute_jsd`)
- Constants: `UPPER_SNAKE_CASE`

---

## 5. Git Workflow

### 5.1 Branch Naming

```
feature/<short-description>    # New features
fix/<short-description>        # Bug fixes
refactor/<short-description>   # Code restructuring
docs/<short-description>       # Documentation only
```

### 5.2 Commit Messages

- Use imperative mood: "Add onboarding endpoint" not "Added onboarding endpoint"
- First line: max 72 characters, describes the **what**
- Body (optional): describes the **why**
- Reference issue numbers where applicable

### 5.3 Commit Scope

- One logical change per commit
- Do not mix feature code with formatting changes
- Do not commit `.env`, credentials, or secrets

### 5.4 Pre-Commit Checks

Before every commit, verify:

1. `deno fmt && deno lint` (backend)
2. `npm run lint && npm run check` (frontend)
3. `deno test` (backend tests)
4. `npm run build` succeeds (frontend)

---

## 6. Testing Requirements

### 6.1 Backend Tests

- Test files: `tests/<service_name>_test.ts` or colocated `*_test.ts`
- Run: `deno test`
- Test database operations against a test database (separate from dev/prod)
- Mock external API calls (LLM providers, OAuth) — do not make real API calls in
  tests

### 6.2 Frontend Tests

- Unit tests: `*.spec.ts` colocated with components
- Run: `npm test`
- Test components in isolation with mock services
- Test guards and interceptors separately

### 6.3 Integration Tests

- Use `scripts/verify_backend.ts` for backend connectivity
- Use `scripts/verify_full_system.ts` for full system integration
- Docker-based integration tests should use `docker compose --profile full`

---

## 7. Forbidden Patterns

| Pattern                     | Why It's Forbidden          | Correct Alternative             |
| --------------------------- | --------------------------- | ------------------------------- |
| `--allow-all` / `-A`        | Grants all Deno permissions | Use explicit permissions        |
| Hardcoded API keys          | Security risk               | `Deno.env.get()` / `.env`       |
| `eval()` / `Function()`     | Code injection risk         | Use proper parsing              |
| SQL string concatenation    | SQL injection risk          | Parameterized queries           |
| `innerHTML` binding         | XSS risk                    | Angular template binding        |
| `any` type (excessive)      | Defeats type safety         | Define proper types             |
| `console.log` in production | Clutters output             | Use structured logging          |
| `setTimeout` for retry      | Unreliable                  | Use exponential backoff utility |
| OAuth/login references      | Removed from system         | Use onboarding system           |
| Multi-user auth logic       | Single-owner system         | Use sole admin pattern          |
| nginx configuration         | Replaced by Deno serving    | Use Deno static file server     |
| Separate frontend container | Consolidated architecture   | Build into APP container        |

---

## 8. Code Review Checklist

Before approving any change, verify:

- [ ] No new files created unnecessarily (prefer editing existing)
- [ ] No duplicate utilities (checked `utils/`, `services/`, `shared/`)
- [ ] No hardcoded secrets or URLs
- [ ] No `--allow-all` in Deno permissions
- [ ] All SQL uses parameterized queries
- [ ] All user input validated at system boundary
- [ ] Type safety maintained (no excessive `any`)
- [ ] Formatting passes (`deno fmt`, `npm run lint`)
- [ ] Tests pass (`deno test`, `npm test`)
- [ ] No references to OAuth, login, or multi-user auth
- [ ] Branding reads "Cognitive Chat" by "Tyko Tech"
- [ ] Changes are minimal and focused on the task

---

## 9. Environment-Specific Rules

### Development

- Use `.env` at repo root for all environment variables
- Frontend dev server: `npm run dev` (ng serve with proxy to backend)
- Backend dev server: `deno task dev` (hot reload with --watch)
- Python inference: `python main.py` (manual start)

### Docker

- Use `docker compose --profile full up -d --build` for full stack
- Use `docker compose --profile db up -d` for database only
- Never expose port 8001 externally (inference is internal to APP container)
- Always use health checks for container dependencies

### Production

- Set `SESSION_SECRET` to a cryptographically random string
- Set `NODE_ENV=production` for Angular build optimization
- Ensure `DATABASE_URL` uses SSL (`sslmode=require`) for remote databases
- Configure appropriate `PG_POOL_SIZE` for expected load
