import { route, terminalContext } from "@/server/http";
import { getBootstrap } from "@/server/services/terminal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = route(async () => getBootstrap(await terminalContext()));
