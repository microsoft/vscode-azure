/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Keeps `pnpm-lock.yaml` identical whether dependencies resolve through public npm or the
 * internal Azure Artifacts feed (see `docs/build-and-dev.md`, Package registry). For packages
 * resolved through the feed, this drops the feed-specific tarball URL, and replaces the SHA-1
 * integrity the feed often reports with the stronger one already in the lockfile, if any.
 */

import { readFileSync } from 'fs';

const FEED_TARBALL = /^https:\/\/[^/]*pkgs\.(?:visualstudio\.com|dev\.azure\.com)\/.*\/_packaging\//;

function afterAllResolved(lockfile) {
    let committed;
    for (const [key, pkg] of Object.entries(lockfile.packages ?? {})) {
        const resolution = pkg.resolution ?? {};
        if (FEED_TARBALL.test(resolution.tarball ?? '')) {
            delete resolution.tarball;
        }
        if (resolution.integrity?.startsWith('sha1-')) {
            // `packages:` entries in the committed lockfile, e.g. `  'a@1.0.0':\n    resolution: {integrity: sha512-...}`
            committed ??= readFileSync(new URL('../pnpm-lock.yaml', import.meta.url), 'utf8');
            const name = key.replace(/\(.*$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const match = new RegExp(`^ {2}'?${name}'?:\\r?\\n {4}resolution: \\{integrity: (sha(?:256|384|512)-[^,}\\s]+)`, 'm').exec(committed);
            if (match) {
                resolution.integrity = match[1];
            }
        }
    }
    return lockfile;
}

export const hooks = { afterAllResolved };
