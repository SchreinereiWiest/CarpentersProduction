export function TabletPanelButtons({ panels, items, children, inline = false }) {
    if (!panels.compact) return null;
    return <div className={`tablet-editor-controls${inline ? " tablet-editor-controls--inline" : ""}`} role="group" aria-label="Arbeitsfläche">
        {items.map(([name, label]) => <button key={name} type="button" className="ui-button"
            aria-controls={`${panels.id}-${name}`} aria-expanded={panels.active === name}
            onClick={() => panels.setActive(current => current === name ? null : name)}>{label}</button>)}
        {children}
    </div>;
}

export function TabletEditorPanel({ panels, name, children }) {
    const open = panels.compact && panels.active === name;
    return <div id={`${panels.id}-${name}`} className="tablet-editor-panel" data-position={name}
        data-open={open} onKeyDown={event => {
            if (open && event.key === "Escape" && !event.defaultPrevented) panels.setActive(null);
        }}>
        {children}
    </div>;
}
