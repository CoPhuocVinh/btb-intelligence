# BTB Intelligence - Technical Specification

## 1. Tong Quan

BTB Intelligence la he thong competitor intelligence cho TikTok, tap trung vao thi truong tham my/spa/beauty clinic Viet Nam. He thong crawl kenh TikTok doi thu, luu profile/video/comment/reply, phan tich noi dung va lead, tai video ve local storage, theo doi tang truong theo lich, va tao dashboard chien luoc.

Tai lieu nay mo ta trang thai codebase hien tai trong monorepo:

- API: NestJS REST API, JWT auth, MongoDB/Mongoose, RabbitMQ publisher.
- Web: Next.js dashboard dung App Router, goi API qua JWT.
- Worker: NestJS worker xu ly RabbitMQ queues, Chrome/Puppeteer crawler, captcha extension, analytics, monitor scheduler.
- Shared: TypeScript package chua enums, types, parser, keyword/rule analytics helpers.
- Infrastructure: MongoDB, RabbitMQ, Docker Compose, Chrome/Xvfb trong worker.

Muc tieu cua spec:

- Giup developer moi chay duoc he thong local/Docker.
- Giai thich data flow tu TikTok raw data den dashboard insights.
- Ghi ro API surface, queue orchestration, DB schema va y nghia tung collection.
- Lam source of truth thay cho implementation plan MVP cu.

## 2. Runtime Architecture

```mermaid
flowchart LR
  User["User / Analyst"] --> Web["Next.js Web\napps/web\n:3001"]
  Web -->|JWT REST| API["NestJS API\napps/api\n:3000"]
  API --> Mongo[("MongoDB\nbtb_intelligence")]
  API -->|publish task| Rabbit[("RabbitMQ\n5672 / 15672")]
  Worker["NestJS Worker\napps/worker"] -->|consume/ack/retry| Rabbit
  Worker --> Mongo
  Worker --> Chrome["Chrome + Puppeteer\nCDP + captcha extension"]
  Chrome --> TikTok["TikTok Web"]
  Worker --> VideoStore["Local video files\ndata/videos"]
  API -->|stream mp4| Web
  API -->|optional| AI["Market AI / OpenAI-compatible API"]
  Worker -->|optional| AI
```

### Runtime Components

| Component | Path | Tech | Responsibility |
| --- | --- | --- | --- |
| Web dashboard | `apps/web` | Next.js 14, React, Recharts, lucide-react | Login, navigation, crawl actions, monitors, videos, leads, strategy insights. |
| API service | `apps/api` | NestJS, Mongoose, RabbitMQ publisher, JWT | Auth, REST endpoints, query aggregation, crawl run/task creation, video file streaming. |
| Worker service | `apps/worker` | NestJS, RabbitMQ consumer, Puppeteer, Chrome launcher | Crawl TikTok, download videos, classify analytics, run monitors, retry/DLQ handling. |
| Shared package | `packages/shared` | TypeScript | Enums, queue envelope, parser helpers, metrics, content/comment classification rules. |
| MongoDB | Docker `mongo:7` | MongoDB | Stores normalized TikTok entities, jobs, tasks, monitors, sessions, analytics snapshots. |
| RabbitMQ | Docker `rabbitmq:3-management` | AMQP | Durable queues for crawl, download and analytics tasks. |
| Captcha extension | `data/vinh-captcha-exts` | Chrome extension | Auto-solve/assist TikTok captcha flows used by headed Chrome. |
| Video storage | `data/videos` | Local volume | Stores downloaded mp4 files by username/awemeId. |
| Browser profiles | `data/profiles` | Local volume | Stores persisted Chrome user data directories for crawler sessions. |

## 3. Monorepo Structure

```txt
btb/
  apps/
    api/
      src/
        app.controller.ts              # REST API routes and dashboard aggregations
        app.module.ts                  # Mongo models, admin seed, providers
        auth.guard.ts                  # JWT guard
        config.ts                      # API environment config
        queue.ts                       # RabbitMQ publisher utilities
        schemas.ts                     # Mongoose schemas used by API and worker
        strategy-analytics.service.ts  # Global strategy snapshot + AI brief
        self-test.ts                   # API self-test
    web/
      app/
        dashboard-shell.tsx            # Authenticated layout and navigation
        login/page.tsx                 # Login page
        overview/page.tsx              # Executive dashboard
        strategy/page.tsx              # Global strategy view
        competitors/page.tsx           # Competitor tracking and compare
        competitors/[username]/page.tsx
        profiles/page.tsx
        profiles/[username]/page.tsx
        monitors/page.tsx
        videos/page.tsx
        leads/page.tsx
        jobs/page.tsx
        jobs/[runId]/page.tsx
      lib/api.ts                       # API URL, token storage, apiFetch helper
    worker/
      src/
        queue.service.ts               # RabbitMQ consumers, retry, DLQ, task dispatch
        orchestration.service.ts       # Crawl run/task state machine
        tiktok-crawler.service.ts      # Profile/video/comment/reply/download crawler
        browser.service.ts             # Chrome launch/CDP/Puppeteer/proxy/session flags
        captcha.service.ts             # Captcha detection and wait loop
        analytics.service.ts           # Video/comment rule + optional AI analytics
        channel-analytics.service.ts   # Per-channel AI intelligence
        monitor-scheduler.service.ts   # Scheduled monitor refresh runs
        run-reaper.service.ts          # Stale task/run cleanup
        session.service.ts             # TikTok session locks
        tiktok-parser.service.ts       # Wrapper around shared TikTok parsers
        schemas.ts                     # Re-export API schemas for worker
  packages/
    shared/
      src/index.ts                     # Shared enums, types, parser, rules, metrics
  docker/
    api.Dockerfile
    worker.Dockerfile
    web.Dockerfile
    web.dev.Dockerfile
  data/
    fixtures/
    profiles/
    raw/
    videos/
    vinh-captcha-exts/
  docs/
    Technical Spec.md
  docker-compose.yml
  docker-compose.dev.yml
  package.json
  tsconfig.base.json
  yarn.lock
```

## 4. Runbook

### Local Development

Prerequisites:

- Node.js with Corepack/Yarn 4.
- MongoDB on `mongodb://localhost:27017/btb_intelligence` or Docker Compose.
- RabbitMQ on `amqp://localhost:5672` or Docker Compose.
- Google Chrome/Chromium installed for worker browser automation.

Common scripts:

```bash
yarn install
yarn dev:api
yarn dev:worker
yarn dev:web
yarn test
yarn build
```

Default local ports:

| Service | URL |
| --- | --- |
| API | `http://localhost:3000` |
| Web | `http://localhost:3001` |
| MongoDB | `mongodb://localhost:27017` |
| RabbitMQ | `amqp://localhost:5672` |
| RabbitMQ Management | `http://localhost:15672` |

Default login:

```txt
username: admin
password: root
```

The API seeds the admin user on module initialization if it does not already exist.

### Docker Compose

Production-like local stack:

```bash
docker compose up --build
```

Development overlay:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

Docker services:

