import { redirect } from "next/navigation";

import HomeCards from "@/components/HomeCards";

const AGRI_DEMOS = ["beed", "town"];

/** Links from before the dashboards were merged used `/?job=` and `/?demo=`; on this port they were mining's. */
export default async function Home({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  if (params.job !== undefined || params.demo !== undefined) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      for (const v of [value ?? ""].flat()) query.append(key, v);
    }
    redirect(`/${AGRI_DEMOS.includes(String(params.demo)) ? "agriculture" : "mining"}?${query}`);
  }
  return (
    <main className="home">
      <div className="home-intro">
        <h1 className="text-heading-32">Satellite evidence you can check</h1>
        <p className="text-copy-16 text-secondary-tone">
          Each result comes with an evidence package, so you can check whether it has changed since it was saved.
        </p>
      </div>
      <HomeCards />
    </main>
  );
}
