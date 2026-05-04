import { normalizeTikTokUsername } from "@btb/shared";

if (normalizeTikTokUsername("@spa_abc") !== "spa_abc") {
  throw new Error("shared import failed");
}

console.log("api self-test ok");