| Service | Port/Volume | Notes |
| --- | --- | --- |
| `mongo` | `27017`, `mongo_data` | MongoDB 7 persistent volume. |
| `rabbitmq` | `5672`, `15672`, `rabbitmq_data` | Durable AMQP queues and management UI. |
| `api` | `3000`, `./data/videos:/app/data/videos` | Serves REST and streams downloaded videos. |
| `worker` | `./data/profiles`, `./data/videos`, `./data/vinh-captcha-exts` | Runs Chrome under Xvfb in Docker. |
| `web` | `3001` | Next.js dashboard. |

The worker Dockerfile uses Debian (`node:18-bullseye`), installs Chrome or Chromium plus Xvfb/runtime libraries, mounts the captcha extension, and starts worker with `DISPLAY=:99`.

## 5. Configuration

### API Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | API listen port. |
| `ADMIN_USERNAME` | `admin` | Seeded admin username. |
| `ADMIN_PASSWORD` | `root` | Seeded admin password. |
| `JWT_SECRET` | `local-dev-secret` | JWT signing secret. |
| `MONGO_URI` | `mongodb://localhost:27017/btb_intelligence` | Mongo connection string. |
| `RABBITMQ_URL` | `amqp://localhost:5672` | AMQP connection string. |
| `MARKET_AI_BASE_URL` / `OPENAI_BASE_URL` | empty | OpenAI-compatible API base for optional AI features. |
| `MARKET_AI_API_KEY` / `OPENAI_API_KEY` | empty | API key for optional AI features. |
| `MARKET_AI_MODEL` | `cx/gpt-5.4-mini` | AI model name sent to chat completions endpoint. |
| `DEFAULT_TIMEZONE` | `Asia/Ho_Chi_Minh` | Timezone for date/hour aggregations. |
| `MONITOR_*` | see `.env.example` | Monitor cadence, bootstrap, refresh and failure defaults. |

### Worker Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `MONGO_URI` | `mongodb://localhost:27017/btb_intelligence` | Mongo connection string. |
| `RABBITMQ_URL` | `amqp://localhost:5672` | AMQP connection string. |
| `CAPTCHA_EXTENSION_PATH` | `${cwd}/data/vinh-captcha-exts` | Chrome extension path. |
| `CRAWL_PROFILE_DIR` | `${cwd}/data/profiles` | Chrome user data dirs. |
| `VIDEO_DOWNLOAD_DIR` | `${cwd}/data/videos` | Local mp4 output directory. |
| `DEFAULT_TIMEZONE` | `Asia/Ho_Chi_Minh` | Browser timezone and aggregation timezone. |
| `CRAWL_CONCURRENCY` | `1` | Prefetch for crawl queues. |
| `DOWNLOAD_CONCURRENCY` | `2` | Prefetch for download queue. |
| `ANALYTICS_CONCURRENCY` | `4` | Prefetch for analytics queue. |
| `MONITOR_SCHEDULER_INTERVAL_SECONDS` | `60` | Monitor scheduler tick interval. |
| `MONITOR_LOCK_TIMEOUT_MINUTES` | `15` | Stale monitor lock timeout. |
| `VIDEO_SNAPSHOT_RETENTION_DAYS` | `30` | TTL for video snapshots. |
| `FULL_CRAWL_DOM_PRUNE_ENABLED` | `true` | Enables DOM pruning during full crawl. |

### Web Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:3000` | Browser-side API base URL. |

## 6. Shared Domain Model

`packages/shared/src/index.ts` is the common contract used by API, worker and web-facing logic.

### Core Enums

| Enum | Values | Meaning |
| --- | --- | --- |
| `ContentPillar` | `EXPERTISE`, `RESULT`, `ENTERTAINMENT`, `CONVERSION`, `OTHER` | Video content positioning. |
| `CommentIntent` | `PRICE`, `ADDRESS`, `CONSULTING`, `BOOKING`, `COMPLAINT`, `PRAISE`, `SPAM`, `OTHER` | Lead/comment intent classifier output. |
| `Sentiment` | `POSITIVE`, `NEGATIVE`, `NEUTRAL` | Comment sentiment. |
| `CtaType` | `INBOX`, `BOOKING`, `COMMENT`, `CALL`, `VISIT`, `NONE` | Caption/script CTA type. |
| `ClassificationSource` | `RULE`, `AI` | Whether video pillar came from rules or optional AI. |
| `CrawlMode` | `QUICK`, `FULL_PROFILE`, `MONITOR_BOOTSTRAP`, `MONITOR_REFRESH` | Crawl behavior and depth. |
| `CrawlRunStatus` | `PENDING`, `RUNNING`, `COMPLETED`, `PARTIAL_FAILED`, `FAILED` | Aggregate crawl run state. |
| `CrawlTaskStatus` | `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `SKIPPED` | Individual task state. |
| `CrawlTaskType` | `PROFILE_DISCOVERY`, `VIDEO_COMMENTS`, `VIDEO_DOWNLOAD`, `VIDEO_ANALYTICS`, `COMMENT_ANALYTICS_BATCH`, `CHANNEL_ANALYTICS` | Queue/task dispatcher type. |
| `MonitorBootstrapDepth` | `RECENT`, `CUSTOM`, `FULL` | Initial monitor baseline depth. |
| `MonitorStatus` | `PENDING_BOOTSTRAP`, `BOOTSTRAPPING`, `ACTIVE`, `PAUSED`, `PAUSED_BY_SYSTEM`, `ERROR` | Monitor lifecycle state. |
| `SessionStatus` | `FREE`, `BUSY`, `STALE`, `BLOCKED` | Chrome profile/session availability. |
| `ChannelAnalyticsStatus` | `PENDING`, `RUNNING`, `COMPLETED`, `FAILED` | Per-channel AI analysis state. |

### Shared Helpers

| Helper | Purpose |
| --- | --- |
| `normalizeTikTokUsername` | Trims username, removes leading `@` and trailing slash. |
| `buildCrawlTaskId` | Builds deterministic hash from run/type/entity for idempotent task creation. |
| `calcEngagementRate` | `(digg + comment + share) / playCount`. |
| `calcLeadRate` | `leadComments / totalComments`. |
| `calcCommentRate` | `commentCount / playCount`. |
| `extractHashtags` | Extracts hashtag tokens from caption text. |
| `extractServices` | Detects beauty/spa service keywords. |
| `detectLead`, `calculateLeadScore` | Rule-based lead detection and 0-100 lead score. |
| `classifyCommentIntent`, `classifySentiment`, `classifyContentPillar` | Rule classifiers. |
| `parseTikTokCommentList`, `parseTikTokCommentReplies` | Maps TikTok comment/reply API payloads into normalized comment objects. |
| `parseTikTokProfileFromUnknown`, `mergeTikTokProfiles` | Finds and merges profile candidates from unknown page state. |
| `buildScriptInsight` | Extracts hook, CTA, keywords and caption-derived script summary. |

## 7. API Surface

All dashboard and mutation endpoints use `JwtAuthGuard` unless noted. The web stores JWT in `localStorage` under `btb_token` and sends `Authorization: Bearer <token>`.

### Auth

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/auth/login` | No | Validate username/password and return JWT. |
| `GET` | `/auth/me` | Yes | Return current user from JWT. |

