import "reflect-metadata";
import { Controller, Get, Module, type DynamicModule, type INestApplication } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { ThrottlerGuard, ThrottlerModule, SkipThrottle } from "@nestjs/throttler";
import helmet from "helmet";
import { AuditService } from "./audit/audit.service.js";
import { AuthController } from "./auth/auth.controller.js";
import { AuthGuard } from "./auth/auth.guard.js";
import { AuthService } from "./auth/auth.service.js";
import { ErrorFilter, Public } from "./common/http.js";
import { requestLogger } from "./common/logger.js";
import { CONFIG, type Config } from "./config.js";
import { Database } from "./db/database.js";
import { MpesaCallbackController, MpesaCallbackService } from "./mpesa/callback.js";
import { PAYMENT_GATEWAY, type PaymentGateway } from "./mpesa/daraja.js";
import { ProductsController, ProductsService } from "./products/products.js";
import { ReportsController, ReportsService } from "./reports/reports.js";
import { SalesController, SalesService } from "./sales/sales.js";
import { UsersController, UsersService } from "./users/users.js";

@Controller("health")
@Public()
@SkipThrottle()
class HealthController {
  constructor(private readonly db: Database) {}

  @Get()
  async health() {
    await this.db.ping();
    return { status: "ok" };
  }
}

export interface AppDeps {
  config: Config;
  database: Database;
  gateway: PaymentGateway | null;
}

@Module({})
class AppModule {
  static register(deps: AppDeps): DynamicModule {
    return {
      module: AppModule,
      imports: [ThrottlerModule.forRoot([{ name: "default", ttl: 60_000, limit: 300 }])],
      controllers: [
        HealthController,
        AuthController,
        UsersController,
        ProductsController,
        SalesController,
        MpesaCallbackController,
        ReportsController,
      ],
      providers: [
        { provide: CONFIG, useValue: deps.config },
        { provide: Database, useValue: deps.database },
        { provide: PAYMENT_GATEWAY, useValue: deps.gateway },
        AuditService,
        AuthService,
        UsersService,
        ProductsService,
        SalesService,
        MpesaCallbackService,
        ReportsService,
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_FILTER, useClass: ErrorFilter },
      ],
    };
  }
}

/** Builds the HTTP app with every security setting applied. Shared by main.ts and the tests. */
export async function createApp(deps: AppDeps): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(deps), {
    logger: deps.config.NODE_ENV === "test" ? false : ["error", "warn"],
    bodyParser: false,
  });
  if (deps.config.TRUST_PROXY) app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(requestLogger);
  app.use(helmet());
  app.useBodyParser("json", { limit: "100kb" });
  app.enableCors({
    origin: deps.config.corsOrigins,
    methods: ["GET", "POST", "PATCH"],
    allowedHeaders: ["Authorization", "Content-Type", "X-Request-Id"],
    maxAge: 600,
  });
  app.enableShutdownHooks();
  return app;
}
