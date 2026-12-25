import type { Metadata } from "next";
import { headers } from "next/headers";
import LandingFooter from "@/components/landing-footer";
import LandingNav from "@/components/landing-nav";
import ReferralsView from "@/components/referrals-view";
import { landingPriceCopy } from "@/lib/landing-pricing";
import styles from "./referrals.module.css";

export const metadata: Metadata = {
  title: "Your referrals | ClipWeave",
  description: "Share your ClipWeave link and see who joined with it.",
};

export default async function ReferralsPage() {
  const requestHeaders = await headers();
  const prices = landingPriceCopy(
    requestHeaders.get("x-vercel-ip-country") ?? requestHeaders.get("cf-ipcountry"),
  );
  return (
    <div className={styles.page}>
      <LandingNav />
      <main>
        <ReferralsView prices={prices} />
      </main>
      <LandingFooter />
    </div>
  );
}
