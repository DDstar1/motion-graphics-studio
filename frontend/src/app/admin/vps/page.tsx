import { AdminShell } from '@/components/admin-shell';
import { AdminVps } from '@/components/admin-vps';

export default function VpsPage() {
  return <AdminShell section="vps"><AdminVps /></AdminShell>;
}
