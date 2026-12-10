import { Outlet } from "react-router-dom";

import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";
import { RoleProtectedRoute } from "@/components/RoleProtectedRoute";

/**
 * Wrapper component for admin routes that provides:
 * - Role-based access control (admin role required)
 * - RouteErrorBoundary for per-route error isolation
 *
 * It does not render the admin shell. Each admin page renders `AdminLayout`
 * itself, once, because it supplies the page title and header actions. Never
 * wrap the outlet in `AdminLayout` here as well: that shows two menus and two
 * headings.
 *
 * @returns A React element wrapping the child route outlet
 */
export function AdminRoute() {
  return (
    <RoleProtectedRoute allowedRole="admin">
      <RouteErrorBoundary>
        <Outlet />
      </RouteErrorBoundary>
    </RoleProtectedRoute>
  );
}
