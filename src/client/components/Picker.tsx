import { Check, ChevronDown } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

export interface PickerOption {
  id: string;
  label: string;
}

// An app-styled single-choice list (the browser's own <select> popup can't be themed and overflows narrow
// panels). Follows the listbox pattern: Enter, Space or the arrows open it; arrows, Home and End move;
// Enter or Space picks; Escape or Tab closes. The trigger is a select-only combobox (WAI-ARIA APG), the
// one pattern where aria-activedescendant is valid, so screen readers announce the option the arrows reach.
export function Picker({ label, options, value, onChange }: { label: string; options: PickerOption[]; value: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const base = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const selected = Math.max(
    0,
    options.findIndex((o) => o.id === value),
  );
  const current = options[selected];

  useEffect(() => {
    if (!open) return;
    setActive(selected);
    const away = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open, selected]);

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const pick = (i: number) => {
    const o = options[i];
    if (o) onChange(o.id);
    setOpen(false);
    btn.current?.focus();
  };

  const onKey = (e: KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === "ArrowDown") setActive((a) => Math.min(options.length - 1, a + 1));
    else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(options.length - 1);
    else if (e.key === "Enter" || e.key === " ") pick(active);
    else if (e.key === "Escape") {
      setOpen(false);
    } else if (e.key === "Tab") {
      setOpen(false);
      return;
    } else return;
    e.preventDefault();
  };

  return (
    <div className="field picker" ref={wrap}>
      <span className="picker-label" id={`${base}-l`}>
        {label}
      </span>
      <div
        ref={btn}
        role="combobox"
        tabIndex={0}
        className="picker-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${base}-l ${base}-v`}
        aria-activedescendant={open ? `${base}-${active}` : undefined}
        aria-controls={open ? `${base}-list` : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKey}
      >
        <span className="picker-value" id={`${base}-v`}>
          {current?.label ?? "Default"}
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </div>
      {open && (
        <div className="picker-list" role="listbox" tabIndex={-1} id={`${base}-list`} aria-labelledby={`${base}-l`} ref={list}>
          {options.map((o, i) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled on the combobox, which keeps focus while the list is open
            <div
              key={o.id || i}
              id={`${base}-${i}`}
              data-i={i}
              role="option"
              tabIndex={-1}
              aria-selected={i === selected}
              className={`picker-opt ${i === active ? "active" : ""} ${i === selected ? "selected" : ""}`}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(i)}
            >
              <span className="picker-value" title={o.label}>
                {o.label}
              </span>
              {i === selected && <Check size={16} aria-hidden="true" />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
