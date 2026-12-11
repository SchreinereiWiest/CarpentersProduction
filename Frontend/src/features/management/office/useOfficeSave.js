import { useRef, useState } from "react";
import { officeApi, problem } from "./officeApi.js";

export function useOfficeSave(onSaved) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  async function save(method, path, data) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      onSaved(await officeApi(method, path, { data }));
    } catch (requestError) {
      setError(problem(requestError));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return { busy, error, save };
}
