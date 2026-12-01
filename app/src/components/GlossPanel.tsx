import type { Gloss } from "../types";

type Props = {
  gloss: Gloss | null;
  onClose: () => void;
};

export function GlossPanel({ gloss, onClose }: Props) {
  if (!gloss) return null;
  return (
    <aside className="gloss-panel" role="dialog" aria-label="Glosa">
      <button type="button" className="gloss-close" onClick={onClose}>
        Cerrar
      </button>
      <p className="gloss-word">{gloss.word}</p>
      {gloss.lemma ? <p className="gloss-lemma">{gloss.lemma}</p> : null}
      <p className="gloss-es">{gloss.glossEs}</p>
    </aside>
  );
}
