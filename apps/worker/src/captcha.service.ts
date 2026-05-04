import { Injectable } from "@nestjs/common";
import { Page } from "puppeteer-core";

const CAPTCHA_SELECTORS = [
  "#captcha-verify-container-main-page",
  "#captcha_container",
  ".captcha-verify-container",
  "[id*='captcha']",
  "[class*='captcha']"
];

@Injectable()
export class CaptchaService {
  selectors = CAPTCHA_SELECTORS;

  async hasCaptcha(page: Page): Promise<boolean> {
    return page.evaluate((selectors) => selectors.some((selector) => !!document.querySelector(selector)), this.selectors).catch(() => false);
  }

  async waitForCaptchaSolved(page: Page): Promise<boolean> {
    if (!(await this.hasCaptcha(page))) return true;
    console.log("[Captcha] Detected, waiting for extension auto-solve...");
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await this.sleep(attempt === 0 ? 15_000 : 10_000);
      if (!(await this.hasCaptcha(page))) return true;
      console.log(`[Captcha] Still visible after attempt ${attempt + 1}`);
    }
    return false;
  }

  private sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

