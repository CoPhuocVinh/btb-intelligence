import { calcEngagementRate, calcLeadRate, calculateLeadScore, classifyCommentIntent, CommentIntent, extractServices, parseTikTokCommentList } from "./index";

if (calcEngagementRate({ playCount: 100, diggCount: 10, commentCount: 5, shareCount: 5 }) !== 0.2) {
  throw new Error("calcEngagementRate failed");
}

if (calcLeadRate(4, 20) !== 0.2 || calcLeadRate(4, 0) !== 0) {
  throw new Error("calcLeadRate failed");
}

if (classifyCommentIntent("Giá bao nhiêu vậy spa?") !== CommentIntent.PRICE) {
  throw new Error("classifyCommentIntent failed");
}

if (!extractServices("Tri nam va nang mui").includes("trị nám") || !extractServices("Tri nam va nang mui").includes("nâng mũi")) {
  throw new Error("extractServices alias failed");
}

if (calculateLeadScore("Giá bao nhiêu, inbox tư vấn cho mình với nha") > 100 || calculateLeadScore("spam http://x.test") < 0) {
  throw new Error("calculateLeadScore clamp failed");
}

const parsed = parseTikTokCommentList({
  comments: [{ cid: "1", aweme_id: "2", text: "ib tư vấn", user: { uid: "u1" } }],
  has_more: 0
});

if (parsed.comments.length !== 1 || parsed.hasMore) {
  throw new Error("parseTikTokCommentList failed");
}

console.log("shared self-test ok");
