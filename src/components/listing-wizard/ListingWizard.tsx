import { useEffect, useRef } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { useMutation, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { toast } from "sonner";
import type { Id } from "convex/_generated/dataModel";

import { useAuthRedirect } from "@/hooks/useAuthRedirect";
import { useListingForm } from "@/hooks/listing-wizard/useListingForm";
import { normalizeListingImages } from "@/lib/normalize-images";
import { buildSpecArgs, pickImageAngles } from "@/lib/lotSpecs";
import { useErrorHandler } from "@/hooks/useErrorHandler";
import { Button } from "@/components/ui/button";
import { useListingWizard } from "@/hooks/listing-wizard/useListingWizard";

import type { ListingFormData, ListingImages } from "./types";
import { ListingWizardProvider } from "./context/ListingWizardContext";
import { StepIndicator } from "./StepIndicator";
import { WizardNavigation } from "./WizardNavigation";
import { STEPS } from "./constants";
import { explainSubmitError } from "./submitErrors";
import { GeneralInfoStep } from "./steps/GeneralInfoStep";
import { TechnicalSpecsStep } from "./steps/TechnicalSpecsStep";
import { ConditionChecklistStep } from "./steps/ConditionChecklistStep";
import { MediaGalleryStep } from "./steps/MediaGalleryStep";
import { PricingDurationStep } from "./steps/PricingDurationStep";
import { ReviewSubmitStep } from "./steps/ReviewSubmitStep";

/**
 * Builds the optional spec and photo-angle arguments for createLot / saveDraft.
 * Angles are limited to images that are still on the listing.
 *
 * @param formData - Current wizard form data
 * @param images - The normalized listing images being submitted
 * @returns Only the spec fields that have a value
 */
function buildSpecPayload(formData: ListingFormData, images: ListingImages) {
  const refs = [
    images.front,
    images.engine,
    images.cabin,
    images.rear,
    ...images.additional,
  ].filter((ref): ref is string => typeof ref === "string" && ref.length > 0);
  const imageAngles = pickImageAngles(formData.imageAngles, refs);
  return {
    ...buildSpecArgs(formData),
    ...(imageAngles && { imageAngles }),
  };
}

/**
 * Photo state for a lot opened from My listings: the lot's own photo refs
 * (never display URLs) plus the previews keyed the way the media step reads
 * them (slot id for the four slots, the ref for extra photos).
 *
 * @param draft - The lot as `sell.getMyDraft` returns it.
 * @param draft.images - The lot's photo refs by slot.
 * @param draft.imageAngles - Angle per photo ref.
 * @param draft.photos - Each photo's ref and URL.
 * @returns Form images, angles and previews.
 */
function photosFromDraft(draft: {
  images: Partial<Record<"front" | "engine" | "cabin" | "rear", string>> & {
    additional: string[];
  };
  imageAngles?: ListingFormData["imageAngles"];
  photos: { ref: string; url: string | null }[];
}) {
  const urls = new Map(draft.photos.map((photo) => [photo.ref, photo.url]));
  const urlOf = (ref: string | undefined) =>
    (ref ? urls.get(ref) : undefined) ?? undefined;
  const images = normalizeListingImages(draft.images);
  const previews: Record<string, string | undefined> = {
    front: urlOf(images.front),
    engine: urlOf(images.engine),
    cabin: urlOf(images.cabin),
    rear: urlOf(images.rear),
    ...Object.fromEntries(
      images.additional.map((ref) => [ref, urlOf(ref)] as const)
    ),
  };
  return { images, imageAngles: draft.imageAngles, previews };
}

/**
 * Inner component that renders the listing wizard content and handles form submission.
 * Consumes ListingWizardContext via useListingWizard, session state via useSession,
 * routing via useLocation/useNavigate, validation via useListingForm, and auction
 * creation via useMutation.
 *
 * @returns The wizard step UI based on currentStep or success/error states
 */
const ListingWizardContent = () => {
  const {
    formData,
    currentStep,
    setCurrentStep,
    setIsSubmitting,
    isSubmitting,
    isSuccess,
    setIsSuccess,
    resetForm,
    setDraftSaved,
    updateField,
    setFormData,
    setPreviews,
  } = useListingWizard();
  const navigate = useNavigate();

  const { ensureAuthenticated, isPending } = useAuthRedirect();
  const { getStepError } = useListingForm();

  const [searchParams] = useSearchParams();
  // Intentionally `||` not `??`: an empty "edit=" query param must also be treated as "not editing"
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- see comment above
  const editingLotId = searchParams.get("edit") || undefined;

  const createLot = useMutation(api.auctions.mutations.create.createLot);
  const saveDraft = useMutation(api.auctions.mutations.create.saveDraft);
  const submitForReview = useMutation(
    api.lots.mutations.lifecycle.submitLotForReview
  );
  const { handleError } = useErrorHandler({ reportToGitHub: true });

  // A lot opened from My listings: load its own photo refs. Until they are
  // in, saves leave the lot's photos alone (never shrink or empty them).
  const resumed = useQuery(
    api.sell.getMyDraft,
    editingLotId ? { lotId: editingLotId as Id<"lots"> } : "skip"
  );

  const initializedRef = useRef(false);
  const submissionStateRef = useRef(false);

  // Initialize form state on mount
  useEffect(() => {
    if (initializedRef.current) return;

    const savedDraft = localStorage.getItem("agribid_listing_draft");
    const savedStep = localStorage.getItem("agribid_listing_step");
    if (savedDraft) {
      try {
        const parsed = JSON.parse(
          savedDraft
        ) as unknown as Partial<ListingFormData>;
        const step = savedStep ? parseInt(savedStep, 10) : 0;
        resetForm(parsed, step);
      } catch (e) {
        const error = e instanceof Error ? e : new Error(String(e));
        console.error("Failed to parse saved draft", error);
        resetForm();
      }
    } else {
      resetForm();
    }
    initializedRef.current = true;
  }, [resetForm]);

  // Which lot's photos are in the form; read when saving, so a ref will do.
  const photosLoadedFor = useRef<string | null>(null);
  useEffect(() => {
    // After the wizard restored its own state (which has no photos yet).
    if (!initializedRef.current) return;
    if (!editingLotId || !resumed || photosLoadedFor.current === editingLotId) {
      return;
    }
    const loaded = photosFromDraft(resumed);
    setFormData((prev) => ({
      ...prev,
      images: loaded.images,
      ...(loaded.imageAngles && { imageAngles: loaded.imageAngles }),
    }));
    setPreviews((prev) => ({ ...prev, ...loaded.previews }));
    photosLoadedFor.current = editingLotId;
  }, [editingLotId, resumed, setFormData, setPreviews]);

  /**
   * The photo arguments to save: the wizard's photos once they are known,
   * otherwise only the spec fields (the lot keeps the photos it has).
   *
   * @param images - The normalized wizard photos.
   * @returns Photo, angle and spec arguments for saveDraft / createLot.
   */
  const photoArgs = (images: ListingImages) =>
    !editingLotId || photosLoadedFor.current === editingLotId
      ? { images, ...buildSpecPayload(formData, images) }
      : buildSpecArgs(formData);

  /**
   * Shows an expected refusal with where to fix it, instead of a generic
   * failure: opens the step, or links to Account → Seller details.
   *
   * @param error - The caught error.
   * @returns True when the error was explained.
   */
  const showFixableError = (error: unknown): boolean => {
    const help = explainSubmitError(error);
    if (!help) return false;
    if (help.step !== undefined) setCurrentStep(help.step);
    toast.error(
      help.message,
      help.inAccount
        ? {
            description: "Fix it in Account, Seller details, then send again.",
            action: {
              label: "Open Account",
              onClick: () => {
                void navigate("/account/seller");
              },
            },
          }
        : undefined
    );
    return true;
  };

  const handleSaveDraft = async () => {
    if (isSubmitting) return;

    if (!ensureAuthenticated("Please sign in to save your draft")) {
      return;
    }

    setIsSubmitting(true);
    try {
      const images = normalizeListingImages(formData.images);

      let id: string | undefined = undefined;

      // Only sync with server if we have a categoryId, otherwise just keep it local
      if (formData.categoryId) {
        id = await saveDraft({
          lotId: editingLotId ?? formData.lotId ?? undefined,
          title: formData.title,
          categoryId: formData.categoryId as Id<"equipmentCategories">,
          make: formData.make,
          model: formData.model,
          year: formData.year,
          operatingHours: formData.operatingHours,
          location: formData.location,
          province: formData.province,
          description: formData.description,
          startingPrice: formData.startingPrice,
          reservePrice: formData.reservePrice,
          durationDays: formData.durationDays,
          conditionChecklist: {
            engine: formData.conditionChecklist.engine ?? false,
            hydraulics: formData.conditionChecklist.hydraulics ?? false,
            tires: formData.conditionChecklist.tires ?? false,
            serviceHistory: formData.conditionChecklist.serviceHistory ?? false,
            notes: formData.conditionChecklist.notes,
          },
          startTime: formData.startTime,
          ...photoArgs(images),
        });
      }

      setDraftSaved(true);
      toast.success("Draft saved successfully!");

      // Update in-memory state with the new lotId if it was just created
      if (!formData.lotId && id) {
        updateField("lotId", id);
        // Also update localStorage immediately so subsequent saves use the ID
        const savedDraftJson = localStorage.getItem("agribid_listing_draft");
        const currentDraft = (
          savedDraftJson ? JSON.parse(savedDraftJson) : {}
        ) as Partial<ListingFormData>;

        localStorage.setItem(
          "agribid_listing_draft",
          JSON.stringify({ ...currentDraft, lotId: id })
        );
      }
    } catch (error) {
      console.error("Draft save failed", {
        error,
        step: "draft save",
        formState: { title: formData.title, make: formData.make },
      });
      if (!showFixableError(error)) {
        await handleError(error, "Failed to save draft");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  /**
   * Handles the final listing submission.
   * - Prevents double-submit via submissionState guard
   * - Validates all steps before submission
   * - Calls createLot or submitForReview mutation
   * - Updates submission state and navigates on success
   * - Shows error toast on failure
   *
   * @returns Promise that resolves when submission completes (success or failure)
   */
  const handleSubmit = async () => {
    if (isPending) {
      toast.info("Checking your session...");
      return;
    }
    if (!ensureAuthenticated("Please sign in to submit your listing")) {
      return;
    }

    // Validate all steps BEFORE checking submissionState to allow jumping to error step
    for (const [stepIndex] of STEPS.entries()) {
      const error = getStepError(stepIndex);
      if (error) {
        setCurrentStep(stepIndex);
        toast.error(error);
        return;
      }
    }

    if (submissionStateRef.current) return;
    submissionStateRef.current = true;
    setIsSubmitting(true);

    try {
      const images = normalizeListingImages(formData.images);

      const auctionData = {
        title: formData.title,
        categoryId: formData.categoryId as Id<"equipmentCategories">,
        make: formData.make,
        model: formData.model,
        year: formData.year,
        operatingHours: formData.operatingHours,
        location: formData.location,
        province: formData.province,
        description: formData.description,
        startingPrice: formData.startingPrice,
        reservePrice: formData.reservePrice,
        durationDays: formData.durationDays,
        conditionChecklist: {
          engine: formData.conditionChecklist.engine ?? false,
          hydraulics: formData.conditionChecklist.hydraulics ?? false,
          tires: formData.conditionChecklist.tires ?? false,
          serviceHistory: formData.conditionChecklist.serviceHistory ?? false,
          notes: formData.conditionChecklist.notes,
        },
        startTime: formData.startTime,
      };

      const finalLotId = editingLotId ?? formData.lotId;

      if (finalLotId) {
        // Persist local edits before publishing
        const savedId = await saveDraft({
          lotId: finalLotId,
          ...auctionData,
          ...photoArgs(images),
        });
        // Then submit it
        await submitForReview({
          lotId: savedId,
        });
      } else {
        // Create a new auction directly as pending_review
        await createLot({
          ...auctionData,
          images,
          ...buildSpecPayload(formData, images),
          isDraft: false,
        });
      }

      localStorage.removeItem("agribid_listing_draft");
      localStorage.removeItem("agribid_listing_step");
      setIsSuccess(true);
      toast.success("Listing submitted for review!");
    } catch (error) {
      console.error("Listing submission failed", {
        error,
        step: "listing submission",
        formState: { title: formData.title, make: formData.make },
      });
      if (!showFixableError(error)) {
        await handleError(error, "Submission failed");
      }
    } finally {
      setIsSubmitting(false);
      submissionStateRef.current = false;
    }
  };

  if (isSuccess) {
    return (
      <div className="bg-card border rounded-md p-12 text-center space-y-8 animate-in zoom-in duration-500">
        <div className="h-24 w-24 rounded-full bg-success/10 flex items-center justify-center mx-auto border-4 border-success/20">
          <CheckCircle2 className="h-12 w-12 text-success" />
        </div>
        <div className="space-y-3">
          <h2 className="text-4xl font-bold tracking-tight">
            Submission Received
          </h2>
          <p className="text-muted-foreground text-lg max-w-md mx-auto">
            Your machinery listing has been successfully submitted to our
            moderation queue.
          </p>
        </div>
        <div className="bg-muted/30 p-6 rounded-lg border border-dashed max-w-md mx-auto">
          <p className="text-xs font-semibold text-muted-foreground mb-4">
            What Happens Next?
          </p>
          <ul className="text-left space-y-4">
            <li className="flex gap-3 text-sm font-bold tracking-tight">
              <span className="h-5 w-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-[10px]">
                1
              </span>
              Technical Review (2-4 Hours)
            </li>
            <li className="flex gap-3 text-sm font-bold tracking-tight">
              <span className="h-5 w-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-[10px]">
                2
              </span>
              Valuation Confirmation
            </li>
            <li className="flex gap-3 text-sm font-bold tracking-tight">
              <span className="h-5 w-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-[10px]">
                3
              </span>
              Auction Goes Live
            </li>
          </ul>
        </div>
        <Button
          size="lg"
          className="h-14 px-12 rounded-lg font-semibold text-xl shadow-xl shadow-primary/20"
          asChild
        >
          <Link to="/">Return to Marketplace</Link>
        </Button>
      </div>
    );
  }

  const renderStep = () => {
    switch (currentStep) {
      case 0:
        return <GeneralInfoStep />;
      case 1:
        return <TechnicalSpecsStep />;
      case 2:
        return <ConditionChecklistStep />;
      case 3:
        return <MediaGalleryStep />;
      case 4:
        return <PricingDurationStep />;
      case 5:
        return <ReviewSubmitStep />;
      default:
        return null;
    }
  };

  return (
    <div className="space-y-8">
      <StepIndicator />
      <div className="bg-card border rounded-lg p-8 min-h-[450px]">
        {renderStep()}
      </div>
      <WizardNavigation
        onFinalSubmit={handleSubmit}
        onSaveDraft={handleSaveDraft}
      />
    </div>
  );
};

/**
 * Public entry point for the listing wizard feature.
 *
 * This component composes {@link ListingWizardProvider} and {@link ListingWizardContent}
 * to provide the complete listing creation flow. It accepts no props and returns a
 * JSX.Element that renders the provider with the wizard content.
 *
 * @returns A JSX.Element rendering the listing wizard provider and content
 */
export const ListingWizard = () => (
  <ListingWizardProvider>
    <ListingWizardContent />
  </ListingWizardProvider>
);
