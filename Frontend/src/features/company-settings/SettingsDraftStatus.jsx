export default function SettingsDraftStatus({ dirty, saving, onDiscard }) {
  if (!dirty && !saving) return null;
  return <div className="flex flex-wrap items-center gap-2">
    <span role="status" className={dirty && !saving ? "text-sm text-[var(--ui-warning)]" : "text-sm text-gray-400"}>
      {saving ? "Wird gespeichert …" : "Ungespeicherte Änderungen"}
    </span>
    {onDiscard && !saving && <button type="button" className="ui-button" onClick={onDiscard}>Verwerfen</button>}
  </div>;
}
