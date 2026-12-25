import {
  ArrowRight,
  Check,
  Film,
  FileText,
  Globe2,
  ImagePlus,
  LockKeyhole,
  Sparkles,
} from "lucide-react";
import { isPaidGenerationEnabled } from "@/lib/server/billing-access";
import Waitlist from "@/components/waitlist";
import PriceCompare from "@/components/price-compare";
import LandingAuthButton from "@/components/landing-auth-button";
import LandingFooter from "@/components/landing-footer";
import LandingNav from "@/components/landing-nav";
import LandingStepCards from "@/components/landing-step-cards";
import LandingWhyCarousel from "@/components/landing-why-carousel";
import LandingExampleCarousel from "@/components/landing-example-carousel";
import LandingCapabilities from "@/components/landing-capabilities";
import styles from "./landing.module.css";
import Image from "next/image";
import { headers } from "next/headers";
import { landingPriceCopy } from "@/lib/landing-pricing";
import { WAITLIST_OFFER_DISCOUNT_PERCENT } from "@/lib/server/vast-pricing";

export default async function Home() {
  const paidGeneration = isPaidGenerationEnabled();
  const requestHeaders = await headers();
  const prices = landingPriceCopy(
    requestHeaders.get("x-vercel-ip-country") ?? requestHeaders.get("cf-ipcountry"),
  );
  return (
    <main className={styles.page}>
      <LandingNav paidGeneration={paidGeneration} />

      <section className={styles.hero}>
        <div className={styles.heroCopy}>
          <p className={styles.eyebrow}>
            <span /> Built for Nigerian storytellers
          </p>
          <h1>
            One studio. <em>Every video tool you need.</em>
          </h1>
          <p className={styles.lede}>
            Create cinematic stories, animated promos and explainers, enhance
            existing footage, edit clips with AI, or get detailed descriptions
            of any video — all from one account.
          </p>
          {paidGeneration ? <PriceCompare prices={prices} className={styles.heroPrices} /> : <p>Free for every account.</p>}
          <div className={styles.heroActions}>
            <LandingAuthButton className={styles.primary}>
              Get started free <ArrowRight size={18} />
            </LandingAuthButton>
            <a href="#how-it-works" className={styles.secondary}>
              See how it works
            </a>
          </div>
        </div>

        <div className={styles.bentoGrid} aria-label="Platform tools">
          <div
            className={`${styles.bentoVisual} ${styles.heroVisual}`}
            aria-label="An illustrated ClipWeave clip sequence"
          >
            <div className={styles.heroVisualInner}>
              <div className={styles.filmFrame}>
                <Image
                  className={styles.heroFrameImage}
                  src="/landing/cinematic-result-cartoon.webp"
                  alt="A cinematic Lagos night frame created from character, location, and car references"
                  fill
                  sizes="(max-width: 620px) 90vw, 480px"
                  priority
                />
                <span className={styles.heroFrameOverlay} aria-hidden="true" />
                <div className={styles.sceneGlow} />
                <span className={styles.frameNumber}>01</span>
                <div className={styles.sceneText}>
                  <small>YOUR STORY</small>
                  <strong>
                    A quiet street.
                    <br />
                    One impossible light.
                  </strong>
                </div>
              </div>
              <div className={styles.timeline}>
                {["Scene", "References", "Clips", "Video"].map((item, index) => (
                  <div key={item} className={index === 2 ? styles.activeStep : ""}>
                    <span>{index + 1}</span>
                    {item}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className={styles.toolCard}>
            <span className={styles.toolIcon}><Film size={24} /></span>
            <strong>Create a video</strong>
            <p>Turn a script or idea into a cinematic video, clip by clip.</p>
            <a href="/studio" className={styles.toolArrow} aria-label="Open Create"><ArrowRight size={16} /></a>
          </div>
          <div className={styles.toolCard}>
            <span className={styles.toolIcon}><Sparkles size={24} /></span>
            <strong>Enhance a video</strong>
            <p>Upload footage and upscale it to sharper, higher quality.</p>
            <a href="/studio/video-enhance" className={styles.toolArrow} aria-label="Open Enhance"><ArrowRight size={16} /></a>
          </div>
          <div className={styles.toolCard}>
            <span className={styles.toolIcon}><FileText size={24} /></span>
            <strong>Turn video to text</strong>
            <p>Get a full transcript and scene description from any clip.</p>
            <a href="/studio/describe" className={styles.toolArrow} aria-label="Open Describe"><ArrowRight size={16} /></a>
          </div>
          <div className={styles.toolCard}>
            <span className={styles.toolIcon}><Sparkles size={24} /></span>
            <strong>Motion graphics</strong>
            <p>Make animated promos, explainers and product stories from a brief.</p>
            <a href="#motion-graphics" className={styles.toolArrow} aria-label="See motion graphics examples"><ArrowRight size={16} /></a>
          </div>
        </div>
      </section>

      <section className={styles.proofStrip} aria-label="Platform highlights">
        <span>
          <LockKeyhole size={17} /> Verify every clip before moving on
        </span>
        <span>
          <ImagePlus size={17} /> Reuse reference images across projects
        </span>
        <span>
          <Globe2 size={17} /> Nigeria first, built for the world
        </span>
      </section>

      <section className={styles.how} id="how-it-works">
        <div className={styles.sectionHeading} data-process-heading>
          <p className={styles.eyebrow}>
            <span /> How it works
          </p>
          <h2>
            Four tools, one workflow.
            <br />
            Upload, process, download.
          </h2>
          <p className={styles.sectionCopy}>
            Every tool follows the same pattern: bring your input, let the
            GPU handle the heavy lifting, and collect your result. No
            configuration, no prompt engineering.
          </p>
        </div>
        <LandingStepCards />
      </section>

      <section className={styles.feature}>
        <div className={styles.referenceWall}>
          <div
            className={`${styles.referencePhoto} ${styles.refOne}`}
            role="img"
            aria-label="Ada character reference"
          >
            <span>
              <small>Character</small>@Ada
            </span>
          </div>
          <div
            className={`${styles.referencePhoto} ${styles.refTwo}`}
            role="img"
            aria-label="Lagos at night location reference"
          >
            <span>
              <small>Location</small>@LagosNight
            </span>
          </div>
          <div
            className={`${styles.referencePhoto} ${styles.refThree}`}
            role="img"
            aria-label="Blue vintage car reference"
          >
            <span>
              <small>Object</small>@BlueCar
            </span>
          </div>
          <div className={styles.referenceFlow} aria-hidden="true">
            <ArrowRight size={17} />
          </div>
          <div
            className={`${styles.referencePhoto} ${styles.refResult}`}
            role="img"
            aria-label="Cinematic result showing Ada with the blue car in Lagos at night"
          >
            <span>
              <small>Generated frame</small>Cinematic result
            </span>
          </div>
        </div>
        <div className={styles.featureCopy}>
          <p className={styles.eyebrow}>
            <span /> Create tool — visual continuity
          </p>
          <h2>
            Upload once.
            <br />
            Keep every detail familiar.
          </h2>
          <p>
            Your account keeps a reusable image library. Add references to a
            project and mention <code>@Ada</code> or <code>@LagosNight</code>{" "}
            naturally inside your scene. The Create tool uses them to keep
            characters and locations consistent across every clip.
          </p>
          <div className={styles.continuityPromise}>
            <strong>No sudden skips. No unexplained changes.</strong>
            <span>
              You verify each clip before ClipWeave creates the next, giving
              every scene a clear visual starting point.
            </span>
          </div>
          <ul>
            <li>
              <Check size={16} /> Characters remain recognisable between clips
            </li>
            <li>
              <Check size={16} /> Locations and important objects stay
              consistent
            </li>
            <li>
              <Check size={16} /> Each approved ending guides the next clip,
              with no sudden jumps
            </li>
            <li>
              <Check size={16} /> Your approved clips cannot be accidentally
              rewritten
            </li>
          </ul>
        </div>
      </section>

      <LandingCapabilities />

      <section className={styles.motionShowcase} id="motion-graphics" aria-labelledby="motion-showcase-title">
        <div className={styles.examplesHeading}>
          <p className={styles.eyebrow}>
            <span /> Motion Graphics Studio
          </p>
          <h2 id="motion-showcase-title">Bring your idea to life in motion.</h2>
          <p>
            Explore animated promos made with ClipWeave. Describe what you want
            to make and ClipWeave will choose the right creation flow for your brief.
          </p>
        </div>
        <div className={styles.motionGrid}>
          <article className={styles.motionCard}>
            <video controls playsInline preload="none" poster="/landing/motion/charlies-gym.jpg" aria-label="Motion graphics showcase: Charlie's Gym">
              <source src="https://pub-ce43d268a61b4f31bd2ede37d9f2e129.r2.dev/videos/showcase/charlies-gym.mp4" type="video/mp4" />
              Your browser does not support HTML video.
            </video>
            <div className={styles.motionCardCopy}><h3>Charlie’s Gym</h3><p>Gym promotion</p></div>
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
        <a href="/studio" className={styles.motionCta}>Create a video <ArrowRight size={17} /></a>
      </section>

      <section className={styles.examples} id="examples" aria-labelledby="story-examples">
        <div className={styles.examplesHeading}>
          <p className={styles.eyebrow}>
            <span /> Made with Create
          </p>
          <h2 id="story-examples">See what people are building.</h2>
          <p>
            Explore finished stories built shot by shot with the Create tool — characters, locations, and objects that stay familiar throughout.
          </p>
        </div>

        <LandingExampleCarousel />
      </section>

      <section className={styles.why} aria-labelledby="why-choose-us">
        <div className={styles.whyHeading}>
          <p className={styles.eyebrow}>
            <span /> Why ClipWeave
          </p>
          <h2 id="why-choose-us">
            Video tools should work for you,
            <br /> not the other way around.
          </h2>
          <p>
            ClipWeave keeps the creative decisions in your hands — whether you are creating from scratch, enhancing footage, editing, or pulling a transcript.
          </p>
        </div>
        <LandingWhyCarousel paidGeneration={paidGeneration} />
      </section>

      <section className={styles.waitlistSection} id="waitlist">
        <div className={styles.waitlistIntro}>
          <p className={styles.eyebrow}>
            <span /> {paidGeneration ? "Private early access" : "Free to use"}
          </p>
          <h2>Start building with ClipWeave today.</h2>
          <p>
            {paidGeneration
              ? "Every ClipWeave account gets access to all four tools. Create a free account, top up your wallet, and start your first project."
              : "Create a free account to use all four tools and start your first project."}
          </p>
          {paidGeneration && <div className={styles.discount}>
            <strong>~{WAITLIST_OFFER_DISCOUNT_PERCENT}% off</strong>
            <span>for every account until November 1</span>
          </div>}
        </div>
        {paidGeneration ? <Waitlist /> : <LandingAuthButton className={styles.primary}>Create a free account</LandingAuthButton>}
      </section>

      <LandingFooter />
    </main>
  );
}
