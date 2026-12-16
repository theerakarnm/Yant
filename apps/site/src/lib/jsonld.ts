import { copy } from "../content/copy";
import { seo } from "../content/seo";

// One @graph, describing only what is visible on the page (spec section 8.6).
export function buildJsonLd(siteUrl: string) {
  const url = new URL("/", siteUrl).toString();
  const orgId = `${url}#org`;
  const websiteId = `${url}#website`;
  const serviceId = `${url}#service`;
  const name = copy.header.logoAlt;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": orgId,
        name,
        url,
        logo: {
          "@type": "ImageObject",
          url: new URL("/brand/yant-mark.png", url).toString(),
          width: 496,
          height: 512,
        },
      },
      {
        "@type": "WebSite",
        "@id": websiteId,
        url,
        name,
        inLanguage: "th",
        publisher: { "@id": orgId },
      },
      {
        "@type": "Service",
        "@id": serviceId,
        url,
        name: seo.serviceName,
        description: seo.serviceDescription,
        provider: { "@id": orgId },
      },
    ],
  };
}
