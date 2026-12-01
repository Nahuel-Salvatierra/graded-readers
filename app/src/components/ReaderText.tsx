import { useMemo, useRef } from "react";
import type { Gloss } from "../types";

type Props = {
  text: string;
  /** Resolve ES gloss for a bare English word (already lowercased helpers OK). */
  resolveGloss: (bareWord: string) => string | null;
  activeWord: string | null;
  onHoldGloss: (gloss: Gloss | null) => void;
};

const HOLD_MS = 400;

export function ReaderText({
  text,
  resolveGloss,
  activeWord,
  onHoldGloss,
}: Props) {
  const paragraphs = useMemo(() => {
    const parts = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0) return parts;
    const sentences = text
      .replace(/\s+/g, " ")
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const groups: string[] = [];
    for (let i = 0; i < sentences.length; i += 3) {
      groups.push(sentences.slice(i, i + 3).join(" "));
    }
    return groups.length > 0 ? groups : [text];
  }, [text]);

  return (
    <div className="reader-text">
      {paragraphs.map((para, pi) => (
        <p key={`p-${pi}`} className="reader-para">
          <ParaTokens
            text={para}
            resolveGloss={resolveGloss}
            activeWord={activeWord}
            onHoldGloss={onHoldGloss}
          />
        </p>
      ))}
    </div>
  );
}

function ParaTokens({
  text,
  resolveGloss,
  activeWord,
  onHoldGloss,
}: {
  text: string;
  resolveGloss: (bareWord: string) => string | null;
  activeWord: string | null;
  onHoldGloss: (gloss: Gloss | null) => void;
}) {
  const tokens = useMemo(() => text.split(/(\s+)/), [text]);
  const timerRef = useRef<number | null>(null);
  const heldRef = useRef(false);
  const originRef = useRef<{ x: number; y: number } | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const startHold = (gloss: Gloss, x: number, y: number) => {
    heldRef.current = false;
    originRef.current = { x, y };
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      heldRef.current = true;
      onHoldGloss(gloss);
    }, HOLD_MS);
  };

  const endHold = () => {
    clearTimer();
    originRef.current = null;
  };

  const onMoveHold = (x: number, y: number) => {
    const origin = originRef.current;
    if (!origin || timerRef.current === null) return;
    if (Math.hypot(x - origin.x, y - origin.y) > 10) {
      clearTimer();
      originRef.current = null;
    }
  };

  return (
    <>
      {tokens.map((token, i) => {
        if (/^\s+$/.test(token)) {
          return <span key={`s-${i}`}>{token}</span>;
        }
        const bare = token.replace(/^[^a-zA-Z']+|[^a-zA-Z']+$/g, "");
        if (!/[a-zA-Z]/.test(bare)) {
          return <span key={`t-${i}`}>{token}</span>;
        }
        const key = bare.toLowerCase();
        const glossEs = resolveGloss(key);
        const gloss: Gloss = {
          word: bare,
          glossEs: glossEs ?? "(sin traducción en el diccionario)",
        };
        const isActive = activeWord === key;
        return (
          <button
            key={`t-${i}`}
            type="button"
            className={`word-btn${isActive ? " is-active" : ""}`}
            onPointerDown={(e) => {
              if (e.pointerType === "mouse" && e.button !== 0) return;
              startHold(gloss, e.clientX, e.clientY);
            }}
            onPointerMove={(e) => onMoveHold(e.clientX, e.clientY)}
            onPointerUp={endHold}
            onPointerLeave={endHold}
            onPointerCancel={endHold}
            onClick={(e) => {
              e.preventDefault();
              heldRef.current = false;
            }}
            onContextMenu={(e) => e.preventDefault()}
          >
            {token}
          </button>
        );
      })}
    </>
  );
}