### Competitors

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/competitors` | Upsert active competitor by TikTok username. |
| `GET` | `/competitors` | List active competitors with latest profile snapshot. |
| `GET` | `/dashboard/competitors` | Dashboard competitor metrics. |
| `GET` | `/dashboard/competitors/compare?usernames=a,b&days=30` | Compare up to 3 competitors by growth, views, ER and leads. |
| `POST` | `/dashboard/profiles/:username/competitor` | Toggle a crawled profile as active/inactive competitor. |

### Crawl Runs And Tasks

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/crawl/tiktok/profile` | Create a crawl run and root `PROFILE_DISCOVERY` task. |
| `GET` | `/crawl/jobs/:id` | Legacy-compatible job lookup; returns run mapped to legacy shape when possible. |
| `GET` | `/crawl/runs` | List recent crawl runs. |
| `GET` | `/crawl/runs/:runId` | Get run, task status summary and recent errors. |
| `GET` | `/crawl/runs/:runId/tasks` | List tasks, optional filters `type`, `status`, `awemeId`. |
| `POST` | `/crawl/tasks/:taskId/retry` | Requeue a failed task. |

`POST /crawl/tiktok/profile` accepts the following important fields:

| Field | Default | Meaning |
| --- | --- | --- |
| `username` | required | TikTok username, normalized by API. |
| `crawlMode` | `QUICK` | `QUICK`, `FULL_PROFILE`, `MONITOR_BOOTSTRAP`, `MONITOR_REFRESH`. |
| `limitVideos` | `50` | Quick/discovery video limit. |
| `maxVideosSafetyLimit` | monitor config default | Full crawl safety cap. |
| `maxCommentsPerVideo` | `200` | Max root comments per video task. |
| `crawlComments` | `true` | Whether to enqueue video comment tasks. |
| `crawlReplies` | `false` | Whether comment crawler should fetch replies. |
| `maxRepliesPerComment` | `20` | Reply cap per root comment. |
| `replyLeadOnly` | `true` | Crawl replies primarily for lead-like comments. |
| `downloadVideos` | `true` | Whether to enqueue video download tasks. |
| `persistSession` | `crawlMode !== QUICK` | Whether to keep browser profile directory. |
| `profileId` | username/task-specific | Chrome session profile id. |
| `proxyUrl` | none | Optional proxy URL for Chrome. |

### Monitors

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/monitors` | Create or enable a monitor; optionally starts bootstrap run. |
| `GET` | `/monitors` | List monitors. |
| `GET` | `/monitors/:username` | Get monitor by username. |
| `PATCH` | `/monitors/:username` | Update monitor config fields. |
| `POST` | `/monitors/:username/run-now` | Manually enqueue a monitor refresh run. |
| `POST` | `/monitors/:username/bootstrap` | Force bootstrap/baseline run. |
| `POST` | `/monitors/:username/pause` | Pause monitor. |
| `POST` | `/monitors/:username/resume` | Resume monitor and schedule immediate run. |

### Dashboard And Data

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/dashboard/overview` | Total competitors, videos, comments, leads, lead rate, recent runs, top videos. |
| `GET` | `/dashboard/overview/trends?days=30` | Daily crawled video/comment/lead/view points. |
| `GET` | `/dashboard/profiles` | Search/filter/sort profiles with latest snapshot, competitor status and growth summary. |
| `POST` | `/dashboard/profiles/backfill-counters` | Recompute profile counters from video/comment collections. |
| `GET` | `/dashboard/profiles/:username` | Profile detail with latest snapshot and competitor metadata. |
| `GET` | `/dashboard/profiles/:username/videos` | Videos by profile, optional `pillar`, `sort`. |
| `GET` | `/dashboard/profiles/:username/growth?days=30` | Profile and video snapshot growth series. |
| `GET` | `/dashboard/profiles/:username/snapshots` | Recent profile/video snapshots. |
| `GET` | `/dashboard/profiles/:username/intelligence?days=90` | Rule-based profile intelligence versus active competitors. |
| `GET` | `/dashboard/profiles/:username/channel-analytics` | Per-channel AI analysis state/result. |
| `POST` | `/dashboard/profiles/:username/channel-analytics/run` | Queue per-channel AI analysis task. |
| `GET` | `/dashboard/videos` | Video library, optional `service`, `pillar`, `sort`, `username`. |
| `GET` | `/dashboard/videos/:awemeId` | Video detail, analysis, comment stats and comment preview. |
| `GET` | `/dashboard/videos/:awemeId/comments` | Paginated root comments. |
| `GET` | `/dashboard/videos/:awemeId/snapshots` | Video snapshot history. |
| `GET` | `/dashboard/comments/:rootCommentId/replies` | Paginated replies for one root comment. |
| `GET` | `/dashboard/comments/summary` | Total comments/leads/latest comments. |
| `GET` | `/dashboard/comments/leads` | Paginated lead comments with filters. |
| `GET` | `/dashboard/comments/leads/export.csv` | CSV export for lead comments. |
| `GET` | `/dashboard/content/pillars` | Aggregated performance by content pillar. |
| `GET` | `/dashboard/content/services` | Aggregated performance by service keyword. |
| `GET` | `/dashboard/content/hashtags` | Hashtag performance buckets. |
| `GET` | `/dashboard/content/golden-hours` | Hour-of-day performance buckets in configured timezone. |
| `GET` | `/dashboard/strategy` | Global active-competitor strategy snapshot. |
| `POST` | `/dashboard/strategy/ai/run` | Run/cache global AI strategy brief. |

### Video File Streaming

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/videos/:awemeId/file` | JWT header or `?token=` | Streams downloaded mp4 with range request support. |

The video file endpoint does not use `JwtAuthGuard` because `<video>` tags can pass token through query string. It manually verifies either `Authorization: Bearer <token>` or `?token=<jwt>`.

## 8. Queue Orchestration

### Queues

| Queue | Task Types | Prefetch | Purpose |
| --- | --- | --- | --- |
| `tiktok-profile-crawl` | `PROFILE_DISCOVERY` | `CRAWL_CONCURRENCY` default `1` | Open TikTok profile, collect profile/video list, create child tasks. |
| `tiktok-video-comments-crawl` | `VIDEO_COMMENTS` | `CRAWL_CONCURRENCY` default `1` | Open video page, collect comments/replies. |
| `tiktok-video-download` | `VIDEO_DOWNLOAD` | `DOWNLOAD_CONCURRENCY` default `2` | Download mp4 to local storage. |
| `analytics-process` | `VIDEO_ANALYTICS`, `COMMENT_ANALYTICS_BATCH`, `CHANNEL_ANALYTICS` | `ANALYTICS_CONCURRENCY` default `4` | Run rule/AI analytics tasks. |

For every main queue, worker declares:

- Main durable queue.
- Retry queue named `<queue>.retry` with dead-letter routing back to main queue.
- DLQ named `<queue>.dlq` with 7-day message TTL.

### Queue Envelope

```ts
type CrawlQueueEnvelope = {
  runId: string;
  taskId: string;
  type: CrawlTaskType;
  username: string;
  awemeId?: string;
  cid?: string;
  input?: Record<string, unknown>;
  attempt?: number;
  maxAttempts?: number;
  lastError?: string;
  retryReason?: string;
};
```

### Task State Machine

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> RUNNING: worker claimTask()
  RUNNING --> COMPLETED: completeTask()
  RUNNING --> PENDING: retryable failure + attempts remain
  RUNNING --> FAILED: permanent failure or max attempts
  RUNNING --> SKIPPED: no-op / unchanged / stale request
  COMPLETED --> [*]
  FAILED --> [*]
  SKIPPED --> [*]
```

