import CustomerCsvImporter from "../../customers/components/CustomerCsvImporter.jsx";

export default function CustomerImportStep() {
  return (
    <div className="h-full overflow-y-auto p-5 sm:p-7">
      <div className="mx-auto max-w-6xl space-y-5">
        <h1 className="text-2xl font-semibold">Kontakte importieren</h1>
        <CustomerCsvImporter />
      </div>
    </div>
  );
}
