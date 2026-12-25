/* eslint-disable @next/next/no-html-link-for-pages -- Shell navigation must work before client hydration. */
import styles from "./studio-loading-shell.module.css";

export default function StudioLoadingShell() {
  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar} aria-label="Studio navigation">
        <a className={styles.brand} href="/">Weavemotion</a>
        <nav>
          <a href="/studio">Projects</a>
          <a href="/studio/library">Reference library</a>
          <a href="/studio/voices">Voices</a>
          <a href="/studio/background-sounds">Background sounds</a>
        </nav>
      </aside>
      <main className={styles.main} aria-busy="true">
        <h1>Your studio.</h1>
        <p role="status">Loading your studio…</p>
        <div className={styles.cards} aria-hidden="true">
          <div /><div /><div />
        </div>
      </main>
    </div>
  );
}
