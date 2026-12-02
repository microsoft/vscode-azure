/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ISubscriptionClientProvider, IWebAppClientProvider, type AzureSubscription } from '@microsoft/vscode-azure-azutils';
import { collectPageItems, ICodeContext, IOutputChannel, stringifyError } from '@microsoft/vscode-azure-utils';
import { inject, injectable } from 'inversify';
import { HydratableChooseLocationStep } from '../../../azd/wizard/HydratableChooseSteps';
import type { CreateFunctionAppContext } from '../CreateFunctionAppContext';

/**
 * {@linkcode HydratableChooseLocationStep} that limits the picker to regions
 * supporting the Flex Consumption plan, which the generated `functionApp`
 * template provisions.
 *
 * The regions come from App Service's `geoRegions` listing filtered by the
 * `FlexConsumption` SKU. When the workspace brings its own `infra/` the
 * template is not used, so every location is offered. If the listing fails or
 * returns nothing, every location is offered as well (with a warning logged):
 * an unsupported pick then fails at provision time with Azure's own error,
 * whereas an empty or failed picker would block creation outright.
 */
@injectable()
export class ChooseFlexLocationStep extends HydratableChooseLocationStep<CreateFunctionAppContext> {
    public constructor(
        @inject(ICodeContext) private readonly codeContext: ICodeContext,
        @inject(ISubscriptionClientProvider) subscriptionClientProvider: ISubscriptionClientProvider,
        @inject(IOutputChannel) private readonly outputChannel: IOutputChannel,
        @inject(IWebAppClientProvider) private readonly createWebAppClient: IWebAppClientProvider,
    ) {
        super(codeContext, subscriptionClientProvider, outputChannel);
    }

    public override async prompt(context: Readonly<CreateFunctionAppContext>): Promise<Partial<CreateFunctionAppContext>> {
        if (!context.subscription || context.hasInfra) {
            return super.prompt(context);
        }

        const allowedLocationNames = await this.listFlexLocationNames(context.subscription);
        return super.prompt(allowedLocationNames ? { ...context, allowedLocationNames } : context);
    }

    private async listFlexLocationNames(subscription: AzureSubscription): Promise<string[] | undefined> {
        this.outputChannel.debug(`[wizard] fetch Flex Consumption regions start subscription=${subscription.subscriptionId}`);
        try {
            const regions = await collectPageItems(this.createWebAppClient(subscription).geoRegions.list({ sku: 'FlexConsumption' }));
            // `geoRegions` names are display names (`East US`); ARM location names drop the spaces and case (`eastus`).
            const names = regions.flatMap(region => region.name ? [region.name.toLowerCase().replace(/[^a-z0-9]/g, '')] : []);
            this.outputChannel.debug(`[wizard] fetch Flex Consumption regions done subscription=${subscription.subscriptionId} count=${names.length}`);
            if (names.length === 0) {
                this.outputChannel.warn(this.codeContext.code.l10n.t('[wizard] No Flex Consumption regions were listed; showing all locations.'));
                return undefined;
            }
            return names;
        } catch (error) {
            this.outputChannel.warn(this.codeContext.code.l10n.t('[wizard] Could not list Flex Consumption regions; showing all locations: {0}', stringifyError(error)));
            return undefined;
        }
    }
}
