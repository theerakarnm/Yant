/// <reference types="astro/client" />

declare module "*?raw" {
  const content: string;
  export default content;
}

declare const __DEPLOY_ENV__: string;

declare module "cloudflare:workers" {
  export const env: Record<string, unknown>;
}
