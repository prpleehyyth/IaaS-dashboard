# Multi-stage build for standalone Cross-Hypervisor Migration Worker
FROM golang:1.22-alpine AS builder

WORKDIR /src
COPY go.mod go.sum* ./
COPY cmd/migration-worker ./cmd/migration-worker
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/migration-worker ./cmd/migration-worker

FROM alpine:3.20

RUN apk add --no-cache ca-certificates tzdata qemu-img

WORKDIR /var/lib/migration-worker
COPY --from=builder /out/migration-worker /usr/local/bin/migration-worker

ENV WORKER_LISTEN_ADDR=":8090" \
    DATA_DIR="/var/lib/migration-worker" \
    HEARTBEAT_INTERVAL_SEC="15"

EXPOSE 8090

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8090/health || exit 1

ENTRYPOINT ["/usr/local/bin/migration-worker"]
