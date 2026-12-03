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
        <h1 className="text-heading-32">
          <span className="block text-heading-20">Labs</span>{" "}
          <span className="block">Planetary Surface Research</span>
        </h1>
        <p className="text-copy-14 text-secondary-tone">
          Satellite analysis of farmland and mines, built on free public imagery. Draw or upload an area, browse the
          images available for it, and compare two dates to see what has changed on the ground.
        </p>
        <p className="text-copy-14 text-secondary-tone">
          Agriculture combines Sentinel-2 optical images, Sentinel-1 radar, and daily weather and soil data to
          estimate how much of a field&apos;s crop was damaged and the likely yield loss, and says plainly when
          something couldn&apos;t be measured. Mining maps pit expansion, stockpiles and vegetation loss around a
          site, with 54 spectral indices to explore each image.
        </p>
      </div>
      <HomeCards />
    </main>
  );
}
