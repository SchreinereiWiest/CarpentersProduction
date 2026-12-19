import { useState } from "react";
import { exceptionFromFinding } from "@Engine/contracts/project/preflight-exceptions.js";
import { secondaryClass } from "./preflight-ui.js";

export default function PreflightFindingConfirmation({ finding, released, busy, onDecision }) {
  const [reason, setReason] = useState("");
  const [confirmNewRelease, setConfirmNewRelease] = useState(false);
  const accepted = finding.severity === "exception";
  if (!accepted && !exceptionFromFinding(finding)) return null;

  return <form className="space-y-2" onSubmit={event => {
    event.preventDefault();
    onDecision({ action: accepted ? "revoke" : "accept", reason, confirmNewRelease });
  }}>
    {!accepted && <label className="block">
      Begründung (freiwillig)
      <textarea className="mt-1 block w-full rounded border border-gray-600 bg-gray-950 p-2 text-sm" rows={2}
        value={reason} onChange={event => setReason(event.target.value)} maxLength={500} disabled={busy} />
    </label>}
    {released && <label className="flex items-start gap-2 text-amber-200">
      <input type="checkbox" className="mt-1" checked={confirmNewRelease} disabled={busy}
        onChange={event => setConfirmNewRelease(event.target.checked)} />
      Ich bestätige, dass der neue Prüfstand erneut zur Fertigung freigegeben werden muss.
    </label>}
    <button className={secondaryClass} type="submit" disabled={busy || (released && !confirmNewRelease)}>
      {busy ? "Prüfstand wird aktualisiert …" : accepted ? "Akzeptanz zurücknehmen" : "Als akzeptabel anerkennen"}
    </button>
  </form>;
}
