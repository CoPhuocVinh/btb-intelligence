import { Module, OnModuleInit } from "@nestjs/common";
import { MongooseModule, InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import bcrypt from "bcryptjs";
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
  TikTokChannelAnalysisSchema,
  TikTokStrategyAnalysisSchema,
  TikTokStrategySnapshotSchema,
  UserSchema
} from "./schemas";
import { AppController } from "./app.controller";
import { StrategyAnalyticsService } from "./strategy-analytics.service";

@Module({
  imports: [
    MongooseModule.forRoot(config.mongoUri),
    MongooseModule.forFeature([
      { name: "User", schema: UserSchema },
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
      { name: "TikTokChannelAnalysis", schema: TikTokChannelAnalysisSchema },
      { name: "TikTokStrategySnapshot", schema: TikTokStrategySnapshotSchema },
      { name: "TikTokStrategyAnalysis", schema: TikTokStrategyAnalysisSchema }
    ])
  ],
  controllers: [AppController],
  providers: [StrategyAnalyticsService]
})
export class AppModule implements OnModuleInit {
  constructor(@InjectModel("User") private readonly users: Model<any>) {}

  async onModuleInit() {
    const existing = await this.users.findOne({ username: config.adminUsername });
    if (!existing) {
      await this.users.create({
        username: config.adminUsername,
        passwordHash: await bcrypt.hash(config.adminPassword, 10)
      });
    }
  }
}
