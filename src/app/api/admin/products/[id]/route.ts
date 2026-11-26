import { z } from "zod";
import { productSchema } from "@/server/api/admin-schemas";
import { adminContext } from "@/server/admin";
import { parseBody, route } from "@/server/http";
import { saveProduct } from "@/server/services/backoffice";

export const runtime = "nodejs";

export const PUT = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  saveProduct(await adminContext(), await parseBody(req, productSchema), z.string().uuid().parse((await params).id)),
);
