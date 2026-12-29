import axios from "axios";
import { useEffect, useState } from "react";

const filters = { all: "Alle", image: "Bilder", pdf: "Datenblätter", manual: "Anleitungen", cad: "CAD", link: "Links" };

export default function ShopArticleAttachments({ articleId, readOnly }) {
    const path = `/api/shop/articles/${articleId}/attachments`;
    const [items, setItems] = useState([]);
    const [filter, setFilter] = useState("all");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let active = true;
        axios.get(path).then(({ data }) => { if (active) setItems(data); })
            .catch(() => { if (active) setError("Anhänge konnten nicht geladen werden."); });
        return () => { active = false; };
    }, [path]);

    async function upload(event) {
        const [file] = event.currentTarget.files;
        event.currentTarget.value = "";
        if (!file) return;
        const body = new FormData();
        body.append("file", file);
        setError("");
        setBusy(true);
        try {
            const { data } = await axios.post(path, body);
            const item = data.fileEntry?.attachment ?? data;
            setItems(current => [...current.filter(entry => entry.id !== item.id), item]);
            setFilter("all");
        } catch (failure) {
            setError(failure.response?.data?.error || "Anhang konnte nicht gespeichert werden.");
        } finally { setBusy(false); }
    }

    async function remove(item) {
        setError("");
        setBusy(true);
        try {
            await axios.delete(`${path}/${item.id}`);
            setItems(current => current.filter(entry => entry.id !== item.id));
        } catch {
            setError("Anhang konnte nicht entfernt werden.");
        } finally { setBusy(false); }
    }

    const visible = items.filter(item => filter === "all" || item.type === filter);
    return (
        <section className="mt-6 space-y-3 border-t border-gray-700 pt-4" aria-label="Artikelanhänge">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">Anhänge</h3>
                <select aria-label="Anhangstyp" value={filter} onChange={event => setFilter(event.target.value)} className="rounded border border-gray-600 bg-gray-900 p-1 text-sm">
                    {Object.entries(filters).map(([type, label]) => <option value={type} key={type}>{label}</option>)}
                </select>
            </div>
            {visible.length === 0 && <p className="text-sm text-gray-400">Keine Anhänge in dieser Ansicht.</p>}
            {visible.map(item => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-gray-900 px-3 py-2 text-sm">
                    <div className="min-w-0">
                        <a className="break-all text-blue-300 underline" href={item.fileId ? `/api/files/content/${item.fileId}` : item.sourceUrl} target="_blank" rel="noopener noreferrer">
                            {item.displayName}
                        </a>
                        <p className="text-xs text-gray-400">{filters[item.type]} · {new Date(item.importedAt).toLocaleDateString("de-DE")}
                            {item.sourceDomain && <> · <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">{item.sourceDomain}</a></>}
                        </p>
                    </div>
                    {!readOnly && <button type="button" onClick={() => remove(item)} disabled={busy} className="text-red-300">Entfernen</button>}
                </div>
            ))}
            {!readOnly && (
                <label className="block text-sm">
                    <span className="mb-1 block">Datei hinzufügen</span>
                    <input type="file" onChange={upload} disabled={busy} accept=".jpg,.jpeg,.png,.gif,.webp,.pdf,.step,.stp,.dxf,.dwg,.iges,.igs,.skp,.ifc,.stl,.zip" className="block max-w-full" />
                </label>
            )}
            {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        </section>
    );
}
