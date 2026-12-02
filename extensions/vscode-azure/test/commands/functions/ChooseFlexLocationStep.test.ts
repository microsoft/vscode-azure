/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { GeoRegion } from '@microsoft/vscode-azure-azutils';
import { createMockSubscriptionClientProvider, createMockWebAppClient, makeSubscription } from '@microsoft/vscode-azure-azutils/testing';
import { Wizard } from '@microsoft/vscode-azure-utils';
import { createMockCodeContext, MockOutputChannel, rejectingAsyncIterable, respondToPrompts } from '@microsoft/vscode-azure-utils/testing';
import type { CreateFunctionAppContext } from '../../../src/commands/functions/CreateFunctionAppContext';
import { ChooseFlexLocationStep } from '../../../src/commands/functions/steps/ChooseFlexLocationStep';

describe('ChooseFlexLocationStep (unit)', () => {
    const subscription = makeSubscription();
    const locations = [
        { name: 'eastus', displayName: 'East US' },
        { name: 'westus', displayName: 'West US' },
        { name: 'northcentralus', displayName: 'North Central US' },
    ];

    async function run(options: { regions?: readonly GeoRegion[]; listFails?: boolean; hasInfra?: boolean }) {
        const { ctx, mock } = createMockCodeContext();
        const output = new MockOutputChannel('test');
        const webAppClient = createMockWebAppClient({ geoRegions: options.regions });
        if (options.listFails) {
            webAppClient.geoRegions.list.mock.mockImplementation(() => rejectingAsyncIterable(new Error('boom')));
        }
        const step = new ChooseFlexLocationStep(ctx, createMockSubscriptionClientProvider(locations), output, () => webAppClient);
        respondToPrompts(mock, [{ pick: 'East US' }]);

        await new Wizard<CreateFunctionAppContext>(
            output,
            { picks: [], resourceDisplayName: 'Function App', subscription, hasInfra: options.hasInfra },
            [step],
        ).run();

        return { labels: mock.quickPicks[0].items.map(item => item.label), webAppClient, output };
    }

    it('offers only Flex Consumption regions, matching geoRegion display names to location names', async () => {
        const { labels, webAppClient } = await run({ regions: [{ name: 'East US' }, { name: 'North Central US' }] });

        expect(labels).to.deep.equal(['East US', 'North Central US']);
        expect(webAppClient.geoRegions.list.mock.calls[0].arguments[0]).to.deep.equal({ sku: 'FlexConsumption' });
    });

    it('offers every location and warns when the region listing fails', async () => {
        const { labels, output } = await run({ listFails: true });

        expect(labels).to.deep.equal(['East US', 'North Central US', 'West US']);
        expect(output.warn.mock.callCount()).to.equal(1);
    });

    it('offers every location without listing regions when the workspace brings its own infra', async () => {
        const { labels, webAppClient } = await run({ regions: [{ name: 'West US' }], hasInfra: true });

        expect(labels).to.deep.equal(['East US', 'North Central US', 'West US']);
        expect(webAppClient.geoRegions.list.mock.callCount()).to.equal(0);
    });
});
