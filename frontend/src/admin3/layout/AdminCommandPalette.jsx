import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Icon } from "../../lib/icons.jsx";
import { hasOperationalCapability } from "../../lib/authz.js";
import { searchAdmin3Commands } from "../lib/admin3Nav.js";

export function AdminCommandPalette({ open, onClose, operationsSession, tr, onToggleTheme, onToggleLocale }) {
  const navigate = useNavigate();
  const inputRef = useRef(null);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [subjects, setSubjects] = useState([]);
  const loadedSubjectsRef = useRef(false);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setSelectedIndex(0);
      return;
    }
    window.setTimeout(() => inputRef.current?.focus(), 0);
    if (!loadedSubjectsRef.current && hasOperationalCapability(operationsSession, "content.view")) {
      loadedSubjectsRef.current = true;
      void import("../../api/adminControl.js")
        .then(({ adminControlApi }) => adminControlApi.contentSubjects({}))
        .then((res) => setSubjects(Array.isArray(res?.results) ? res.results : []))
        .catch(() => { loadedSubjectsRef.current = false; });
    }
  }, [open, operationsSession]);

  const items = useMemo(() => {
    const base = searchAdmin3Commands(query, operationsSession, subjects, tr);
    const utility = [
      { id: "util:theme", type: "action", icon: "moon", title: tr("toggleTheme"), subtitle: "Admin 3.0", run: onToggleTheme },
      { id: "util:lang", type: "action", icon: "globe", title: tr("switchLang"), subtitle: "AR / EN", run: onToggleLocale }
    ].filter((u) => !query.trim() || u.title.toLowerCase().includes(query.trim().toLowerCase()));
    return [...base, ...utility];
  }, [query, operationsSession, subjects, tr, onToggleTheme, onToggleLocale]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return undefined;
    const onEsc = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [open, onClose]);

  function execute(item) {
    if (!item) return;
    onClose();
    if (item.run) item.run();
    else if (item.to) navigate(item.to);
  }

  function handleKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((idx) => (items.length ? (idx + 1) % items.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((idx) => (items.length ? (idx - 1 + items.length) % items.length : 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      execute(items[selectedIndex]);
    }
  }

  if (!open) return null;

  return (
    <div className="a3-cmd-backdrop" role="presentation" onClick={onClose}>
      <div
        className="a3-cmd-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={tr("commandPaletteTrigger")}
      >
        <div className="a3-cmd-input-row">
          <Icon name="search" size={16} />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={tr("commandPalettePlaceholder")}
            aria-label={tr("commandPalettePlaceholder")}
          />
          <button type="button" className="a3-icon-btn" onClick={onClose} aria-label={tr("closeMenu")}>
            <Icon name="x" size={15} />
          </button>
        </div>

        <div className="a3-cmd-list" role="listbox">
          {items.length ? items.map((item, index) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={index === selectedIndex}
              className={`a3-cmd-item${index === selectedIndex ? " is-selected" : ""}`}
              onMouseEnter={() => setSelectedIndex(index)}
              onClick={() => execute(item)}
            >
              <span className="a3-cmd-item-main">
                <Icon name={item.icon} size={16} />
                <span className="a3-cmd-item-text">
                  <strong>{item.title}</strong>
                  <small>{item.subtitle}</small>
                </span>
              </span>
              <Icon name="chevron-right" size={14} />
            </button>
          )) : (
            <p style={{ padding: "18px 14px", margin: 0, color: "var(--a3-text-muted)", textAlign: "center" }}>
              {tr("commandPaletteEmpty")}
            </p>
          )}
        </div>

        <footer className="a3-cmd-footer">
          <span>{tr("commandPaletteHint")}</span>
          <span className="a3-kbd">ESC</span>
        </footer>
      </div>
    </div>
  );
}
