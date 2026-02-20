# Architectural Overview

Cognitive Chat is built on a modular architecture that separates concerns
between the user interface, backend orchestration, and AI inference.

## High-Level Diagram

```mermaid
graph TD
    Client[Angular Frontend] <--> Backend[Deno Backend]
    Backend <--> DB[(PostgreSQL + pgvector)]
    Backend <--> Inference[Python Inference Service]
    Inference <--> Models[Local/Remote LLMs]
    Backend <--> WebMCP[WebMCP Integration]
```

## Component Breakdown

### 1. Angular Frontend (`apps/frontend`)

The single-page application (SPA) provides a modern, responsive interface for
interacting with agents. It communicates with the backend via REST and
WebSockets.

### 2. Deno Backend (`apps/backend`)

The "brain" of the operation. It handles:

- User authentication and session management.
- API routing and request handling.
- Orchestrating LLM interactions via various providers.
- Managing long-term memory via PostgreSQL/pgvector and **Recursive Language
  Model (RLM)** constructs.
- Integrating with Darwin Gödel Machine (DGM) for self-improving code.
- **Planned:** Future integration with DSPy to manage and optimize complex
  prompts programmatically.

### 3. Python Inference (`apps/inference`)

A FastAPI-based service focused on running local models. It uses
`llama-cpp-python` for efficient inference on CPU or GPU.

### 4. Data Layer

- **PostgreSQL:** Stores structured data (users, sessions, threads).
- **pgvector:** Used for storing and searching high-dimensional embeddings for
  RAG (Retrieval-Augmented Generation).

## Communication Flow

1. User sends a message via the Angular UI.
2. Deno backend receives the request, retrieves context from PG, and decides
   which agent/provider to use.
3. If using LoopLM or a local model, the backend calls the Python Inference
   service.
4. The result is streamed back to the frontend in real-time.
