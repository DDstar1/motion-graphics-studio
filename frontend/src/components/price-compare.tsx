import type { LandingPriceCopy } from "@/lib/landing-pricing";
import styles from "./price-compare.module.css";

export default function PriceCompare({ prices, className }: { prices: LandingPriceCopy; className?: string }) {
  return (
    <div className={`${styles.compare}${className ? ` ${className}` : ""}`}>
      <section className={styles.option} aria-label="Standard clip">
        <h3>Standard clip</h3>
        <dl>
          <div><dt>Per clip</dt><dd>{prices.standardClipPrice}</dd></div>
        </dl>
      </section>
      <section className={styles.option} aria-label="Fast clip">
        <h3>Fast clip</h3>
        <dl>
          <div><dt>Per clip</dt><dd>{prices.fastClipPrice}</dd></div>
        </dl>
      </section>
      <section className={`${styles.option} ${styles.reward}`} aria-label="Motion graphics">
        <h3>Motion graphics</h3>
        <dl>
          <div><dt>Per render</dt><dd>{prices.motionGraphicsPrice}</dd></div>
        </dl>
      </section>
      <p className={styles.note}>8 free story clips + 3 free motion renders for every account.</p>
    </div>
  );
}
