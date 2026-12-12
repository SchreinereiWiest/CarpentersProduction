import { useState } from "react";
import axios from "axios";

export default function InventoryReleaseForm({ material }) {
    const [quantity, setQuantity] = useState("");
    const [pending, setPending] = useState(false);
    const [feedback, setFeedback] = useState(null);
    const amount = Number(quantity);
    const valid = Number.isInteger(amount) && amount >= 1 && amount <= 999_999_999;
    const unit = material.kind === "edge" ? "Rollen" : "Stück";

    const release = async event => {
        event.preventDefault();
        if (pending || !valid) return;
        setPending(true);
        setFeedback(null);
        try {
            await axios.post(`/api/materials/${material.id}/release`, { quantity: amount });
            setQuantity("");
            setFeedback({ message: "Freigegeben" });
        } catch (error) {
            setFeedback({ error: true, message: error.response?.data?.error || "Freigabe fehlgeschlagen." });
        } finally {
            setPending(false);
        }
    };

    return (
        <form onSubmit={release} onClick={event => event.stopPropagation()}>
            <div className="flex items-center gap-2">
                <input type="number" min={1} max={999_999_999} step={1} value={quantity}
                    onChange={event => { setQuantity(event.target.value); setFeedback(null); }}
                    disabled={pending} placeholder={unit} aria-label={`Bestellmenge für ${material.name} in ${unit}`}
                    className="w-24 rounded-md border border-gray-600 bg-gray-900 px-2 py-1.5 text-sm" />
                <button type="submit" disabled={!valid || pending}
                    aria-label={`${material.name} zur Bestellung freigeben`} title="Zu freigegebenen Artikeln hinzufügen"
                    className="flex size-8 items-center justify-center rounded-md bg-blue-700 hover:bg-blue-600 disabled:opacity-40">
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-5">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M2 3h3l3 12h11l2-7h-5m-8 0h3m2-4v8m-4-4h8M9 20h.01M18 20h.01" />
                    </svg>
                </button>
            </div>
            {feedback && <span role={feedback.error ? "alert" : "status"} className={`mt-1 block text-xs ${feedback.error ? "text-red-300" : "text-green-300"}`}>{feedback.message}</span>}
        </form>
    );
}
