import { backend, createProxy } from "@/lib/proxy";

export const dynamic = "force-dynamic";

/** /api/agri/health -> agri backend /health; every other /api/agri/<path> -> /api/v1/<path> */
const proxy = createProxy("Agri", (path) => {
  const base = backend("AGRI_API_URL", "http://localhost:8001");
  return path.length === 1 && path[0] === "health" ? `${base}/health` : `${base}/api/v1/${path.join("/")}`;
});

export { proxy as GET, proxy as POST };
