# @theerakarnm/yant-contracts

The payloads that the [Yant](https://github.com/theerakarnm/Yant) audit engine reads and writes: Zod schemas, TypeScript types and JSON Schema files.
Use it in the program that starts the engine and reads its results.
It runs in Node and in Cloudflare Workers, and its only dependency is `zod`.

## Install

The package is on GitHub Packages, which asks for a token even though the package is public.
Create a [classic personal access token](https://github.com/settings/tokens) with the scope `read:packages`, and put it in the environment variable `NODE_AUTH_TOKEN`.

Add these lines to the `.npmrc` of your project.
They name the variable, so the token itself never gets into a file:

```ini
@theerakarnm:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

```bash
npm install @theerakarnm/yant-contracts
```

## Use

`jobOutputV1Schema` reads the file that the engine wrote to `outputKey`: a result, or a failure when the input was rejected.

```ts
import { jobOutputV1Schema } from "@theerakarnm/yant-contracts";

export function describeOutput(text: string): string {
  const output = jobOutputV1Schema.parse(JSON.parse(text));
  if (output.kind === "audit-failure") return `rejected: ${output.code}`;
  const { overall, complete } = output.score;
  return `score ${overall ?? "unknown"}, complete: ${complete}, findings: ${output.findings.length}`;
}
```

Show `complete` and every `coverageNote` next to a score, because a scan can leave files out.

The JSON Schema files are in `schemas/`, for example `@theerakarnm/yant-contracts/schemas/audit-result.v1.json`.
[Contracts for hosts](https://github.com/theerakarnm/Yant/blob/main/docs/contracts.md) explains every contract and what may change in it.

## License

Apache-2.0
