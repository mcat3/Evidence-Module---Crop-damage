"use client";

import { ServiceStatusDot, useServiceStatus } from "@/components/AppStatus";
import { ButtonLink } from "@/components/common";

function AppCard({ app, title, product, children }: {
  app: "agri" | "mining"; title: string; product: string; children: React.ReactNode;
}) {
  const status = useServiceStatus(app);
  return (
    <section className="home-card material" aria-labelledby={`${app}-title`}>
      <div className="home-card-head">
        <h2 id={`${app}-title`} className="text-heading-20">{title}</h2>
        <ServiceStatusDot status={status} />
      </div>
      <p className="text-copy-14 text-secondary-tone">{children}</p>
      <ButtonLink href={app === "agri" ? "/agriculture?explore=1" : "/mining?explore=1"}>Open {product}</ButtonLink>
    </section>
  );
}

export default function HomeCards() {
  return (
    <div className="home-cards">
      <AppCard app="agri" title="Crop loss" product="Agriculture Reports">
        Estimate crop damage for a field from satellite, radar and weather data. The model is trained on simulated
        crop losses, so its scores do not show accuracy in real fields.
      </AppCard>
      <AppCard app="mining" title="Mining activity" product="Mining Reports">
        Compare two satellite dates to map pits, stockpiles and vegetation loss. Mineral tags use simulated
        hyperspectral data.
      </AppCard>
    </div>
  );
}
