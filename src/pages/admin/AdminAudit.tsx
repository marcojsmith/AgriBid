import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";

import { AdminLayout } from "@/components/admin/AdminLayout";
import { AuditTab } from "@/components/admin/AuditTab";

/**
 * Renders the Audit log admin page.
 *
 * The signed-in admin's profile is read so their own rows show a name instead
 * of a raw id; other admins show a shortened id until the backend can name them.
 *
 * @returns The page's JSX element
 */
export default function AdminAudit() {
  const me = useQuery(api.users.getMyProfile);

  return (
    <AdminLayout
      title="Audit log"
      subtitle="Security, access and administrative actions"
    >
      <AuditTab currentAdmin={me ?? null} />
    </AdminLayout>
  );
}
