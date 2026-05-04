import { Injectable } from "@nestjs/common";
import { parseTikTokCommentList, parseTikTokCommentReplies, TikTokCommentListResponse } from "@btb/shared";

@Injectable()
export class TikTokParserService {
  parseCommentList(payload: TikTokCommentListResponse, fallbackAwemeId?: string) {
    return parseTikTokCommentList(payload, fallbackAwemeId);
  }

  parseCommentReplies(payload: TikTokCommentListResponse, awemeId: string, rootCommentId: string) {
    return parseTikTokCommentReplies(payload, awemeId, rootCommentId);
  }
}
