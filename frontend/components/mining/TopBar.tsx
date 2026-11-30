/** The open section's name. Every control is in the sidebar. */
export default function TopBar({ title }: { title: string }) {
  return (
    <header className="topbar">
      <h1 className="sr-only">TerraProof</h1>
      <h2>{title}</h2>
    </header>
  );
}
