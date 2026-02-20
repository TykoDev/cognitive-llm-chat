# Setup Guide: Running Cognitive Chat Locally

This guide walks you through setting up Cognitive Chat on your local machine
using Docker for the application stack and LM Studio for local inference.

We will use the following models for a high-performance, private experience:

- **Reasoning:** `mistralai/ministral-3-14b-reasoning`
- **Embeddings:** `text-embedding-qwen3-embedding-4b@q4_k_m`

---

## Step 1: Install Prerequisites

1. **Docker Desktop:**
   - Download and install
     [Docker Desktop](https://www.docker.com/products/docker-desktop/).
   - Ensure it is running by checking the tray icon.
2. **LM Studio:**
   - Download and install [LM Studio](https://lmstudio.ai/).

---

## Step 2: Configure LM Studio

We need LM Studio to provide local API endpoints for both the reasoning model
and the embedding model.

### 1. Download the Models

Open LM Studio, go to the Search tab (magnifying glass icon), and search for the
following models:

1. **Reasoning Model:**
   - Search: `ministral-3-14b-reasoning`
   - Select a GGUF format that fits your RAM/VRAM capacity (e.g., `Q4_K_M`).
   - Click **Download**.
2. **Embedding Model:**
   - Search: `qwen3-embedding-4b`
   - Choose the `text-embedding-qwen3-embedding-4b` repository.
   - Select a `Q4_K_M` GGUF and click **Download**.

### 2. Start the Local Server

1. In LM Studio, go to the **Local Server** tab (developer icon).
2. Look for the **Model to Load** section.
3. You must load **both** the reasoning model and the embedding model.
   - First, load the `ministral-3-14b-reasoning` model.
   - Then, click **Load Another Model...** and select
     `text-embedding-qwen3-embedding-4b`.
4. In the right panel (Server Configurations):
   - Set **Server Port** to `1234`.
   - Ensure **CORS** is enabled.
5. Click **Start Server**.

**Test the server:** You should be able to visit
`http://127.0.0.1:1234/v1/models` in your browser and see a JSON response
listing both models.

---

## Step 3: Project Configuration

Now configure Cognitive Chat to connect to LM Studio.

1. **Clone the repository:**
   ```bash
   git clone https://github.com/TykoDev/cognitive-llm-chat.git
   cd cognitive-llm-chat
   ```

2. **Rename and Configure the Environment File:** Copy the example environment
   file to the active configuration file:
   ```bash
   cp .env.example .env
   ```

3. **Edit the `.env` file:** Open `.env` in a text editor. Look for the local LM
   provider configurations and adjust them:

   ```env
   # Local LLM Provider via LM Studio
   OPENAI_COMPATIBLE_BASE_URL=http://host.docker.internal:1234/v1
   OPENAI_COMPATIBLE_API_KEY=lmstudio
   MODEL_NAME=mistralai/ministral-3-14b-reasoning

   # LoopLM Configuration
   LOOPLM_LLM_ENDPOINT=http://host.docker.internal:1234/v1
   LOOPLM_LLM_API_KEY=lmstudio

   # DGM Sandbox Configuration
   DGM_LLM_ENDPOINT=http://host.docker.internal:1234/v1
   DGM_LLM_API_KEY=lmstudio
   DGM_LLM_MODEL=mistralai/ministral-3-14b-reasoning

   # Embeddings Configuration
   EMBEDDING_MODEL=text-embedding-qwen3-embedding-4b
   ```
   _Note: We use `host.docker.internal` so the Docker containers can talk to LM
   Studio running on your host machine._

---

## Step 4: Deploy Docker Containers

With LM Studio running and the `.env` configured, you are ready to launch
Cognitive Chat.

1. Open your terminal in the root directory of the project.
2. Build and start the containers:
   ```bash
   docker compose --profile full up -d --build
   ```
   _This command will pull the required PostgreSQL image, build the custom app
   container (Frontend + Backend), and start everything in the background
   (`-d`)._

3. Verify the containers are running:
   ```bash
   docker ps
   ```
   You should see `cogchat-app` and `cogchat-db`.

---

## Step 5: Start Using the Application

1. Open your web browser and navigate to:
   **[http://localhost:8000](http://localhost:8000)**
2. You will be greeted by the Cognitive Chat UI. Since this is your first time,
   you may need to register or configure your first agent.
3. Start chatting! The application will use LM Studio's models for answering
   queries, retrieving memory via RLM, maintaining context, and running
   integrated workflows.

---

### Troubleshooting

- **Cannot connect to LM Studio:** Ensure LM Studio server is running and
  `host.docker.internal` is resolving. On Linux, you might need to use your
  machine's local IP address instead (e.g., `192.168.1.50`).
- **Models mismatch:** Ensure the `MODEL_NAME` and `EMBEDDING_MODEL` in `.env`
  perfectly match the model IDs reported by LM Studio's `/v1/models` endpoint.
