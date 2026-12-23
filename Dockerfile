FROM node:22.14.0-bookworm-slim AS texlive

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        texlive-full latexmk biber python3-pygments \
        fonts-dejavu fonts-liberation fonts-noto-core fonts-texgyre fonts-freefont-ttf \
    && rm -rf /var/lib/apt/lists/*

# Pre-generate common Cyrillic font metrics so isolated builds can reuse them.
RUN mkdir -p /usr/local/share/texmf/fonts/tfm/local \
    && for font in larm1200 larm1440 larm1728 lati1440 labx1200 labx1440 labx1728 latt1200 latt1440; do \
        mktextfm --destdir /usr/local/share/texmf/fonts/tfm/local "$font" || exit 1; \
    done \
    && mktexlsr /usr/local/share/texmf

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
ARG EDITOR_UID=1000
RUN if [ "$EDITOR_UID" != 1000 ]; then usermod -u "$EDITOR_UID" node; fi
RUN mkdir -p /app/projects /app/releases && chown node:node /app/projects /app/releases
USER node
EXPOSE 3000
CMD ["node", "server/dist/supervisor.js"]
