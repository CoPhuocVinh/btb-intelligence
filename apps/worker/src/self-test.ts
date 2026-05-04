import { BrowserService } from "./browser.service";

const flags = new BrowserService().buildChromeFlags({ profileId: "test" });
if (flags.some((flag) => flag.toLowerCase().includes("cookie"))) {
  throw new Error("browser flags should not inject cookies");
}

console.log("worker self-test ok");

