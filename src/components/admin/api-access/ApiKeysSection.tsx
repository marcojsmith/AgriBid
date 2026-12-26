import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

import { TextField } from "@/components/ds/TextField";
import { Button } from "@/components/ui/button";
import { formatSastDate } from "@/lib/dates";

import { CreateSecretDialog } from "./CreateSecretDialog";
import { RevokeDialog } from "./RevokeDialog";
import { RevokedRows, Section } from "./Section";
import { useSectionDialogs } from "./useSectionDialogs";

type ApiKey = FunctionReturnType<typeof api.apiKeys.listApiKeys>[number];

/** The same limit the server applies. */
const MAX_NAME_LENGTH = 80;

const COLUMNS = "lg:grid-cols-[minmax(0,1fr)_6.5rem_9rem_9rem_5rem]";

/**
 * The form for a new key; its value is shown once by the dialog.
 *
 * @param props - Component props
 * @param props.returnFocusRef - Focused on close
 * @param props.onClose - Called to close it
 * @returns The dialog
 */
function NewKeyDialog({
  returnFocusRef,
  onClose,
}: Pick<
  Parameters<typeof CreateSecretDialog>[0],
  "returnFocusRef" | "onClose"
>) {
  const createApiKey = useAction(api.apiKeys.createApiKey);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string>();

  return (
    <CreateSecretDialog
      title="New API key"
      createdTitle="API key created"
      submitLabel="Create key"
      returnFocusRef={returnFocusRef}
      onClose={onClose}
      create={() => {
        const trimmed = name.trim();
        setNameError(trimmed ? undefined : "Enter a name.");
        if (!trimmed) return null;
        return createApiKey({ name: trimmed }).then(({ key }) => key);
      }}
    >
      <TextField
        id="api-key-name"
        label="Name"
        hint="Who will use it"
        value={name}
        onChange={setName}
        error={nameError}
        maxLength={MAX_NAME_LENGTH}
        autoComplete="off"
      />
    </CreateSecretDialog>
  );
}

/**
 * The keys for the read API: the active ones, and the revoked ones folded
 * away. Keys are created and revoked here; a key's value is shown only once.
 *
 * @returns The section
 */
export function ApiKeysSection() {
  const keys = useQuery(api.apiKeys.listApiKeys);
  const revokeApiKey = useMutation(api.apiKeys.revokeApiKey);
  const dialogs = useSectionDialogs<ApiKey>();
  const { revoking } = dialogs;

  const active = keys?.filter((row) => row.revokedAt === null) ?? [];
  const revoked = keys?.filter((row) => row.revokedAt !== null) ?? [];

  return (
    <Section
      title="API keys"
      addLabel="New key"
      addRef={dialogs.addRef}
      onAdd={dialogs.openAdd}
      loading={keys === undefined}
    >
      {active.length === 0 ? (
        <p className="border-b border-border py-5 text-muted-foreground">
          No API keys.
        </p>
      ) : (
        <>
          <div
            aria-hidden="true"
            className={`hidden gap-x-4 border-b border-border py-2 text-meta font-semibold text-muted-foreground lg:grid ${COLUMNS}`}
          >
            <span>Name</span>
            <span>Key</span>
            <span>Created</span>
            <span>Last used</span>
          </div>
          <ul>
            {active.map((row) => (
              <li
                key={row.keyId}
                className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b border-border py-3 lg:min-h-14 lg:py-2.5 ${COLUMNS}`}
              >
                <span className="col-start-1 font-semibold break-words lg:col-start-auto">
                  {row.name}
                </span>
                <span className="num col-start-1 text-meta text-muted-foreground lg:col-start-auto">
                  {row.prefix}…
                </span>
                <span className="col-start-1 text-meta text-muted-foreground lg:col-start-auto">
                  <span className="lg:sr-only">Created </span>
                  {formatSastDate(row.createdAt)}
                </span>
                <span className="col-start-1 text-meta text-muted-foreground lg:col-start-auto">
                  {row.lastUsedAt === null ? (
                    "Never used"
                  ) : (
                    <>
                      <span className="lg:sr-only">Last used </span>
                      {formatSastDate(row.lastUsedAt)}
                    </>
                  )}
                </span>
                <Button
                  variant="ghost"
                  className="col-start-2 row-span-4 row-start-1 -mr-2 justify-self-end px-2 text-destructive hover:text-destructive lg:col-start-5 lg:row-span-1"
                  aria-label={`Revoke ${row.name}`}
                  onClick={(event) => {
                    dialogs.openRevoke(row, event.currentTarget);
                  }}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      <RevokedRows count={revoked.length}>
        {revoked.map((row) => (
          <li
            key={row.keyId}
            className="border-b border-border py-2.5 text-meta text-muted-foreground"
          >
            <span className="block text-body font-semibold break-words">
              {row.name}
            </span>
            {row.prefix}… · Revoked {formatSastDate(row.revokedAt ?? 0)}
          </li>
        ))}
      </RevokedRows>

      {dialogs.adding ? (
        <NewKeyDialog
          returnFocusRef={dialogs.addRef}
          onClose={dialogs.closeAdd}
        />
      ) : null}
      {revoking ? (
        <RevokeDialog
          title={`Revoke “${revoking.name}”?`}
          confirmLabel="Revoke key"
          doneMessage="Key revoked"
          revoke={() => revokeApiKey({ keyId: revoking.keyId })}
          returnFocusRef={dialogs.returnRef}
          onClose={dialogs.closeRevoke}
        >
          Requests with this key stop at once. This can&apos;t be undone.
        </RevokeDialog>
      ) : null}
    </Section>
  );
}
