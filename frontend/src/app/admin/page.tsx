import { AdminAudience } from '@/components/admin-audience';
import { AdminShell } from '@/components/admin-shell';

export default function AdminPage() {
  return <AdminShell section="analytics"><AdminAudience /></AdminShell>;
}