`OrchestrationService` owns state transitions:

- `claimTask`: atomically moves `PENDING` to `RUNNING`, increments attempt, marks run `RUNNING`.
- `completeTask`, `failTask`, `skipTask`: finalize task, increment run progress bucket, recompute run status.
- `createChildTask`: creates deterministic task id with `buildCrawlTaskId`.
- `enqueueTask`: publishes task envelope after marking `queuedAt`.
- `recomputeRunStatus`: finalizes run as `COMPLETED`, `PARTIAL_FAILED` or `FAILED`.
- `markStaleRunningTasksFailed`, `recomputeStaleRuns`: used by reaper.

### Run Progress Buckets

`tiktok_crawl_runs.progress` tracks:

| Bucket | Counts |
| --- | --- |
| `profile` | Root profile discovery task. |
| `videos` | Aggregate completion of per-video child task groups. |
| `comments` | `VIDEO_COMMENTS` tasks. |
| `downloads` | `VIDEO_DOWNLOAD` tasks. |
| `analytics` | `VIDEO_ANALYTICS`, `COMMENT_ANALYTICS_BATCH`, `CHANNEL_ANALYTICS` tasks. |

Each bucket has `total`, `completed`, `failed`, `skipped`.

### Failure Classification

Worker classifies thrown errors before retry/DLQ:

| Error Pattern | Retryable | Kind |
| --- | --- | --- |
| `channel_analytics_retryable` | Yes | `channel_analytics_retryable` |
| `channel_analytics_permanent` | No | `channel_analytics_permanent` |
| contains `captcha_blocked` | Yes | `captcha` |
| contains `not found`, `private`, `invalid username` | No | `non_retryable` |
| `VIDEO_DOWNLOAD_FAILED: NO_URL` or no playable URL | No | `download_no_url` |
| video download `403` | No | `download_forbidden` |
| contains `parse` or `validation` | No | `parse` |
| default | Yes | `transient` |

Retry delay uses `retryDelayMs(kind, attempt)` in `QueueService`; retry messages are published to `<queue>.retry` with per-message expiration and return to main queue via DLX.

## 9. Core Flows

### 9.1 Manual Crawl Flow

```mermaid
sequenceDiagram
  actor Analyst
  participant Web
  participant API
  participant Mongo
  participant Rabbit
  participant Worker
  participant TikTok

  Analyst->>Web: Click Quick/Full Crawl
  Web->>API: POST /crawl/tiktok/profile
  API->>Mongo: create TikTokCrawlRun + PROFILE_DISCOVERY task
  API->>Rabbit: publish tiktok-profile-crawl
  API-->>Web: { runId, status, input }
  Rabbit-->>Worker: PROFILE_DISCOVERY
  Worker->>Mongo: claim task, mark run RUNNING
  Worker->>TikTok: launch Chrome, open @username, solve captcha if needed
  Worker->>Mongo: upsert profile, profile snapshot, videos, video snapshots
  Worker->>Mongo: create child tasks for comments/downloads/video analytics
  Worker->>Rabbit: publish child tasks
  Worker->>Mongo: complete profile task and update progress
  Rabbit-->>Worker: child tasks
  Worker->>Mongo: comments, downloads, analyses
  Worker->>Mongo: finalize run COMPLETED/PARTIAL_FAILED/FAILED
  Web->>API: GET /crawl/runs/:runId and dashboard endpoints
```

### 9.2 Profile Discovery

Worker method: `TikTokCrawlerService.crawlProfileDiscovery`.

Steps:

1. Normalize username and acquire session lock via `SessionService.acquire`.
2. Launch Chrome through `BrowserService.launchCrawlBrowser`.
3. Navigate to `https://www.tiktok.com/@<username>`.
4. Wait for captcha extension via `CaptchaService.waitForCaptchaSolved`.
5. Extract profile from page state and collect videos:
   - `QUICK`: limited recent collection.
   - `FULL_PROFILE`: scroll/collect until safety cap or profile video count.
   - `MONITOR_BOOTSTRAP`: recent/custom/full baseline depending monitor config.
   - `MONITOR_REFRESH`: recent refresh window and new-video detection.
6. Upsert `tiktok_profiles`, `tiktok_profile_snapshots`, `tiktok_videos`.
7. Record daily `tiktok_video_snapshots` for full/monitor modes.
8. For monitor refresh, sample comments on existing videos when comment count changed enough.
9. Release session as `FREE` or `BLOCKED` when captcha remains.
10. Close browser and optionally remove non-persisted profile directory.

### 9.3 Child Task Fan-out

After `PROFILE_DISCOVERY`, `QueueService.runTask` creates child tasks:

- `VIDEO_COMMENTS` if comment crawling is enabled.
- `VIDEO_DOWNLOAD` if downloads are enabled.
- `VIDEO_ANALYTICS` unless monitor config disables analysis.

For `MONITOR_REFRESH`, child tasks are only created for newly discovered videos, while existing videos can receive sample comment refresh inside the profile discovery task when the comment threshold/cadence rules match.

### 9.4 Comment And Reply Crawl

Worker method: `TikTokCrawlerService.crawlVideoCommentsTask`.

Steps:

1. Load video by `awemeId`; fail if missing.
2. For monitor mode, skip if enough comments are already present or refresh threshold/cadence is not met.
3. Open video page in Chrome.
4. Open/focus comment panel.
5. Intercept/parse TikTok comment list payloads through shared parser.
6. Upsert root comments into `tiktok_comments`.
7. Optionally crawl replies:
   - `crawlReplies === true`.
   - `replyLeadOnly !== false` means replies are targeted for lead-like root comments.
   - `maxRepliesPerComment` caps depth per root comment.
8. Update comment refresh metadata on `tiktok_videos`.
9. If new comments were stored, create `COMMENT_ANALYTICS_BATCH` task.

### 9.5 Video Download

Worker method: `TikTokCrawlerService.downloadVideoTask`.

Steps:

1. Load video and skip if local mp4 already exists.
2. Refresh video page to find playable/download URL when needed.
3. Download mp4 into `VIDEO_DOWNLOAD_DIR/<username>/<awemeId>.mp4`.
4. Prefer direct HTTP download; fallback to browser context when direct download fails.
5. Update `tiktok_videos.videoDownloadStatus`, `videoLocalPath`, `videoBytes`, `videoDownloadedAt`, `videoDownloadError`.
6. API streams the stored mp4 via `GET /videos/:awemeId/file`.

