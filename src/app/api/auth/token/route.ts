import { tokenSchema } from "@/server/api/admin-schemas";
import { completeSignIn } from "@/server/admin";
import { parseBody, route } from "@/server/http";
import { supabase } from "@/server/supabase-auth";

export const runtime = "nodejs";

/** Confirmation link (implicit flow): the browser hands over the access token from the URL fragment once. */
export const POST = route(async (req) => {
  const { accessToken } = await parseBody(req, tokenSchema);
  const user = await supabase.getUser(accessToken);
  return completeSignIn(user);
});
