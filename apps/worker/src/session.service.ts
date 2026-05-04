import { Injectable, OnModuleInit } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import { SessionStatus } from "@btb/shared";
import * as path from "path";
import { config } from "./config";

@Injectable()
export class SessionService implements OnModuleInit {
  constructor(@InjectModel("TikTokSession") private readonly sessions: Model<any>) {}

  async onModuleInit() {
    const staleBefore = new Date(Date.now() - 30 * 60 * 1000);
    await this.sessions.updateMany(
      { status: SessionStatus.BUSY, lastUsedAt: { $lt: staleBefore } },
      { $set: { status: SessionStatus.STALE, updatedAt: new Date() } }
    );
  }

  async acquire(profileId: string, username: string, proxyUrl?: string) {
    const userDataDir = path.join(config.crawlProfileDir, profileId);
    const staleBefore = new Date(Date.now() - 30 * 60 * 1000);
    let acquired = await this.sessions.findOneAndUpdate(
      {
        profileId,
        $or: [
          { status: { $exists: false } },
          { status: { $nin: [SessionStatus.BUSY, SessionStatus.BLOCKED] } },
          { status: SessionStatus.BUSY, lastUsedAt: { $lt: staleBefore } }
        ]
      },
      {
        $set: {
          profileId,
          username,
          userDataDir,
          status: SessionStatus.BUSY,
          lastUsedAt: new Date(),
          proxyUrlMasked: proxyUrl ? proxyUrl.replace(/:\/\/.*@/, "://***:***@") : undefined,
          updatedAt: new Date()
        }
      },
      { new: true }
    );
    if (!acquired) {
      const current: any = await this.sessions.findOne({ profileId }).lean();
      if (!current) {
        acquired = await this.sessions.create({
          profileId,
          username,
          userDataDir,
          status: SessionStatus.BUSY,
          lastUsedAt: new Date(),
          proxyUrlMasked: proxyUrl ? proxyUrl.replace(/:\/\/.*@/, "://***:***@") : undefined,
          updatedAt: new Date()
        }).catch(() => undefined);
        if (acquired) return;
      }
      if (current?.status === SessionStatus.BLOCKED) throw new Error(`SESSION_BLOCKED: ${profileId}`);
      throw new Error(`SESSION_BUSY: ${profileId}`);
    }
  }

  async release(profileId: string, status: SessionStatus = SessionStatus.FREE) {
    await this.sessions.updateOne({ profileId }, { $set: { status, updatedAt: new Date(), lastUsedAt: new Date() } });
  }
}
