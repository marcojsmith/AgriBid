import { AdminLayout } from "@/components/admin/AdminLayout";
import { ApiKeysSection } from "@/components/admin/api-access/ApiKeysSection";
import { WebhooksSection } from "@/components/admin/api-access/WebhooksSection";

/**
 * Admin → System → API access: keys for the read API and webhook endpoints
 * (ADR 0053).
 *
 * @returns The page
 */
export default function AdminApiAccess() {
  return (
    <AdminLayout title="API access" compact>
      <div className="max-w-5xl space-y-7">
        <ApiKeysSection />
        <WebhooksSection />
      </div>
    </AdminLayout>
  );
}
