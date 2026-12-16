import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import { handleWaitlistRequest, type WaitlistEnv } from "../../lib/waitlist/handler";

export const prerender = false;

export const POST: APIRoute = ({ request }) => handleWaitlistRequest(request, env as unknown as WaitlistEnv);
