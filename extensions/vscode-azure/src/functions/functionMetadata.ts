/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { FunctionsHttpMethods, type FunctionsHttpMethod } from '@microsoft/vscode-azure-azutils';
import { ExternalError, type IVsCode } from '@microsoft/vscode-azure-utils';
import * as z from 'zod/mini';

/** Binding metadata shared by local and remote functions; callers apply settings and service state overrides. */
export interface FunctionMetadata {
    readonly triggerKind: string;
    readonly authLevel?: string;
    /**
     * Method used to execute an HTTP trigger: `POST` when the binding allows it, otherwise its first
     * recognized method, and `POST` when it lists none. Absent for non-HTTP triggers.
     */
    readonly httpMethod?: FunctionsHttpMethod;
    readonly isDisabled: boolean;
}

const FunctionConfigSchema = z.looseObject({
    bindings: z.array(z.unknown()),
    disabled: z.optional(z.unknown()),
});

const TriggerBindingSchema = z.looseObject({
    type: z.string().check(z.refine(type => type.toLowerCase().endsWith('trigger'))),
    authLevel: z.optional(z.unknown()),
    methods: z.optional(z.unknown()),
});

function selectHttpMethod(methods: unknown): FunctionsHttpMethod {
    const allowed = Array.isArray(methods)
        ? methods.flatMap((value: unknown) => {
            const method = typeof value === 'string' ? FunctionsHttpMethods.find(m => m === value.toUpperCase()) : undefined;
            return method ? [method] : [];
        })
        : [];
    return allowed.includes('POST') ? 'POST' : allowed.at(0) ?? 'POST';
}

/** Requires exactly one trigger and normalizes HTTP authentication and the metadata disable flag. */
export function parseFunctionMetadata(code: IVsCode, config: unknown): FunctionMetadata {
    const parsed = FunctionConfigSchema.safeParse(config);
    if (!parsed.success) {
        throw new ExternalError(code.l10n.t('Function metadata must include a bindings array.'));
    }
    const triggers = parsed.data.bindings.flatMap(binding => {
        const trigger = TriggerBindingSchema.safeParse(binding);
        return trigger.success ? [trigger.data] : [];
    });
    const trigger = triggers.at(0);
    if (triggers.length !== 1 || !trigger) {
        throw new ExternalError(code.l10n.t('Function metadata must include exactly one trigger binding.'));
    }
    const http = trigger.type.toLowerCase() === 'httptrigger';
    return {
        triggerKind: trigger.type,
        authLevel: http && typeof trigger.authLevel === 'string' ? trigger.authLevel.toLowerCase() : undefined,
        httpMethod: http ? selectHttpMethod(trigger.methods) : undefined,
        isDisabled: parsed.data.disabled === true,
    };
}
