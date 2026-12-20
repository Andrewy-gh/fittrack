import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  getAssistants,
  putAssistantsByIdPermissions,
  postAssistantsApprove,
  deleteAssistantsById,
} from "@/client/sdk.gen";
import "@/lib/api/client-config";
import { Button } from "@/components/ui/button";

const permissions = [
  {
    scope: "workouts:read",
    label: "Workout history and progress",
    detail:
      "Your entire workout history, including dates, exercises, sets, reps and weights.",
  },
  {
    scope: "profile:read",
    label: "Training profile and synced goals",
    detail:
      "Goals, experience, training location, duration, equipment, avoided exercises and targets, including details saved from FitTrack chat.",
  },
  {
    scope: "drafts:create",
    label: "Create workout drafts",
    detail:
      "Send proposals to Workouts for your review. Only you can start, edit or log them. Drafts stay until you remove them, even after disconnecting.",
  },
];

function PermissionChoices({
  legend,
  available,
  selected,
  onChange,
  disabled,
}: {
  legend: string;
  available?: string[];
  selected: string[];
  onChange: (scopes: string[]) => void;
  disabled: boolean;
}) {
  return (
    <fieldset
      className="space-y-3"
      disabled={disabled}
    >
      <legend className="font-medium">{legend}</legend>
      {permissions.map(
        ({ scope, label, detail }) =>
          (!available || available.includes(scope)) && (
            <label
              key={scope}
              className="flex cursor-pointer items-start gap-3"
            >
              <input
                className="mt-0.5 size-[18px] shrink-0 cursor-pointer rounded accent-primary"
                type="checkbox"
                checked={selected.includes(scope)}
                onChange={(e) =>
                  onChange(
                    e.target.checked
                      ? [...selected, scope]
                      : selected.filter((value) => value !== scope),
                  )
                }
              />
              <span>
                {label}
                <span className="block text-sm text-muted-foreground">
                  {detail}
                </span>
              </span>
            </label>
          ),
      )}
    </fieldset>
  );
}

