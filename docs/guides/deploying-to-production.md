# Deploying to Production

This guide covers the steps to deploy Cognitive Chat to a production environment
using Docker and Docker Compose.

## 1. Prepare Your Server

- Install Docker and Docker Compose.
- Ensure ports 80 (HTTP) or 443 (HTTPS) are available.
- Provision a PostgreSQL database (or use the one in Docker).

## 2. Configuration

Set `ENV=production` in your `.env` file.

```env
ENV=production
APP_PORT=8000
APP_FRONTEND_ORIGIN=https://your-domain.com
```

## 3. Security Hardening

- **Session Secret:** Generate a cryptographically secure `SESSION_SECRET`.
- **API Keys:** Use restricted API keys for providers like OpenAI or Anthropic.
- **Database:** Do not use default passwords. Change `POSTGRES_PASSWORD`.
- **SSL:** We recommend using a reverse proxy like Nginx or Caddy to handle SSL
  termination.

## 4. Launch Services

Use the production-ready profile:

```bash
docker compose --profile full up -d --build
```

## 5. Persistence

The PostgreSQL data is persisted in a Docker volume named `pgdata`. Ensure you
have a backup strategy for this volume.

### Backup Command Example:

```bash
docker exec cogchat-db pg_dump -U postgres cogchat > backup.sql
```
