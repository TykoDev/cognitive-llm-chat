# Configuration Guide

Cognitive Chat uses environment variables for all configurations. This guide
explains the core settings required to personalize your instance.

## .env File Overview

The `.env` file at the root of the project is the canonical source of truth.
Both the Deno backend and Python inference services read from this file.

### Required Core Variables

| Variable       | Description                                       | Default                                               |
| -------------- | ------------------------------------------------- | ----------------------------------------------------- |
| `APP_PORT`     | The port the application listens on.              | `8000`                                                |
| `DATABASE_URL` | PostgreSQL connection string.                     | `postgres://postgres:postgres@localhost:5432/cogchat` |
| `ENV`          | Environment mode (`development` or `production`). | `production`                                          |

### LLM Providers

You must enable at least one provider by providing an API key:

- `OPENAI_API_KEY`
- `ANTHROPIC_API_KEY`
- `GEMINI_API_KEY`
- `OPENROUTER_API_KEY`

### Local Inference (LoopLM & DGM)

If you are using local models via LM Studio or Ollama, configure:

```env
OPENAI_COMPATIBLE_BASE_URL=http://your-ip:1234/v1
OPENAI_COMPATIBLE_API_KEY=your-key
MODEL_NAME=your-model-tag
```

## Security

> [!IMPORTANT]
> Never commit your `.env` file to version control. The `.env.example` file is
> provided as a template for other developers.

Update the `SESSION_SECRET` to a long, random string for production use:

```env
SESSION_SECRET=your-secure-random-string
```

---

Next step: [Local Development](./03-local-development.md)
