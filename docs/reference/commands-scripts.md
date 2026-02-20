# Commands, Scripts & Tests Reference

Complete reference of all available commands, scripts, and tests implemented in
the project.

## Backend Commands (Deno)

| Command            | Description         | Usage Example           |
| ------------------ | ------------------- | ----------------------- |
| Start Server       | Starts Deno backend | `deno run -A server.ts` |
| Run Tests          | Executes test suite | `deno test -A`          |
| Cache Dependencies | Downloads packages  | `deno cache server.ts`  |
| Check Types        | Type checking       | `deno check server.ts`  |

## Frontend Commands (NPM)

| Command          | Description           | Usage Example   |
| ---------------- | --------------------- | --------------- |
| Start Dev Server | Starts dev server     | `npm run dev`   |
| Build Production | Creates static bundle | `npm run build` |
| Run Tests        | Executes Karma tests  | `npm run test`  |
| Lint Code        | Runs ESLint           | `npm run lint`  |

## Docker Commands

| Command          | Description           | Usage Example                                 |
| ---------------- | --------------------- | --------------------------------------------- |
| Start Full Stack | Build and run all     | `docker compose --profile full up -d --build` |
| Stop Services    | Shuts down containers | `docker compose down`                         |
| View Logs        | Follow all logs       | `docker compose logs -f`                      |
| Prune Volumes    | Clean up data         | `docker volume prune`                         |

## Utility Scripts (`/apps/backend/scripts`)

- `migrate.ts`: Runs database migrations.
- `seed.ts`: Populates the database with initial data.
- `backup_kv.ts`: Backs up Deno KV store.
