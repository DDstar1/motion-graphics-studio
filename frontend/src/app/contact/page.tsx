import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Mail, MessageCircle } from "lucide-react";
import LandingFooter from "@/components/landing-footer";
import LandingNav from "@/components/landing-nav";
import styles from "./contact.module.css";

const businessEmail = "support@clipweave.xyz";
const whatsappUrl = "https://wa.me/2348151725194";

export const metadata: Metadata = {
  title: "Contact ClipWeave",
  description: "Contact ClipWeave about creating story-driven AI videos.",
};

export default function ContactPage() {
  return (
    <div className={styles.page}>
      <LandingNav />
      <main>
        <section className={styles.content}>
        <div className={styles.copy}>
          <p className={styles.label}>Contact ClipWeave</p>
          <h1>Make the next story yours.</h1>
          <p>
            ClipWeave helps storytellers turn an idea, scene, or full script
            into cinematic clips they can review, shape, and merge into a
            finished video.
          </p>
          <p>
            Seen one of our story videos on Facebook or TikTok? This is the
            platform behind it. Create an account to start your own story, or
            contact us if you want help getting started.
          </p>
          <Link href="/studio" className={styles.primaryAction}>
            Open ClipWeave <ArrowUpRight size={17} />
          </Link>
        </div>

        <aside className={styles.contactPanel} aria-label="Contact options">
          <h2>Talk to us</h2>
          <p>For creator questions, collaborations, or help with your first story.</p>
          <a
            className={styles.contactAction}
            href={`mailto:${businessEmail}?subject=ClipWeave%20question`}
          >
            <Mail size={19} />
            <span><small>Business email</small>{businessEmail}</span>
            <ArrowUpRight size={17} />
          </a>
          <a
            className={styles.contactAction}
            href={whatsappUrl}
            target="_blank"
            rel="noreferrer"
          >
            <MessageCircle size={19} />
            <span><small>WhatsApp</small>Message ClipWeave</span>
            <ArrowUpRight size={17} />
          </a>
        </aside>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
