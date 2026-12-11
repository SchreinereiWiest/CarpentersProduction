import { useState } from "react";
import { DOCUMENT_CHAPTERS } from "@EngineBrowser/project-pdf/documentPages.js";
import { getExposeTemplates } from "@EngineBrowser/project-pdf/exposeLayout.js";

const actionClass = "rounded border border-[#344651] px-1.5 py-1 text-[10px] text-[#c2d3df] hover:bg-[#263945] disabled:opacity-40";

export default function DocumentPageList({
  pages, sections, activeId, disabled, onSelect, onChapterChange, onPrintSelection, onTemplates, onReorder
}) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState({});
  const [selection, setSelection] = useState([]);
  const [dragId, setDragId] = useState(null);
  const search = query.trim().toLocaleLowerCase("de");
  const currentSelection = pages.filter(page => selection.includes(page.id));
  const commonTemplates = getExposeTemplates(currentSelection[0]).filter(([id]) =>
    currentSelection.every(page => getExposeTemplates(page).some(([candidate]) => candidate === id)));
  const chapters = Object.entries(DOCUMENT_CHAPTERS).filter(([chapter]) => pages.some(page => page.chapter === chapter));
  const groups = [];
  for (const page of pages) {
    if (search && !`${page.label} ${DOCUMENT_CHAPTERS[page.chapter]}`.toLocaleLowerCase("de").includes(search)) continue;
    if (groups.at(-1)?.chapter !== page.chapter) groups.push({ chapter: page.chapter, pages: [] });
    groups.at(-1).pages.push(page);
  }

  return (
    <div className="mt-3 space-y-3">
      <input type="search" aria-label="Seiten suchen" placeholder="Seiten suchen" value={query}
        onChange={event => setQuery(event.target.value)} className="w-full rounded border border-[#344651] bg-[#10181f] px-2 py-1.5 text-xs text-white" />
      {currentSelection.length > 0 && (
        <div className="space-y-2 rounded border border-[#344651] p-2 text-[10px] text-[#c2d3df]">
          <div className="flex items-center justify-between"><span>{currentSelection.length} markiert</span>
            <button type="button" className={actionClass} onClick={() => setSelection([])}>Aufheben</button>
          </div>
          <div className="flex gap-1">
            <button type="button" className={actionClass} disabled={disabled}
              onClick={() => onPrintSelection(currentSelection, true)}>Drucken</button>
            <button type="button" className={actionClass} disabled={disabled}
              onClick={() => onPrintSelection(currentSelection, false)}>Auslassen</button>
          </div>
          {commonTemplates.length > 0 && <select aria-label="Vorlage für markierte Seiten" value=""
            className={`${actionClass} w-full bg-[#10181f]`} disabled={disabled}
            onChange={event => onTemplates(currentSelection, event.target.value)}>
            <option value="" disabled>Vorlage zuweisen</option>
            {commonTemplates.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>}
        </div>
      )}
      <div className="space-y-2" aria-label="Kapitel und Seiten">
        {groups.map(({ chapter, pages: group }) => {
          const label = DOCUMENT_CHAPTERS[chapter];
          const all = pages.filter(page => page.chapter === chapter);
          const active = all.filter(page => page.enabled).length;
          const included = sections[chapter] !== false;
          return (
            <section key={group[0].id} className="rounded border border-[#2a3741]" aria-label={label}>
              <div className="flex items-center gap-1 px-1">
                <button type="button" aria-expanded={!collapsed[chapter]} className="flex min-w-0 flex-1 items-center gap-1 py-2 text-left text-[11px] font-semibold text-[#d3e1e9]"
                  onClick={() => setCollapsed(previous => ({ ...previous, [chapter]: !previous[chapter] }))}>
                  <span aria-hidden="true">{collapsed[chapter] ? "▸" : "▾"}</span><span className="truncate">{label}</span>
                  <span className="ml-auto shrink-0 text-[9px] text-[#9badb9]">{active}/{all.length}</span>
                </button>
                <input type="checkbox" aria-label={`Kapitel ${label} drucken`} checked={included} disabled={disabled}
                  onChange={event => onChapterChange(chapter, event.target.checked)} className="accent-[#5f9cc4]" />
              </div>
              {!collapsed[chapter] && (
                <div className="space-y-1 px-1 pb-1">
                  {all.length > 1 && <div className="flex flex-wrap gap-1">
                    <button type="button" className={actionClass} disabled={disabled}
                      onClick={() => onPrintSelection(all, true)}>Alle drucken</button>
                    <button type="button" className={actionClass} disabled={disabled}
                      onClick={() => onPrintSelection(all, false)}>Keine drucken</button>
                    <button type="button" className={actionClass} onClick={() => setSelection(previous => [...new Set([...previous, ...group.map(page => page.id)])])}>Alle markieren</button>
                    <button type="button" className={actionClass} onClick={() => setSelection(previous => previous.filter(id => !group.some(page => page.id === id)))}>Abwählen</button>
                  </div>}
                  {group.map(page => (
                    <div key={page.id} draggable={!disabled && !search && page.kind !== "contents"} className={`flex items-center gap-1 rounded px-1 ${activeId === page.id ? "bg-[#294656]" : ""}`}
                      onDragStart={event => { setDragId(page.id); event.dataTransfer?.setData("text/plain", page.id); }}
                      onDragOver={event => { if (!disabled && !search) event.preventDefault(); }}
                      onDrop={event => {
                        event.preventDefault();
                        if (!disabled && !search) onReorder(event.dataTransfer?.getData("text/plain") || dragId, page.id);
                        setDragId(null);
                      }}
                      onDragEnd={() => setDragId(null)}>
                      <input type="checkbox" aria-label={`${page.label} markieren`} checked={selection.includes(page.id)}
                        className="accent-[#5f9cc4]" onChange={event => {
                          const checked = event.target.checked;
                          setSelection(previous => checked ? [...previous, page.id] : previous.filter(id => id !== page.id));
                        }} />
                      <button type="button" className="min-w-0 flex-1 truncate py-2 text-left text-[10px] text-[#d3e1e9]"
                        aria-current={page.id === activeId ? "true" : undefined} onClick={() => onSelect(page.id)} title={page.label}>{page.label}</button>
                      <input type="checkbox" aria-label={`${page.label} drucken`} checked={page.enabled}
                        disabled={disabled || !included} className="accent-[#5f9cc4]" onChange={event => onPrintSelection([page], event.target.checked)} />
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
        {!groups.length && <p className="text-xs text-[#9badb9]">Keine Seiten gefunden.</p>}
        {search && chapters.some(([id]) => !groups.some(group => group.chapter === id)) && <button type="button" className={actionClass} onClick={() => setQuery("")}>Filter löschen</button>}
      </div>
    </div>
  );
}
