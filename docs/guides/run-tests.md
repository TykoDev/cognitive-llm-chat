# Running Tests

Cognitive Chat includes unit, integration, and end-to-end tests across all
services.

## 1. Backend Tests (Deno)

Run all tests in the backend:

```bash
cd apps/backend
deno test -A
```

Run a specific test file:

```bash
deno test -A tests/auth_test.ts
```

## 2. Frontend Tests (Angular)

Run Jasmine/Karma tests:

```bash
cd apps/frontend
npm run test
```

## 3. Inference Tests (Python)

Run tests using `pytest`:

```bash
cd apps/inference
pytest
```

## 4. Integration Tests

Integration tests often require a running database. Ensure the `postgresql`
service is up:

```bash
docker compose up -d postgresql
# Then run backend tests
cd apps/backend && deno test -A tests/integration/
```
