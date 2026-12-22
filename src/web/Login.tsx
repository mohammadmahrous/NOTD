import { useState, type FormEvent } from "react";
import { api } from "./api";
import { Button, errMsg, inputClass } from "./ui";

export default function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("POST", "/login", { password });
      onDone();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mx-auto flex min-h-dvh max-w-xs flex-col justify-center gap-3 p-6">
      <input type="password" autoFocus autoComplete="current-password" placeholder="Password" aria-label="Password"
        value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <Button kind="primary" type="submit" disabled={busy || !password}>Sign in</Button>
    </form>
  );
}
