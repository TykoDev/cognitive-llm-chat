# Package Dependencies Reference

Cognitive Chat leverages modern, efficient libraries across its stack.

## Backend (Deno)

| Package       | Purpose                              |
| ------------- | ------------------------------------ |
| `@std/http`   | Base HTTP server utilities.          |
| `@std/dotenv` | Environment variable management.     |
| `postgres`    | High-performance PG driver.          |
| `openai`      | SDK for OpenAI/Compatible providers. |
| `anthropic`   | SDK for Anthropic Claude.            |

## Frontend (Angular)

| Package          | Version | Purpose              |
| ---------------- | ------- | -------------------- |
| `@angular/core`  | 19.x    | UI Core.             |
| `rxjs`           | 7.x     | Reactive extensions. |
| `tailwindcss`    | 3.x     | Styling framework.   |
| `lucide-angular` | -       | Icon set.            |

## Inference (Python)

| Package            | Purpose             |
| ------------------ | ------------------- |
| `fastapi`          | Web framework.      |
| `uvicorn`          | ASGI server.        |
| `llama-cpp-python` | Local model runner. |
| `pydantic`         | Data validation.    |

## Update Guidelines

1. **Deno:** Update versions in `deno.jsonc` and run `deno install` to update
   `deno.lock`.
2. **Angular:** Use `ng update` or modify `package.json` and run `npm install`.
3. **Python:** Update `requirements.txt` and run
   `pip install -r requirements.txt`.
