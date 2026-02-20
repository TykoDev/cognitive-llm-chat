# Local Development Environment

Comprehensive guide for setting up and running the complete local development
environment.

## Required Content

### Development Prerequisites

- **Deno:** Latest stable version for the backend.
- **Node.js (20+) & NPM (11+):** For Angular frontend development.
- **Python (3.14+):** For inference service development.
- **PostgreSQL (16+):** For database storage.
- **VS Code Recommended Extensions:**
  - Deno (denoland.vscode-deno)
  - Angular Language Service (angular.ng-template)
  - Python (ms-python.python)
  - ESLint (dbaeumer.vscode-eslint)

### Backend Development

The backend is a Deno application located in `apps/backend`.

1. **Setup:**
   ```bash
   cd apps/backend
   deno install
   ```
2. **Run Dev Server:**
   ```bash
   deno run --unstable-kv --allow-all server.ts
   ```
3. **Database:** Ensure PostgreSQL is running. Run migrations using the scripts
   in `apps/backend/scripts`.

### Frontend Development

The frontend is an Angular application in `apps/frontend`.

1. **Setup:**
   ```bash
   cd apps/frontend
   npm install
   ```
2. **Run Dev Server:**
   ```bash
   npm run dev
   ```
3. **Proxying:** The frontend is configured to proxy API requests to
   `http://localhost:8000` (the default Deno port).

### Frontend Development

- Node.js environment setup
- Package manager configuration (npm, yarn, pnpm)
- Development server setup
- Browser DevTools integration
- Environment variables for frontend

### Full-Stack Development

To run the entire stack locally without Docker:

1. Start PostgreSQL (e.g., via `docker compose --profile db up -d`).
2. Run backend: `cd apps/backend && deno run -A server.ts`.
3. Run frontend: `cd apps/frontend && npm run dev`.
4. Run inference: `cd apps/inference && python main.py`.

### Troubleshooting

- **Database Connection:** Verify `DATABASE_URL` in `.env`.
- **Port Conflicts:** Ensure port 8000 and 4200 (Angular) are free.
- **Permission Errors:** On Linux/Mac, ensure Deno has `--allow-all` or specific
  permissions.
- **Logs:** Check console output for Deno and NPM for detailed stack traces.