### 9.6 Rule And AI Analytics

Worker service: `AnalyticsService`.

Video analytics:

- Uses caption + hashtags as input.
- Extracts services from beauty/spa keyword groups.
- Calculates engagement rate.
- Builds script insight: hook, CTA, keywords, summary.
- Detects promotion and compliance/risk keywords.
- Classifies content pillar by rules.
- Optionally asks OpenAI-compatible `MARKET_AI_*` endpoint for content pillar and confidence.
- Upserts `tiktok_video_analysis`; marks video `isAnalyzed=true`.

Comment analytics:

- Detects lead intent from comment text.
- Calculates lead score `0-100`.
- Classifies intent and sentiment.
- Marks comment `isAnalyzed=true`.

### 9.7 Monitor Lifecycle

```mermaid
sequenceDiagram
  actor Analyst
  participant Web
  participant API
  participant Mongo
  participant Worker
  participant Scheduler
  participant Rabbit

  Analyst->>Web: Enable monitor
  Web->>API: POST /monitors
  API->>Mongo: upsert TikTokMonitor status BOOTSTRAPPING or ACTIVE
  alt no existing baseline
    API->>Mongo: create MONITOR_BOOTSTRAP run/task
    API->>Rabbit: publish PROFILE_DISCOVERY
    Worker->>Mongo: crawl baseline, snapshots, child tasks
    Worker->>Mongo: set monitor ACTIVE, baselineAt, nextRunAt
  else existing baseline
    API->>Mongo: set ACTIVE, nextRunAt
  end
  Scheduler->>Mongo: find ACTIVE due monitors and lock
  Scheduler->>Mongo: create MONITOR_REFRESH run/task
  Scheduler->>Rabbit: publish PROFILE_DISCOVERY
  Worker->>Mongo: refresh profile/videos/comments, update lastRunAt
  alt success
    Worker->>Mongo: status ACTIVE, nextRunAt = now + cadence
  else failure
    Worker->>Mongo: increment consecutiveFailures
    Worker->>Mongo: pause by system when max failures reached
  end
```

Monitor states:

- `BOOTSTRAPPING`: baseline crawl is running.
- `ACTIVE`: scheduler may enqueue refresh runs when `nextRunAt <= now`.
- `PAUSED`: user-paused.
- `PAUSED_BY_SYSTEM`: worker paused after too many consecutive failures.
- `ERROR`/`PENDING_BOOTSTRAP`: defined domain states, not heavily used by current flows.

`MonitorSchedulerService` runs every `MONITOR_SCHEDULER_INTERVAL_SECONDS`, locks due monitors using `lockedAt/lockedBy`, and creates `MONITOR_REFRESH` runs. `QueueService` updates monitor success/failure state only for root `PROFILE_DISCOVERY` monitor tasks.

### 9.8 Channel Analytics

Channel analytics is per active competitor profile.

Flow:

1. Web calls `POST /dashboard/profiles/:username/channel-analytics/run`.
2. API checks profile is an active competitor.
3. API computes channel fingerprint from current profile/video/comment/analysis data.
4. If fingerprint is cached and completed, return `CACHED`.
5. Otherwise create a crawl run with one `CHANNEL_ANALYTICS` task.
6. Worker builds a channel brief:
   - profile metrics.
   - top videos by views/engagement.
   - recent videos.
   - hashtag and service distributions.
   - comment/lead/sentiment/intent summary.
   - growth snapshots.
7. Worker calls OpenAI-compatible API and stores structured output in `tiktok_channel_analysis`.
8. Web polls `GET /dashboard/profiles/:username/channel-analytics` until status is final.

### 9.9 Global Strategy

`StrategyAnalyticsService` powers `/dashboard/strategy` and `/dashboard/strategy/ai/run`.

- Scope is currently global active competitors: `scopeType=GLOBAL`, `scopeKey=active_competitors`.
- Snapshot key includes `days` and `timezone`.
- Fingerprint includes active competitor usernames, latest video/comment/analysis timestamps and counts.
- Strategy snapshot stores deterministic/rule aggregation in `tiktok_strategy_snapshots`.
- AI brief stores summary, strategic angle, actions, risks and confidence in `tiktok_strategy_analysis`.
- If AI config is missing, AI endpoint returns `DISABLED` while rule-based strategy still works.

## 10. Data Flow

```mermaid
flowchart TD
  A["TikTok profile page / page state / comment API responses"] --> B["Shared parsers\nprofile, comments, replies"]
  B --> C["Normalized Mongo collections\nprofiles, snapshots, videos, comments"]
  C --> D["Task fan-out\ncomments, downloads, video analytics"]
  D --> E["Video files\ndata/videos"]
  D --> F["Rule + optional AI analytics\nvideo_analysis, comments analyzed"]
  C --> G["Monitor snapshots\nprofile_snapshots, video_snapshots"]
  C --> H["Channel/global strategy builders"]
  F --> H
  G --> H
  H --> I["channel_analysis\nstrategy_snapshots\nstrategy_analysis"]
  C --> J["API dashboard aggregations"]
  F --> J
  G --> J
  I --> J
  J --> K["Next.js dashboard"]
```

High-level write paths:

- Profile discovery writes `tiktok_profiles`, `tiktok_profile_snapshots`, `tiktok_videos`, and sometimes `tiktok_video_snapshots`.
- Comment crawl writes `tiktok_comments`.
- Video download updates `tiktok_videos` and writes mp4 files.
- Analytics updates `tiktok_video_analysis`, `tiktok_videos`, `tiktok_comments`.
- Monitor scheduler/API writes `tiktok_monitors`, `tiktok_crawl_runs`, `tiktok_crawl_tasks`.
- Channel/global strategy writes `tiktok_channel_analysis`, `tiktok_strategy_snapshots`, `tiktok_strategy_analysis`.

## 11. Database Schema

The code defines schemas in `apps/api/src/schemas.ts`; worker imports the same definitions through `apps/worker/src/schemas.ts`. Names below use logical snake_case collection names for documentation. The current Mongoose models do not pass explicit `collection` options, so the physical Mongo collection name may follow Mongoose default pluralization unless configured elsewhere.

### Entity Relationship Overview

