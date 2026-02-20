# Cognitive Chat

> **Project Status: Hobby Project (Work in Progress)** This is currently a hobby
> project I'm working on and it is not yet finished. Here is the current state
> of things:
>
> - **RLM (Recursive Language Model) Memory:** Working
> - **LoopLM Reasoning:** Working
> - **WebMCP / Workflows:** Most tools and workflows are working
> - **DGM (Darwin Gödel Machine):** About half done
> - **DSPy Integration:** Planned (Not started)

An experimental platform exploring the next generation of AI agents.

[![License](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
![Deno](https://img.shields.io/badge/backend-Deno-green.svg)
![Angular](https://img.shields.io/badge/frontend-Angular-red.svg)
![Python](https://img.shields.io/badge/inference-Python-blue.svg)

Cognitive Chat is a unified ecosystem integrating **MS Agent Framework**,
**LoopLM**, **Recursive Language Model (RLM)** based memory, and **Darwin Gödel
Machine (DGM)**. The goal is to create a seamless bridge between advanced
reasoning models and a usable chat application interface. We also plan to
integrate **DSPy** in the future to programmatically compile and optimize our
agent prompts.

## What's included?

- **Triple-Stack Architecture:** Deno (Backend) + Angular (Frontend) + Python
  (Inference), bundled within Docker for easier deployments.
- **Advanced Reasoning:** Deep integration with LoopLM and recursive language
  models.
- **Self-Improving Agents:** Powered by Darwin Gödel Machine for autonomous code
  generation and optimization (still in development).
- **DSPy (Planned):** A future integration to automatically optimize prompts and
  pipelines, reducing the need for manual prompt engineering.
- **WebMCP Integration:** Seamlessly implements the Model Context Protocol (MCP)
  over WebSockets. WebMCP allows the platform to connect local and remote AI
  models with your file system, terminal, and custom APIs without complex
  boilerplate.
- **Long-term Memory:** Explores Retrieval-Augmented Generation (RAG) using
  PostgreSQL and `pgvector`.

## Sources
![Recursive Language Models](https://arxiv.org/abs/2512.24601)
![Scaling Latent Reasoning via Looped Language Models](https://arxiv.org/abs/2510.25741)
![Darwin Gödel Machine](https://arxiv.org/abs/2505.22954)

## Getting Started

If you want to poke around and try it locally, you can get up and running using
Docker:

### Prerequisites

- Docker Desktop
- If you want to use local models, check out the
  [SETUP_GUIDE.md](./SETUP_GUIDE.md) for instructions on integrating with LM
  Studio!

### Quick Start

```bash
# 1. Clone the repo
git clone https://github.com/TykoDev/cognitive-llm-chat.git && cd cognitive-llm-chat

# 2. Setup your environment variables
cp .env.example .env

# 3. Spin up the containers
docker compose --profile full up -d --build
```

You can then view the user interface at
[http://localhost:8000](http://localhost:8000).

## Documentation

If you'd like to read more about how the project is structured or how to run
tests, check out the [Documentation Center](./docs/index.md):

- [Installation Guide](./docs/getting-started/01-installation.md)
- [Architectural Overview](./docs/concepts/architectural-overview.md)
- [API Reference](./docs/reference/api-endpoints.md)

## Contributing

Since this is a hobby project, any help or suggestions are welcome! Please read
the [Contributing Guidelines](./CONTRIBUTING.md) and
[Code of Conduct](./CONDUCT.md) if you're interested.

## License

This project is licensed under the MIT License - see the [LICENSE](./LICENSE)
file for details.
