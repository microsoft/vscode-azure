/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Keeps `pnpm-lock.yaml` registry-agnostic so the same lockfile installs from both public npm
 * (external contributors and GitHub Actions) and the internal Azure Artifacts feed (Microsoft
 * developers and Azure DevOps builds).
 *
 * Packages resolved through an Azure Artifacts feed come back with two quirks that this hook
 * normalizes:
 *
 * 1. `dist.tarball` points at a feed-specific URL that pnpm writes into the lockfile and that
 *    anyone without feed credentials cannot download. The field is deleted; pnpm then derives
 *    the standard tarball URL from whichever registry is configured at install time.
 * 2. Some packages lack `dist.integrity` and only carry a SHA-1 `shasum`, which pnpm records as
 *    a `sha1-` integrity. Those tarballs are downloaded from public npm, checked against the
 *    SHA-1, and their integrity is upgraded to the SHA-512 that public npm would have recorded.
 *    Packages that are not on public npm keep their SHA-1 integrity.
 *
 * Only runs when pnpm resolves dependencies (e.g. `pnpm install`, `pnpm add`); frozen installs
 * (`pnpm ci`, `--frozen-lockfile`) do not invoke it.
 */

import { createHash } from 'crypto';

/** Captures the registry-relative `<name>/-/<file>.tgz` path of an Azure Artifacts tarball URL. */
const AZURE_ARTIFACTS_TARBALL = /^https:\/\/(?:[^/]+\.)?(?:pkgs\.visualstudio\.com|pkgs\.dev\.azure\.com)\/.*?\/_packaging\/[^/]+\/npm\/registry\/(.+)$/;
const PUBLIC_REGISTRY = 'https://registry.npmjs.org/';
const SHA1_PREFIX = 'sha1-';
const MAX_CONCURRENT_DOWNLOADS = 8;

/**
 * Downloads `tarball` and returns its SHA-512 integrity, after verifying the bytes match the
 * SHA-1 integrity pnpm resolved. Returns `undefined` if the tarball is not available.
 */
async function toSha512Integrity(tarball, sha1Integrity) {
    const response = await fetch(tarball);
    if (!response.ok) {
        console.warn(`pnpmfile: keeping SHA-1 integrity; could not download ${tarball} (HTTP ${response.status})`);
        return undefined;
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
        const match = AZURE_ARTIFACTS_TARBALL.exec(resolution?.tarball ?? '');
        if (!match) {
            continue;
        }

        if (resolution.integrity?.startsWith(SHA1_PREFIX)) {
            sha1Resolutions.push({ resolution, tarball: PUBLIC_REGISTRY + match[1] });
        }
        delete resolution.tarball;
    }

    let next = 0;
    const worker = async () => {
        while (next < sha1Resolutions.length) {
            const { resolution, tarball } = sha1Resolutions[next++];
            resolution.integrity = (await toSha512Integrity(tarball, resolution.integrity)) ?? resolution.integrity;
        }
    };
    await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_DOWNLOADS, sha1Resolutions.length) }, worker));

    return lockfile;
}

export const hooks = {
    afterAllResolved,
};
