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
    category: "Brand promo",
    file: "charlies-gym",
    number: "01",
  },
  {
    name: "Tradologie",
    category: "Product story",
    file: "tradologie-promo",
    number: "02",
  },
  {
    name: "GlowUp Skincare",
    category: "Product launch",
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
            <i /> THE MOTION GRAPHICS STUDIO
          </span>
          <span>BIG IDEAS. IN MOTION.</span>
        </div>
        <div className={styles.heroGrid}>
          <div className={styles.heroCopy}>
            <h1 id="hero-title">
              Good ideas
              <br />
              deserve to
              <br />
              <span>move.</span>
              <span className={styles.asterisk} aria-hidden="true">
                ✷
              </span>
            </h1>
            <p>
              Turn a simple brief into a motion graphics video. Your story, your
              brand — brought to life with AI.
            </p>
            <div className={styles.actions}>
              <LandingAuthButton className={styles.primary}>
                Start creating <ArrowUpRight size={19} />
              </LandingAuthButton>
              <a className={styles.textLink} href="#examples">
                Explore the work <ArrowDown size={16} />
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
          <span>FROM FIRST THOUGHT TO FINAL FRAME</span>
          <span>
            SCROLL TO EXPLORE <ArrowDown size={13} />
          </span>
        </div>
      </section>
      <div
        className={styles.ticker}
        aria-label="Create brand films, product launches, social content and explainers"
      >
        <div>
          {[0, 1].map((n) => (
            <span key={n} aria-hidden={n === 1}>
              BRAND FILMS <b>✷</b> PRODUCT LAUNCHES <b>✷</b> SOCIAL CONTENT{" "}
              <b>✷</b> EXPLAINERS <b>✷</b>{" "}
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
          <span className={styles.label}>01 / IN THE WILD</span>
          <span className={styles.label}>MADE WITH WEAVEMOTION</span>
        </div>
        <div className={styles.sectionHeading}>
          <h2 id="work-title">
            Less imagining.
            <br />
            <span>More making.</span>
          </h2>
          <p>
            A gym. A marketplace. A skincare brand.
            <br />
            Different stories. One creative starting point.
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
            You bring the idea.
            <br />
            <span>We bring the motion.</span>
          </h2>
          <p>
            No blank timeline. No complicated tools.
            <br />
            Just a clear path from brief to video.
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
            <h3>Put it into words.</h3>
            <p>
              A product launch, a brand story, an explainer. Tell us what you
              have in mind.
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
            <h3>Make it feel like you.</h3>
            <p>
              Add your logo, product shots, and references. Give your video its
              own visual world.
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
            <h3>Review. Render. Repeat.</h3>
            <p>
              Review the scene plan, choose narration, and render a video ready
              to share.
            </p>
          </article>
        </div>
      </section>
      <section className={styles.finalCta} id="get-started">
        <span className={styles.label}>YOUR NEXT GREAT VIDEO STARTS HERE</span>
        <h2>
          Make something
          <br />
          <span>worth watching.</span>
          <Sparkles aria-hidden="true" />
        </h2>
        <div>
          <p>Start with an idea. See where it moves you.</p>
          <LandingAuthButton className={styles.primary}>
            Create a free account <ArrowRight size={18} />
          </LandingAuthButton>
        </div>
        <span className={styles.ctaNote}>
          3 free motion renders. A little room to play.
        </span>
      </section>
      <LandingFooter />
    </main>
  );
}
