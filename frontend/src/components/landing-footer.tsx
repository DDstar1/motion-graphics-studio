import Link from "next/link";
import { ArrowRight } from "lucide-react";
import LandingAuthButton from "./landing-auth-button";
import styles from "@/app/landing.module.css";

export default function LandingFooter() {
  return (
    <footer className={styles.footer}>
      <div className={styles.brand}>
        <span className={styles.brandName}>Weave<span>motion</span></span>
      </div>
      <div className={styles.footerCopy}>
        <p>Ideas deserve to move. Weavemotion is operated by DTECH SOFTWARE LAB ENTERPRISE.</p>
        <small>
          Weavemotion is a product operated by DTECH SOFTWARE LAB ENTERPRISE,
          a business registered in Nigeria.
        </small>
      </div>
      <nav className={styles.policyLinks} aria-label="Policies">
        <Link href="/contact">Contact</Link>
        <Link href="/privacy">Privacy Policy</Link>
        <Link href="/terms">Terms of Service</Link>
        <Link href="/acceptable-use">Acceptable Use Policy</Link>
      </nav>
      <LandingAuthButton mode="signin">
        Sign in <ArrowRight size={15} />
      </LandingAuthButton>
    </footer>
  );
}
