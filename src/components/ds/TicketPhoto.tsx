import { useEffect, useState } from "react";
import { useAuth } from "@clerk/clerk-react";
import { toast } from "sonner";
import type { Id } from "convex/_generated/dataModel";

import { Button } from "@/components/ui/button";
import { getConvexSiteUrl } from "@/lib/documentRoutes";
import { getErrorMessage } from "@/lib/utils";

/**
 * On-demand authenticated preview of the original ticket photo.
 * @param props - Component props.
 * @param props.id - Ticket whose photo is requested.
 * @returns The preview or a button to fetch it.
 */
export function TicketPhoto({ id }: { id: Id<"supportTickets"> }) {
  const { getToken } = useAuth();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );

  async function view() {
    setBusy(true);
    try {
      const token = await getToken({ template: "convex" });
      if (!token) throw new Error("Sign in again to view the photo.");
      const response = await fetch(
        `${getConvexSiteUrl()}/tickets/photo?${new URLSearchParams({ id })}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!response.ok) throw new Error("Couldn't open the photo.");
      setUrl(URL.createObjectURL(await response.blob()));
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return url ? (
    <img
      src={url}
      alt="Photo attached to the ticket"
      className="mt-2 max-h-72 max-w-full rounded-lg object-contain"
    />
  ) : (
    <Button variant="outline" size="touch" onClick={view} disabled={busy}>
      {busy ? "Loading photo…" : "View photo"}
    </Button>
  );
}
