import { CheckCircle2 } from "lucide-react";

import { Banner } from "@/components/ds/Banner";
import { SoftPill } from "@/components/ds/SoftPill";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { InvoicingStatus, NumberingFields } from "@/lib/invoiceNumbering";

/** The business fields that are printed on an invoice. */
export interface SupplierValues {
  legalName: string;
  vatNo: string;
  streetAddress: string;
  addressLocality: string;
  postalCode: string;
}

/**
 * One labelled input with a hint.
 *
 * @param props - Component props
 * @param props.id - Input id
 * @param props.label - Label
 * @param props.value - Value
 * @param props.onChange - Change handler
 * @param props.hint - Muted help
 * @param props.disabled - Whether it is locked
 * @returns The field
 */
function Field({
  id,
  label,
  value,
  onChange,
  hint,
  disabled = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        className="h-11"
        value={value}
        disabled={disabled}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Business info → Tax invoices: whether invoices are issued, the supplier
 * details they print and the numbering. The page's Save writes all of it.
 *
 * @param props - Component props
 * @param props.status - Invoicing status, undefined while loading
 * @param props.values - The supplier fields
 * @param props.onChange - A setter per supplier field
 * @param props.numbering - The numbering inputs, null while loading
 * @param props.onNumberingChange - Called with the new numbering inputs
 * @returns The section
 */
export function TaxInvoiceSection({
  status,
  values,
  onChange,
  numbering,
  onNumberingChange,
}: {
  status: InvoicingStatus | undefined;
  values: SupplierValues;
  onChange: Record<keyof SupplierValues, (value: string) => void>;
  numbering: NumberingFields | null;
  onNumberingChange: (next: NumberingFields) => void;
}) {
  const supplierField = (
    key: keyof SupplierValues,
    id: string,
    label: string,
    hint?: string
  ) => (
    <Field
      id={id}
      label={label}
      value={values[key]}
      onChange={onChange[key]}
      hint={hint}
    />
  );
  const numberField = (
    key: keyof NumberingFields,
    id: string,
    label: string,
    locked: boolean | undefined,
    hint?: string
  ) =>
    numbering ? (
      <Field
        id={id}
        label={label}
        value={numbering[key]}
        disabled={locked}
        hint={hint}
        onChange={(value) => {
          onNumberingChange({ ...numbering, [key]: value });
        }}
      />
    ) : null;
  const invoiceLocked = status?.invoiceNumbering.locked;
  const creditLocked = status?.creditNoteNumbering.locked;

  return (
    <section aria-labelledby="tax-invoices-heading" className="mb-6">
      <h2
        id="tax-invoices-heading"
        className="font-display text-xl font-semibold"
      >
        Tax invoices
      </h2>
      <div className="mt-2 mb-4">
        {status === undefined ? null : status.enabled ? (
          <SoftPill tone="ok" icon={CheckCircle2}>
            On: invoices are issued
          </SoftPill>
        ) : (
          <Banner kind="warn" className="items-start">
            No tax invoices are being issued. Add the VAT number, legal name and
            address.
          </Banner>
        )}
      </div>
      <div className="grid gap-x-8 gap-y-3.5 md:grid-cols-2">
        <div className="space-y-3.5">
          {supplierField("legalName", "legal-name", "Registered legal name")}
          {supplierField(
            "vatNo",
            "vat-no",
            "VAT number",
            "10 digits, starts with 4"
          )}
          {supplierField("streetAddress", "street-address", "Street address")}
          {supplierField("addressLocality", "address-locality", "Town")}
          {supplierField(
            "postalCode",
            "postal-code",
            "Postal code",
            "Address is shared with the public footer"
          )}
        </div>
        <div className="space-y-3.5">
          {numberField(
            "invoicePrefix",
            "invoice-prefix",
            "Invoice prefix",
            invoiceLocked,
            invoiceLocked ? "Locked after the first invoice" : undefined
          )}
          {numberField(
            "invoiceNext",
            "invoice-next",
            "Next invoice number",
            invoiceLocked,
            invoiceLocked === false
              ? "Locked after the first invoice"
              : undefined
          )}
          {numberField(
            "creditPrefix",
            "credit-prefix",
            "Credit note prefix",
            creditLocked,
            creditLocked ? "Locked after the first credit note" : undefined
          )}
          {numberField(
            "creditNext",
            "credit-next",
            "Next credit note number",
            creditLocked
          )}
        </div>
      </div>
    </section>
  );
}
