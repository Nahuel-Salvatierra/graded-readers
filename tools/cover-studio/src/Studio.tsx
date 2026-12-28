import { useEffect, useState } from "react";
import { App } from "./App";
import { ReviewPage } from "./ReviewPage";
import type { StudioView } from "./StudioNav";

function readView(): StudioView {
  return window.location.hash === "#/review" ? "review" : "covers";
}

export function Studio() {
  const [view, setView] = useState<StudioView>(readView);

  useEffect(() => {
    const onHashChange = () => setView(readView());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  return view === "review" ? <ReviewPage /> : <App />;
}
