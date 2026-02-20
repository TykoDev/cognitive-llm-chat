# API Endpoints Reference

This is a technical reference for the Backend API. All endpoints are prefixed
with `/api`.

## Authentication

| Endpoint                   | Method | Description                                  |
| -------------------------- | ------ | -------------------------------------------- |
| `/auth/login`              | POST   | Login with email/password.                   |
| `/auth/logout`             | POST   | Clear user session.                          |
| `/auth/callback/:provider` | GET    | OAuth2 callback (google, microsoft, github). |
| `/auth/me`                 | GET    | Get current user information.                |

## Agents & Chat

| Endpoint                  | Method | Description                             |
| ------------------------- | ------ | --------------------------------------- |
| `/agents`                 | GET    | List available agents.                  |
| `/chat/send`              | POST   | Send a message to an agent (streaming). |
| `/chat/history/:threadId` | GET    | Retrieve conversation history.          |

## System Management

| Endpoint        | Method    | Description                          |
| --------------- | --------- | ------------------------------------ |
| `/health`       | GET       | System health check (Public).        |
| `/admin/status` | GET       | Detailed system status (Admin only). |
| `/admin/config` | GET/PATCH | Manage system configuration.         |

## Workflows

| Endpoint                | Method | Description                            |
| ----------------------- | ------ | -------------------------------------- |
| `/workflows`            | GET    | List all workflow definitions.         |
| `/workflows/start`      | POST   | Start a new workflow instance.         |
| `/workflows/status/:id` | GET    | Get the status of a specific workflow. |