```mermaid
erDiagram
  users {
    string username
    string passwordHash
  }
  competitors {
    string username
    boolean active
  }
  tiktok_profiles {
    string username
    string secUid
    object crawledStats
  }
  tiktok_profile_snapshots {
    string username
    number followerCount
    date snapshotAt
  }
  tiktok_videos {
    string awemeId
    string authorUsername
    number playCount
    string videoDownloadStatus
  }
  tiktok_video_snapshots {
    string awemeId
    string username
    string snapshotDate
  }
  tiktok_comments {
    string cid
    string awemeId
    string rootCommentId
    boolean isLead
  }
  tiktok_video_analysis {
    string awemeId
    string contentPillar
    string classificationSource
  }
  tiktok_crawl_runs {
    string runId
    string username
    string status
  }
  tiktok_crawl_tasks {
    string taskId
    string runId
    string type
    string status
  }
  tiktok_monitors {
    string username
    string status
    date nextRunAt
  }
  tiktok_sessions {
    string profileId
    string status
  }
  tiktok_channel_analysis {
    string username
    string status
    string inputFingerprint
  }
  tiktok_strategy_snapshots {
    string scopeType
    string scopeKey
    number days
  }
  tiktok_strategy_analysis {
    string scopeType
    string scopeKey
    string status
  }

  competitors ||--o| tiktok_profiles : username
  tiktok_profiles ||--o{ tiktok_profile_snapshots : username
  tiktok_profiles ||--o{ tiktok_videos : authorUsername
  tiktok_videos ||--o{ tiktok_video_snapshots : awemeId
  tiktok_videos ||--o{ tiktok_comments : awemeId
  tiktok_videos ||--o| tiktok_video_analysis : awemeId
  tiktok_crawl_runs ||--o{ tiktok_crawl_tasks : runId
  tiktok_monitors ||--o{ tiktok_crawl_runs : username
  tiktok_profiles ||--o| tiktok_channel_analysis : username
```

### Schema Tables

#### `users`

Purpose: API authentication.

| Field | Meaning |
| --- | --- |
| `username` | Required unique login username. |
| `passwordHash` | Bcrypt password hash. |
| `createdAt` | User creation timestamp. |

Indexes:

- `username` unique and indexed.

#### `competitors`

Purpose: Tracks which TikTok profiles are active competitors.

| Field | Meaning |
| --- | --- |
| `username` | Normalized TikTok username, unique. |
| `displayName` | Optional display label. |
| `note` | Optional analyst note. |
| `active` | Whether profile is active competitor. |
| `createdAt`, `updatedAt` | Lifecycle timestamps. |

Indexes:

- `username` unique and indexed.

#### `tiktok_profiles`

Purpose: Latest normalized TikTok profile document.

| Field | Meaning |
| --- | --- |
| `username` | Normalized username, unique. |
| `secUid`, `uid` | TikTok identifiers. |
| `nickname`, `avatar`, `signature`, `verified` | Profile display metadata. |
| `crawledStats` | Denormalized counters used by profile cards: videos/comments/replies/leads/downloads/views/ER timestamps. |
| `raw` | Raw profile evidence when available. |
| `crawledAt` | Last profile crawl timestamp. |

Indexes:

- `username` unique and indexed.

#### `tiktok_profile_snapshots`

Purpose: Time-series profile metrics.

| Field | Meaning |
| --- | --- |
| `username`, `secUid` | Profile identity. |
| `followerCount`, `followingCount`, `heartCount`, `videoCount` | Snapshot metrics. |
| `snapshotAt` | Snapshot timestamp. |

Indexes:

- `username`.
- `snapshotAt`.
- Compound `{ username: 1, snapshotAt: 1 }`.

#### `tiktok_videos`

Purpose: Latest normalized TikTok video document.

| Field | Meaning |
| --- | --- |
| `awemeId` | TikTok video id, unique. |
| `authorUsername`, `authorSecUid` | Author identity. |
| `desc`, `hashtags`, `createTime`, `duration` | Content metadata. |
| `playCount`, `diggCount`, `commentCount`, `shareCount`, `collectCount` | TikTok metrics. |
| `coverUrl`, `playAddr`, `downloadUrl` | Media URLs discovered by crawler. |
| `videoLocalPath`, `videoDownloadStatus`, `videoDownloadError`, `videoDownloadedAt`, `videoBytes` | Local mp4 download state. |
| `lastMonitorCommentRefreshAt`, `lastMonitorCommentCount` | Monitor refresh throttling metadata. |
| `engagementRate` | Derived metric. |
| `isAnalyzed`, `analyzedAt` | Video analytics state. |
| `raw`, `crawledAt` | Raw evidence and crawl timestamp. |

Indexes:

- `awemeId` unique and indexed.
- `authorUsername`.
- `videoDownloadStatus`.
- `isAnalyzed`.

#### `tiktok_comments`

Purpose: Root comments and replies for TikTok videos.

| Field | Meaning |
| --- | --- |
| `cid` | TikTok comment id, unique. |
| `awemeId` | Parent video id. |
| `parentCommentId`, `rootCommentId`, `isReply` | Reply threading fields. |
| `text`, `createTime`, `diggCount`, `replyCommentTotal`, `threadId` | Comment content and metadata. |
| `userUid`, `userSecUid`, `userUniqueId`, `userNickname` | Commenter identity. |
| `sentiment`, `intent`, `isLead`, `leadScore` | Rule analytics output. |
| `authorReplied`, `firstAuthorReplyAt`, `responseTimeSeconds` | Response-time intelligence. |
| `repliesCrawledAt` | Reply crawl timestamp. |
| `isAnalyzed`, `analyzedAt` | Comment analytics state. |
| `raw`, `crawledAt` | Raw evidence and crawl timestamp. |

Indexes:

- `cid` unique and indexed.
- `awemeId`.
- `rootCommentId`.
- `isReply`.
- `isLead`.
- `leadScore`.
- `authorReplied`.
- `isAnalyzed`.
- Compound `{ awemeId: 1, isReply: 1, _id: -1 }`.
- Compound `{ rootCommentId: 1, isReply: 1, _id: 1 }`.

#### `tiktok_video_analysis`

Purpose: Derived video classification.

| Field | Meaning |
| --- | --- |
| `awemeId` | Video id, unique. |
| `contentPillar` | Content pillar enum. |
| `services` | Detected service keywords. |
| `promotionDetected` | Promotion keyword flag. |
| `riskKeywords` | Compliance/risk keyword hits. |
| `hookText`, `ctaType`, `scriptKeywords`, `scriptSummary` | Caption/script insight. |
| `insightSource`, `transcriptStatus` | Source metadata; transcript currently not configured. |
| `classificationSource` | `RULE` or `AI`. |
| `aiSummary`, `confidence` | Optional AI result. |
| `processedAt` | Analytics timestamp. |

Indexes:

- `awemeId` unique and indexed.

#### `tiktok_crawl_jobs`

Purpose: Legacy crawl job schema retained for compatibility with old job lookup.

| Field | Meaning |
| --- | --- |
| `jobId`, `username`, `status` | Legacy job identity/state. |
| `input`, `stats` | Payload and result stats. |
| `attempts`, `maxAttempts`, `retryReason`, `error` | Retry/failure metadata. |
| `startedAt`, `finishedAt`, `failedAt`, `createdAt`, `updatedAt` | Lifecycle timestamps. |

Indexes:

- `jobId` unique and indexed.
- `username`, `status`, `createdAt`.

#### `tiktok_crawl_runs`

Purpose: Current top-level crawl orchestration record.

