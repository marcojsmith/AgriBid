import { type SubmitEvent, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useFileUpload } from "@/hooks/useFileUpload";
import { useNow } from "@/hooks/useNow";
import { formatSastInput, parseSastInput } from "@/lib/dates";
import { getErrorMessage } from "@/lib/utils";

/** Admin sale details and publication checklist returned by Convex. */
export type SaleBuilderData = NonNullable<
  FunctionReturnType<typeof api.auctions.queries.saleBuilder.getSaleBuilder>
>;

interface SaleFieldsProps {
  sale?: SaleBuilderData;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
}

/**
 * Inline sale form shared by the new-sale and builder screens.
 * @param props - Existing sale and save and dirty-state callbacks.
 * @returns The sale details form.
 */
export function SaleFields(props: SaleFieldsProps) {
  const { sale, busy, onBusyChange, onDirtyChange } = props;
  const create = useMutation(api.auctions.mutations.adminCrud.createAuction);
  const update = useMutation(api.auctions.mutations.adminCrud.updateAuction);
  const checkUpload = useAction(api.uploadChecks.checkUpload);
  const navigate = useNavigate();
  const { files, handleFileChange, uploadFiles, cleanupUploads, setFiles } =
    useFileUpload({
      maxFiles: 1,
      allowedTypes: ["image/png", "image/jpeg"],
    });
  const [buyerFeeEdit, setBuyerFeeEdit] = useState<string>();
  const [sellerFeeEdit, setSellerFeeEdit] = useState<string>();
  const buyerFee =
    sale?.defaultBuyerPremiumPct === undefined
      ? ""
      : (sale.defaultBuyerPremiumPct * 100).toFixed(2);
  const sellerFee =
    sale?.defaultSellerCommissionPct === undefined
      ? ""
      : (sale.defaultSellerCommissionPct * 100).toFixed(2);
  const [error, setError] = useState("");
  const now = useNow();
  const startLocked =
    !!sale &&
    (sale.status === "closed" ||
      (sale.status === "published" && sale.startTime <= now));
  const endLocked =
    !!sale &&
    (sale.status === "closed" ||
      (sale.status === "published" && sale.endTime <= now));

  const save = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const read = (name: string) => {
      const value = form.get(name);
      return typeof value === "string" ? value.trim() : "";
    };
    const title = read("title");
    const location = read("location");
    const opens = read("opens");
    const closes = read("closes");
    const startTime =
      sale && (startLocked || opens === formatSastInput(sale.startTime))
        ? sale.startTime
        : parseSastInput(opens);
    const endTime =
      sale && (endLocked || closes === formatSastInput(sale.endTime))
        ? sale.endTime
        : parseSastInput(closes);
    if (
      !title ||
      !location ||
      !Number.isFinite(startTime) ||
      !Number.isFinite(endTime) ||
      endTime <= startTime
    ) {
      setError(
        "Enter a sale name, location and closing time after the opening time."
      );
      return;
    }
    setError("");
    onBusyChange(true);
    let uploaded: string[] = [];
    try {
      if (files.length > 0) {
        uploaded = (await uploadFiles(files)) ?? [];
        if (uploaded.length === 0) return;
        // Also records it, so a banner later replaced is cleared after it
        // expires.
        const refusal = await checkUpload({
          storageId: uploaded[0] as Id<"_storage">,
          kind: "sale_banner",
        });
        if (refusal !== null) {
          await cleanupUploads(uploaded);
          setError(refusal);
          return;
        }
      }
      const payload = {
        title,
        location,
        startTime,
        endTime,
        description: read("description"),
        bannerImage: uploaded[0] as Id<"_storage"> | undefined,
      };
      if (sale) {
        await update({
          auctionId: sale._id,
          ...payload,
          ...(buyerFeeEdit !== undefined &&
            buyerFeeEdit !== buyerFee && {
              defaultBuyerPremiumPct:
                buyerFeeEdit === "" ? null : Number(buyerFeeEdit) / 100,
            }),
          ...(sellerFeeEdit !== undefined &&
            sellerFeeEdit !== sellerFee && {
              defaultSellerCommissionPct:
                sellerFeeEdit === "" ? null : Number(sellerFeeEdit) / 100,
            }),
        });
        setBuyerFeeEdit(undefined);
        setSellerFeeEdit(undefined);
        setFiles([]);
        onDirtyChange(false);
        toast.success(
          sale.status === "draft" ? "Draft saved" : "Sale changes saved"
        );
      } else {
        const id = await create({
          ...payload,
          ...(buyerFeeEdit && {
            defaultBuyerPremiumPct: Number(buyerFeeEdit) / 100,
          }),
          ...(sellerFeeEdit && {
            defaultSellerCommissionPct: Number(sellerFeeEdit) / 100,
          }),
        });
        toast.success("Draft created");
        void navigate(`/admin/auctions/${id}`, { replace: true });
      }
    } catch (err) {
      if (uploaded.length) await cleanupUploads(uploaded);
      setError(getErrorMessage(err, "Could not save the sale."));
    } finally {
      onBusyChange(false);
    }
  };

  return (
    <form
      id="sale-details"
      onSubmit={(event) => {
        void save(event);
      }}
      onChange={() => {
        onDirtyChange(true);
      }}
    >
      <fieldset disabled={busy} className="min-w-0">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="sale-title">Sale name</Label>
            <Input
              id="sale-title"
              name="title"
              defaultValue={sale?.title}
              required
              maxLength={160}
              className="h-11"
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="sale-location">Sale location</Label>
            <Input
              id="sale-location"
              name="location"
              defaultValue={sale?.location ?? ""}
              required
              maxLength={160}
              className="h-11"
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="sale-opens">Opens (SAST)</Label>
            <Input
              id="sale-opens"
              name="opens"
              type="datetime-local"
              defaultValue={sale ? formatSastInput(sale.startTime) : ""}
              readOnly={startLocked}
              required
              className="h-11 min-w-0 scheme-light dark:scheme-dark"
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="sale-closes">Closes (SAST)</Label>
            <Input
              id="sale-closes"
              name="closes"
              type="datetime-local"
              defaultValue={sale ? formatSastInput(sale.endTime) : ""}
              readOnly={endLocked}
              required
              className="h-11 min-w-0 scheme-light dark:scheme-dark"
            />
          </div>
        </div>
        <details className="mt-2">
          <summary className="w-fit cursor-pointer py-2 text-sm font-medium text-primary max-md:py-3">
            More sale settings
          </summary>
          <div className="grid gap-3 pt-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="sale-description">Description</Label>
              <Textarea
                id="sale-description"
                name="description"
                defaultValue={sale?.description}
                maxLength={4000}
                rows={2}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="sale-banner">Banner image</Label>
              <Input
                id="sale-banner"
                type="file"
                accept="image/png,image/jpeg"
                onChange={handleFileChange}
                className="h-11"
              />
              {files[0] && (
                <p className="text-sm text-muted-foreground">
                  {files[0].name}{" "}
                  <button
                    type="button"
                    className="min-h-11 underline"
                    onClick={() => {
                      setFiles([]);
                    }}
                  >
                    Remove selection
                  </button>
                </p>
              )}
              {sale?.bannerImageUrl && (
                <img
                  src={sale.bannerImageUrl}
                  alt="Current sale banner"
                  className="h-16 rounded-lg object-cover"
                />
              )}
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="sale-buyer-pct">Buyer premium (%)</Label>
              <Input
                id="sale-buyer-pct"
                name="buyerPct"
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={buyerFeeEdit ?? buyerFee}
                onChange={(event) => {
                  setBuyerFeeEdit(event.target.value);
                }}
                placeholder="Platform default"
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="sale-seller-pct">Seller commission (%)</Label>
              <Input
                id="sale-seller-pct"
                name="sellerPct"
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={sellerFeeEdit ?? sellerFee}
                onChange={(event) => {
                  setSellerFeeEdit(event.target.value);
                }}
                placeholder="Platform default"
              />
            </div>
          </div>
        </details>
      </fieldset>
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
