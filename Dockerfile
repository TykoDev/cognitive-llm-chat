# ==============================================================================
# Cognitive Chat — Unified Multi-Stage Dockerfile
# ==============================================================================
# Builds Angular frontend, installs Python deps, runs everything under Deno.
# ==============================================================================

# ==============================================================================
# Stage 1: Build Angular Frontend
# ==============================================================================
FROM node:20-alpine AS frontend-builder

WORKDIR /build

# Upgrade npm to match local version so the lock file (generated with npm 11) is honoured
RUN npm install -g npm@11

# Install dependencies (cached layer)
COPY apps/frontend/package.json apps/frontend/package-lock.json ./
RUN npm ci

# Copy source (frontend + shared backend types for @shared/* alias)
COPY apps/frontend/ ./
COPY apps/backend/shared/ ../backend/shared/

# Build production bundle
RUN npm run build

# ==============================================================================
# Stage 2: Install Python Dependencies
# ==============================================================================
FROM python:3.14-slim AS python-builder

WORKDIR /build

# Install build tools required by llama-cpp-python
RUN apt-get update && \
    apt-get install -y --no-install-recommends build-essential && \
    rm -rf /var/lib/apt/lists/*

# Install Python packages to isolated directory
COPY apps/inference/requirements.txt .
RUN pip install --no-cache-dir --target=/python-deps -r requirements.txt

# ==============================================================================
# Stage 3: Final Runtime
# ==============================================================================
FROM denoland/deno:latest

# Install Python 3 runtime and Docker CLI
RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 docker.io && \
    rm -rf /var/lib/apt/lists/* && \
    ln -sf /usr/bin/python3 /usr/bin/python

WORKDIR /app

# --- Deno Backend ---
COPY apps/backend/deno.jsonc apps/backend/deno.lock* ./
COPY apps/backend/shared/ ./shared/
RUN deno install

COPY apps/backend/ .

# Bake the root .env and .env.example into the image.
# These overwrite apps/backend/.env.example so @std/dotenv validates against
# the single canonical source of truth at the project root.
COPY .env .env
COPY .env.example .env.example

RUN deno cache server.ts

# --- Angular Static Files ---
COPY --from=frontend-builder /build/dist/ ./static/

# --- Python Inference ---
COPY apps/inference/ ./inference/
COPY --from=python-builder /python-deps /python-deps

# Set Python path for installed packages
ENV PYTHONPATH=/python-deps

# Create model mount point
RUN mkdir -p /models

# Single exposed port
EXPOSE 8000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --retries=3 --start-period=30s \
  CMD ["deno", "eval", "const r = await fetch('http://127.0.0.1:8000/api/health'); if (!r.ok) Deno.exit(1);"]

# Deno manages all processes
CMD ["deno", "run", \
     "--unstable-kv", \
     "--allow-net", \
     "--allow-env", \
     "--allow-read", \
     "--allow-write", \
     "--allow-run=python3,python,deno,docker", \
     "server.ts"]
