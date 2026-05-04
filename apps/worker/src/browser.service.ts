import { Injectable } from "@nestjs/common";
import * as chromeLauncher from "chrome-launcher";
import CDP from "chrome-remote-interface";
import * as proxyChain from "proxy-chain";
import puppeteer, { Browser, Page } from "puppeteer-core";
import axios from "axios";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { config } from "./config";

const WEBRTC_OVERRIDE = `
Object.defineProperty(window, 'RTCPeerConnection', {
  writable: false,
  configurable: false,
  value: class FakeRTCPeerConnection extends window.RTCPeerConnection {
    constructor(...args) { super(...args); }
    createOffer(...args) {
      return super.createOffer(...args).then(offer => {
        offer.sdp = offer.sdp.replace(/a=candidate:(.+?) (udp|tcp) .+?/g, 'a=candidate:$1 $2 192.168.1.2');
        return offer;
      });
    }
    createAnswer(...args) {
      return super.createAnswer(...args).then(answer => {
        answer.sdp = answer.sdp.replace(/a=candidate:(.+?) (udp|tcp) .+?/g, 'a=candidate:$1 $2 192.168.1.2');
        return answer;
      });
    }
  }
});`;

type LaunchInput = {
  profileId: string;
  proxyUrl?: string;
  timezone?: string;
  persistSession?: boolean;
};

type LaunchResult = {
  browser: Browser;
  page: Page;
  chrome: chromeLauncher.LaunchedChrome;
  close: () => Promise<void>;
};

@Injectable()
export class BrowserService {
  getChromePath(): string {
    const platform = os.platform();
    const candidates =
      platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
        : platform === "win32"
          ? ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"]
          : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/snap/bin/chromium", "/usr/bin/chromium"];
    const found = candidates.find((candidate) => fs.existsSync(candidate));
    if (!found) throw new Error(`Chrome not found on ${platform}`);
    return found;
  }

  buildChromeFlags(input: LaunchInput, anonymizedProxy?: string): string[] {
    const flags = [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--lang=en-US",
      "--no-default-browser-check",
      "--disable-software-rasterizer",
      "--disable-features=ExternalProtocolDialog",
      "--disable-gpu",
      "--disable-hardware-acceleration",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--use-mock-keychain",
      `--timezone=${input.timezone ?? config.defaultTimezone}`,
      "--webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--force-webrtc-ip-handling-policy"
    ];
    if (anonymizedProxy) flags.push(`--proxy-server=${anonymizedProxy}`);
    if (fs.existsSync(config.captchaExtensionPath)) {
      flags.push(`--disable-extensions-except=${config.captchaExtensionPath}`);
      flags.push(`--load-extension=${config.captchaExtensionPath}`);
    }
    return flags;
  }

