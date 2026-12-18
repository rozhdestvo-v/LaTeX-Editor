FROM node:22.14.0-bookworm-slim AS texlive

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        texlive-full latexmk biber python3-pygments \
        fonts-dejavu fonts-liberation fonts-noto-core fonts-texgyre fonts-freefont-ttf \
    && rm -rf /var/lib/apt/lists/*

FROM node:22.14.0-bookworm-slim AS build
WORKDIR /app
COPY client/package*.json client/
COPY server/package*.json server/
RUN npm --prefix client ci --no-audit --no-fund \
    && npm --prefix server ci --no-audit --no-fund
COPY client/ client/
COPY server/ server/
RUN npm --prefix client run build \
    && npm --prefix server run build \
    && npm --prefix server prune --omit=dev --no-audit --no-fund

FROM texlive AS app
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    PROJECTS_DIR=/app/projects \
    STATIC_DIR=/app/client/dist \
    LANG=C.UTF-8

COPY --from=build /app/client/dist/ ./client/dist/
COPY --from=build /app/server/ ./server/
COPY scripts/TimesNewRoman.fontspec /usr/share/texlive/texmf-dist/tex/latex/fontspec/
RUN mktexlsr /usr/share/texlive/texmf-dist
RUN mkdir -p /app/projects && chown node:node /app/projects
USER node
EXPOSE 3000
CMD ["npm", "--prefix", "server", "start"]
