import { Link } from "react-router";

export function PageHeader({ title, backTo, backLabel, backState, description, status, actions, ...props }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3" {...props}>
      <div className="min-w-0">
        {backTo && <Link className="ui-link inline-flex min-h-9 items-center text-sm" to={backTo} state={backState}>← {backLabel}</Link>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="break-words text-2xl font-bold">{title}</h1>
          {status}
        </div>
        {description && <div className="mt-1 text-sm text-gray-400">{description}</div>}
      </div>
      {actions}
    </header>
  );
}

export function StatusIndicator({ tone = "neutral", children }) {
  return <span className="ui-status" data-tone={tone}>{children}</span>;
}

export function EmptyState({ children }) {
  return <p className="rounded-lg border border-dashed border-gray-700 p-5 text-center text-sm text-gray-400">{children}</p>;
}
