import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { useMutation, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { showToast } from "@/components/ds/showToast";
import { ResumeDraft } from "@/components/listing-wizard/ResumeDraft";
import { SellWizard } from "@/components/listing-wizard/SellWizard";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import { buildTitle } from "@/lib/seo";
import type { SellDraft } from "@/lib/sellForm";
import { getErrorMessage } from "@/lib/utils";

/** The listing the wizard has open. */
interface Session {
  /** "new" for a new listing, otherwise the lot id it was opened with. */
  key: string;
  initial: SellDraft | null;
  /** The lot, once it exists (a new listing gets one on its first save). */
  lotId: string | null;
}

/**
 * The Sell page (`/sell`, signed in).
 *
 * - `/sell` with a draft: Continue draft, Start a new listing or Delete.
 * - `/sell` with none, or `/sell?new=1`: a new listing. Its first save
 *   creates the lot and the URL becomes `/sell?edit=<id>`, so a reload resumes
 *   it (the open wizard is kept, not reloaded).
 * - `/sell?edit=<id>`: that draft or not-approved lot (My listings links
 *   here). A lot that can't be edited here (waiting for approval, live, or
 *   someone else's) shows a short note with a link back.
 *
 * @returns The page
 */
export default function Sell() {
  const [params, setParams] = useSearchParams();
  const editId = params.get("edit");
  const isNew = params.get("new") === "1";
  const [session, setSession] = useState<Session | null>(null);
  const settings = useQuery(api.sell.getSellSettings);
  const deleteDraft = useMutation(api.auctions.mutations.delete.deleteDraft);

  const wanted = isNew ? "new" : editId;
  // The open wizard stays open while the URL follows it (`new=1` becomes
  // `edit=<id>` after the first save; plain `/sell` opened a new listing).
  const sessionMatches =
    session !== null &&
    (session.key === wanted ||
      (editId !== null && session.lotId === editId) ||
      (wanted === null && session.key === "new"));
  const draft = useQuery(
    api.sell.getMyDraft,
    sessionMatches || isNew
      ? "skip"
      : editId
        ? { lotId: editId as Id<"lots"> }
        : {}
  );
  const [now] = useState(() => Date.now());

  // Open the wizard for the listing in the URL (once per listing).
  if (!sessionMatches) {
    if (isNew) {
      setSession({ key: "new", initial: null, lotId: null });
    } else if (editId && draft) {
      setSession({ key: editId, initial: draft, lotId: editId });
    } else if (!editId && draft === null) {
      setSession({ key: "new", initial: null, lotId: null });
    }
  }

  const onCreated = (lotId: string) => {
    setSession((s) => (s ? { ...s, lotId } : s));
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("new");
        next.set("edit", lotId);
        return next;
      },
      { replace: true }
    );
  };

  const page = (body: ReactNode) => (
    <>
      <Helmet>
        <title>{buildTitle("Sell equipment")}</title>
      </Helmet>
      {body}
    </>
  );

  if (settings === undefined) {
    return page(
      <div className="flex min-h-[40vh] items-center justify-center">
        <LoadingIndicator />
      </div>
    );
  }

  if (session && sessionMatches) {
    return page(
      <SellWizard
        key={session.key}
        initial={session.initial}
        settings={settings}
        onCreated={onCreated}
      />
    );
  }

  if (editId && draft === null) {
    return page(
      <div className="mx-auto max-w-[760px] py-6">
        <h1 className="mt-0 mb-2 font-display text-[26px] font-semibold">
          This listing can&apos;t be edited here
        </h1>
        <p className="mt-0 mb-4 text-[15px] text-muted-foreground">
          A listing waiting for approval must be withdrawn first. Live and sold
          lots can&apos;t be changed.
        </p>
        <Button asChild variant="outline" className="w-full">
          <Link to="/dashboard/listings">My listings</Link>
        </Button>
      </div>
    );
  }

  if (!editId && draft) {
    return page(
      <ResumeDraft
        draft={draft}
        settings={settings}
        now={now}
        onContinue={() => {
          setSession({ key: draft.lotId, initial: draft, lotId: draft.lotId });
          setParams({ edit: draft.lotId });
        }}
        onNew={() => {
          setParams({ new: "1" });
        }}
        onDelete={async () => {
          try {
            await deleteDraft({ lotId: draft.lotId });
            showToast("Draft deleted.");
          } catch (error) {
            showToast(
              getErrorMessage(error, "Couldn't delete the draft."),
              "error"
            );
          }
        }}
      />
    );
  }

  return page(
    <div className="flex min-h-[40vh] items-center justify-center">
      <LoadingIndicator />
    </div>
  );
}
