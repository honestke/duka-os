import { createApp } from "./app.js";
import { logger } from "./common/logger.js";
import { loadConfig } from "./config.js";
import { createInMemoryDatabase, createPostgresDatabase } from "./db/database.js";
import { DarajaClient } from "./mpesa/daraja.js";

async function main() {
  const config = loadConfig();

  const database = config.DATABASE_URL ? createPostgresDatabase(config.DATABASE_URL) : await createInMemoryDatabase();
  if (!config.DATABASE_URL) logger.warn("DATABASE_URL not set: using an in-memory database, data is lost on restart");

  const { MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_SHORTCODE, MPESA_PASSKEY } = config;
  const gateway =
    MPESA_CONSUMER_KEY && MPESA_CONSUMER_SECRET && MPESA_SHORTCODE && MPESA_PASSKEY
      ? new DarajaClient({
          env: config.MPESA_ENV,
          consumerKey: MPESA_CONSUMER_KEY,
          consumerSecret: MPESA_CONSUMER_SECRET,
          shortcode: MPESA_SHORTCODE,
          passkey: MPESA_PASSKEY,
        })
      : null;
  if (!gateway) logger.warn("M-Pesa credentials not set: M-Pesa sales are disabled");

  const app = await createApp({ config, database, gateway });
  await app.listen(config.PORT);
  logger.info({ port: config.PORT }, "Duka OS API listening");

  const shutdown = async () => {
    await app.close();
    await database.close();
    process.exit(0);
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

main().catch((err) => {
  logger.fatal({ err }, "failed to start");
  process.exit(1);
});
