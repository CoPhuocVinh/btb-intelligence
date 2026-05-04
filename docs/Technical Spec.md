# BTB Intelligence - Step-by-Step Implementation Plan

## 1. Khởi Tạo Monorepo
1. Project root đặt tại:
```txt
/Users/vinhcp/Workplace/OutSrc/btb
```
2. Dùng **Yarn Workspaces** để quản lý package.
3. Dùng Yarn v3/v4 với `.yarnrc.yml`:
```yml
nodeLinker: node-modules
```
4. Không dùng Yarn Plug'n'Play cho MVP để tránh lỗi với NestJS, Puppeteer, Chrome tooling.
5. Cấu trúc:
```txt
/Users/vinhcp/Workplace/OutSrc/btb
apps/
api/ # NestJS
worker/ # NestJS
web/ # NextJS
packages/
shared/
data/
vinh-captcha-exts/
profiles/
videos/
docker/
```
6. Công nghệ:
- `apps/api`: **NestJS**
- `apps/worker`: **NestJS**
- `apps/web`: **NextJS**
- `packages/shared`: TypeScript package dùng chung
7. Copy captcha extension từ:
```txt
/Users/vinhcp/Workplace/MySelf/tiktokshop/data/vinh-captcha-exts
```
vào:
```txt
/Users/vinhcp/Workplace/OutSrc/btb/data/vinh-captcha-exts
```

## 2. Setup Yarn Workspace
1. Root `package.json` khai báo workspaces:
```json
{
"name": "btb-intelligence",
"private": true,
"packageManager": "yarn@4.x.x",
"workspaces": [
"apps/*",
"packages/*"
]
}
```
2. Các package nội bộ dùng scope:
```txt
@btb/shared
@btb/api
@btb/worker
@btb/web
```
3. `apps/api`, `apps/worker`, `apps/web` import shared qua:
```ts
import { ContentPillar } from "@btb/shared";
```
4. Dependency cài bằng Yarn, không dùng npm/pnpm lẫn lộn:
```bash
yarn install
```

## 3. Setup Shared Package
1. Tạo package:
```txt
packages/shared
```
2. `package.json`:
```json
{
"name": "@btb/shared",
"version": "0.0.1",
"private": true,
"main": "src/index.ts",
"types": "src/index.ts"
}
```
3. Tạo enums:
- `ContentPillar`
- `CommentIntent`
- `Sentiment`
- `CrawlJobStatus`
- `SessionStatus`
4. Tạo metric helpers:
- `calcEngagementRate`
- `calcLeadRate`
- `calcCommentRate`
5. Tạo TikTok parser types:
- profile
- video
- comment
- comment API response

## 4. Setup Backend API - NestJS
1. Tạo NestJS app trong:
```txt
apps/api
```
2. Kết nối MongoDB.
3. Kết nối RabbitMQ.
4. Tạo auth module:
- seed admin `admin/root`
- `POST /auth/login`
- `GET /auth/me`
- JWT guard
5. Tạo competitors module:
- `POST /competitors`
- `GET /competitors`
6. Tạo crawl module:
- `POST /crawl/tiktok/profile`
- `GET /crawl/jobs/:id`
7. Tạo dashboard module:
- `GET /dashboard/overview`
- `GET /dashboard/competitors`
- `GET /dashboard/videos`
- `GET /dashboard/comments/leads`

## 5. Setup Worker - NestJS
1. Tạo NestJS worker app trong:
```txt
apps/worker
```
2. Kết nối MongoDB.
3. Kết nối RabbitMQ.
4. Tạo processors:
- `tiktok-profile-crawl`
- `analytics-process`
5. Tạo services:
- `BrowserService`
- `CaptchaService`
- `TikTokCrawlerService`
- `TikTokParserService`
- `AnalyticsService`
- `SessionService`

## 6. Setup Web - NextJS
1. Tạo NextJS app trong:
```txt
apps/web
```
2. Vì NextJS cần hiểu TypeScript từ `packages/shared`, thêm vào:
```js
// apps/web/next.config.js
const nextConfig = {
transpilePackages: ["@btb/shared"]
};

module.exports = nextConfig;
```
3. Pages:
- Login
- Overview
- Competitors
- Competitor Detail
- Video Library
- Lead Comments
- Crawl Jobs
4. Login dùng `admin/root`.
5. Dashboard gọi API qua JWT.
6. UI là app dashboard trực tiếp, không làm landing page.

