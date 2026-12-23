# yant-scan: the static scanners and yant-runner. Everything is baked in, so it works with "--network none".
FROM --platform=linux/amd64 oven/bun:1.4.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4 AS build

# Keep the version equal to GITLEAKS_VERSION in packages/scanners/gitleaks/src/index.ts. A test compares the two.
ADD --checksum=sha256:551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb \
  https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz /tmp/gitleaks.tar.gz
RUN tar -xzf /tmp/gitleaks.tar.gz -C /usr/local/bin gitleaks

WORKDIR /yant
COPY . .
RUN bun install --frozen-lockfile --production --filter yant-runner

FROM --platform=linux/amd64 oven/bun:1.4.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4
COPY --from=build /usr/local/bin/gitleaks /usr/local/bin/gitleaks
COPY --from=build /yant /yant
RUN ln -s /yant/apps/runner/src/main.ts /usr/local/bin/yant-runner
# The files above belong to root, so the runner cannot change its own code. The mounted store must be writable for uid 1000.
USER bun
WORKDIR /tmp
ENTRYPOINT ["yant-runner"]
