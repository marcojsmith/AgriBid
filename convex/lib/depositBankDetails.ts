import { MAX_FINANCE_CONTACT_FIELD_LENGTH } from "../constants";

/** Account numbers accepted by the deposit bank details form. */
export const DEPOSIT_ACCOUNT_NUMBER_PATTERN = /^\d{6,16}$/;

/** South African bank branch codes. */
export const DEPOSIT_BRANCH_CODE_PATTERN = /^\d{6}$/;

/** The EFT account fields shared by registration deposits and lot payments. */
export interface DepositBankDetails {
  bank: string | null;
  accountName: string | null;
  accountNumber: string | null;
  branchCode: string | null;
}

/**
 * Checks that every EFT field is usable and trims valid legacy values.
 *
 * @param details - The current or proposed bank details
 * @returns The complete account, or null when it cannot be used
 */
export function usableDepositBankDetails(
  details: DepositBankDetails
): { [Field in keyof DepositBankDetails]: string } | null {
  const bank = details.bank?.trim() ?? "";
  const accountName = details.accountName?.trim() ?? "";
  const accountNumber = details.accountNumber?.trim() ?? "";
  const branchCode = details.branchCode?.trim() ?? "";
  if (
    bank === "" ||
    bank.length > MAX_FINANCE_CONTACT_FIELD_LENGTH ||
    accountName === "" ||
    accountName.length > MAX_FINANCE_CONTACT_FIELD_LENGTH ||
    !DEPOSIT_ACCOUNT_NUMBER_PATTERN.test(accountNumber) ||
    !DEPOSIT_BRANCH_CODE_PATTERN.test(branchCode)
  ) {
    return null;
  }
  return { bank, accountName, accountNumber, branchCode };
}
