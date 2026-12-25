import "server-only";
import { getKorapayMode, type KorapayMode } from "@/lib/server/korapay-config";

export type FlutterwaveMode = KorapayMode;

// Payment mode predates Flutterwave and is persisted in the existing settings
// row. Keeping that row avoids changing an active wallet schema mid-checkout.
export async function getFlutterwaveMode(): Promise<FlutterwaveMode> {
  return getKorapayMode();
}

export function flutterwaveKeys(mode: FlutterwaveMode) {
  return mode === "live"
    ? {
        publicKey: process.env.FLUTTERWAVE_PUBLIC_KEY_LIVE,
        secretKey: process.env.FLUTTERWAVE_SECRET_KEY_LIVE,
        encryptionKey: process.env.FLUTTERWAVE_ENCRYPTION_KEY_LIVE,
        webhookSecretHash: process.env.FLUTTERWAVE_WEBHOOK_SECRET_HASH_LIVE,
      }
    : {
        publicKey: process.env.FLUTTERWAVE_PUBLIC_KEY_TEST,
        secretKey: process.env.FLUTTERWAVE_SECRET_KEY_TEST,
        encryptionKey: process.env.FLUTTERWAVE_ENCRYPTION_KEY_TEST,
        webhookSecretHash: process.env.FLUTTERWAVE_WEBHOOK_SECRET_HASH_TEST,
      };
}