## 7. Setup MongoDB Schema
1. `users`
2. `competitors`
3. `tiktok_profiles`
4. `tiktok_profile_snapshots`
5. `tiktok_videos`
6. `tiktok_comments`
7. `tiktok_video_analysis`
8. `tiktok_crawl_jobs`
9. `tiktok_sessions`

Indexes:
- `users.username` unique.
- `competitors.username` unique.
- `tiktok_profiles.username` unique.
- `tiktok_videos.awemeId` unique.
- `tiktok_comments.cid` unique.
- `tiktok_profile_snapshots { username, snapshotAt }`.

## 8. Setup Browser Core
1. Bóc tách từ:
```txt
/Users/vinhcp/Workplace/MySelf/tiktokshop/src/utils/browser.ts
```
2. Giữ:
- `chrome-launcher`
- `chrome-remote-interface`
- `puppeteer-core`
- `proxy-chain`
- `WEBRTC_OVERRIDE`
- Chrome flags
- extension loading
- `userDataDir`
3. Bỏ:
- `createDB`
- `resolveProxy(shop)`
- `shop.cookies`
- `Network.setCookie`
- logic `shop.email`, `shop.isDie`, `shop.isJumio`
4. Browser launch API:
```ts
launchCrawlBrowser({
profileId,
proxyUrl,
timezone
})
```
5. Browser chạy headed bằng Xvfb trong Docker worker.

## 9. Setup Captcha Service
1. Detect selectors:
```ts
[
"#captcha-verify-container-main-page",
"#captcha_container",
".captcha-verify-container",
"[id*='captcha']",
"[class*='captcha']"
]
```
2. Sau mỗi `goto`, scroll, mở video, gọi `waitForCaptchaSolved`.
3. Nếu captcha xuất hiện:
- sleep 15s
- check lại
- retry tối đa 3 vòng
4. Nếu vẫn còn:
- mark job `CAPTCHA_BLOCKED`
- close browser
- RabbitMQ retry/backoff xử lý sau

## 10. Setup TikTok Crawler
1. Worker nhận job từ queue `tiktok-profile-crawl`.
2. Normalize username.
3. Launch browser với:
```ts
profileId = input.profileId || username
```
4. Goto:
```txt
https://www.tiktok.com/@<username>
```
5. Chạy captcha wait.
6. Scroll profile lấy video list.
7. Intercept network response lấy profile/video data.
8. Upsert profile, snapshot, videos.
9. Với từng video:
- mở detail page
- attach `page.on("response")`
- bắt `/api/comment/list/`
- scroll comment panel
- parse comments
- upsert comments
10. Sau mỗi 5-10 video:
- `page.off(...)`
- close page
- mở page mới
11. Thêm cooldown `1000-3000ms`.
12. Chặn request `image`, `media`, `font`.

## 11. Setup HAR Parser
1. Dùng fixture:
```txt
/Users/vinhcp/Downloads/www.tiktok-detail.com.har
```
2. Parser `/api/comment/list/` map:
- `comments`
- `cursor`
- `has_more`
- `total`
- `cid`
- `aweme_id`
- `text`
- `create_time`
- `digg_count`
- `reply_comment_total`
- `thread_id`
- `user.uid`
- `user.sec_uid`
- `user.unique_id`
- `user.nickname`
3. Luôn lưu `raw`.

## 12. Setup Analytics Queue
1. Sau khi crawler lưu video/comment, enqueue `analytics-process`.
2. Analytics chạy tách riêng khỏi crawler.
3. Video analytics:
- engagement rate
- service extraction
- content pillar
- promotion detection
- compliance risk keyword
4. Comment analytics:
- lead detection
- intent classification
- sentiment classification
5. Sau xử lý:
- `isAnalyzed = true`
- `analyzedAt = now`

## 13. Rule-Based Intelligence
1. Service keywords:
- trị nám, cắt mí, nâng mũi, tiêm filler, botox, căng chỉ, trẻ hóa, giảm béo, hút mỡ, phun xăm, laser, tắm trắng
2. Lead keywords:
- giá, bao nhiêu, inbox, ib, tư vấn, địa chỉ, ở đâu, chi nhánh, mình muốn làm, có đau không, liệu trình
3. Promotion keywords:
- khuyến mãi, ưu đãi, sale, giảm giá, combo, chỉ từ
4. Risk keywords:
- cam kết 100%, trị dứt điểm, khỏi hoàn toàn, đảm bảo khỏi, vĩnh viễn

