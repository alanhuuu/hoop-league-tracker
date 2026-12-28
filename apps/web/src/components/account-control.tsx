"use client";

import Link from "next/link";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { useSavedPlayers } from "@/components/saved-players-provider";

export function AccountControl() {
  const { user, sessionPending } = useSavedPlayers();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  if (sessionPending) return <span className="account-control" aria-label="Loading account">…</span>;
  if (!user) return <Link className="account-control" href="/sign-in">Sign in</Link>;
  return <div className="account-status">
    <span className="account-username" title={user.username ?? user.name}>{user.username ?? user.name}</span>
    <button className="account-control" type="button" disabled={busy} onClick={async () => {
      setBusy(true);
      setError(false);
      try { if ((await authClient.signOut()).error) setError(true); }
      catch { setError(true); }
      finally { setBusy(false); }
    }}>{busy ? "Signing out…" : "Sign out"}</button>
    {error && <span role="alert" className="account-error">Couldn’t sign out. Try again.</span>}
  </div>;
}
