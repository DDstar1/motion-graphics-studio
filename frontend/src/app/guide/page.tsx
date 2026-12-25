import type { Metadata } from "next";
import { Film, Mic, BookOpen, Sparkles } from "lucide-react";
import LandingFooter from "@/components/landing-footer";
import LandingNav from "@/components/landing-nav";
import CopyGuideButton from "./copy-guide-button";
import CopyBlock from "./copy-block";
import StickyJumpBar from "./sticky-jump-bar";
import styles from "./guide.module.css";

export const metadata: Metadata = {
  title: "Prompt Guide — ClipWeave",
  description:
    "How to structure a story prompt for ClipWeave, choose the right project destination, and understand generation funding.",
};

const LIMITS = [
  { value: "50,000", label: "Max Story Chars", desc: "Total character count for the story script." },
  { value: "60", label: "Max Clips", desc: "The maximum number of distinct visual sequences." },
  { value: "9", label: "Reference Images", desc: "Upload characters or scene style photos." },
  { value: "11s", label: "Story Clip Duration", desc: "Up to 44 spoken syllables per clip across all speakers." },
];

export default function GuidePage() {
  return (
    <div className={styles.page}>
      <LandingNav />
      <main className={styles.main}>
        {/* ── Jump bar ── */}
        <StickyJumpBar />

        {/* ── Hero ── */}
        <section className={styles.hero}>
          <div className={styles.heroTop}>
            <div>
              <h1>How to write a ClipWeave story</h1>
              <p className={styles.intro}>
                Create cinematic, story-driven videos by writing rich,
                highly-detailed character prompts, scenes, and narration.
              </p>
            </div>
            <CopyGuideButton />
          </div>
          <p className={styles.introNote}>
            Choose <strong>Copy guide for AI</strong> and paste the guide into your
            AI chat along with your idea, excerpt or narration. Ask for one finished
            prompt in a copyable block. The AI should tell you which project type to
            open and which field to paste the block into.
          </p>
        </section>

        {/* ── Limits ── */}
        <section
          className={`${styles.limits} ${styles.sectionAnchor}`}
          id="limits"
        >
          <h2>General limits</h2>
          <div className={styles.limitsGrid}>
            {LIMITS.map((l) => (
              <div key={l.label} className={styles.limitCard}>
                <span className={styles.limitValue}>{l.value}</span>
                <span className={styles.limitLabel}>{l.label}</span>
                <span className={styles.limitDesc}>{l.desc}</span>
              </div>
            ))}
          </div>
        </section>

        {/* ── Generation costs ── */}
        <section
          className={`${styles.projectType} ${styles.sectionAnchor}`}
          id="generation-costs"
        >
          <div className={styles.typeHeader}>
            <span className={styles.badge}>Generation costs</span>
            <h2>How generation is funded</h2>
            <p>
              New users receive a ₦3,000 starting balance. Standard generation
              uses that balance to provision the GPU automatically, so users do
              not need to choose or rent a GPU before creating a clip plan.
            </p>
          </div>
          <ul>
            <li>The generation screen should show the estimated GPU cost before work starts.</li>
            <li>The balance is checked before provisioning and before each next clip in a full-story run.</li>
            <li>If the balance cannot cover the next clip, the story pauses safely and explains the amount needed to continue.</li>
            <li>Do not describe the normal flow as a queue or ask users to press “Rent a GPU”. Faster or higher-memory options can be introduced later as an advanced upgrade.</li>
          </ul>
        </section>

        {/* ── The Three Story Types ── */}
        <h2 className={styles.sectionHeading}>The Three Story Types</h2>
        <div className={styles.compareCards}>
          <a href="#original-idea" className={styles.compareCard}>
            <span className={styles.compareCardIcon}><Film size={26} /></span>
            <span className={styles.compareCardName}>Original Idea</span>
            <span className={styles.compareCardEngine}>create from scratch with natural script structure.</span>
            <p className={styles.compareCardDesc} />
          </a>
          <a href="#narration" className={styles.compareCard}>
            <span className={styles.compareCardIcon}><Mic size={26} /></span>
            <span className={styles.compareCardName}>Narration</span>
            <span className={styles.compareCardEngine}>convert essays and narratives to narrated visual slideshows.</span>
            <p className={styles.compareCardDesc} />
          </a>
          <a href="#book-scene" className={styles.compareCard}>
            <span className={styles.compareCardIcon}><BookOpen size={26} /></span>
            <span className={styles.compareCardName}>Book Scene</span>
            <span className={styles.compareCardEngine}>adapt natural book/script dialogue into cinematically timed footage.</span>
            <p className={styles.compareCardDesc} />
          </a>
          <a href="#motion-graphics" className={styles.compareCard}>
            <span className={styles.compareCardIcon}><Sparkles size={26} /></span>
            <span className={styles.compareCardName}>Motion Graphics</span>
            <span className={styles.compareCardEngine}>animated explainer videos, product ads, and brand promos with AI motion graphics.</span>
            <p className={styles.compareCardDesc} />
          </a>
        </div>

        {/* ── Original idea ── */}
        <section
          className={`${styles.projectType} ${styles.sectionAnchor}`}
          id="original-idea"
        >
          <div className={styles.typeHeader}>
            <span className={styles.badge}>Original idea</span>
            <h2>Original Idea</h2>
            <p>
              An original idea is a visual story where the AI model (MiniMax H3)
              generates both video and audio together. Characters speak on
              screen with lip sync. There is no separate narration track.
            </p>
          </div>

          <CopyBlock title="story-structure.prompt">{`CHARACTERS:
// Define your cast with natural visual details
Ada: @Ada is a 28-year-old Nigerian woman with natural braided hair, wearing a dark green coat, walking through a crowded market in Osaka.
VOICE AND SOUND: Natural cinemation code details
Ken: ken is a 32-year-old Japanese man with a casual jacket, walking in the background.

// Soundtrack and atmospheric voice cues
VOICE AND SOUND: Dramatic cinematic underscoring with busy street ambience. The narrator should speak with a warm, intimate tone.

// Narrative and environment details
SETTING: High-fidelity street view in Osaka, Japan, twilight with neon reflections.
Ada (to Ken): "Wait, are you saying the train is already gone?"

=== PART 1: THE ARRIVAL ===
SETTING: Osaka train station platform, evening rush hour, fluorescent lighting.
AMBIENCE AND MUSIC: Train announcements, crowd chatter, soft piano.

SCENE 1.1: Wide shot of Ada stepping off a bullet train, looking around with wonder.
DIALOGUE:
ADA (curious): "So this is where it all begins."

SCENE 1.2: Close-up of Ken waiting at the platform exit, checking his phone.
DIALOGUE:
KEN (casual): "You made it. I was starting to worry."

=== PART 2: THE WALK ===
...`}</CopyBlock>

          <h3>Key rules</h3>
          <ul>
            <li>
              Every character who appears must be described once in the
              CHARACTERS block at the top — age, appearance, clothing. Keep the
              description identical across all parts.
            </li>
            <li>
              Give each character a distinct voice description in VOICE AND
              SOUND. The model uses this to generate speech.
            </li>
            <li>
              Write <code>&quot;No narrator, no voice-over&quot;</code> unless
              you specifically want narration (use Narration project type for
              that).
            </li>
            <li>
              Dialogue must be in quotes with the speaker named and an emotion
              in parentheses.
            </li>
            <li>
              Describe what the camera sees. For a conversation, start with a
              steady angle that shows the speaker and listener together. Keep
              at most two main characters in frame at once.
            </li>
            <li>
              Plan each story clip for 11 seconds and cap its dialogue at 44
              spoken syllables total across all speakers. Count the words as
              they will be said, including numbers read aloud. Keep speaker
              labels, acting directions and scene descriptions outside the
              quoted dialogue.
            </li>
            <li>
              Leave room for pauses, reactions and physical actions by using
              fewer syllables when the scene needs them. If the dialogue
              exceeds 44 syllables, split it into consecutive clips at a
              sentence break or a change of speaker. Keep the original words
              and their order.
            </li>
          </ul>
        </section>

        {/* ── Narration ── */}
        <section
          className={`${styles.projectType} ${styles.sectionAnchor}`}
          id="narration"
        >
          <div className={styles.typeHeader}>
            <span className={styles.badge}>Narration</span>
            <h2>Narration</h2>
            <p>
              A narration project uses ElevenLabs to generate a spoken narration
              track separately, then the video is rendered to match it. The
              narrator&apos;s voice is not part of the video model — it is a
              separate audio layer.
            </p>
          </div>

          <CopyBlock title="narration-structure.prompt">{`VISUAL STYLE: Cinematic documentary style, warm natural lighting, handheld camera feel, 9:16 vertical frame.

NARRATOR VOICE: A warm, steady male voice with a slight West African accent. Calm and reflective.

---

The market wakes before the sun does. By four in the morning, the first traders are already laying out their goods on wooden tables slick with last night's rain.

Mama Bisi arrives at her corner stall carrying a basin of fresh tomatoes on her head. She has held this spot for twenty-two years. The younger traders call her "Iya Oja" — mother of the market.

Today is different. A government notice, stapled to the corrugated iron wall behind her, says the market will be demolished in thirty days. Mama Bisi reads it once, folds her arms, and turns back to her tomatoes.

"They have said this before," she tells the woman in the next stall. "And we are still here."

But this time, the bulldozers are already parked at the edge of the road.`}</CopyBlock>

          <h3>Key rules</h3>
          <ul>
            <li>
              Write naturally — prose paragraphs, not numbered parts. The
              Director splits it into narration beats.
            </li>
            <li>
              Describe the NARRATOR VOICE at the top. This is used to generate
              the ElevenLabs audio.
            </li>
            <li>
              Include VISUAL STYLE to guide the look of every clip.
            </li>
            <li>
              Quoted dialogue in the prose becomes character speech overlaid on
              the narration. Keep it short — the narrator carries the story.
            </li>
            <li>
              Reference images work the same way — mention{" "}
              <code>@CharacterName</code> in your prose where you want that
              reference used.
            </li>
          </ul>
        </section>

        {/* ── Book scene ── */}
        <section
          className={`${styles.projectType} ${styles.sectionAnchor}`}
          id="book-scene"
        >
          <div className={styles.typeHeader}>
            <span className={styles.badge}>Book scene</span>
            <h2>Book Scene</h2>
            <p>
              A book scene project is for adapting an existing written scene —
              from a novel, screenplay, or short story — into clips. Paste the
              source text and the Director will create a visual adaptation.
            </p>
          </div>

          <CopyBlock title="book-scene-structure.prompt">{`VISUAL STYLE: Warm-toned period drama, 1960s Lagos, golden hour lighting, shallow depth of field, 16:9 frame.

CHARACTERS (optional — add if the source text lacks visual detail):
- Okonkwo, a tall muscular Igbo man of about 40 with deep-set eyes and ritual scarification on his cheeks, wearing a white wrapper and coral beads.

---

[Paste your scene text here. The Director will break it into clips, identify characters, assign visual directions, and create the technical prompts.]`}</CopyBlock>

          <h3>Key rules</h3>
          <ul>
            <li>
              The source text does not need to be reformatted. Paste it as-is.
              If you outline the clips yourself, use the same 11-second
              duration and 44-syllable dialogue cap for each clip.
            </li>
            <li>
              Add a VISUAL STYLE block so the Director knows the intended look.
            </li>
            <li>
              Add a CHARACTERS block only if the source text does not give
              enough physical description for the model to maintain consistency.
            </li>
            <li>
              Reference images are especially useful here — upload images for
              key characters and locations to anchor the adaptation visually.
            </li>
          </ul>
        </section>

        {/* ── Motion Graphics ── */}
        <section
          className={`${styles.projectType} ${styles.sectionAnchor}`}
          id="motion-graphics"
        >
          <div className={styles.typeHeader}>
            <span className={styles.badge}>Motion Graphics</span>
            <h2>Motion Graphics Studio</h2>
            <p>
              Create animated explainer videos, product ads, and brand promos
              with AI-generated motion graphics. Write a brief, choose whether to include a voice-over,
              and ClipWeave generates a complete Remotion composition rendered
              in the cloud.
            </p>
          </div>

          <h3>How it works</h3>
          <ol>
            <li>
              <strong>Video timing</strong> — choose No voice-over and enter a
              duration of 1 to 300 seconds, or choose With voice-over to review
              the script and select a narrator.
            </li>
            <li>
              <strong>Review scenes</strong> — ClipWeave times each scene to
              your chosen duration or the spoken words. Leave music and sound
              effects off for a completely silent video without narration.
            </li>
            <li>
              <strong>Scene images</strong> (optional) — cinematic background
              images are generated for each scene using AI image generation.
              You can also upload your own reference images.
            </li>
            <li>
              <strong>Animated scene backgrounds</strong> (optional) — scene
              images can be turned into short ambient video clips via MiniMax on
              fal.ai, adding subtle camera motion and parallax to every scene.
            </li>
            <li>
              <strong>Background audio</strong> (optional) — ElevenLabs generates
              a background music track and per-scene sound effects to match the
              mood of the video.
            </li>
            <li>
              <strong>Source generation</strong> — an AI code model writes the
              full Remotion TypeScript source: kinetic typography, animated
              overlays, timed scene transitions, and audio layers.
            </li>
            <li>
              <strong>Cloud render</strong> — the composition is rendered on a
              dedicated GPU worker at 1080&times;1920, 30 fps, and delivered as
              an MP4.
            </li>
          </ol>

          <CopyBlock title="motion-graphics-brief.prompt">{`Write a 30-second explainer video for FreshBite, a meal-kit delivery app.

Tone: upbeat, modern, clean. Colours: fresh greens, warm oranges, white.

Narration:
Tired of figuring out what to cook every night? FreshBite delivers chef-curated
meal kits straight to your door. Fresh ingredients, simple recipes, zero waste.
Choose from over fifty meals each week — family favourites, quick lunches, and
date-night specials. Your first box ships free. Download FreshBite today.`}</CopyBlock>

          <h3>Tips</h3>
          <ul>
            <li>
              Keep narration under 2 minutes for the best results. Shorter
              scripts (15–60 s) render faster and cost less.
            </li>
            <li>
              Describe the visual style and colour palette in the brief — the AI
              planner uses it to guide every scene.
            </li>
            <li>
              Upload reference images (logos, product photos, brand assets) for
              the composition to incorporate them directly.
            </li>
            <li>
              Enable <strong>Animated scene backgrounds</strong> for cinematic
              video ads with moving backgrounds. Disable it for faster, cheaper
              renders with static imagery.
            </li>
            <li>
              Enable <strong>Background music &amp; SFX</strong> to add an
              AI-generated soundtrack. The music plays softly under the
              narration.
            </li>
            <li>
              Each render creates a new version — you can branch from any
              previous version to try different directions.
            </li>
          </ul>

          <h3>Pricing</h3>
          <p>
            Each motion graphics render costs a flat <strong>&#8358;700</strong>{" "}
            from your wallet. Scene image generation and background audio use
            your existing AI credits. Animated scene videos (MiniMax via fal.ai)
            cost approximately $0.025 per second of generated video.
          </p>
        </section>

        {/* ── References ── */}
        <section
          className={`${styles.projectType} ${styles.sectionAnchor}`}
          id="references"
        >
          <div className={styles.typeHeader}>
            <h2>Reference images</h2>
            <p>
              Use reference handles in scene descriptions to identify visible
              characters, locations, and important objects.
            </p>
          </div>

          <p>
            In the scene description, use the exact <code>@Name</code> for
            each attached image you want the shot to use. Name the visible
            listener as well as the speaker, and include the setting when it
            has a reference. Keep handles outside the spoken line.
          </p>
          <CopyBlock title="Scene prompt example">{`SCENE
A steady two-shot in @LagosNight keeps @Ada and @Tunde in view.
Ada turns toward Tunde. He listens as the street noise fades.
DIALOGUE: Ada (quietly): "I thought you had left."`}</CopyBlock>

          <div className={styles.refPills}>
            <span className={styles.refPill}>
              <span className={styles.refPillName}>@Ada</span>
              <span className={styles.refPillType}>Character</span>
            </span>
            <span className={styles.refPill}>
              <span className={styles.refPillName}>@LagosNight</span>
              <span className={styles.refPillType}>Location</span>
            </span>
            <span className={styles.refPill}>
              <span className={styles.refPillName}>@BlueCar</span>
              <span className={styles.refPillType}>Object</span>
            </span>
          </div>
        </section>

        {/* ── Tips ── */}
        <section
          className={`${styles.projectType} ${styles.sectionAnchor}`}
          id="tips"
        >
          <div className={styles.typeHeader}>
            <h2>Writing Tips</h2>
          </div>
          <ul>
            <li>
              <strong>Be specific about what the camera sees.</strong> &quot;A
              woman walks down a street&quot; is weaker than &quot;A young woman
              in a grey trench coat walks down a narrow alley lit by paper
              lanterns at dusk, camera tracking from behind.&quot;
            </li>
            <li>
              <strong>Keep character descriptions consistent.</strong> Write
              them once in the CHARACTERS block and do not change their
              appearance mid-story unless the plot requires it.
            </li>
            <li>
              <strong>Name emotions in dialogue.</strong> The model uses{" "}
              <code>(whispering)</code>, <code>(angry)</code>,{" "}
              <code>(tearful)</code> to shape the generated voice.
            </li>
            <li>
              <strong>Include ambient sound and music direction.</strong> Every
              clip gets an audio bed. Describing it in your story gives the
              Director better material.
            </li>
            <li>
              <strong>Use reference images for consistency.</strong> Faces,
              locations, and key objects stay more recognizable when anchored to
              a reference photo.
            </li>
          </ul>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
