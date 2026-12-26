import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Check,
  Layers,
  Sparkles,
} from "lucide-react";
import LandingAuthButton from "@/components/landing-auth-button";
import LandingFooter from "@/components/landing-footer";
import LandingNav from "@/components/landing-nav";
import MotionHero from "@/components/motion-hero";
import styles from "./motion-home.module.css";

const projects = [
  {
    name: "Charlie’s Gym",
    category: "Promote an offer",
    file: "charlies-gym",
    number: "01",
  },
  {
    name: "Tradologie",
    category: "Explain your value",
    file: "tradologie-promo",
    number: "02",
  },
  {
    name: "GlowUp Skincare",
    category: "Build brand recognition",
    file: "glowup-skincare",
    number: "03",
  },
];

export default function Home() {
  return (
    <main className={styles.page}>
      <a className={styles.skip} href="#main-content">
        Skip to content
      </a>
      <LandingNav />
      <section
        className={styles.hero}
        id="main-content"
        aria-labelledby="hero-title"
      >
        <div className={styles.heroTop}>
          <span>
            <i /> MAKE YOUR BRAND HARD TO IGNORE
          </span>
          <span>MORE THAN ANOTHER POST.</span>
        </div>
        <div className={styles.heroGrid}>
          <div className={styles.heroCopy}>
            <h1 id="hero-title">
              Get your
              <br />
              brand
              <br />
              <span>noticed.</span>
            </h1>
            <p>
              Give people a reason to stop scrolling, understand your offer, and
              remember your name. Create branded videos for your next launch,
              campaign, or everyday marketing.
            </p>
            <div className={styles.actions}>
              <LandingAuthButton className={styles.primary}>
                Create my first video <ArrowUpRight size={19} />
              </LandingAuthButton>
              <a className={styles.textLink} href="#examples">
                See what’s possible <ArrowDown size={16} />
              </a>
            </div>
            <div className={styles.heroNote}>
              <Check size={13} /> Free to start <span>•</span> 3 free motion
              renders
            </div>
          </div>
          <MotionHero />
        </div>
        <div className={styles.heroBottom}>
          <span>TURN ATTENTION INTO A REASON TO CHOOSE YOU</span>
          <span>
            SCROLL TO EXPLORE <ArrowDown size={13} />
          </span>
        </div>
      </section>
      <div
        className={styles.ticker}
        aria-label="Get noticed, explain your offer, build recognition and give customers a next step"
      >
        <div>
          {[0, 1].map((n) => (
            <span key={n} aria-hidden={n === 1}>
              GET NOTICED <b>✷</b> EXPLAIN YOUR OFFER <b>✷</b> BUILD YOUR BRAND{" "}
              <b>✷</b> INVITE ACTION <b>✷</b>{" "}
            </span>
          ))}
        </div>
      </div>
      <section
        className={styles.work}
        id="examples"
        aria-labelledby="work-title"
      >
        <div className={styles.sectionTop}>
          <span className={styles.label}>01 / PUT YOUR MESSAGE TO WORK</span>
          <span className={styles.label}>MADE WITH WEAVEMOTION</span>
        </div>
        <div className={styles.sectionHeading}>
          <h2 id="work-title">
            Your business.
            <br />
            <span>A stronger story.</span>
          </h2>
          <p>
            Show why your offer matters.
            <br />
            Make your next promotion a reason to pay attention.
          </p>
        </div>
        <div className={styles.projects}>
          {projects.map((project) => (
            <article className={styles.project} key={project.file}>
              <div className={styles.projectMedia}>
                <video
                  controls
                  playsInline
                  preload="none"
                  poster={`/landing/motion/${project.file}.jpg`}
                  aria-label={`Motion graphics showcase: ${project.name}`}
                >
                  <source
                    src={`https://pub-ce43d268a61b4f31bd2ede37d9f2e129.r2.dev/videos/showcase/${project.file}.mp4`}
                    type="video/mp4"
                  />
                  Your browser does not support HTML video.
                </video>
              </div>
              <div className={styles.projectCaption}>
                <div>
                  <span>{project.category}</span>
                  <h3>{project.name}</h3>
                </div>
                <span className={styles.projectNumber}>/{project.number}</span>
              </div>
            </article>
          ))}
        </div>
      </section>
      <section
        className={styles.process}
        id="how-it-works"
        aria-labelledby="process-title"
      >
        <div className={styles.sectionTop}>
          <span className={styles.label}>02 / THE PROCESS</span>
          <Layers size={20} />
        </div>
        <div className={styles.sectionHeading}>
          <h2 id="process-title">
            From what you sell
            <br />
            <span>to why it matters.</span>
          </h2>
          <p>
            You know your business.
            <br />
            Bring that knowledge. We’ll help put it in motion.
          </p>
        </div>
        <div className={styles.steps}>
          <article>
            <span className={styles.stepNumber}>01</span>
            <div className={styles.briefArt} aria-hidden="true">
              <span>YOUR NEXT BIG THING</span>
              <p>
                A bold launch video for
                <br />
                my new coffee brand<span className={styles.cursor}>│</span>
              </p>
              <i>
                <Sparkles size={15} /> Make it happen <ArrowUpRight size={15} />
              </i>
            </div>
            <h3>Start with your goal.</h3>
            <p>
              Launching something new? Explaining a service? Tell us who you
              want to reach and what you want them to do.
            </p>
          </article>
          <article>
            <span className={styles.stepNumber}>02</span>
            <div className={styles.referenceArt} aria-hidden="true">
              <div>
                Aa<span>YOUR TYPE</span>
              </div>
              <div>
                ✷<span>YOUR BRAND</span>
              </div>
              <div>
                <i />
                <span>YOUR COLOURS</span>
              </div>
            </div>
            <h3>Be recognisably you.</h3>
            <p>
              Bring your logo, products, and brand colours, so your content
              builds recognition instead of blending into the feed.
            </p>
          </article>
          <article>
            <span className={styles.stepNumber}>03</span>
            <div className={styles.timelineArt} aria-hidden="true">
              <div>
                <span>01 / INTRO</span>
                <span>02 / THE STORY</span>
                <span>03 / OUTRO</span>
              </div>
              <i />
              <p>
                YOUR IDEA, FRAME BY FRAME <Check size={15} />
              </p>
            </div>
            <h3>Give them a next step.</h3>
            <p>
              Shape the message, review your scenes, and finish with a clear
              invitation to visit, enquire, book, or buy.
            </p>
          </article>
        </div>
      </section>
      <section className={styles.finalCta} id="get-started">
        <span className={styles.label}>
          YOUR BRAND HAS SOMETHING WORTH SAYING
        </span>
        <h2>
          Be the brand
          <br />
          <span>they remember.</span>
          <Sparkles aria-hidden="true" />
        </h2>
        <div>
          <p>
            Put your next offer in front of people with a video worth their
            attention.
          </p>
          <LandingAuthButton className={styles.primary}>
            Create a free account <ArrowRight size={18} />
          </LandingAuthButton>
        </div>
        <span className={styles.ctaNote}>
          Try your first campaign idea with 3 free motion renders.
        </span>
      </section>
      <LandingFooter />
    </main>
  );
}
