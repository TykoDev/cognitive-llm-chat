# Installation Guide

Follow this guide to get Cognitive Chat up and running on your system for the
first time.

## Prerequisites

Ensure you have the following installed on your host machine:

- **Docker & Docker Desktop:** (Required for containerized deployment)
- **Git:** (To clone the repository)
- **Node.js (v20+):** (If running frontend locally outside Docker)
- **Deno:** (If running backend locally outside Docker)
- **Python (3.14+):** (If running inference locally outside Docker)

## 1. Clone the Repository

```bash
git clone https://github.com/TykoDev/cognitive-llm-chat.git
cd cognitive-llm-chat
```

## 2. Environment Setup

Copy the example environment file:

```bash
cp .env.example .env
```

Open `.env` and provide at least one LLM API key (e.g., `OPENAI_API_KEY` or
`ANTHROPIC_API_KEY`).

## 3. Launch with Docker

The easiest way to start is using Docker Compose:

```bash
docker compose --profile full up -d --build
```

This command builds the unified app container (Backend + Frontend) and starts
the PostgreSQL database.

## 4. Access the Application

- **Frontend UI:** [http://localhost:8000](http://localhost:8000)
- **Backend API:** [http://localhost:8000/api](http://localhost:8000/api)
- **API Health Check:**
  [http://localhost:8000/api/health](http://localhost:8000/api/health)

---

Next step: [Configuration Guide](./02-configuration.md)
