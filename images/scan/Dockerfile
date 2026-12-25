# yant-scan: the static scanners and yant-runner. Everything is baked in, so it works with "--network none".

# The database is the same for every platform, so this stage runs without emulation.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4 AS db
COPY scripts/fetch-osv-db.mts /tmp/
# The download is cached like any other layer. A new value here, as in "bun run image:scan:fresh", repeats it.
ARG OSV_DB_REFRESH=none
RUN YANT_DATA_DIR=/data bun --config=/dev/null --no-env-file /tmp/fetch-osv-db.mts

FROM --platform=linux/amd64 oven/bun:1.4.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4 AS build

# Keep the version equal to GITLEAKS_VERSION in packages/scanners/gitleaks/src/index.ts. A test compares the two.
ADD --checksum=sha256:551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb \
  https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz /tmp/gitleaks.tar.gz
RUN tar -xzf /tmp/gitleaks.tar.gz -C /usr/local/bin gitleaks

WORKDIR /yant
# One by one, so the download script in the build context does not end up in the image.
COPY package.json bun.lock ./
COPY apps ./apps
COPY packages ./packages
RUN bun install --frozen-lockfile --production --filter yant-runner

FROM --platform=linux/amd64 oven/bun:1.4.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4
# Keep the version equal to the one the osv-scanner adapter pins.
ADD --chmod=0755 --checksum=sha256:57f5f728d1d2e5fe74c38e9e900d3ce707316b206360cfc3a798eb997d183b1f \
  https://github.com/google/osv-scanner/releases/download/v2.8.1/osv-scanner_linux_amd64 /usr/local/bin/osv-scanner
# Before the code, because the database is the largest part and changes less often. Root owns it, so a scan cannot change it.
COPY --from=db /data /opt/yant/data
ENV YANT_DATA_DIR=/opt/yant/data
COPY --from=build /usr/local/bin/gitleaks /usr/local/bin/gitleaks
COPY --from=build /yant /yant
RUN ln -s /yant/apps/runner/src/main.ts /usr/local/bin/yant-runner
# The files above belong to root, so the runner cannot change its own code. The mounted store must be writable for uid 1000.
USER bun
WORKDIR /tmp
ENTRYPOINT ["yant-runner"]
