'use client';

import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Activity, BarChart3, Menu, MicVocal, Server, ShieldCheck, X } from 'lucide-react';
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
    void (async () => {
      const session = await supabase?.auth.getSession();
      const token = session?.data.session?.access_token;
      const response = token ? await fetch('/api/admin/access', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }).catch(() => null) : null;
      if (active) setAccess(response?.status === 204 ? 'allowed' : 'denied');
    })();
    return () => { active = false; };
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
    <a className={section === 'analytics' ? styles.active : ''} href="/admin" onClick={() => setOpen(false)}><BarChart3 size={17} /> Analytics</a>
    <a className={section === 'operations' ? styles.active : ''} href="/admin/operations" onClick={() => setOpen(false)}><Activity size={17} /> Operational history</a>
    <a className={section === 'vps' ? styles.active : ''} href="/admin/vps" onClick={() => setOpen(false)}><Server size={17} /> VPS overview</a>
    <a className={section === 'environment' ? styles.active : ''} href="/admin/environment" onClick={() => setOpen(false)}><Server size={17} /> Environment</a>
    <a className={section === 'voices' ? styles.active : ''} href="/admin/voices" onClick={() => setOpen(false)}><MicVocal size={17} /> Voice library</a>
  </nav>;
  return <main className={styles.shell}>
    <header className={styles.mobileBar}><button type="button" onClick={() => setOpen(true)} aria-label="Open administration navigation" aria-expanded={open}><Menu size={21} /></button><a href="/admin"><ShieldCheck size={18} /> Weavemotion Admin</a></header>
    {open && <button type="button" className={styles.scrim} aria-label="Close administration navigation" onClick={() => setOpen(false)} />}
    <aside className={`${styles.sidebar}${open ? ` ${styles.open}` : ''}`} aria-label="Administration navigation">
      <div className={styles.sidebarTop}><a className={styles.brand} href="/admin"><span className={styles.brandMark}><ShieldCheck size={19} /></span><span>Weavemotion <b>Admin</b></span></a><button ref={closeButton} className={styles.close} type="button" onClick={() => setOpen(false)} aria-label="Close navigation"><X size={19} /></button></div>
      <p className={styles.workspace}>Workspace</p>
      {navigation}
      <a className={styles.studio} href="/studio">Return to Studio</a>
    </aside>
    <div className={styles.content}>{children}</div>
  </main>;
}
