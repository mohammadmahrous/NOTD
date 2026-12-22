import { useCallback, useEffect, useState } from "react";
import { api, ApiError, UNAUTHORIZED_EVENT } from "./api";
import ListScreen from "./ListScreen";
import Login from "./Login";
import Settings from "./Settings";
import { Toast } from "./ui";
import type { Reference } from "./types";

export default function App() {
  const [auth, setAuth] = useState<"checking" | "in" | "out">("checking");
  const [ref, setRef] = useState<Reference | null>(null);
  const [screen, setScreen] = useState<"list" | "settings">("list");

  const loadRef = useCallback(async () => {
    try {
      setRef(await api<Reference>("GET", "/api/reference"));
      setAuth("in");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setAuth("out");
      else throw e;
    }
  }, []);

  useEffect(() => {
    loadRef().catch(() => setAuth("out"));
    const out = () => setAuth("out");
    window.addEventListener(UNAUTHORIZED_EVENT, out);
    const stale = () => void loadRef().catch(() => {});
    window.addEventListener("todo:ref-stale", stale);
    return () => {
      window.removeEventListener(UNAUTHORIZED_EVENT, out);
      window.removeEventListener("todo:ref-stale", stale);
    };
  }, [loadRef]);

  if (auth === "checking") return null;
  if (auth === "out" || !ref) return <Login onDone={() => loadRef()} />;
  return (
    <>
      {screen === "list" ? (
        <ListScreen reference={ref} onSettings={() => setScreen("settings")} />
      ) : (
        <Settings reference={ref} reload={loadRef} onBack={() => setScreen("list")} />
      )}
      <Toast />
    </>
  );
}
