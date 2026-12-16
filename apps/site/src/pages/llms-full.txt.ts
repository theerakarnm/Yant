import type { APIRoute } from "astro";
import { buildLlmsFull } from "../lib/llms";

export const prerender = true;

export const GET: APIRoute = ({ site }) => {
  const body = buildLlmsFull((site ?? new URL("http://localhost:4321")).toString(), __DEPLOY_ENV__);
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
