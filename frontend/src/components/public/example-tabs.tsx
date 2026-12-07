"use client";

import { useId, useState, type ReactNode } from "react";

/** The same request in several forms (GraphQL, REST, curl): one shown at a time, the others a click away. */
export function ExampleTabs({ examples }: { examples: { label: string; content: ReactNode }[] }) {
  const [active, setActive] = useState(0);
  const id = useId();
  return (
    <div>
      <div role="tablist" aria-label="Request format" className="flex gap-1">
        {examples.map((e, i) => (
          <button key={e.label} type="button" role="tab" id={`${id}-tab-${i}`} aria-selected={i === active} aria-controls={`${id}-panel-${i}`}
            tabIndex={i === active ? 0 : -1} onClick={() => setActive(i)}
            onKeyDown={event => {
              if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
              const next = (active + (event.key === "ArrowRight" ? 1 : examples.length - 1)) % examples.length;
              setActive(next);
              document.getElementById(`${id}-tab-${next}`)?.focus();
            }}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring ${i === active ? "bg-foreground text-background" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}>
            {e.label}
          </button>
        ))}
      </div>
      {examples.map((e, i) => (
        <div key={e.label} role="tabpanel" id={`${id}-panel-${i}`} aria-labelledby={`${id}-tab-${i}`} hidden={i !== active}>{e.content}</div>
      ))}
    </div>
  );
}
