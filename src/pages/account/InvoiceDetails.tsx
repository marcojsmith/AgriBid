import { useState, type SyntheticEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "convex/_generated/api";

import { BackLink } from "@/components/ds/LotNav";
import { TextField } from "@/components/ds/TextField";
import { showToast } from "@/components/ds/showToast";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cleanVatNumber } from "@/lib/invoices";
import { getErrorMessage } from "@/lib/utils";

import { isValidPostalCode } from "../../../convex/lib/registrationValidators";

type Details = NonNullable<
  FunctionReturnType<typeof api.invoices.getMyInvoiceDetails>
>;
type Field = "name" | "streetAddress" | "town" | "postalCode" | "vatNumber";
type Errors = Partial<Record<Field, string>>;

/**
 * What stops the form being saved.
 *
 * @param values - The typed values
 * @param vatRequired - The user is marked VAT registered
 * @returns A message per wrong field
 */
function validate(values: Record<Field, string>, vatRequired: boolean): Errors {
  const errors: Errors = {};
  if (!values.name.trim()) errors.name = "Enter your registered name.";
  if (!values.streetAddress.trim()) {
    errors.streetAddress = "Enter your street address.";
  }
  if (!values.town.trim()) errors.town = "Enter your town.";
  if (!isValidPostalCode(values.postalCode.trim())) {
    errors.postalCode = "Enter a valid postal code.";
  }
  const vat = values.vatNumber.trim();
  if (vat === "") {
    if (vatRequired) errors.vatNumber = "Enter your VAT number.";
  } else if (cleanVatNumber(vat) === null) {
    errors.vatNumber = "A VAT number is 10 digits and starts with 4.";
  }
  return errors;
}

/**
 * The form, filled once from what is held.
 *
 * @param props - Component props
 * @param props.details - The held values
 * @param props.onSaved - Called after a save with the invoices issued
 * @returns The form
 */
function DetailsForm({
  details,
  onSaved,
}: {
  details: Details;
  onSaved: (issued: number) => void;
}) {
  const save = useMutation(api.invoices.saveMyInvoiceDetails);
  const [values, setValues] = useState<Record<Field, string>>({
    name: details.name,
    streetAddress: details.streetAddress,
    town: details.town,
    postalCode: details.postalCode,
    vatNumber: details.vatNumber,
  });
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  const field = (key: Field, label: string, autoComplete?: string) => (
    <TextField
      id={`invoice-${key}`}
      label={label}
      value={values[key]}
      onChange={(next) => {
        setValues((old) => ({ ...old, [key]: next }));
        setErrors((old) => ({ ...old, [key]: undefined }));
      }}
      error={errors[key]}
      autoComplete={autoComplete}
      maxLength={200}
    />
  );

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = validate(values, details.vatRegistered);
    setErrors(found);
    setFailure(undefined);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      const vat = values.vatNumber.trim();
      const { issued } = await save({
        name: values.name,
        streetAddress: values.streetAddress,
        town: values.town,
        postalCode: values.postalCode,
        ...(vat !== "" && { vatNumber: vat }),
      });
      onSaved(issued);
    } catch (err) {
      setFailure(
        getErrorMessage(err, "Couldn't save your details. Try again.")
      );
      setBusy(false);
    }
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      className="mt-4"
    >
      {field("name", "Registered name", "organization")}
      {field("streetAddress", "Street address", "street-address")}
      {field("town", "Town", "address-level2")}
      {field("postalCode", "Postal code", "postal-code")}
      {field(
        "vatNumber",
        details.vatRegistered
          ? "VAT number"
          : "VAT number (only if VAT registered)"
      )}
      {failure ? (
        <p role="alert" className="mb-3 text-sm font-semibold text-destructive">
          {failure}
        </p>
      ) : null}
      <Button type="submit" className="h-12 w-full" disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}

/**
 * Where Back and a save go: the page that sent the user here, if it is one of
 * ours.
 *
 * @param state - Router state
 * @returns The path and its label
 */
function returnTo(state: unknown): { to: string; label: string } {
  const back =
    typeof state === "object" && state !== null && "back" in state
      ? state.back
      : undefined;
  if (typeof back !== "string" || !back.startsWith("/dashboard/")) {
    return { to: "/account", label: "Account" };
  }
  if (back.startsWith("/dashboard/bids")) return { to: back, label: "My bids" };
  if (back.startsWith("/dashboard/invoices")) {
    return { to: back, label: "Invoice" };
  }
  return {
    to: back,
    label: back.endsWith("/sale") ? "Sale details" : "My listings",
  };
}

/**
 * The details printed on the user's own tax invoices
 * (`/account/invoice-details`, ADR 0068). Saving issues any invoice that was
 * waiting for them.
 *
 * @returns The page
 */
export default function InvoiceDetails() {
  const details = useQuery(api.invoices.getMyInvoiceDetails);
  const navigate = useNavigate();
  const location = useLocation();
  const back = returnTo(location.state);

  let body: ReactNode;
  if (details === undefined) {
    body = (
      <div role="status" aria-label="Loading" className="mt-4 space-y-3">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  } else if (details === null) {
    body = (
      <p className="mt-4 text-body">We couldn&apos;t load your details.</p>
    );
  } else {
    body = (
      <DetailsForm
        details={details}
        onSaved={(issued) => {
          showToast(
            issued === 0
              ? "Invoice details saved."
              : issued === 1
                ? "Saved. Your tax invoice is ready."
                : `Saved. ${String(issued)} tax invoices are ready.`
          );
          void navigate(back.to);
        }}
      />
    );
  }

  return (
    <div className="mx-auto max-w-form">
      <BackLink to={back.to}>{back.label}</BackLink>
      <h1 className="font-display text-title-lg leading-tight font-semibold">
        Invoice details
      </h1>
      <p className="mt-1 text-body">Needed on your tax invoice.</p>
      {body}
    </div>
  );
}
