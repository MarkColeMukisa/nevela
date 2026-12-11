# Nevela on Laravel Go: this folder's products API on apps/api-go's Nevela (sign-in, permissions,
# block list, sealed activity log), built from the repository root as one static binary.
FROM golang:1.27.4-alpine AS build
WORKDIR /src
COPY apps/api-go/go.mod apps/api-go/go.sum apps/api-go/
COPY benchmarks/apps/nevela-go/go.mod benchmarks/apps/nevela-go/go.sum benchmarks/apps/nevela-go/
COPY apps/api-go apps/api-go
WORKDIR /src/benchmarks/apps/nevela-go
RUN go mod download
COPY benchmarks/apps/nevela-go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /out/app .

FROM alpine:3.22
COPY --from=build /out/app /usr/local/bin/app
EXPOSE 8080
CMD ["app", "serve"]
