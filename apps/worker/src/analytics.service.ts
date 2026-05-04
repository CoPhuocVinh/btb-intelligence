import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import {
  buildScriptInsight,
  calculateLeadScore,
  calcEngagementRate,
  classifyCommentIntent,
  classifyContentPillar,
  classifySentiment,
  ClassificationSource,
  ContentPillar,
  detectLead,
  detectPromotion,
  detectRiskKeywords,
  extractServices
} from "@btb/shared";
import { config } from "./config";

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectModel("TikTokVideo") private readonly videos: Model<any>,
    @InjectModel("TikTokComment") private readonly comments: Model<any>,
    @InjectModel("TikTokVideoAnalysis") private readonly analyses: Model<any>
  ) {}

  async processVideo(awemeId: string) {
    const video = await this.videos.findOne({ awemeId });
    if (!video) return;
    const text = `${video.desc ?? ""} ${(video.hashtags ?? []).join(" ")}`;
    const services = extractServices(text);
    const scriptInsight = buildScriptInsight(video.desc ?? "", video.hashtags ?? []);
    const rulePillar = classifyContentPillar(text);
    const aiClassification = await this.classifyVideoWithAi(text, services);
    const contentPillar = aiClassification?.contentPillar ?? rulePillar;
    await this.videos.updateOne({ awemeId }, {
      $set: {
        engagementRate: calcEngagementRate(video),
        isAnalyzed: true,
        analyzedAt: new Date()
      }
    });
    await this.analyses.findOneAndUpdate(
      { awemeId },
      {
        $set: {
          contentPillar,
          services,
          promotionDetected: detectPromotion(text),
          riskKeywords: detectRiskKeywords(text),
          hookText: scriptInsight.hookText,
          ctaType: scriptInsight.ctaType,
          scriptKeywords: scriptInsight.scriptKeywords,
          scriptSummary: scriptInsight.scriptSummary,
          insightSource: scriptInsight.insightSource,
          classificationSource: aiClassification ? ClassificationSource.AI : ClassificationSource.RULE,
          transcriptStatus: scriptInsight.transcriptStatus,
          confidence: aiClassification?.confidence ?? 0.7,
          aiSummary: aiClassification?.reason,
          processedAt: new Date()
        }
      },
      { upsert: true }
    );
  }

  async processComment(cid: string) {
    const comment = await this.comments.findOne({ cid });
    if (!comment) return;
    await this.comments.updateOne(
      { cid },
      {
        $set: {
          isLead: detectLead(comment.text),
          intent: classifyCommentIntent(comment.text),
          sentiment: classifySentiment(comment.text),
          leadScore: calculateLeadScore(comment.text),
          isAnalyzed: true,
          analyzedAt: new Date()
        }
      }
    );
  }

  async processCommentsForVideo(awemeId: string) {
    const comments = await this.comments.find({ awemeId, isAnalyzed: { $ne: true } }).select("cid").lean();
    for (const comment of comments) await this.processComment(comment.cid);
    return { commentsAnalyzed: comments.length };
  }

  private async classifyVideoWithAi(text: string, services: string[]): Promise<{ contentPillar: ContentPillar; confidence: number; reason?: string } | undefined> {
    if (!config.marketAiBaseUrl || !config.marketAiApiKey || !text.trim()) return undefined;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);
    try {
      const response = await fetch(`${config.marketAiBaseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.marketAiApiKey}`
        },
        body: JSON.stringify({
          model: config.marketAiModel,
          messages: [
            {
              role: "system",
              content: "Classify one Vietnamese TikTok beauty clinic caption. Return JSON only: {contentPillar:'EXPERTISE|RESULT|ENTERTAINMENT|CONVERSION|OTHER', confidence:number, reason:string}."
            },
            {
              role: "user",
              content: JSON.stringify({ caption: text.slice(0, 2000), services })
            }
          ],
          temperature: 0.1,
          max_tokens: 220,
          stream: false
        })
      });
      if (!response.ok) return undefined;
      const payload = await response.json().catch(() => undefined);
      const content = payload?.choices?.[0]?.message?.content;
      if (typeof content !== "string") return undefined;
      const parsed = this.parseJson(content);
      const pillar = parsed?.contentPillar;
      if (!Object.values(ContentPillar).includes(pillar)) return undefined;
      const confidence = Math.max(0, Math.min(1, Number(parsed?.confidence ?? 0.7)));
      return { contentPillar: pillar, confidence, reason: typeof parsed?.reason === "string" ? parsed.reason.slice(0, 500) : undefined };
    } catch {
      return undefined;
    } finally {
      clearTimeout(timeout);
    }
  }

  private parseJson(value: string): any {
    const cleaned = value.trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim();
    try {
      return JSON.parse(cleaned);
    } catch {
      const start = cleaned.indexOf("{");
      const end = cleaned.lastIndexOf("}");
      if (start < 0 || end <= start) return undefined;
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return undefined;
      }
    }
  }
}
