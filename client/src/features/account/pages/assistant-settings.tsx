import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  getAssistants,
  postAssistantsApprove,
  deleteAssistantsById,
} from "@/client/sdk.gen";
import "@/lib/api/client-config";
import { Button } from "@/components/ui/button";

export function AssistantSettings({
  userId,
  request,
}: {
  userId: string;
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
  const [history, setHistory] = useState(scopes.includes("workouts:read"));
  const [profile, setProfile] = useState(scopes.includes("profile:read"));
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const authorize = useMutation({
    mutationFn: async (deny: boolean) => {
      const { data } = await postAssistantsApprove({
        headers,
        throwOnError: true,
        body: { request, history, profile, timezone, deny },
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
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">
        Connected assistants
      </h1>
      {query.isPending ? (
        <p role="status">Checking your connections…</p>
      ) : query.isError ? (
        <p role="alert">
          Couldn't check access.{" "}
          <Button
            variant="outline"
            onClick={() => query.refetch()}
          >
            Try again
          </Button>
        </p>
      ) : (
        <>
          {request ? (
            valid ? (
              <section className="space-y-4 rounded-lg border bg-card p-5">
                <h2 className="text-lg font-semibold">Connect {client}?</h2>
                <p className="break-all text-sm text-muted-foreground">
                  You'll return to {callback}. Approve only if you started this
                  request in that assistant.
                </p>
                <fieldset className="space-y-3">
                  <legend className="font-medium">Share for 30 days</legend>
                  {scopes.includes("workouts:read") && (
                    <label className="flex items-start gap-3">
                      <input
                        className="mt-1"
                        type="checkbox"
                        checked={history}
                        onChange={(e) => setHistory(e.target.checked)}
                      />
                      <span>
                        Workout history and progress{" "}
                        <span className="block text-sm text-muted-foreground">
                          Dates in {timezone}, exercises, sets, reps and
                          weights.
                        </span>
                      </span>
                    </label>
                  )}
                  {scopes.includes("profile:read") && (
                    <label className="flex items-start gap-3">
                      <input
                        className="mt-1"
                        type="checkbox"
                        checked={profile}
                        onChange={(e) => setProfile(e.target.checked)}
                      />
                      <span>
                        Training profile and synced goals{" "}
                        <span className="block text-sm text-muted-foreground">
                          Experience, location, duration, equipment, avoided
                          exercises and targets.
                        </span>
                      </span>
                    </label>
                  )}
                </fieldset>
                <p className="text-sm">
                  Read only. Notes, movement limitations and chat history stay
                  private. Disconnecting stops future access. Data already
                  shared may remain with the assistant.
                </p>
                {authorize.isError && (
                  <p role="alert">
                    Couldn't complete the connection. Restart from your
                    assistant.
                  </p>
                )}
                <div className="flex gap-3">
                  <Button
                    disabled={authorize.isPending || (!profile && !history)}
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
                FitTrack.
              </p>
              <code className="block break-all rounded-md bg-muted p-3">
                {query.data.endpoint}
              </code>
              <p className="text-sm text-muted-foreground">
                Available clients:{" "}
                {Object.keys(query.data.clients ?? {}).join(", ")}. Try asking
                “What changed in my training over the last four weeks?”
              </p>
            </section>
          ) : (
            <p>Assistant connections are not enabled on this server.</p>
          )}
          <h2 className="text-lg font-semibold">Access to your account</h2>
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
                    c.scope?.includes("profile:read") &&
                      "Training profile and synced goals",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="text-sm text-muted-foreground">
                  {c.pending
                    ? "Waiting for the assistant to connect"
                    : `Last access ${c.lastUsed ? new Date(c.lastUsed).toLocaleString() : "never"}`}{" "}
                  · Expires {c.expires && new Date(c.expires).toLocaleString()}
                </p>
                <Button
                  variant="outline"
                  disabled={revoke.isPending}
                  onClick={() => c.id && revoke.mutate(c.id)}
                >
                  Disconnect {c.client}
                </Button>
              </section>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">
              No assistants connected.
            </p>
          )}
          {revoke.isError && <p role="alert">Disconnect failed. Try again.</p>}
          <p className="text-sm text-muted-foreground">
            Disconnecting blocks new reads. It doesn't remove information
            already shared.
          </p>
        </>
      )}
    </main>
  );
}
