import { useEffect, useState } from "react";
import { AppNav } from "./components/AppNav";
import {
  setBrowseChrome,
  setReaderChrome,
  subscribeHardwareBack,
} from "./lib/native";
import {
  hashToRoute,
  routeToHash,
  routesEqual,
  type Route,
} from "./lib/routing";
import { BookPage } from "./pages/BookPage";
import { CatalogPage } from "./pages/CatalogPage";
import { ReaderPage } from "./pages/ReaderPage";

function readRoute(): Route {
  return hashToRoute(window.location.hash || "#/");
}

export default function App() {
  const [route, setRouteState] = useState<Route>(readRoute);

  const setRoute = (next: Route) => {
    setRouteState((prev) => {
      if (routesEqual(prev, next)) return prev;
      const hash = routeToHash(next);
      if (window.location.hash !== hash) {
        window.history.pushState(null, "", hash);
      }
      return next;
    });
  };

  useEffect(() => {
    const onNav = () => {
      setRouteState(readRoute());
    };
    window.addEventListener("popstate", onNav);
    window.addEventListener("hashchange", onNav);
    if (!window.location.hash) {
      window.history.replaceState(null, "", "#/");
    }
    return () => {
      window.removeEventListener("popstate", onNav);
      window.removeEventListener("hashchange", onNav);
    };
  }, []);

  useEffect(() => {
    return subscribeHardwareBack(() => {
      const current = readRoute();
      if (current.name === "reader") {
        setRoute({ name: "book", slug: current.slug });
        return true;
      }
      if (current.name === "book") {
        setRoute({ name: "catalog" });
        return true;
      }
      return false;
    });
  }, []);

  useEffect(() => {
    if (route.name === "reader") {
      void setReaderChrome();
      return;
    }
    void setBrowseChrome();
  }, [route.name]);

  const goHome = () => setRoute({ name: "catalog" });

  if (route.name === "book") {
    return (
      <div className="app-frame">
        <AppNav
          onHome={goHome}
          backLabel="← Catálogo"
          onBack={goHome}
        />
        <BookPage
          slug={route.slug}
          onOpenChapter={(level, chapterId) =>
            setRoute({ name: "reader", slug: route.slug, level, chapterId })
          }
        />
      </div>
    );
  }

  if (route.name === "reader") {
    return (
      <ReaderPage
        slug={route.slug}
        level={route.level}
        chapterId={route.chapterId}
        onBack={() => setRoute({ name: "book", slug: route.slug })}
        onChangeChapter={(chapterId) => setRoute({ ...route, chapterId })}
      />
    );
  }

  return (
    <div className="app-frame">
      <AppNav onHome={goHome} />
      <CatalogPage onOpenBook={(slug) => setRoute({ name: "book", slug })} />
    </div>
  );
}
