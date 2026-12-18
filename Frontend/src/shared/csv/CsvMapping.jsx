export default function CsvMapping({ fields, headers, mapping, onChange, previewRows, mappedPreview = false, derivedFields = [] }) {
  const selectedFields = fields.filter(field => mapping[field.id] || derivedFields.includes(field.id));
  return (
    <div className="space-y-4">
      <div className={`grid gap-3 ${mappedPreview ? "@sm:grid-cols-2 @2xl:grid-cols-3" : "sm:grid-cols-2 xl:grid-cols-3"}`}>
        {fields.map(field => (
          <label key={field.id} className="min-w-0 text-sm text-gray-300">
            <span className="mb-1.5 block">{field.label}{field.required ? " *" : ""}</span>
            <select value={mapping[field.id] || ""} onChange={event => onChange(field.id, event.target.value)}
              className="min-w-0 w-full rounded-lg border border-gray-600 bg-gray-950 px-3 py-2.5 text-white focus-visible:outline-2 focus-visible:outline-[var(--ui-accent)]">
              <option value="">Nicht übernehmen</option>
              {headers.map(header => <option key={header} value={header}>{header}</option>)}
            </select>
          </label>
        ))}
      </div>
      {selectedFields.length > 0 && previewRows.length > 0 && <>
        <div className="overflow-x-auto rounded-xl border border-gray-700">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-900 text-gray-300">
              <tr>{selectedFields.map(field => <th key={field.id} scope="col" className="px-3 py-2">{field.label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-700">
              {previewRows.slice(0, 5).map((row, index) => (
                <tr key={index}>{selectedFields.map(field => {
                  const value = row[mappedPreview ? field.id : mapping[field.id]];
                  return <td key={field.id} className="min-w-28 max-w-64 break-words px-3 py-2 text-gray-300">
                    {field.format ? field.format(value) : value || "–"}
                  </td>;
                })}</tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-gray-400">Vorschau der ersten {Math.min(5, previewRows.length)} Datenzeilen.</p>
      </>}
    </div>
  );
}
