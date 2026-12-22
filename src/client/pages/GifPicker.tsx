import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type GifPick, giphyUrl, parseGiphy } from "../room/giphy";

type Status = "loading" | "ready" | "empty" | "busy" | "error";

// GIPHY's free key allows 100 searches an hour for everyone together, so typing waits a moment before
// searching and nothing is searched for one-letter words.
export function GifPicker({ apiKey, onPick, onClose }: { apiKey: string; onPick: (g: GifPick) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<GifPick[]>([]);
  const [status, setStatus] = useState<Status>("loading");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  useEffect(() => {
    const term = q.trim();
    if (term.length === 1) return;
    const ctl = new AbortController();
    const t = window.setTimeout(
      () => {
        setStatus("loading");
        fetch(giphyUrl(apiKey, term), { signal: ctl.signal, referrerPolicy: "no-referrer" })
          .then(async (r) => {
            if (r.status === 429) return setStatus("busy");
            if (!r.ok) return setStatus("error");
            const list = parseGiphy(await r.json());
            setItems(list);
            setStatus(list.length ? "ready" : "empty");
          })
          .catch((e) => e?.name !== "AbortError" && setStatus("error"));
      },
      term ? 550 : 0,
    );
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, apiKey]);

  return (
    <div className="gif-picker" role="dialog" aria-label="Send a GIF">
      <div className="gif-top">
        <label className="search">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Search GIFs</span>
          <input
            ref={input}
            className="input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder="Search GIPHY"
            maxLength={50}
            autoComplete="off"
          />
        </label>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close GIFs">
          <X className="icon" />
        </button>
      </div>
      <div className="gif-grid" aria-busy={status === "loading"}>
        {status === "busy" && <p className="small muted gif-note">GIF search is busy for a few minutes. Try again soon.</p>}
        {status === "error" && <p className="small muted gif-note">Couldn't load GIFs. Check your connection.</p>}
        {status === "empty" && <p className="small muted gif-note">No GIFs for that. Try another word.</p>}
        {status === "loading" && items.length === 0 && <p className="small muted gif-note">Loading...</p>}
        {(status === "ready" || status === "loading") && items.length > 0 && (
          <div className="gif-cols">
            {[0, 1].map((col) => (
              <div className="gif-col" key={col}>
                {items
                  .filter((_, i) => i % 2 === col)
                  .map((g) => (
                    <button type="button" key={g.id || g.thumb.url} className="gif-item" onClick={() => onPick(g)} title={g.title} aria-label={`Send ${g.title}`}>
                      <img src={g.thumb.url} width={g.thumb.w} height={g.thumb.h} alt="" loading="lazy" referrerPolicy="no-referrer" />
                    </button>
                  ))}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="gif-foot">
        <span className="small muted">{q.trim() ? "Searches go to GIPHY" : "Trending on GIPHY"}</span>
        <span className="gif-powered">Powered by GIPHY</span>
      </div>
    </div>
  );
}