| Field | Meaning |
| --- | --- |
| `runId` | UUID run id, unique. |
| `username` | Target profile. |
| `status` | `CrawlRunStatus`. |
| `input` | Original run input. |
| `progress` | Buckets for profile/videos/comments/downloads/analytics. |
| `error` | Run-level error. |
| `startedAt`, `finishedAt`, `createdAt`, `updatedAt` | Lifecycle timestamps. |
| `expireAt` | TTL cleanup timestamp. |

Indexes:

- `runId` unique and indexed.
- `username`, `status`, `createdAt`.
- Compound `{ username: 1, createdAt: -1 }`.
- TTL `{ expireAt: 1 }`.

#### `tiktok_crawl_tasks`

Purpose: Idempotent unit-of-work records consumed by worker queues.

| Field | Meaning |
| --- | --- |
| `taskId` | Deterministic task id, unique. |
| `runId` | Parent run id. |
| `username` | Target profile. |
| `type` | `CrawlTaskType`. |
| `status` | `CrawlTaskStatus`. |
| `awemeId`, `cid` | Optional target entity. |
| `input`, `stats` | Task input and result stats. |
| `attempt`, `maxAttempts`, `error`, `retryReason` | Retry metadata. |
| `videoDoneCounted` | Guard for aggregate video progress. |
| `queuedAt`, `startedAt`, `finishedAt`, `createdAt`, `updatedAt` | Lifecycle timestamps. |
| `expireAt` | TTL cleanup timestamp. |

Indexes:

- `taskId` unique and indexed.
- `runId`, `username`, `type`, `status`, `awemeId`, `cid`.
- Compound `{ runId: 1, type: 1, status: 1 }`.
- Compound `{ runId: 1, awemeId: 1 }`.
- TTL `{ expireAt: 1 }`.

#### `tiktok_monitors`

Purpose: Scheduled recurring profile refresh configuration and state.

| Field | Meaning |
| --- | --- |
| `username` | Monitored profile, unique. |
| `enabled`, `status` | Whether scheduler may enqueue refresh and current monitor state. |
| `cadenceMinutes` | Refresh interval. |
| `bootstrapDepth`, `bootstrapVideoLimit`, `refreshVideoLimit`, `maxVideosSafetyLimit` | Crawl depth controls. |
| `monitorCommentRefreshWindowDays`, `monitorMaxSampleCommentsPerVideo`, `commentRefreshThreshold`, `commentRefreshCadenceMinutes` | Existing-video comment refresh controls. |
| `profileId`, `proxyUrl`, `proxyUrlMasked` | Browser/proxy settings. |
| `crawlCommentsForNewVideos`, `downloadNewVideos`, `analyzeNewVideos` | Child-task toggles for new videos. |
| `baselineRunId`, `baselineAt`, `lastRunId`, `lastRunAt`, `nextRunAt` | Scheduling and run history. |
| `lastStatus`, `lastError`, `consecutiveFailures` | Failure tracking. |
| `lockedAt`, `lockedBy` | Scheduler distributed lock. |
| `createdAt`, `updatedAt` | Lifecycle timestamps. |

Indexes:

- `username` unique and indexed.
- `enabled`, `status`.
- Compound `{ enabled: 1, status: 1, nextRunAt: 1 }`.
- `lockedAt`.

#### `tiktok_video_snapshots`

Purpose: Daily video metric snapshots for growth tracking.

| Field | Meaning |
| --- | --- |
| `awemeId`, `username` | Video identity. |
| `snapshotDate`, `snapshotAt` | Daily snapshot key and timestamp. |
| `expireAt` | TTL cleanup. |
| `sourceRunId`, `sourceMode` | Crawl source metadata. |
| `playCount`, `diggCount`, `commentCount`, `shareCount`, `collectCount`, `engagementRate` | Snapshot metrics. |
| `deltaPlayCount`, `deltaDiggCount`, `deltaCommentCount`, `deltaShareCount`, `deltaCollectCount` | Delta from previous snapshot when available. |
| `isSignificantChange` | Whether snapshot reflects meaningful change. |

Indexes:

- `awemeId`, `username`, `snapshotDate`, `snapshotAt`.
- Unique compound `{ awemeId: 1, snapshotDate: 1 }`.
- Compound `{ awemeId: 1, snapshotAt: -1 }`.
- Compound `{ username: 1, snapshotAt: -1 }`.
- TTL `{ expireAt: 1 }`.

#### `tiktok_sessions`

Purpose: Browser profile/session lock registry.

| Field | Meaning |
| --- | --- |
| `profileId` | Chrome profile id, unique. |
| `username` | Associated TikTok username. |
| `userDataDir` | Browser user data directory. |
| `status` | `FREE`, `BUSY`, `STALE`, `BLOCKED`. |
| `lastUsedAt` | Last session acquisition/release timestamp. |
| `proxyUrlMasked` | Redacted proxy URL. |
| `updatedAt` | Last update timestamp. |

Indexes:

- `profileId` unique and indexed.
- `status`.

#### `tiktok_channel_analysis`

Purpose: Structured AI analysis for one active competitor/channel.

| Field | Meaning |
| --- | --- |
| `username` | Profile username, unique. |
| `status` | `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`. |
| `summary`, `positioning`, `recommendedStrategy` | Main text outputs. |
| `audienceQuality*`, `trendPotential*`, `leadQuality*`, `contentClarity*` | Scored analysis dimensions. |
| `competitiveThreatLevel` | `LOW`, `MEDIUM`, `HIGH`. |
| `contentStrengths`, `contentWeaknesses`, `serviceOpportunities`, `leadQualityInsights`, `thingsToCopy`, `thingsToAvoid`, `nextActions` | Actionable arrays. |
| `confidence`, `dataCoverage`, `inputFingerprint`, `promptVersion`, `model` | Metadata. |
| `error`, `lastErrorKind`, `attempt` | Failure/retry metadata. |
| `requestRunId`, `requestTaskId` | Linked crawl run/task. |
| `queuedAt`, `startedAt`, `finishedAt`, `generatedAt`, `createdAt`, `updatedAt` | Lifecycle timestamps. |
| `staleReason` | Staleness hint when current fingerprint differs. |

Indexes:

- `username` unique and indexed.
- `status`.

#### `tiktok_strategy_snapshots`

Purpose: Cached deterministic strategy snapshot for active competitors.

| Field | Meaning |
| --- | --- |
| `scopeType`, `scopeKey` | Strategy scope, currently global active competitors. |
| `days`, `timezone` | Time window and timezone. |
| `inputFingerprint` | Cache invalidation fingerprint. |
| `algorithmVersion` | Strategy algorithm version. |
| `status` | `BUILDING`, `READY`, `FAILED` style statuses. |
| `payload` | Full strategy payload consumed by web. |
| `dataCoverage` | Coverage summary. |
| `error` | Last build error. |
| `buildStartedAt`, `generatedAt`, `createdAt`, `updatedAt` | Lifecycle timestamps. |

Indexes:

- `scopeType`, `scopeKey`, `days`, `timezone`.
- Unique compound `{ scopeType: 1, scopeKey: 1, days: 1, timezone: 1 }`.
- Compound `{ status: 1, updatedAt: -1 }`.

