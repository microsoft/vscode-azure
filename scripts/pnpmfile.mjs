/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Keeps `pnpm-lock.yaml` registry-agnostic so the same lockfile installs from public npm,
 * `packagefeedproxy.microsoft.io` (developers and GitHub Actions), and the internal Azure
 * Artifacts feed (Azure DevOps builds).
 *
 * Packages resolved through the proxy come back with two quirks that this hook normalizes:
 *
 * 1. `dist.tarball` points at a random load-balancer shard host
 *    (`ms-feed-N.pkgs.visualstudio.com`). Rewriting it to a stable host fails pnpm's
 *    `ERR_PNPM_TARBALL_URL_MISMATCH` check, so the field is deleted instead; pnpm then derives
 *    the standard tarball URL from whichever registry is configured at install time.
 * 2. Some packages lack `dist.integrity` and only carry a SHA-1 `shasum`, which pnpm records as
 *    a `sha1-` integrity. Those tarballs are downloaded, checked against the SHA-1, and their
 *    integrity is upgraded to the SHA-512 that public npm would have recorded.
 *
 * Only runs when pnpm resolves dependencies (e.g. `pnpm install`, `pnpm add`); frozen installs
 * (`pnpm ci`, `--frozen-lockfile`) do not invoke it.
 */

import { createHash } from 'crypto';

const VOLATILE_TARBALL = /^https:\/\/(ms-feed-\d+\.pkgs\.visualstudio\.com\/[^/]+\/_packaging\/[^/]+\/npm\/registry|packagefeedproxy\.microsoft\.io\/npm)\//;
const SHA1_PREFIX = 'sha1-';
const MAX_CONCURRENT_DOWNLOADS = 8;

/**
 * Downloads `tarball` and returns its SHA-512 integrity, after verifying the bytes match the
 * SHA-1 integrity pnpm resolved.
 */
async function toSha512Integrity(tarball, sha1Integrity) {
    const response = await fetch(tarball);
    if (!response.ok) {
        throw new Error(`pnpmfile: failed to download ${tarball} to compute its SHA-512 integrity (HTTP ${response.status})`);
    }

    const bytes = Buffer.from(await response.arrayBuffer());
    const actualSha1 = SHA1_PREFIX + createHash('sha1').update(bytes).digest('base64');
    if (actualSha1 !== sha1Integrity) {
        throw new Error(`pnpmfile: ${tarball} does not match its registry SHA-1 (expected ${sha1Integrity}, got ${actualSha1})`);
    }

    return 'sha512-' + createHash('sha512').update(bytes).digest('base64');
}

async function afterAllResolved(lockfile) {
    const sha1Resolutions = [];
    for (const pkg of Object.values(lockfile.packages ?? {})) {
        const resolution = pkg?.resolution;
        if (!VOLATILE_TARBALL.test(resolution?.tarball)) {
            continue;
        }

        if (resolution.integrity?.startsWith(SHA1_PREFIX)) {
            sha1Resolutions.push({ resolution, tarball: resolution.tarball });
        }
        delete resolution.tarball;
    }

    let next = 0;
    const worker = async () => {
        while (next < sha1Resolutions.length) {
            const { resolution, tarball } = sha1Resolutions[next++];
            resolution.integrity = await toSha512Integrity(tarball, resolution.integrity);
        }
    };
    await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_DOWNLOADS, sha1Resolutions.length) }, worker));

    return lockfile;
}

export const hooks = {
    afterAllResolved,
};
