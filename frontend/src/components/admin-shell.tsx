'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { BarChart3, KeyRound, Menu, ShieldCheck, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import styles from './admin-shell.module.css';

// Matches Next.js's built-in 404 page, so the admin area looks like any
// address that does not exist.
function NotFound() {
  return <div style={{ fontFamily: 'system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif', height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
    <title>404: This page could not be found.</title>
    <div>
      <h1 style={{ display: 'inline-block', margin: '0 20px 0 0', padding: '0 23px 0 0', fontSize: 24, fontWeight: 500, verticalAlign: 'top', lineHeight: '49px', borderRight: '1px solid rgba(0,0,0,.3)' }}>404</h1>
      <div style={{ display: 'inline-block' }}><h2 style={{ fontSize: 14, fontWeight: 400, lineHeight: '49px', margin: 0 }}>This page could not be found.</h2></div>
    </div>
  </div>;
}

export function AdminShell({ children, section }: { children: ReactNode; section: 'analytics' | 'voices' | 'operations' | 'vps' | 'environment' }) {
  const [access, setAccess] = useState<'checking' | 'allowed' | 'denied'>('checking');
  useEffect(() => {
    let active = true;
    let sequence = 0;
    const check = async () => {
      const run = ++sequence;
      const session = await supabase?.auth.getSession();
      const token = session?.data.session?.access_token;
      const response = token ? await fetch('/api/admin/access', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }).catch(() => null) : null;
      if (active && run === sequence) setAccess(response?.status === 204 ? 'allowed' : 'denied');
    };
    void check();
    const auth = supabase?.auth.onAuthStateChange(() => { window.setTimeout(() => { void check(); }, 0); });
    return () => { active = false; auth?.data.subscription.unsubscribe(); };
  }, []);
  if (access === 'checking') return null;
  if (access === 'denied') return <NotFound />;
  return <AdminLayout section={section}>{children}</AdminLayout>;
}

function AdminLayout({ children, section }: { children: ReactNode; section: 'analytics' | 'voices' | 'operations' | 'vps' | 'environment' }) {
  const [open, setOpen] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);
  const navigation = <nav aria-label="Administration">
    <Link className={section === 'analytics' ? styles.active : ''} href="/admin" onClick={() => setOpen(false)}><BarChart3 size={17} /> People & activity</Link>
    <Link className={section === 'environment' ? styles.active : ''} href="/admin/environment" onClick={() => setOpen(false)}><KeyRound size={17} /> Website environment</Link>
  </nav>;
  return <main className={styles.shell}>
    <header className={styles.mobileBar}><button type="button" onClick={() => setOpen(true)} aria-label="Open administration navigation" aria-expanded={open}><Menu size={21} /></button><Link href="/admin"><ShieldCheck size={18} /> Weavemotion Admin</Link></header>
    {open && <button type="button" className={styles.scrim} aria-label="Close administration navigation" onClick={() => setOpen(false)} />}
    <aside className={`${styles.sidebar}${open ? ` ${styles.open}` : ''}`} aria-label="Administration navigation">
      <div className={styles.sidebarTop}><Link className={styles.brand} href="/admin"><span className={styles.brandMark}><ShieldCheck size={19} /></span><span>Weavemotion <b>Admin</b></span></Link><button ref={closeButton} className={styles.close} type="button" onClick={() => setOpen(false)} aria-label="Close navigation"><X size={19} /></button></div>
      <p className={styles.workspace}>Workspace</p>
      {navigation}
      <Link className={styles.studio} href="/studio">Return to Studio</Link>
    </aside>
    <div className={styles.content}>{children}</div>
  </main>;
}
