import { backend, createProxy } from "@/lib/proxy";

export const dynamic = "force-dynamic";

/** /api/mining/<path> -> mining backend /api/<path> */
const proxy = createProxy("Mining", (path) => `${backend("MINING_API_URL", "http://localhost:8000")}/api/${path.join("/")}`);

export { proxy as GET, proxy as POST, proxy as PATCH, proxy as DELETE };
