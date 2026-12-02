
import { CaretRight, MagnifyingGlass, SelectionPlus, UploadSimple } from "@phosphor-icons/react";
import type { ReactNode } from "react";

import { Button } from "@/components/common";

/** The open section's name. The AOIs page adds search and shortcuts, and an open AOI adds a link back to that page. */
export default function TopBar({ title, list, onBack, menu }: {
  title: string;
  list: { search: string; onSearch: (search: string) => void; onDraw: () => void; onUpload: () => void } | null;
  /** Goes back to the AOIs page. Null unless an AOI is open. */
  onBack: (() => void) | null;
  menu: ReactNode;
}) {
  return (
    <header className="topbar">
      <h1 className="sr-only">TerraProof</h1>
      {onBack ? (
        <div className="breadcrumb">
          <nav aria-label="Breadcrumb"><button type="button" onClick={onBack}>AOIs</button></nav>
          <CaretRight aria-hidden />
          <h2>{title}</h2>
          {menu}
        </div>
      ) : <h2>{title}</h2>}
      {list && (
        <div className="topbar-actions">
          <label className="aoi-search">
            <MagnifyingGlass aria-hidden />
            <span className="sr-only">Search AOIs</span>
            <input type="search" placeholder="Search" value={list.search} onChange={(e) => list.onSearch(e.target.value)} />
          </label>
          <Button variant="outline" size="sm" icon={<SelectionPlus aria-hidden />} onClick={list.onDraw}>
            <span className="max-sm:sr-only">Draw AOI</span>
          </Button>
          <Button variant="outline" size="sm" icon={<UploadSimple aria-hidden />} onClick={list.onUpload}>
            <span className="max-sm:sr-only">Upload AOI</span>
          </Button>
        </div>
      )}
    </header>
  );
}
