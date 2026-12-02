# Driftless trusted TLS edge

The Node edge accepts TCP directly, serves the reviewed web distribution, and forwards strict v2 signaling through the isolated Unix origin. Run it on Linux with the existing Node support floor and GNU coreutils. The edge uses Node built-ins. The standalone tests also use the repository's installed WebSocket and browser test tools.

```sh
node --test services/edge/test/*.test.mjs
node services/edge/build-manifest.mjs apps/web/dist > web-sha256.json
node services/edge/main.mjs /absolute/path/to/private-edge.json
```

Private CLI configuration accepts literal loopback binds. The local transport tests use ephemeral ports and synthetic certificates. Run the Linux fixture with a read-only checkout mount and `--network none` after building the ordinary distribution.

```sh
docker run --rm --pull never --network none \
  --mount "type=bind,src=$PWD,dst=/workspace,readonly" \
  --workdir /workspace node:22-bookworm node services/edge/test/linux.mjs
```

The fixtures require Linux root inside the disposable container to assign test identities. The origin and edge run as distinct non-root users. The network-disabled fixture checks ACLs, startup, privilege isolation and the timed shared-source resume trace.

## Sandboxed private browser comparison

Use the locally cached Playwright v1.63.0 Linux image and its official default-deny Chromium sandbox profile. Save the [matching profile](https://raw.githubusercontent.com/microsoft/playwright/v1.63.0/utils/docker/seccomp_profile.json) in a temporary file and verify SHA-256 `cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849`. Build the ordinary application before starting. Use an internal network with no ports published and only the disposable fixture attached.

```sh
network=driftless-edge-browser-$$
fixture=driftless-edge-browser-fixture-$$
docker network create --internal "$network"
trap 'docker rm -f "$fixture" >/dev/null 2>&1 || true; docker network rm "$network" >/dev/null' EXIT
test "$(docker network inspect "$network" --format '{{.Internal}}')" = true
docker run --rm -d --pull never --name "$fixture" --init --network "$network" \
  --security-opt "seccomp=$profile" \
  --mount "type=bind,src=$PWD,dst=/workspace,readonly" \
  --workdir /workspace mcr.microsoft.com/playwright:v1.63.0-noble sleep 240
test "$(docker inspect "$fixture" --format '{{json .HostConfig.PortBindings}}')" = '{}'
test "$(docker network inspect "$network" --format '{{len .Containers}}')" = 1
docker run --rm --pull never --network "container:$fixture" --cap-add NET_ADMIN \
  busybox:latest ip route add default dev eth0
docker exec -e DRIFTLESS_EDGE_BROWSER=1 "$fixture" node services/edge/test/linux.mjs
```

Set `profile` to the verified temporary file before running the commands. The setup helper adds a route with no gateway in the fixture namespace and exits. The browser runs as a separate non-root user with Chromium sandboxing and seccomp filters. The edge binds loopback and the served TLS fixture leaf is pinned to a disposable SPKI. The suite verifies the route and bounded egress refusal, runs the native WebRTC control, then exercises the same distribution through both direct-loopback and trusted Unix TLS ingress. For the negative control, omit the setup helper and run `docker exec --user pwuser "$fixture" node services/edge/test/browser-control.mjs`. Run the negative control before adding the route. Only the isolated positive run is expected to establish the pair.

See the [implementation and private evidence](../../docs/PHASE4D_TRUSTED_EDGE_IMPLEMENTATION.md) and [operator runbook](../../docs/PHASE4D_TRUSTED_INGRESS_RUNBOOK.md).
