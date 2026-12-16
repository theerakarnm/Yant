import type { APIRoute } from "astro";
import { buildRobots } from "../lib/robots";

export const prerender = true;

export const GET: APIRoute = ({ site }) => {
  const body = buildRobots(__DEPLOY_ENV__, (site ?? new URL("http://localhost:4321")).toString());
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
