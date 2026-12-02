import type { Metadata } from "next";

import Dashboard from "@/components/agri/Dashboard";
import "../workspace.css";
import "./agri.css";

export const metadata: Metadata = {
  description: "Auditable crop-loss evidence from Sentinel-2, Sentinel-1 and Open-Meteo.",
};

export default function AgriPage() {
  return <Dashboard />;
}
