"use client";

import Link from "next/link";
import { useReferral } from "@/lib/use-referral";

// Menu link to the referrals page. Renders nothing while signed out.
export default function ReferralsMenuLink({ className, onClick }: { className?: string; onClick?: () => void }) {
  const referral = useReferral();
  if (!referral) return null;
  return (
    <Link href="/referrals" role="menuitem" className={className} onClick={onClick}>
      Referrals
    </Link>
  );
}
