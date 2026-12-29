# @theerakarnm/yant-report

Turns a result of the [Yant](https://github.com/theerakarnm/Yant) audit engine into the data of a simple or a full report.
It returns data only, and you decide how to render it.
It runs in Node and in Cloudflare Workers, without I/O.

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
npm install @theerakarnm/yant-report @theerakarnm/yant-contracts
```

Use the same version of both packages.

## Use

```ts
import { auditResultV1Schema } from "@theerakarnm/yant-contracts";
import { buildReportModel } from "@theerakarnm/yant-report";

export function topFindings(text: string): string[] {
  const result = auditResultV1Schema.parse(JSON.parse(text));
  const report = buildReportModel(result, "simple");
  if (report.tier !== "simple") return [];
  return report.topFindings.map((finding) => finding.titleTh);
}
```

- `simple` has up to three findings with general texts that name no package, no file and no tool.
  Of what the scan could not check it has only the counts, in `scope.gaps`: failed, timeout, skipped and partial.
- `full` has every finding with its location and evidence.
  It has the same counts, and lists each tool with its status and `coverageNote` in `scope.tools`.

Both have the score and the counts of open findings by severity.
`buildReportModel` throws `ReportInputError` when a finding names evidence that the result does not have.

## License

Apache-2.0
