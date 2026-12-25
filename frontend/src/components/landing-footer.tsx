import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import LandingAuthButton from "./landing-auth-button";
import styles from "@/app/landing.module.css";

export default function LandingFooter() {
  return (
    <footer className={styles.footer}>
      <div className={styles.brand}>
        <Image className={styles.brandMark} src="/brand/clipweave-mark.png" alt="" width={34} height={34} />
        <span className={styles.brandName}>Clip<span>Weave</span></span>
      </div>
      <div className={styles.footerCopy}>
        <p>Stories deserve to move. ClipWeave is operated by DTECH SOFTWARE LAB ENTERPRISE.</p>
        <small>
          ClipWeave is a product operated by DTECH SOFTWARE LAB ENTERPRISE,
          a business registered in Nigeria.
        </small>
      </div>
      <nav className={styles.policyLinks} aria-label="Policies">
        <Link href="/contact">Contact</Link>
        <Link href="/guide">Prompt Guide</Link>
        <Link href="/privacy">Privacy Policy</Link>
        <Link href="/terms">Terms of Service</Link>
        <Link href="/acceptable-use">Acceptable Use Policy</Link>
      </nav>
      <LandingAuthButton mode="signin">
        Creator sign in <ArrowRight size={15} />
      </LandingAuthButton>
    </footer>
  );
}