function ConnectionPermissions({
  id,
  client,
  scope,
  version,
  userId,
  refresh,
}: {
  id: string;
  client: string;
  scope: string;
  version: number;
  userId: string;
  refresh: () => Promise<void>;
}) {
  const [edit, setEdit] = useState<{
    version: number;
    selected: string[];
  } | null>(null);
  const save = useMutation({
    mutationFn: async (change: { expectedVersion: number; scope: string }) => {
      await putAssistantsByIdPermissions({
        headers: { "x-fittrack-expected-user": userId },
        path: { id },
        body: { client, ...change },
        throwOnError: true,
      });
    },
    onSettled: async () => {
      await refresh();
      setEdit(null);
    },
  });
  if (!edit)
    return (
      <>
        <Button
          variant="outline"
          onClick={() => {
            save.reset();
            setEdit({ version, selected: scope.split(" ") });
          }}
        >
          Manage permissions
        </Button>
        {save.isSuccess && (
          <p
            role="status"
            className="basis-full text-sm"
          >
            Permissions saved. Refresh the tool list in {client} if available.
            If tools are still missing, reconnect and select the same
            permissions.
          </p>
        )}
        {save.isError && (
          <p
            role="alert"
            className="basis-full text-sm"
          >
            Couldn't confirm the change. Review the current permissions before
            trying again.
          </p>
        )}
      </>
    );
  const stale = edit.version !== version;
  const next = permissions
    .map((p) => p.scope)
    .filter((value) => edit.selected.includes(value))
    .join(" ");
  return (
    <div className="w-full space-y-3 border-t pt-4">
      <PermissionChoices
        legend={`Permissions for this ${client} connection`}
        selected={edit.selected}
        onChange={(selected) => setEdit({ ...edit, selected })}
        disabled={save.isPending || stale}
      />
      {stale && !save.isPending ? (
        <p role="alert">
          Permissions changed elsewhere. Cancel and reopen to review them.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {next
            ? "This assistant can use the selected permissions on its next request. The expiration date stays the same."
            : "Keep at least one permission or disconnect to remove all access."}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={save.isPending || stale || !next || next === scope}
          onClick={() =>
            save.mutate({ expectedVersion: edit.version, scope: next })
          }
        >
          {save.isPending ? "Saving…" : "Save permissions"}
        </Button>
        <Button
          variant="outline"
          disabled={save.isPending}
          onClick={() => setEdit(null)}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function AssistantSettings({
  userId,
  accountLabel,
  request,
}: {
  userId: string;
  accountLabel?: string | null;
  request?: string;
}) {
  const headers = { "x-fittrack-expected-user": userId };
  const query = useQuery({
    queryKey: ["assistants", userId],
    // Approval happens in another tab or device. Refresh on return and
    // keep a visible access list current during the three-minute code lifetime.
    staleTime: 0,
    refetchInterval: request ? false : 30_000,
    queryFn: async ({ signal }) =>
      (await getAssistants({ headers, signal, throwOnError: true })).data,
  });
  const params = new URLSearchParams(request);
  const client = params.get("client_id") ?? "";
  const callback = params.get("redirect_uri");
  const valid = !!callback && query.data?.clients?.[client] === callback;
  const scopes = params.get("scope")?.split(" ") ?? [];
  const [selected, setSelected] = useState<string[]>([]);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const authorize = useMutation({
    mutationFn: async (deny: boolean) => {
      const { data } = await postAssistantsApprove({
        headers,
        throwOnError: true,
        body: {
          request,
          history: selected.includes("workouts:read"),
          profile: selected.includes("profile:read"),
          drafts: selected.includes("drafts:create"),
          timezone,
          deny,
        },
      });
      if (!data.url || !callback || !data.url.startsWith(callback + "?"))
        throw new Error("Unexpected callback");
      window.location.assign(data.url);
    },
  });
  const revoke = useMutation({
    mutationFn: async (id: string) => {
      await deleteAssistantsById({ headers, path: { id }, throwOnError: true });
    },
    onSuccess: async () => {
      await query.refetch();
    },
  });
  return (
    <main
      id="main-content"
      className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-6"
    >
      <h1 className="text-2xl font-semibold tracking-tight">
        Connected assistants
      </h1>
      <p className="break-words text-sm">
        {accountLabel ? (
          <>
            Signed in to FitTrack as <strong>{accountLabel}</strong>.{" "}
          </>
        ) : null}
        Check that this account has your workouts before connecting an
        assistant.
      </p>
      {query.isPending && <p role="status">Checking your connections…</p>}
      {query.isError && (
        <p role="alert">
          {query.data?.connections?.length
            ? "Couldn't refresh access. This list may be out of date."
            : "Couldn't check access."}{" "}
          <Button
            variant="outline"
            onClick={() => query.refetch()}
          >
            Try again
          </Button>
        </p>
      )}
      {query.data && (
        <>
          {query.isError ? null : request ? (
            valid ? (
              <section className="space-y-4 rounded-lg border bg-card p-5">
                <h2 className="text-lg font-semibold">Connect {client}?</h2>
                <p className="break-all text-sm text-muted-foreground">
                  You'll return to {callback}. Approve only if you started this
                  request in that assistant.
                </p>
                <PermissionChoices
                  legend="Choose what to share for 30 days"
                  selected={selected}
                  available={scopes}
                  onChange={setSelected}
                  disabled={authorize.isPending}
                />
                <p className="text-sm">
                  Workout dates use {timezone}. FitTrack excludes logged workout
                  notes, the movement limitations field and chat messages.
                  Disconnecting stops future requests. The assistant may keep
                  data already received.
                </p>
                {authorize.isError && (
                  <p role="alert">
                    Couldn't complete the connection. Restart from your
                    assistant.
                  </p>
                )}
                <div className="flex gap-3">
                  <Button
                    disabled={authorize.isPending || !selected.length}
                    onClick={() => authorize.mutate(false)}
                  >
                    Allow access
                  </Button>
                  <Button
                    variant="outline"
                    disabled={authorize.isPending}
                    onClick={() => authorize.mutate(true)}
                  >
                    Deny
                  </Button>
                </div>
              </section>
            ) : (
              <p role="alert">
                This connection request is invalid. Restart from your assistant.
              </p>
            )
          ) : query.data.endpoint ? (
            <section className="space-y-2">
              <p>
                Add this remote MCP server in your assistant and sign in to
                FitTrack. Manage access for each connection below.
              </p>
              <code className="block break-all rounded-md bg-muted p-3">
                {query.data.endpoint}
              </code>
              <p className="text-sm text-muted-foreground">
                Supported assistants:{" "}
                {Object.keys(query.data.clients ?? {}).join(", ")}. Try asking
                “What changed in my training over the last four weeks?”
              </p>
            </section>
          ) : (
            <p>Connected assistants aren't available right now.</p>
          )}
          <h2 className="text-lg font-semibold">
            Connections for this account
          </h2>
          {query.data.connections?.length ? (
            query.data.connections.map((c) => (
              <section
                className="space-y-2 rounded-lg border p-4"
                key={c.id}
              >
                <h3 className="font-medium">{c.client}</h3>
                <p>
                  {[
                    c.scope?.includes("workouts:read") && "Workouts",
                    c.scope?.includes("drafts:create") &&
                      "Create workout drafts",
                    c.scope?.includes("profile:read") &&
                      "Training profile and synced goals",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="text-sm text-muted-foreground">
                  {c.pending
                    ? "Waiting for the assistant to connect"
                    : `Last authenticated request: ${c.lastUsed ? new Date(c.lastUsed).toLocaleString() : "never"}`}{" "}
                  · Expires {c.expires && new Date(c.expires).toLocaleString()}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {!request &&
                    !query.isError &&
                    !c.pending &&
                    c.canManage &&
                    c.id &&
                    c.client &&
                    c.scope && (
                      <ConnectionPermissions
                        id={c.id}
                        client={c.client}
                        scope={c.scope}
                        version={c.permissionVersion}
                        userId={userId}
                        refresh={async () => {
                          await query.refetch();
                        }}
                      />
                    )}
                  <Button
                    variant="ghost"
                    disabled={revoke.isPending}
                    onClick={() => c.id && revoke.mutate(c.id)}
                  >
                    Disconnect {c.client}
                  </Button>
                </div>
              </section>
            ))
          ) : query.isError ? null : (
            <p className="text-sm text-muted-foreground">
              No assistants connected.
            </p>
          )}
          {revoke.isError && <p role="alert">Disconnect failed. Try again.</p>}
          <p className="text-sm text-muted-foreground">
            Disconnecting blocks new requests. It doesn't remove information
            already shared.
          </p>
        </>
      )}
    </main>
  );
}
