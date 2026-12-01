import { useState } from "react";
import { contentUrl } from "../lib/contentUrl";
import type { CatalogEntry } from "../types";

type Props = {
  book: CatalogEntry;
  onOpen: (slug: string) => void;
  meta?: string;
  compact?: boolean;
};

export function BookCard({ book, onOpen, meta, compact }: Props) {
  const [imgFailed, setImgFailed] = useState(!book.coverPath);
  const initial = (book.title.trim()[0] ?? "?").toUpperCase();
  const coverSrc = book.coverPath ? contentUrl(book.coverPath) : null;

  return (
    <button
      type="button"
      className={compact ? "book-card is-compact" : "book-card"}
      onClick={() => onOpen(book.slug)}
    >
      <span className="book-card-cover" aria-hidden>
        {!imgFailed && coverSrc ? (
          <img
            src={coverSrc}
            alt=""
            loading="lazy"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <span className="book-card-placeholder">{initial}</span>
        )}
      </span>
      <span className="book-card-body">
        <span className="book-card-title">{book.title}</span>
        <span className="book-card-author">{book.author}</span>
        <span className="book-card-meta">
          {meta ??
            book.levels.map((l) => l.toUpperCase()).join(" · ")}
        </span>
      </span>
    </button>
  );
}
