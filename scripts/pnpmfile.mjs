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
 *    a `sha1-` integrity. When the committed lockfile already has a stronger integrity for the
 *    same `name@version`, that integrity is kept so the lockfile does not churn between
 *    registries. Packages first resolved through the feed keep SHA-1; pnpm still verifies
 *    their tarballs against it on every install.
 *
 * Only runs when pnpm resolves dependencies (e.g. `pnpm install`, `pnpm add`); frozen installs
 * (`pnpm ci`, `--frozen-lockfile`) do not invoke it.
 */

import * as fs from 'fs';
import { fileURLToPath } from 'url';

/** Matches an Azure Artifacts npm tarball URL. */
const AZURE_ARTIFACTS_TARBALL = /^https:\/\/(?:[^/]+\.)?(?:pkgs\.visualstudio\.com|pkgs\.dev\.azure\.com)\/.*?\/_packaging\/[^/]+\/npm\/registry\/.+$/;
const SHA1_PREFIX = 'sha1-';
const LOCKFILE_PATH = fileURLToPath(new URL('../pnpm-lock.yaml', import.meta.url));
/**
 * Reads the `name@version` -> integrity map from the committed `pnpm-lock.yaml`, without a YAML
 * parser: pnpm writes each `packages` entry as a two-space-indented key followed by a
 * `resolution: {integrity: ...}` line.
 */
function readLockfileIntegrities() {
    const integrities = new Map();
    let text;
    try {
        text = fs.readFileSync(LOCKFILE_PATH, 'utf8');
    } catch {
        return integrities;
    }

    let inPackages = false;
    let key;
    for (const line of text.split(/\r?\n/)) {
        if (/^\S/.test(line)) {
            inPackages = line === 'packages:';
            key = undefined;
            continue;
        }
        if (!inPackages) {
            continue;
        }
        const keyMatch = /^ {2}'?([^'\s][^']*?)'?:\s*$/.exec(line);
        if (keyMatch) {
            key = keyMatch[1];
            continue;
        }
        const integrityMatch = /^ {4}resolution: \{integrity: ([^,}\s]+)/.exec(line);
        if (key && integrityMatch) {
            integrities.set(key, integrityMatch[1]);
            key = undefined;
        }
    }
    return integrities;
}

async function afterAllResolved(lockfile) {
    let previousIntegrities;
    for (const [key, pkg] of Object.entries(lockfile.packages ?? {})) {
        const resolution = pkg?.resolution;
        if (!resolution) {
            continue;
        }
        if (AZURE_ARTIFACTS_TARBALL.test(resolution.tarball ?? '')) {
            delete resolution.tarball;
        }
        if (resolution.integrity?.startsWith(SHA1_PREFIX) && !resolution.tarball && !resolution.type) {
            previousIntegrities ??= readLockfileIntegrities();
            // In-memory keys carry a peer suffix, e.g. `a@1.0.0(b@2.0.0)`; `packages:` keys do not.
            const previous = previousIntegrities.get(key.replace(/\(.*$/, ''));
            if (previous && !previous.startsWith(SHA1_PREFIX)) {
                resolution.integrity = previous;
            }
        }
    }
    return lockfile;
}

export const hooks = {
    afterAllResolved,
};
