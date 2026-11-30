import type { Metadata } from "next";

import AgriDashboard from "@/components/agri/AgriDashboard";
import "./agri.css";

export const metadata: Metadata = {
  title: "Agri",
  description: "Auditable crop-loss evidence from Sentinel-2, Sentinel-1 and Open-Meteo.",
};

export default function AgriPage() {
  return <AgriDashboard />;
}
