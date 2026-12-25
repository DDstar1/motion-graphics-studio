import { AdminShell } from '@/components/admin-shell';
import { AdminVoices } from '@/components/admin-voices';
export default function AdminVoicesPage() { return <AdminShell section="voices"><AdminVoices legacyCreation={process.env.VOICE_PROVIDER === "qwen"} /></AdminShell>; }
