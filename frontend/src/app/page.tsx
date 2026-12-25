import {
  ArrowRight,
  Check,
  ImagePlus,
  Wand2,
} from "lucide-react";
import LandingAuthButton from "@/components/landing-auth-button";
import LandingFooter from "@/components/landing-footer";
import LandingNav from "@/components/landing-nav";
import styles from "./landing.module.css";

export default async function Home() {
  return (
    <main className={styles.page}>
      <LandingNav />

      <section className={styles.hero}>
        <div className={styles.heroCopy}>
          <p className={styles.eyebrow}>
            <span /> AI-powered motion graphics
          </p>
          <h1>
            One brief. <em>A fully rendered motion video.</em>
          </h1>
          <p className={styles.lede}>
            Create animated promos, explainers, and product stories from a
            simple text brief. Weavemotion plans the scenes, generates narration,
            and renders a polished motion graphics video.
          </p>
          <div className={styles.heroActions}>
            <LandingAuthButton className={styles.primary}>
              Get started free <ArrowRight size={18} />
            </LandingAuthButton>
            <a href="#how-it-works" className={styles.secondary}>
              See how it works
            </a>
          </div>
        </div>
      </section>

      <section className={styles.how} id="how-it-works">
        <div className={styles.sectionHeading} data-process-heading>
          <p className={styles.eyebrow}>
            <span /> How it works
          </p>
          <h2>
            Describe it. Review it. Render it.
          </h2>
          <p className={styles.sectionCopy}>
            Write a brief, upload reference images, and let Weavemotion handle
            the rest — scene planning, narration, music, and final render.
          </p>
        </div>
        <div className={styles.motionGrid}>
          <div className={styles.toolCard}>
            <span className={styles.toolIcon}><Wand2 size={24} /></span>
            <strong>1. Write a brief</strong>
            <p>Describe what you want — a gym promo, a product launch, an explainer.</p>
          </div>
          <div className={styles.toolCard}>
            <span className={styles.toolIcon}><ImagePlus size={24} /></span>
            <strong>2. Add references</strong>
            <p>Upload logos, product shots, or brand images to guide the visuals.</p>
          </div>
          <div className={styles.toolCard}>
            <span className={styles.toolIcon}><Check size={24} /></span>
            <strong>3. Review & render</strong>
            <p>Preview the scene plan, choose narration, then submit for rendering.</p>
          </div>
        </div>
      </section>

      <section className={styles.motionShowcase} id="examples" aria-labelledby="motion-showcase-title">
        <div className={styles.examplesHeading}>
          <p className={styles.eyebrow}>
            <span /> Made with Weavemotion
          </p>
          <h2 id="motion-showcase-title">See what people are creating.</h2>
          <p>
            Animated promos and explainers — all from a simple text brief.
          </p>
        </div>
        <div className={styles.motionGrid}>
          <article className={styles.motionCard}>
            <video controls playsInline preload="none" poster="/landing/motion/charlies-gym.jpg" aria-label="Motion graphics showcase: Charlie's Gym">
              <source src="https://pub-ce43d268a61b4f31bd2ede37d9f2e129.r2.dev/videos/showcase/charlies-gym.mp4" type="video/mp4" />
              Your browser does not support HTML video.
            </video>
            <div className={styles.motionCardCopy}><h3>Charlie&apos;s Gym</h3><p>Gym promotion</p></div>
          </article>
          <article className={styles.motionCard}>
            <video controls playsInline preload="none" poster="/landing/motion/tradologie-promo.jpg" aria-label="Motion graphics showcase: Tradologie">
              <source src="https://pub-ce43d268a61b4f31bd2ede37d9f2e129.r2.dev/videos/showcase/tradologie-promo.mp4" type="video/mp4" />
              Your browser does not support HTML video.
            </video>
            <div className={styles.motionCardCopy}><h3>Tradologie</h3><p>Platform promotion</p></div>
          </article>
          <article className={styles.motionCard}>
            <video controls playsInline preload="none" poster="/landing/motion/glowup-skincare.jpg" aria-label="Motion graphics showcase: GlowUp Skincare">
              <source src="https://pub-ce43d268a61b4f31bd2ede37d9f2e129.r2.dev/videos/showcase/glowup-skincare.mp4" type="video/mp4" />
              Your browser does not support HTML video.
            </video>
            <div className={styles.motionCardCopy}><h3>GlowUp Skincare</h3><p>Skincare promotion</p></div>
          </article>
        </div>
        <a href="/studio" className={styles.motionCta}>Create your first video <ArrowRight size={17} /></a>
      </section>

      <section className={styles.waitlistSection} id="get-started">
        <div className={styles.waitlistIntro}>
          <p className={styles.eyebrow}>
            <span /> Free to start
          </p>
          <h2>Start creating with Weavemotion today.</h2>
          <p>
            Create a free account and get 3 free motion renders to try it out.
          </p>
        </div>
        <LandingAuthButton className={styles.primary}>Create a free account</LandingAuthButton>
      </section>

      <LandingFooter />
    </main>
  );
}
