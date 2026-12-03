# Trusted ingress operator runbook

These templates are for a future separately authorized Linux deployment.
Public source provenance and privilege isolation require tests of the actual
environment.

The private browser recovery uses a disposable Docker internal network and
an interface-only route without a gateway. The published deployment
requires its own TLS, source provenance and ACL evidence. The test network
and disposable certificate are fixtures for same-host verification.
[Private verification procedure](../services/edge/README.md#sandboxed-private-browser-comparison)

## Prepare the paired release

1. Select a maintained Node runtime within the tested support boundary.
   Record the exact version, OS, architecture and GNU coreutils version.
2. From the exact reviewed checkout, run npm ci and build the origin and
   web with the candidate revision in DRIFTLESS_BUILD_REVISION. Export the
   distribution hash inventory to a path outside the static directory.

       npm ci
       DRIFTLESS_BUILD_REVISION="$(git rev-parse HEAD)" npm run build
       node services/edge/build-manifest.mjs apps/web/dist > web-sha256.json

3. Install origin, edge, web assets and inventory as one immutable release.
   Use a real path without symlink components for the distribution.
   The example current path denotes a real directory. For a different
   release path, set both service commands and the edge configuration.
4. Select the bind address, DNS, certificate and firewall rules under
   separate authorization. Verify the direct browser TCP path to the edge.
   Intermediaries must preserve the trust architecture in ADR-0008.
5. Establish distinct non-root origin and edge users, with only the two
   approved users able to access the restricted socket group. The origin
   owns the directory and socket. Verify actual UID, GID, supplementary
   groups, access and default ACLs. Deny an unrelated UID.
6. Set the runtime directory to 0710 and final socket to 0660. Use
   canonical certificate and key files. Give only the edge UID access
   to the key. Grant read-only release access. Use the bind capability in
   the template only where the chosen privileged port requires it.

### Production dependency inventory

P4D2A-N01 records GHSA-c859-jr93-m5j4 as additional non-blocking development dependency debt alongside the previously accepted GHSA-g3hv-75wg-m249. Locked minimatch 10.2.6 remains in the development graph pending compatible upstream resolution and production-artifact isolation verification. [Independent disposition](evidence/phase4d/2026-12-02-independent-trusted-edge-approval.md#p4d2a-n01--additional-moderate-development-advisory) · [Additional advisory](https://github.com/advisories/GHSA-c859-jr93-m5j4)

For the paired release, prepare a production-only runtime installation or an equivalently verified minimal runtime bundle. Record the exact production dependency inventory with package names and versions. Verify that development-only lint tooling and vulnerable minimatch are absent from the deployed runtime package set. Run a fresh production audit and retain its results with the inventory. Reassess both moderate advisories before final release qualification. These are future release preparation checks under the applicable operator authorization.

## Start and verify

Use the [example configurations and service units](../services/edge/deploy/).
Match both services' exact Origin and socket identities. Configure future
TURN separately.

    systemctl start driftless-signaling.service
    systemctl start driftless-edge.service
    ss -lntp
    ss -lx

Wait for origin readiness before starting the edge. Confirm the intended
TLS bind, no origin TCP listener and the exact HTTPS health response.
Check certificate chain, hostname, ALPN, asset hashes, cache and CSP.
Verify actual deployed source provenance with controlled clients and
sanitized evidence. Keep pressure and invalid-input testing private.

Socket replacement requires coordinated restart and readiness. Cert renewal
also requires an edge restart. Verify read access without making the key
accessible to the origin user or broader group.

## Cutover and rollback

Prepare the prior reviewed web, edge, origin and dependency bundle with
its matching configuration and artifact hashes. The current route is
/v2/signaling. The paired rollback restores one compatible release.

1. Stop the edge to fence new sessions, then stop the origin.
2. Select the complete reviewed pair. Compare artifact hashes and
   configuration. Keep incompatible service-worker assets out of the release.
3. Start the origin, verify Unix isolation, start the edge and validate
   TLS, same-origin browser access and the matching protocol.
4. If readiness fails, stop in the same order and restore the prior
   reviewed pair. Re-verify the health, socket, TLS and browser boundary.

A coordinated restart interrupts signaling and can require room recreation.
Record the exact bundle, source-attribution result and rollback outcome.
Public deployment and physical qualification retain separate approvals.
