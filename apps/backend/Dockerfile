FROM denoland/deno:latest

WORKDIR /app

# Copy dependency files first for better layer caching
COPY deno.jsonc deno.lock* ./
COPY shared/ ./shared/

# Cache dependencies
RUN deno install

# Copy the rest of the application source
COPY . .

# Cache all imports from server.ts
RUN deno cache server.ts

EXPOSE 8000

# Run with the required permissions
CMD ["deno", "run", "--unstable-kv", "--allow-net", "--allow-env", "--allow-read", "--allow-write", "--allow-run=deno", "server.ts"]
