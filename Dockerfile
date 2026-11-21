# DESIGN.md §18.4. First: pnpm --filter patchit-cli build, then pnpm pack in cli/

# node:26-slim (Debian 13), multi-arch index digest, looked up 2026-11-21 (Node 26.13.1)
FROM --platform=$BUILDPLATFORM node:26-slim@sha256:e6bedef217677b276c591795e169840edd9096dbf13f29df8ef8d1856b8820bc AS app
COPY cli/package.json cli/patchit-cli-*.tgz cli/dis[t]/docker/install-scanners.mjs /pkg/
WORKDIR /pkg
# The image ships the tarball's own files, so it and the npm package hold the same bytes
RUN set -eu; \
    version="$(node -p 'require("./package.json").version')"; \
    if [ ! -f "patchit-cli-$version.tgz" ] || [ ! -f install-scanners.mjs ]; then \
      echo "No cli/patchit-cli-$version.tgz or installer: run pnpm --filter patchit-cli build," \
        "then pnpm pack in cli/, before docker build." >&2; \
      exit 1; \
    fi; \
    tar -xzf "patchit-cli-$version.tgz" --no-same-owner --no-same-permissions; \
    test -f package/dist/patchit.mjs; \
    chmod -R a+rX,go-w package

# Empty unless the build passes --build-context scanner-assets=<dir> with already-checked assets
FROM scratch AS scanner-assets

# DESIGN.md §4.3-§4.5: patchit's own installer, for the target's platform, run on the builder
FROM --platform=$BUILDPLATFORM node:26-slim@sha256:e6bedef217677b276c591795e169840edd9096dbf13f29df8ef8d1856b8820bc AS scanners
ARG TARGETARCH
COPY --from=app /pkg/package/dist/pins.json /pkg/install-scanners.mjs /build/
COPY --from=scanner-assets / /build/assets/
# Each scanner's licence, taken at its pinned tag, ships beside the binaries
COPY core/src/scanners/licences/ /build/licences/
RUN node /build/install-scanners.mjs --arch "$TARGETARCH" --pins /build/pins.json \
      --out /opt/patchit/scanners --assets /build/assets \
    && cp -R /build/licences /opt/patchit/scanners/licences \
    && chmod 0444 /opt/patchit/scanners/licences/* \
    && chmod -R a+rX,a-w /opt/patchit/scanners

FROM node:26-slim@sha256:e6bedef217677b276c591795e169840edd9096dbf13f29df8ef8d1856b8820bc
LABEL org.opencontainers.image.source="https://github.com/bennygdev/patchit" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.description="patchit: a local web app that scans code repositories."
# DESIGN.md §5.10: Debian's git from the base image's signed repository; npm isn't used
RUN set -eu; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends git ca-certificates; \
    rm -rf /var/lib/apt/lists/*; \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx; \
    groupadd --gid 10001 patchit; \
    useradd --no-log-init --uid 10001 --gid patchit --home-dir /nonexistent \
      --shell /usr/sbin/nologin patchit; \
    mkdir -p /data/tmp; \
    chown -R patchit:patchit /data; \
    chmod 0700 /data /data/tmp
COPY --from=app /pkg/package/ /opt/patchit/app/
COPY --from=scanners /opt/patchit/scanners/ /opt/patchit/scanners/
# DESIGN.md §2.2, §6.7: Docker mode, with temp files on the volume, not the read-only root
ENV PATCHIT_MODE=docker \
    TMPDIR=/data/tmp
WORKDIR /opt/patchit/app
USER 10001:10001
VOLUME ["/data"]
EXPOSE 7824
# DESIGN.md §13.7: GET / needs no session; Node's fetch sends the Host the allowlist expects
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PATCHIT_PORT||7824)+'/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["node", "/opt/patchit/app/dist/patchit.mjs"]
CMD []
