import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { OrchestrationService } from "./orchestration.service";

@Injectable()
export class RunReaperService implements OnModuleInit, OnModuleDestroy {
  private interval?: NodeJS.Timeout;

  constructor(@Inject(OrchestrationService) private readonly orchestration: OrchestrationService) {}

  onModuleInit() {
    this.interval = setInterval(() => this.reap().catch((error) => console.error("[Reaper] failed:", error.message)), 30 * 60 * 1000);
  }

  onModuleDestroy() {
    if (this.interval) clearInterval(this.interval);
  }

  private async reap() {
    await this.orchestration.markStaleRunningTasksFailed(60 * 60 * 1000);
    await this.orchestration.recomputeStaleRuns(2 * 60 * 60 * 1000);
  }
}
