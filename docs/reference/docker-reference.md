# Docker Configuration Reference

Technical details of the unified Docker setup for Cognitive Chat.

## Prerequisites

- **Docker Desktop:** 4.20+
- **Resources:** Minimum 4GB RAM (8GB+ recommended if running local LLMs).

## Docker Compose Services

| Service      | Image                    | Ports | Purpose                     |
| ------------ | ------------------------ | ----- | --------------------------- |
| `postgresql` | `pgvector/pgvector:pg16` | 5432  | Vector database.            |
| `app`        | Custom (multi-stage)     | 8000  | Unified Backend + Frontend. |

## Multi-Stage Build Strategy

The project uses a unified `Dockerfile` to produce a single production image:

1. **Frontend Builder:** Builds the Angular SPA into static files.
2. **Python Builder:** Installs ML dependencies into an isolated folder.
3. **Runtime:**
   - Based on official Deno image.
   - Installs Python 3 and Docker CLI.
   - Copies frontend static assets.
   - Copies Python inference scripts and dependencies.
   - Starts Deno server, which spawns and manages inference processes.

## Volume Mounts

- `pgdata`: Persists PostgreSQL database files.
- `/var/run/docker.sock`: Allows the container to manage Docker (required for
  DGM sandboxing).

## Common Operations

**Rebuild and Restart:**

```bash
docker compose build --no-cache && docker compose up -d
```

**Access app shell:**

```bash
docker exec -it cogchat-app /bin/bash
```
