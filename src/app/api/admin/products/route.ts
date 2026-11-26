import { productSchema } from "@/server/api/admin-schemas";
import { adminContext } from "@/server/admin";
import { parseBody, route } from "@/server/http";
import { saveProduct } from "@/server/services/backoffice";

export const runtime = "nodejs";

export const POST = route(async (req) => saveProduct(await adminContext(), await parseBody(req, productSchema)));