  async launchCrawlBrowser(input: LaunchInput): Promise<LaunchResult> {
    let anonymizedProxy: string | undefined;
    if (input.proxyUrl) anonymizedProxy = await proxyChain.anonymizeProxy(input.proxyUrl);

    const userDataDir = path.join(config.crawlProfileDir, input.profileId);
    fs.mkdirSync(userDataDir, { recursive: true });
    console.log(`[Browser] Launch requested profileId=${input.profileId} userDataDir=${userDataDir} proxy=${input.proxyUrl ? "yes" : "no"} extension=${fs.existsSync(config.captchaExtensionPath) ? "yes" : "no"}`);

    let lastError: unknown;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      this.cleanupStaleProfileLocks(userDataDir);
      try {
        return await this.launchConnectedBrowser(input, userDataDir, anonymizedProxy, attempt);
      } catch (error) {
        lastError = error;
        if (!this.isChromeEndpointError(error)) break;
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[Browser] Chrome endpoint unavailable profileId=${input.profileId} attempt=${attempt}/3 error=${message}`);
        this.resetProfileDir(userDataDir);
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      }
    }
    if (anonymizedProxy) await proxyChain.closeAnonymizedProxy(anonymizedProxy, true).catch(() => undefined);
    if (!input.persistSession) await this.removeProfileDir(userDataDir, input.profileId);
    throw lastError;
  }

  private async launchConnectedBrowser(input: LaunchInput, userDataDir: string, anonymizedProxy: string | undefined, attempt: number): Promise<LaunchResult> {
    let chrome: chromeLauncher.LaunchedChrome | undefined;
    try {
      chrome = await chromeLauncher.launch({
        chromePath: this.getChromePath(),
        chromeFlags: this.buildChromeFlags(input, anonymizedProxy),
        userDataDir,
        ...(os.platform() === "darwin" ? { envVars: { TZ: input.timezone ?? config.defaultTimezone } } : {})
      });
      console.log(`[Browser] Chrome launched profileId=${input.profileId} port=${chrome.port} pid=${(chrome as any).pid ?? "-"} attempt=${attempt}/3`);

      const client = await this.connectCdpWithRetry(chrome.port);
      await client.Network.enable();
      await client.Page.addScriptToEvaluateOnNewDocument({ source: WEBRTC_OVERRIDE });
      await client.Emulation.setTimezoneOverride({ timezoneId: input.timezone ?? config.defaultTimezone }).catch(() => undefined);

      const resp = await this.fetchChromeVersionWithRetry(chrome.port);
      const browser = await puppeteer.connect({ browserWSEndpoint: resp.data.webSocketDebuggerUrl, defaultViewport: null });
      const page = await browser.newPage();
      await this.optimizePage(page);
      console.log(`[Browser] Puppeteer connected profileId=${input.profileId} port=${chrome.port}`);

      return {
        browser,
        page,
        chrome,
        close: async () => {
          console.log(`[Browser] Closing profileId=${input.profileId} port=${chrome?.port ?? "-"}`);
          try {
            browser.disconnect();
          } catch {
            // ignore cleanup failures
          }
          try {
            await Promise.resolve(chrome?.kill());
          } catch {
            // ignore cleanup failures
          }
          if (!input.persistSession) await this.removeProfileDir(userDataDir, input.profileId);
          if (anonymizedProxy) await proxyChain.closeAnonymizedProxy(anonymizedProxy, true).catch(() => undefined);
        }
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[Browser] Launch connect failed profileId=${input.profileId} port=${chrome?.port ?? "-"} pid=${(chrome as any)?.pid ?? "-"} attempt=${attempt}/3 error=${message}`);
      try {
        await Promise.resolve(chrome?.kill());
      } catch {
        // ignore cleanup failures
      }
      if (!input.persistSession) await this.removeProfileDir(userDataDir, input.profileId);
      throw error;
    }
  }

  async optimizePage(page: Page) {
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const type = request.resourceType();
      if (type === "image" || type === "media" || type === "font") request.abort().catch(() => undefined);
      else request.continue().catch(() => undefined);
    });
  }

  private async connectCdpWithRetry(port: number) {
    let lastError: unknown;
    for (let attempt = 1; attempt <= 20; attempt += 1) {
      try {
        return await CDP({ port });
      } catch (error) {
        lastError = error;
        if (attempt === 1 || attempt === 10 || attempt === 20) {
          const message = error instanceof Error ? error.message : String(error);
          console.warn(`[Browser] Waiting for CDP port=${port} attempt=${attempt}/20 error=${message}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    throw lastError;
  }

  private async fetchChromeVersionWithRetry(port: number) {
    let lastError: unknown;
    for (let attempt = 1; attempt <= 20; attempt += 1) {
      try {
        return await axios.get(`http://localhost:${port}/json/version`);
      } catch (error) {
        lastError = error;
        if (attempt === 1 || attempt === 10 || attempt === 20) {
          const message = error instanceof Error ? error.message : String(error);
          console.warn(`[Browser] Waiting for Chrome version port=${port} attempt=${attempt}/20 error=${message}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    throw lastError;
  }

  private cleanupStaleProfileLocks(userDataDir: string) {
    for (const filename of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
      const target = path.join(userDataDir, filename);
      try {
        if (fs.existsSync(target)) fs.rmSync(target, { force: true });
      } catch {
        // Chrome can leave these behind after a hard kill; failing cleanup should not block a fresh profile attempt.
      }
    }
  }

  private resetProfileDir(userDataDir: string) {
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.mkdirSync(userDataDir, { recursive: true });
  }

  private async removeProfileDir(userDataDir: string, profileId: string) {
    const rootDir = path.resolve(config.crawlProfileDir);
    const targetDir = path.resolve(userDataDir);
    if (targetDir === rootDir || !targetDir.startsWith(`${rootDir}${path.sep}`)) {
      console.warn(`[Browser] Skipping profile cleanup outside crawlProfileDir profileId=${profileId} userDataDir=${userDataDir}`);
      return;
    }

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      try {
        await fs.promises.rm(targetDir, { recursive: true, force: true });
        console.log(`[Browser] Profile cleaned profileId=${profileId} userDataDir=${targetDir}`);
        return;
      } catch (error) {
        if (attempt === 5) {
          const message = error instanceof Error ? error.message : String(error);
          console.warn(`[Browser] Profile cleanup failed profileId=${profileId} userDataDir=${targetDir} error=${message}`);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
      }
    }
  }

  private isChromeEndpointError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return message.includes("ECONNREFUSED") || message.includes("/json/version");
  }
}
