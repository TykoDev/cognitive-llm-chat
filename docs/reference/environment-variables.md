# Environment Variables Reference

This file documents all environment variables used by Cognitive Chat.

## Quick Reference Table

| Variable            | Required | Default      | Description                    |
| ------------------- | -------- | ------------ | ------------------------------ |
| `APP_PORT`          | No       | `8000`       | Port for the backend.          |
| `DATABASE_URL`      | Yes      | -            | PostgreSQL connection string.  |
| `ENV`               | No       | `production` | `development` or `production`. |
| `OPENAI_API_KEY`    | Optional | -            | API key for OpenAI.            |
| `ANTHROPIC_API_KEY` | Optional | -            | API key for Anthropic.         |
| `GEMINI_API_KEY`    | Optional | -            | API key for Google Gemini.     |
| `SESSION_SECRET`    | Yes      | -            | Secret for session signing.    |

## Categorized Documentation

### Database

- **`DATABASE_URL`**: format `postgres://user:password@host:port/dbname`.
- **`PG_POOL_SIZE`**: Number of concurrent connections (Default: 20).

### LLM Providers

- **`ANTHROPIC_API_KEY`**: Used for Claude models.
- **`GOOGLE_API_KEY`**: Alternative to GEMINI_API_KEY.

### Tools & Search

- **`BRAVE_API_KEY`**: Required for web search capabilities.
- **`TAVILY_API_KEY`**: Alternative search provider.

### DGM (Darwin Godel Machine)

- **`DGM_LLM_ENDPOINT`**: Endpoint for the DGM reasoning model.
- **`DGM_SANDBOX_IMAGE`**: Docker image for code execution (default:
  `deno:alpine`).

## Example Configuration (.env)

```env
# Core
APP_PORT=8000
ENV=development
DATABASE_URL=postgres://postgres:postgres@localhost:5432/cogchat

# Providers
OPENAI_API_KEY=sk-...
ANTHROPIC_API_KEY=sk-ant-...

# Secrets
SESSION_SECRET=a-very-long-and-random-string
```
