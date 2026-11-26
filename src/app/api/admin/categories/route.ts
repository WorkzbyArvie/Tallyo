import { categorySchema } from "@/server/api/admin-schemas";
import { adminContext } from "@/server/admin";
import { parseBody, route } from "@/server/http";
import { createCategory } from "@/server/services/backoffice";

export const runtime = "nodejs";

export const POST = route(async (req) => createCategory(await adminContext(), (await parseBody(req, categorySchema)).name));
