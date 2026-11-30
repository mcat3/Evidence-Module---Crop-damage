import type { Metadata } from "next";

import Dashboard from "@/components/mining/Dashboard";
import "./mining.css";

export const metadata: Metadata = {
  title: "Mining",
  description: "Geospatial mining intelligence with tamper-evident, auditable evidence packages.",
};

export default function MiningPage() {
  return <Dashboard />;
}
