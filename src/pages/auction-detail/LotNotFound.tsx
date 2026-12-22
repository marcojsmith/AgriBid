import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";

/**
 * The state for a lot that doesn't exist or isn't public.
 *
 * @returns The not-found message
 */
export function LotNotFound() {
  return (
    <div className="mx-auto max-w-lg space-y-4 py-24 text-center md:px-4">
      <h1 className="font-display text-2xl font-semibold">Lot not found</h1>
      <p className="text-muted-foreground">
        This lot may not exist or is not yet published.
      </p>
      <Button asChild variant="outline">
        <Link to="/auctions">See all sales</Link>
      </Button>
    </div>
  );
}
