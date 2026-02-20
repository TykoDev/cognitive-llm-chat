# Setting Up Monitoring

Monitoring ensures your Cognitive Chat instance is performing optimally and
allows you to catch errors before they affect users.

## Health Check Endpoint

The backend provides a standardized health check endpoint:

`GET /api/health`

**Success Response (200 OK):**

```json
{
    "status": "healthy",
    "timestamp": "2026-02-20T06:31:08Z",
    "services": {
        "database": "connected",
        "inference": "reachable"
    }
}
```

## Log Inspection

### Docker Logs

View logs for all services:

```bash
docker compose logs -f
```

View specific service logs:

```bash
docker logs cogchat-app -f
```

## Performance Metrics (Planned)

- Integration with Prometheus/Grafana.
- Custom Deno metrics for request latency and memory usage.

## Error Tracking

We recommend integrating Sentry or a similar error-tracking service in the
backend (`server.ts`) and frontend (`app.config.ts`).
