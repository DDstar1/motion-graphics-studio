import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Mail, MessageCircle } from "lucide-react";
import LandingFooter from "@/components/landing-footer";
import LandingNav from "@/components/landing-nav";
import styles from "./contact.module.css";

const businessEmail = "support@weavemotion.xyz";
const whatsappUrl = "https://wa.me/2348151725194";

export const metadata: Metadata = {
  title: "Contact Weavemotion",
  description: "Contact Weavemotion about creating AI-powered motion graphics.",
};

export default function ContactPage() {
  return (
    <div className={styles.page}>
      <LandingNav />
      <main>
        <section className={styles.content}>
        <div className={styles.copy}>
          <p className={styles.label}>Contact Weavemotion</p>
          <h1>Bring your idea to motion.</h1>
          <p>
            Weavemotion turns a simple text brief into polished motion graphics
            — animated promos, explainers, and product stories, complete with
            narration and music.
          </p>
          <p>
            Create an account to start your first project, or
            contact us if you want help getting started.
          </p>
          <Link href="/studio" className={styles.primaryAction}>
            Open Weavemotion <ArrowUpRight size={17} />
          </Link>
        </div>

        <aside className={styles.contactPanel} aria-label="Contact options">
          <h2>Talk to us</h2>
          <p>For questions, collaborations, or help with your first project.</p>
          <a
            className={styles.contactAction}
            href={`mailto:${businessEmail}?subject=Weavemotion%20question`}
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
            <span><small>WhatsApp</small>Message Weavemotion</span>
            <ArrowUpRight size={17} />
          </a>
        </aside>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
