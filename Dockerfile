FROM oven/bun:1.4.5-slim AS client-build
WORKDIR /app
ENV NODE_ENV=production

COPY --link client/package.json client/bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts

COPY --link client .
RUN bun run build

FROM golang:1.26.12-alpine AS server-build
WORKDIR /app
COPY --link server .
# Keep modules and compiled packages between builds; the builder may drop them.
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -o api ./cmd/api

FROM gcr.io/distroless/base
WORKDIR /app
COPY --from=client-build /app/dist ./dist
COPY --from=server-build /app/api .
EXPOSE 8080
CMD ["./api"]
