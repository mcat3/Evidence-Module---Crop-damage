import { backend, createProxy } from "@/lib/proxy";

export const dynamic = "force-dynamic";

/** /api/agri/health -> agriculture backend /health; every other /api/agri/<path> -> /api/v1/<path> */
const proxy = createProxy("Agriculture", (path) => {
  const base = backend("AGRI_API_URL", "http://localhost:8001");
  return path.length === 1 && path[0] === "health" ? `${base}/health` : `${base}/api/v1/${path.join("/")}`;
});

export { proxy as DELETE, proxy as GET, proxy as PATCH, proxy as POST };