## 14. GPT Optional
1. Nếu có `OPENAI_API_KEY`, dùng GPT cho content pillar.
2. Input:
- caption
- hashtags
- detected services
3. Output:
- `contentPillar`
- `confidence`
- `reason`
4. Nếu không có key:
- fallback rule-based
- hoặc set `OTHER`

## 15. Docker Setup
1. Không dùng Alpine cho worker vì Chrome + Xvfb dễ thiếu thư viện.
2. Worker Dockerfile dùng Debian base:
```dockerfile
FROM node:18-bullseye
```
3. Cài Chrome runtime libs và Xvfb:
```dockerfile
RUN apt-get update && apt-get install -y \
xvfb \
libnss3 \
libatk-bridge2.0-0 \
libxcomposite1 \
libxdamage1 \
libxrandr2 \
libgbm1 \
libpangocairo-1.0-0 \
libasound2
```
4. Cài Google Chrome stable trong worker image.
5. Dùng Yarn trong Docker:
```dockerfile
RUN corepack enable
RUN yarn install --immutable
```
6. `.env`:
```env
APP_NAME=BTB Intelligence
ADMIN_USERNAME=admin
ADMIN_PASSWORD=root
JWT_SECRET=local-dev-secret
MONGO_URI=mongodb://mongo:27017/btb_intelligence
RABBITMQ_URL=amqp://guest:guest@rabbitmq:5672
CAPTCHA_EXTENSION_PATH=/app/data/vinh-captcha-exts
CRAWL_PROFILE_DIR=/app/data/profiles
VIDEO_DOWNLOAD_DIR=/app/data/videos
CHROME_HEADLESS=false
DEFAULT_TIMEZONE=Asia/Ho_Chi_Minh
OPENAI_API_KEY=
```
7. Worker mount:
```txt
./data/profiles:/app/data/profiles
./data/videos:/app/data/videos
./data/vinh-captcha-exts:/app/data/vinh-captcha-exts
```

8. Video download MVP:
- Worker tải mp4 về `VIDEO_DOWNLOAD_DIR/<username>/<awemeId>.mp4`.
- Nếu HTTP direct bị 403, worker fallback sang Chromium session để tải bằng browser context.
- API expose `GET /videos/:awemeId/file` để dashboard tải lại file đã crawl.
- `tiktok_videos` lưu `videoDownloadStatus`, `videoLocalPath`, `videoBytes`, `videoDownloadedAt`, `videoDownloadError`.

## 16. Docker Compose
1. Services:
- `mongo`
- `rabbitmq`
- `api`
- `worker`
- `web`
2. Ports:
- API: `3000`
- Web: `3001`
- Mongo: `27017`
- RabbitMQ: `5672`
- RabbitMQ Management: `15672`
3. `api`, `worker`, `web` chạy bằng Yarn scripts.
4. `worker` depends on `mongo` và `rabbitmq`.

## 17. Stability & Cleanup
1. RabbitMQ dùng durable queue + manual ack; timeout crawl job giữ ở tầng worker/service trong MVP.
2. Job fail/timeout cleanup:
- close page
- kill Chrome
- close proxy anonymized server
- release session
3. Worker startup:
- session `BUSY` quá TTL chuyển thành `STALE` hoặc `FREE`
4. Worker shutdown:
- bắt `SIGINT`
- bắt `SIGTERM`
- cleanup browser/session

## 18. Test Plan
1. Unit tests:
- HAR comment parser
- captcha detection
- browser flags không có cookie injection
- ER calculation
- service extraction
- lead detection
- sentiment detection
2. Integration tests:
- login `admin/root`
- protected APIs
- create crawl job
- mocked worker writes Mongo
- analytics updates `isAnalyzed`
3. Manual test:
- `cd /Users/vinhcp/Workplace/OutSrc/btb`
- `yarn install`
- `docker compose up`
- login dashboard
- add competitor
- crawl 1 username public với `limitVideos=3`
- kiểm tra Chrome + extension
- kiểm tra video/comment/lead trên dashboard

## 19. Out Of Scope MVP
- Không inject cookies.
- Không HTTP-first raw TikTok API.
- Không Raw Evidence Layer hoặc lưu raw JSON dài hạn.
- Không alert realtime.
- Không image/video compliance scan.
- Không proxy pool UI.
- Không deploy production.
