export type StudioView = "covers" | "review";

const TABS: { view: StudioView; label: string }[] = [
  { view: "covers", label: "Tapas" },
  { view: "review", label: "Aprobar libros" },
];

export function StudioNav({ active }: { active: StudioView }) {
  return (
    <nav className="studio-nav">
      {TABS.map((tab) => (
        <a
          key={tab.view}
          href={`#/${tab.view}`}
          className={tab.view === active ? "is-active" : undefined}
          aria-current={tab.view === active ? "page" : undefined}
        >
          {tab.label}
        </a>
      ))}
    </nav>
  );
}
