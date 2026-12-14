# syntax=docker/dockerfile:1.7
# The base image is pinned by digest so a rebuild gets the same bytes. A pin does not receive
# security updates by itself: refresh it now and then with
#   docker buildx imagetools inspect node:26-alpine     (copy the top-level Digest)
# and rebuild with --build-arg NODE_IMAGE=node:26-alpine@sha256:<digest>, or edit the line below.
ARG NODE_IMAGE=node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e

FROM ${NODE_IMAGE} AS build

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
# scripts/lib/*.d.mts provides the type declarations for the retained simplemdm.mjs /
# sofa.mjs that src/reports/cli/inputs.ts imports — tsc needs them at build time.
COPY scripts ./scripts
# Apple device-management schema cache — without it the 16 schema tools
# silently degrade to a small curated fallback set.
COPY data ./data
RUN npm run build
RUN npm prune --omit=dev

FROM ${NODE_IMAGE}

# Override at build time. Recommended: derive from package.json so the
# example never goes stale:
#   V=$(node -p "require('./package.json').version")
#   docker build --build-arg VERSION=$V -t simplemdm-mcp:$V .
ARG VERSION=dev

LABEL org.opencontainers.image.title="simplemdm-mcp" \
      org.opencontainers.image.description="MCP server for SimpleMDM — query and manage your MDM fleet." \
      org.opencontainers.image.source="https://github.com/hov172/SimpleMDM-MCP" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${VERSION}"

WORKDIR /app
ENV NODE_ENV=production

COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/data ./data

# Optional report toolchain. The MCP server (dist/index.js) does NOT need any of
# this; it lets `node dist/reports/cli.js logs --format all` render the dossier
# in-container: pandoc (md→html/docx), WeasyPrint (html→pdf with footer page
# numbers), plus base fonts. Bundling the host-side audit scripts too.
RUN apk add --no-cache pandoc-cli weasyprint font-dejavu fontconfig su-exec
# Only what the server runs: the shared libs and the two helper scripts. Setup and admin scripts stay out of the image.
# scripts/reveal-usernames.mjs is the exception: it turns hidden-username codes back into names and runs on demand,
#   docker run --rm -e MCP_HIDE_USERNAMES_KEY -v "$PWD/reports:/app/reports" -v "$PWD:/work" simplemdm-mcp \
#     node scripts/reveal-usernames.mjs --in /work/notes.txt
# so Docker users need no Node install. It finds ../dist and ./reports (the mounted folder) from here.
COPY --chown=node:node scripts/lib ./scripts/lib
COPY --chown=node:node scripts/csv-to-xlsx.py scripts/bundle-zip.py scripts/reveal-usernames.mjs ./scripts/

# The report tools (run_fleet_audit / run_device_logs_audit / run_inventory_report)
# write under /app/reports; /app itself is root-owned, so pre-create it for the
# node user. Mount a host dir here (-v "$PWD/reports:/app/reports") to keep the
# generated reports after the container exits.
# Same for /app/audit_log (write-safety audit trail, MCP_WRITE_AUDIT_DIR default):
# without the pre-create, audit writes silently degrade to stderr warnings.
# Mount it (-v "$PWD/audit_log:/app/audit_log") so the audit trail survives the
# per-session --rm container.
RUN mkdir -p /app/reports /app/audit_log && chown node:node /app/reports /app/audit_log

# Start as root only so the entrypoint can make a mounted Fly volume writable, then run as node.
COPY --chmod=0755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["docker-entrypoint.sh"]

# Only used when MCP_TRANSPORT=http (remote mode); the default stdio mode opens no port.
EXPOSE 8080

# In HTTP mode, probe /healthz. In the default stdio mode there is no port to probe,
# so the check passes immediately instead of marking the container unhealthy.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "if(process.env.MCP_TRANSPORT!=='http')process.exit(0);fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "dist/index.js"]
