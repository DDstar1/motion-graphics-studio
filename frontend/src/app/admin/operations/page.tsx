import { AdminShell } from '@/components/admin-shell';
import { AdminOperationalHistory } from '@/components/admin-operational-history';

export default function AdminOperationsPage() {
  return <AdminShell section="operations"><AdminOperationalHistory /></AdminShell>;
}
