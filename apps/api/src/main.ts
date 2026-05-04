import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { config } from "./config";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({ origin: true, credentials: true });
  await app.listen(config.port);
  console.log(`BTB API listening on ${config.port}`);
}

bootstrap().catch((error) => {
  console.error(error);
  process.exit(1);
});

