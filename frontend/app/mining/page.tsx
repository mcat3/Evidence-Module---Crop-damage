import type { Metadata } from "next";

import Dashboard from "@/components/mining/Dashboard";
import "../workspace.css";

export const metadata: Metadata = {
  description: "Geospatial mining intelligence with tamper-evident, auditable evidence packages.",
};

export default function MiningPage() {
  return <Dashboard />;
}
