import { resetPasswordSchema } from "@/server/api/admin-schemas";
import { completeSignIn } from "@/server/admin";
import { AppError } from "@/server/errors";
import { parseBody, route } from "@/server/http";
import { passwordProblem } from "@/server/services/registration";
import { supabase } from "@/server/supabase-auth";

export const runtime = "nodejs";

export const POST = route(async (req) => {
  const { accessToken, password } = await parseBody(req, resetPasswordSchema);
  const user = await supabase.getUser(accessToken);
  const problem = passwordProblem(password, user.email);
  if (problem) throw new AppError("BAD_REQUEST", problem);
  await supabase.updatePassword(accessToken, password);
  return completeSignIn(user);
});
