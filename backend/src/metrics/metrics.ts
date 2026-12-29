import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from "prom-client";

export interface AppMetrics {
  registry: Registry;
  httpRequestsTotal: Counter;
  httpRequestDurationSeconds: Histogram;
  authFailuresTotal: Counter;
  rateLimitHitsTotal: Counter;
  adminRequestsTotal: Counter;
  jobsCreatedTotal: Counter;
  jobsCompletedTotal: Counter;
  jobsFailedTotal: Counter;
  jobQueueLength: Gauge;
  jobProcessingDurationSeconds: Histogram;
  workerUp: Gauge;
  workerLastHeartbeatSeconds: Gauge;
  outboxRecoveredTotal: Counter;
  stuckJobsRecoveredTotal: Counter;
  creditsReservedTotal: Counter;
  creditsChargedTotal: Counter;
  creditsReleasedTotal: Counter;
}

export function createMetrics(serviceLabel: string): AppMetrics {
  const registry = new Registry();
  registry.setDefaultLabels({ service: serviceLabel });
  collectDefaultMetrics({ register: registry });

  return {
    registry,
    httpRequestsTotal: new Counter({
      name: "http_requests_total",
      help: "Total HTTP requests processed",
      labelNames: ["method", "route", "status_code"],
      registers: [registry]
    }),
    httpRequestDurationSeconds: new Histogram({
      name: "http_request_duration_seconds",
      help: "HTTP request duration in seconds",
      labelNames: ["method", "route", "status_code"],
      buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
      registers: [registry]
    }),
    authFailuresTotal: new Counter({
      name: "auth_failures_total",
      help: "Total 401/403 authentication and authorization failures",
      labelNames: ["status_code", "route"],
      registers: [registry]
    }),
    rateLimitHitsTotal: new Counter({
      name: "rate_limit_hits_total",
      help: "Total requests rejected by rate limiters",
      labelNames: ["scope"],
      registers: [registry]
    }),
    adminRequestsTotal: new Counter({
      name: "admin_requests_total",
      help: "Total requests to admin routes",
      labelNames: ["route", "status_code"],
      registers: [registry]
    }),
    jobsCreatedTotal: new Counter({
      name: "jobs_created_total",
      help: "Total generation jobs created",
      registers: [registry]
    }),
    jobsCompletedTotal: new Counter({
      name: "jobs_completed_total",
      help: "Total generation jobs completed",
      registers: [registry]
    }),
    jobsFailedTotal: new Counter({
      name: "jobs_failed_total",
      help: "Total generation jobs terminally failed",
      registers: [registry]
    }),
    jobQueueLength: new Gauge({
      name: "job_queue_length",
      help: "Current BullMQ queue length by state",
      labelNames: ["state"],
      registers: [registry]
    }),
    jobProcessingDurationSeconds: new Histogram({
      name: "job_processing_duration_seconds",
      help: "Worker job processing duration in seconds",
      buckets: [1, 5, 15, 30, 45, 60, 75, 90, 120, 180],
      registers: [registry]
    }),
    workerUp: new Gauge({
      name: "worker_up",
      help: "1 if the worker process is healthy and running",
      registers: [registry]
    }),
    workerLastHeartbeatSeconds: new Gauge({
      name: "worker_last_heartbeat_timestamp_seconds",
      help: "Unix timestamp of the latest worker heartbeat",
      registers: [registry]
    }),
    outboxRecoveredTotal: new Counter({
      name: "outbox_recovered_total",
      help: "Unqueued jobs recovered from the PostgreSQL outbox by the sweeper",
      registers: [registry]
    }),
    stuckJobsRecoveredTotal: new Counter({
      name: "stuck_jobs_recovered_total",
      help: "Stuck processing jobs recovered or failed by the sweeper",
      registers: [registry]
    }),
    creditsReservedTotal: new Counter({
      name: "credits_reserved_total",
      help: "Total credits reserved when jobs are accepted",
      registers: [registry]
    }),
    creditsChargedTotal: new Counter({
      name: "credits_charged_total",
      help: "Total credits permanently charged on job completion",
      registers: [registry]
    }),
    creditsReleasedTotal: new Counter({
      name: "credits_released_total",
      help: "Total credits released on terminal failure or cancellation",
      registers: [registry]
    })
  };
}
