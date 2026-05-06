import { Module } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { config } from "./config";
import {
  CompetitorSchema,
  TikTokCommentSchema,
  TikTokCrawlJobSchema,
  TikTokCrawlRunSchema,
  TikTokCrawlTaskSchema,
  TikTokMonitorSchema,
  TikTokProfileSchema,
  TikTokProfileSnapshotSchema,
  TikTokSessionSchema,
  TikTokVideoAnalysisSchema,
  TikTokVideoSnapshotSchema,
  TikTokVideoSchema,
  TikTokChannelAnalysisSchema
} from "./schemas";
import { BrowserService } from "./browser.service";
import { CaptchaService } from "./captcha.service";
import { TikTokParserService } from "./tiktok-parser.service";
import { AnalyticsService } from "./analytics.service";
import { SessionService } from "./session.service";
import { TikTokCrawlerService } from "./tiktok-crawler.service";
import { QueueService } from "./queue.service";
import { OrchestrationService } from "./orchestration.service";
import { RunReaperService } from "./run-reaper.service";
import { MonitorSchedulerService } from "./monitor-scheduler.service";
import { ChannelAnalyticsService } from "./channel-analytics.service";

@Module({
  imports: [
    MongooseModule.forRoot(config.mongoUri),
    MongooseModule.forFeature([
      { name: "Competitor", schema: CompetitorSchema },
      { name: "TikTokProfile", schema: TikTokProfileSchema },
      { name: "TikTokProfileSnapshot", schema: TikTokProfileSnapshotSchema },
      { name: "TikTokVideo", schema: TikTokVideoSchema },
      { name: "TikTokComment", schema: TikTokCommentSchema },
      { name: "TikTokVideoAnalysis", schema: TikTokVideoAnalysisSchema },
      { name: "TikTokCrawlJob", schema: TikTokCrawlJobSchema },
      { name: "TikTokCrawlRun", schema: TikTokCrawlRunSchema },
      { name: "TikTokCrawlTask", schema: TikTokCrawlTaskSchema },
      { name: "TikTokMonitor", schema: TikTokMonitorSchema },
      { name: "TikTokVideoSnapshot", schema: TikTokVideoSnapshotSchema },
      { name: "TikTokSession", schema: TikTokSessionSchema },
      { name: "TikTokChannelAnalysis", schema: TikTokChannelAnalysisSchema }
    ])
  ],
  providers: [
    BrowserService,
    CaptchaService,
    TikTokParserService,
    AnalyticsService,
    SessionService,
    TikTokCrawlerService,
    OrchestrationService,
    RunReaperService,
    MonitorSchedulerService,
    ChannelAnalyticsService,
    QueueService
  ]
})
export class AppModule {}
