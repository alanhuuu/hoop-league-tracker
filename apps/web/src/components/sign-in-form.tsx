"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { UserRound } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { normalizeUsername, usernameAccountIdentifier } from "@/lib/username";
import { Button } from "@/components/ui/liqui/button";

export function SignInForm({ savePlayerId }: { savePlayerId: number | null }) {
  const router = useRouter();
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({});
  const creating = mode === "sign-up";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const normalized = normalizeUsername(username);
    const errors: typeof fieldErrors = {};
    if (!username.trim()) errors.username = "Enter username.";
    else if (!normalized) errors.username = creating
      ? "Use 3–30 letters, numbers or underscores for your username."
      : "No account associated with this username.";
    if (!password) errors.password = "Enter your password.";
    else if (creating && password.length < 8) errors.password = "Password must be at least 8 characters.";
    else if (password.length > 128) errors.password = "Password must be no more than 128 characters.";
    setFieldErrors(errors);
    setError(null);
    if (errors.username || errors.password || !normalized) {
      const field = event.currentTarget.elements.namedItem(errors.username ? "username" : "password");
      if (field instanceof HTMLInputElement) field.focus();
      return;
    }
    setBusy(true);
    try {
      const result = creating
        ? await authClient.signUp.email({
          username: normalized,
          name: normalized,
          email: usernameAccountIdentifier(normalized),
          password,
        })
        : await authClient.signIn.username({ username: normalized, password });
      if (result.error) {
        if (result.error.status === 429) setError("Too many attempts. Wait a minute, then try again.");
        else if (!creating && result.error.code === "ACCOUNT_NOT_FOUND") setFieldErrors({ username: "No account associated with this username." });
        else if (!creating && result.error.code === "INCORRECT_PASSWORD") setFieldErrors({ password: "Incorrect password." });
        else if (creating && ["USERNAME_IS_ALREADY_TAKEN", "USER_ALREADY_EXISTS", "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL"].includes(result.error.code ?? "")) setFieldErrors({ username: "That username is already taken. Try another one." });
        else setError(creating ? "Couldn’t create your account. Please try again." : "Couldn’t sign in. Please try again.");
        setBusy(false);
        return;
      }
      setPassword("");
      router.replace(savePlayerId ? `/players?save=${savePlayerId}` : "/players");
    } catch {
      setError("Couldn’t connect. Check your connection and try again.");
      setBusy(false);
    }
  }

  return <section className="sign-in-panel" aria-labelledby="sign-in-title">
    <UserRound size={28} aria-hidden="true" />
    <h2 id="sign-in-title">{creating ? "Create account" : "Sign in"}</h2>
    <p>{creating ? "Choose a username and password to save your players." : "Sign in to access your saved players on any device."}</p>
    <form onSubmit={submit} noValidate>
      <label htmlFor="sign-in-username">Username</label>
      <input id="sign-in-username" name="username" type="text" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
        required minLength={3} maxLength={30} value={username} onChange={(event) => {
          setUsername(event.target.value);
          setFieldErrors((errors) => ({ ...errors, username: undefined }));
          setError(null);
        }} disabled={busy}
        aria-invalid={!!fieldErrors.username}
        aria-describedby={fieldErrors.username ? "username-error" : undefined} />
      {fieldErrors.username && <p id="username-error" role="alert" className="sign-in-field-error sign-in-error">{fieldErrors.username}</p>}
      <label htmlFor="sign-in-password">Password</label>
      <input id="sign-in-password" name="password" type="password" autoComplete={creating ? "new-password" : "current-password"}
        required minLength={8} maxLength={128} value={password} onChange={(event) => {
          setPassword(event.target.value);
          setFieldErrors((errors) => ({ ...errors, password: undefined }));
          setError(null);
        }} disabled={busy}
        aria-invalid={!!fieldErrors.password}
        aria-describedby={fieldErrors.password ? "password-error" : undefined} />
      {fieldErrors.password && <p id="password-error" role="alert" className="sign-in-field-error sign-in-error">{fieldErrors.password}</p>}
      {error && <p role="alert" className="sign-in-error">{error}</p>}
      <Button type="submit" variant="accent" disabled={busy || !username.trim() || !password}>
        {busy ? (creating ? "Creating account…" : "Signing in…") : (creating ? "Create account" : "Sign in")}
      </Button>
    </form>
    <button type="button" className="sign-in-text-action" disabled={busy} onClick={() => {
      setMode(creating ? "sign-in" : "sign-up");
      setPassword("");
      setError(null);
      setFieldErrors({});
    }}>{creating ? "Already have an account? Sign in" : "New here? Create account"}</button>
    <Link href="/players">Back to players</Link>
  </section>;
}