#### `tiktok_strategy_analysis`

Purpose: Cached AI brief for a strategy snapshot.

| Field | Meaning |
| --- | --- |
| `scopeType`, `scopeKey`, `days`, `timezone` | Same cache key as strategy snapshot. |
| `status` | `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`. |
| `inputFingerprint`, `promptVersion`, `model` | Cache/AI metadata. |
| `summary`, `strategicAngle`, `actions`, `risks`, `confidence` | AI output. |
| `error` | Failure message. |
| `queuedAt`, `startedAt`, `finishedAt`, `generatedAt`, `createdAt`, `updatedAt` | Lifecycle timestamps. |

Indexes:

- `scopeType`, `scopeKey`, `days`, `timezone`.
- Unique compound `{ scopeType: 1, scopeKey: 1, days: 1, timezone: 1 }`.
- Compound `{ status: 1, updatedAt: -1 }`.

## 12. Web Application

The dashboard is guarded by `DashboardShell`, which calls `/auth/me` on mount and redirects to `/login` if token is invalid.

| Route | Screen | Main API Calls | Purpose |
| --- | --- | --- | --- |
| `/` | Redirect | none | Redirects to `/overview`. |
| `/login` | Login | `POST /auth/login` | Authenticates and stores JWT. |
| `/overview` | Overview | `/dashboard/overview`, `/dashboard/overview/trends` | Top-level metrics and crawl trends. |
| `/strategy` | Strategy | `/dashboard/strategy`, `/dashboard/strategy/ai/run` | Global active competitor strategy insights. |
| `/competitors` | Competitors | `/competitors`, `/dashboard/competitors/compare`, crawl/monitor endpoints | Track competitors, run quick/full crawl, enable monitor, compare. |
| `/competitors/[username]` | Competitor detail | profile/videos/growth/compare/monitor APIs | Competitor-specific actions and performance. |
| `/profiles` | Profiles | `/dashboard/profiles`, competitor toggle | All crawled profiles, competitor filter, search, sort. |
| `/profiles/[username]` | Profile detail | profile/videos/growth/intelligence/channel analytics/video file | Deep profile view, modal video player, intelligence panels. |
| `/monitors` | Monitors | monitor CRUD/action endpoints | Create, pause, resume, run monitor now. |
| `/videos` | Video Library | video list/detail/comments/replies/services/video file | Browse analyzed videos, filters, comments and downloads. |
| `/leads` | Lead Comments | leads, summary, CSV export | Lead review and export. |
| `/jobs` | Crawl Jobs | `/crawl/runs` | Recent run status table. |
| `/jobs/[runId]` | Crawl Job detail | run detail, tasks, retry endpoint | Progress buckets, task list and retry failed tasks. |

## 13. Worker Internals

### Browser Service

`BrowserService` launches Chrome with:

- `chrome-launcher` for process lifecycle.
- `chrome-remote-interface` for CDP setup.
- `puppeteer-core` for page automation.
- `proxy-chain` for optional proxy anonymization.
- Captcha extension when `CAPTCHA_EXTENSION_PATH` exists.
- Timezone override with `DEFAULT_TIMEZONE`.
- WebRTC IP handling policy flags and a script override.
- Request interception that blocks images, media and fonts for performance.

Chrome profile directories are stored under `CRAWL_PROFILE_DIR/<profileId>`. If `persistSession` is false, the profile directory is removed on close/failure.

### Captcha Service

Captcha detection checks these selectors:

```txt
#captcha-verify-container-main-page
#captcha_container
.captcha-verify-container
[id*='captcha']
[class*='captcha']
```

If captcha appears, worker waits for extension auto-solve in up to 3 rounds. If captcha remains, crawler throws `CAPTCHA_BLOCKED`; session is marked `BLOCKED` and queue retry policy handles the task.

### Session Service

`SessionService` prevents concurrent use of the same Chrome profile:

- `acquire(profileId, username, proxyUrl)` marks session `BUSY`.
- `release(profileId, status)` marks session `FREE` or `BLOCKED`.
- On startup, stale `BUSY` sessions older than 30 minutes become `STALE`.
- `BLOCKED` sessions fail acquisition with `SESSION_BLOCKED`.

### Monitor Scheduler And Reaper

`MonitorSchedulerService`:

- Ticks every `MONITOR_SCHEDULER_INTERVAL_SECONDS`.
- Finds `ACTIVE` enabled monitors with `nextRunAt <= now`.
- Claims monitor with `lockedAt/lockedBy`.
- Creates `MONITOR_REFRESH` run and root `PROFILE_DISCOVERY` task.

`RunReaperService`:

- Runs every 30 minutes.
- Fails stale `RUNNING` tasks older than 1 hour.
- Recomputes stale pending/running runs older than 2 hours.

## 14. Security And Stability

### Security

- Dashboard APIs are JWT-protected by `JwtAuthGuard`.
- Passwords are stored as bcrypt hashes.
- JWT default expiry is 7 days.
- Video streaming endpoint manually verifies JWT from bearer header or query token.
- Proxy URLs stored on sessions/monitors are masked in `proxyUrlMasked`; raw monitor `proxyUrl` may still exist in DB for runtime use.

### Reliability

- RabbitMQ queues are durable and messages are persistent.
- Worker uses manual ack and only acks after completion/retry/DLQ handling.
- Retry topology isolates delayed retry messages.
- DLQ keeps failed messages for 7 days.
- Task ids are deterministic, reducing duplicate child tasks.
- Run/task TTL indexes clean old orchestration records.
- Video snapshot TTL controls growth snapshot retention.
- Monitor locks avoid duplicate scheduled refreshes across workers.
- Stale task/run reaper handles worker crashes.

### Known Limitations

- No production-ready RBAC; current auth is single seeded admin style.
- No explicit schema migrations; Mongoose schemas are source of truth.
- No external object storage; videos are local volume files.
- TikTok crawler depends on web behavior, Chrome, captcha extension and available proxy/session health.
- AI features require OpenAI-compatible `MARKET_AI_*` or `OPENAI_*` config; otherwise rule-based analytics still work.
- Transcript/audio/video visual analysis is not configured; script insight currently comes from caption/hashtags.
- Physical Mongo collection names may be Mongoose defaults because schemas do not specify explicit collection names.

## 15. Acceptance And Verification

Recommended verification after documentation changes:

```bash
yarn test
git diff -- docs/Technical\ Spec.md
```

Expected self-test output:

```txt
shared self-test ok
api self-test ok
worker self-test ok
```

Manual product smoke test:

1. Start stack with Docker Compose.
2. Open `http://localhost:3001`.
3. Login with `admin/root`.
4. Add or open a competitor.
5. Run quick crawl with a small video limit.
6. Open `/jobs/<runId>` and confirm progress/task states.
7. Open profile/video/leads pages and confirm new data appears.
8. If video download is enabled, open video modal or download mp4 through API stream.
9. Enable monitor and confirm bootstrap/refresh run scheduling.
10. If AI config is available, run channel analytics and global strategy AI.
