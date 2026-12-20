import { z } from "zod";

const bool = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.string().url().optional(),
    JWT_SECRET: z.string().min(32, "must be at least 32 characters"),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    CORS_ORIGINS: z.string().default("http://localhost:3000"),
    TRUST_PROXY: bool,
    MPESA_ENV: z.enum(["sandbox", "production"]).default("sandbox"),
    MPESA_CONSUMER_KEY: z.string().optional(),
    MPESA_CONSUMER_SECRET: z.string().optional(),
    MPESA_SHORTCODE: z.string().optional(),
    MPESA_PASSKEY: z.string().optional(),
    MPESA_CALLBACK_BASE_URL: z.string().url().optional(),
    MPESA_ALLOWED_IPS: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production" && !env.DATABASE_URL) {
      ctx.addIssue({ code: "custom", path: ["DATABASE_URL"], message: "is required in production" });
    }
    if (env.NODE_ENV === "production" && env.MPESA_CALLBACK_BASE_URL?.startsWith("http:")) {
      ctx.addIssue({ code: "custom", path: ["MPESA_CALLBACK_BASE_URL"], message: "must use https in production" });
    }
  });

export type Config = z.infer<typeof schema> & {
  corsOrigins: string[];
  mpesaAllowedIps: string[];
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // An empty value (KEY= in a .env file) means "not set".
  const present = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ""));
  const parsed = schema.safeParse(present);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${issues}`);
  }
  const list = (v?: string) =>
    (v ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  return {
    ...parsed.data,
    corsOrigins: list(parsed.data.CORS_ORIGINS),
    mpesaAllowedIps: list(parsed.data.MPESA_ALLOWED_IPS),
  };
}

export const CONFIG = Symbol("CONFIG");
